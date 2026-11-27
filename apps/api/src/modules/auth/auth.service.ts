import { Injectable, Logger } from '@nestjs/common';
import type { Role, User } from '@prisma/client';
import type { Response } from 'express';
import type {
  AuthSessionDto,
  LoginInput,
  RegisterInput,
  SessionDto,
  UserDto,
} from '@perkx/contracts';
import { PrismaService } from '../../common/prisma/prisma.module';
import { AppConfig } from '../../config/app-config.service';
import { CryptoService } from '../../common/security/crypto.service';
import { DomainError } from '../../common/errors/domain-error';
import { AuditService } from '../../common/audit/audit.service';
import { EmailService } from '../../common/email/email.service';
import { verifyTotp, generateTotpSecret, otpauthUrl } from '../../common/security/totp';
import type { RequestMeta } from '../../common/http/request-meta';
import type { RequestAuth } from '../../common/auth/auth.types';
import { toUserDto } from '../../common/users/user.mapper';
import { PasswordService } from './password.service';
import { clearSessionCookies, sessionExpiry, setSessionCookies } from './auth.cookies';

const HOUR_MS = 60 * 60 * 1000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly crypto: CryptoService,
    private readonly config: AppConfig,
    private readonly audit: AuditService,
    private readonly email: EmailService,
  ) {}

  async register(input: RegisterInput, meta: RequestMeta): Promise<{ message: string }> {
    const existing = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (existing) {
      throw DomainError.conflict('CONFLICT', 'An account with this email already exists. Try signing in.');
    }
    if (input.phone) {
      const phoneExists = await this.prisma.user.findUnique({ where: { phone: input.phone } });
      if (phoneExists) throw DomainError.conflict('CONFLICT', 'This mobile number is already linked to an account');
    }

    const passwordHash = await this.passwords.hashPassword(input.password);
    const rawToken = this.crypto.randomToken(32);
    const tokenHash = this.crypto.hashToken('email_verify', rawToken);

    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: input.email,
          passwordHash,
          name: input.name,
          phone: input.phone ?? null,
          status: 'PENDING_VERIFICATION',
          roles: { create: { role: 'USER' } },
          profile: { create: {} },
        },
      });
      await tx.emailVerificationToken.create({
        data: {
          userId: created.id,
          tokenHash,
          expiresAt: new Date(Date.now() + 24 * HOUR_MS),
        },
      });
      await this.audit.record(
        {
          actorId: created.id,
          actorEmail: created.email,
          action: 'AUTH_REGISTERED',
          entityType: 'User',
          entityId: created.id,
          ipHash: meta.ipHash,
          userAgent: meta.userAgent,
        },
        tx,
      );
      return created;
    });

    await this.sendVerificationEmail(user.email, user.name, rawToken);
    return { message: 'Account created. Check your email to verify your address.' };
  }

  async login(input: LoginInput, response: Response, meta: RequestMeta): Promise<AuthSessionDto> {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      include: { roles: true },
    });
    if (!user) {
      await this.passwords.verifyDummy(input.password);
      throw new DomainError('UNAUTHORIZED', 'Email or password is incorrect', 401);
    }
    const valid = await this.passwords.verifyPassword(user.passwordHash, input.password);
    if (!valid) {
      await this.passwords.verifyDummy(input.password);
      throw new DomainError('UNAUTHORIZED', 'Email or password is incorrect', 401);
    }
    if (user.status === 'SUSPENDED' || user.status === 'CLOSED') {
      throw DomainError.forbidden('This account cannot sign in. Contact support.');
    }

    const isAdmin = user.roles.some((entry) => entry.role === 'ADMIN' || entry.role === 'SUPER_ADMIN');
    const mfaRequired = isAdmin && user.mfaEnabled;
    const session = await this.issueSession(user, response, mfaRequired);

    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await this.audit.record({
      actorId: user.id,
      actorEmail: user.email,
      action: mfaRequired ? 'AUTH_LOGIN_MFA_PENDING' : 'AUTH_LOGIN',
      entityType: 'User',
      entityId: user.id,
      ipHash: meta.ipHash,
      userAgent: meta.userAgent,
    });

    return {
      user: toUserDto(user),
      csrfToken: session.csrfToken,
      sessionExpiresAt: session.expiresAt.toISOString(),
      mfaRequired,
    };
  }

  async me(auth: RequestAuth, csrfToken: string): Promise<AuthSessionDto> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.user.id },
      include: { roles: true },
    });
    const mfaRequired = auth.user.roles.some((role) => role === 'ADMIN' || role === 'SUPER_ADMIN') && user.mfaEnabled && !auth.session.mfaVerifiedAt;
    return {
      user: toUserDto(user),
      csrfToken,
      sessionExpiresAt: auth.session.expiresAt.toISOString(),
      mfaRequired: Boolean(mfaRequired),
    };
  }

  async logout(auth: RequestAuth, response: Response, meta: RequestMeta): Promise<void> {
    await this.prisma.userSession.updateMany({
      where: { id: auth.session.id, userId: auth.user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    clearSessionCookies(response, this.config);
    await this.audit.record({
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: 'AUTH_LOGOUT',
      entityType: 'UserSession',
      entityId: auth.session.id,
      ipHash: meta.ipHash,
      userAgent: meta.userAgent,
    });
  }

  async verifyEmail(rawToken: string): Promise<{ message: string }> {
    const tokenHash = this.crypto.hashToken('email_verify', rawToken);
    const record = await this.prisma.emailVerificationToken.findUnique({ where: { tokenHash } });
    if (!record || record.usedAt || record.expiresAt.getTime() <= Date.now()) {
      throw DomainError.invalid('This verification link is invalid or has expired. Request a new one.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.emailVerificationToken.update({ where: { id: record.id }, data: { usedAt: new Date() } });
      await tx.emailVerificationToken.updateMany({
        where: { userId: record.userId, usedAt: null },
        data: { usedAt: new Date() },
      });
      const user = await tx.user.update({
        where: { id: record.userId },
        data: {
          emailVerifiedAt: new Date(),
          status: 'ACTIVE',
        },
      });
      await this.audit.record(
        {
          actorId: user.id,
          actorEmail: user.email,
          action: 'AUTH_EMAIL_VERIFIED',
          entityType: 'User',
          entityId: user.id,
        },
        tx,
      );
    });
    return { message: 'Email verified. You can now start buying or selling.' };
  }

  async resendVerification(email: string): Promise<{ message: string }> {
    const generic = { message: 'If this email needs verification, a new link has been sent.' };
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || user.emailVerifiedAt) return generic;

    const rawToken = this.crypto.randomToken(32);
    await this.prisma.$transaction(async (tx) => {
      await tx.emailVerificationToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      await tx.emailVerificationToken.create({
        data: {
          userId: user.id,
          tokenHash: this.crypto.hashToken('email_verify', rawToken),
          expiresAt: new Date(Date.now() + 24 * HOUR_MS),
        },
      });
    });
    await this.sendVerificationEmail(user.email, user.name, rawToken);
    return generic;
  }

  async forgotPassword(email: string): Promise<{ message: string }> {
    const generic = { message: 'If an account exists, password reset instructions have been sent.' };
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) return generic;
    const rawToken = this.crypto.randomToken(32);
    await this.prisma.$transaction(async (tx) => {
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      await tx.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: this.crypto.hashToken('password_reset', rawToken),
          expiresAt: new Date(Date.now() + HOUR_MS),
        },
      });
    });
    const link = `${this.config.appUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
    await this.email.send({
      to: user.email,
      subject: 'Reset your PerkX password',
      text: `Hi ${user.name},\n\nReset your password using this single-use link (valid for one hour):\n${link}\n\nIf you did not request this, you can ignore this email.`,
    });
    return generic;
  }

  async resetPassword(rawToken: string, newPassword: string, meta: RequestMeta): Promise<{ message: string }> {
    const tokenHash = this.crypto.hashToken('password_reset', rawToken);
    const record = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash } });
    if (!record || record.usedAt || record.expiresAt.getTime() <= Date.now()) {
      throw DomainError.invalid('This reset link is invalid or has expired.');
    }
    const passwordHash = await this.passwords.hashPassword(newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } });
      await tx.userSession.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const user = await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
      await this.audit.record(
        {
          actorId: user.id,
          actorEmail: user.email,
          action: 'AUTH_PASSWORD_RESET',
          entityType: 'User',
          entityId: user.id,
          ipHash: meta.ipHash,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });
    return { message: 'Password updated. Sign in with your new password.' };
  }

  async changePassword(
    auth: RequestAuth,
    currentPassword: string,
    newPassword: string,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.user.id } });
    const valid = await this.passwords.verifyPassword(user.passwordHash, currentPassword);
    if (!valid) throw DomainError.unauthorized('Current password is incorrect');
    if (currentPassword === newPassword) throw DomainError.invalid('Choose a different password');
    const passwordHash = await this.passwords.hashPassword(newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.userSession.updateMany({
        where: { userId: user.id, revokedAt: null, id: { not: auth.session.id } },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        {
          actorId: user.id,
          actorEmail: user.email,
          action: 'AUTH_PASSWORD_CHANGED',
          entityType: 'User',
          entityId: user.id,
          ipHash: meta.ipHash,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });
    return { message: 'Password updated. Other sessions have been signed out.' };
  }

  async listSessions(auth: RequestAuth): Promise<SessionDto[]> {
    const sessions = await this.prisma.userSession.findMany({
      where: { userId: auth.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    return sessions.map((session) => ({
      id: session.id,
      createdAt: session.createdAt.toISOString(),
      lastUsedAt: session.lastUsedAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      userAgent: session.userAgent,
      ipLabel: session.ipHash ? 'Network address protected' : null,
      current: session.id === auth.session.id,
    }));
  }

  async revokeSession(auth: RequestAuth, sessionId: string, meta: RequestMeta): Promise<{ revoked: boolean; current: boolean }> {
    const session = await this.prisma.userSession.findFirst({
      where: { id: sessionId, userId: auth.user.id, revokedAt: null },
    });
    if (!session) throw DomainError.notFound('Session not found');
    await this.prisma.userSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    await this.audit.record({
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: 'AUTH_SESSION_REVOKED',
      entityType: 'UserSession',
      entityId: session.id,
      ipHash: meta.ipHash,
      userAgent: meta.userAgent,
    });
    return { revoked: true, current: session.id === auth.session.id };
  }

  async setupMfa(auth: RequestAuth): Promise<{ secret: string; otpauthUrl: string }> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.user.id } });
    if (user.mfaEnabled) throw DomainError.conflict('CONFLICT', 'MFA is already enabled');
    const secret = generateTotpSecret();
    await this.prisma.user.update({
      where: { id: user.id },
      data: { mfaSecretEncrypted: this.crypto.encryptSecret(secret) },
    });
    return { secret, otpauthUrl: otpauthUrl(secret, user.email) };
  }

  async enableMfa(auth: RequestAuth, code: string, meta: RequestMeta): Promise<{ message: string }> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.user.id } });
    if (user.mfaEnabled) throw DomainError.conflict('CONFLICT', 'MFA is already enabled');
    if (!user.mfaSecretEncrypted) throw DomainError.invalid('Start MFA setup first');
    const secret = this.crypto.decryptSecret(user.mfaSecretEncrypted);
    if (!verifyTotp(secret, code)) throw new DomainError('MFA_INVALID', 'That authenticator code is incorrect', 422);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { mfaEnabled: true },
      });
      await tx.userSession.update({
        where: { id: auth.session.id },
        data: { mfaVerifiedAt: new Date() },
      });
      await this.audit.record(
        {
          actorId: user.id,
          actorEmail: user.email,
          action: 'AUTH_MFA_ENABLED',
          entityType: 'User',
          entityId: user.id,
          ipHash: meta.ipHash,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });
    return { message: 'Two-factor authentication enabled.' };
  }

  async verifyMfa(auth: RequestAuth, code: string, meta: RequestMeta): Promise<{ message: string }> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.user.id } });
    if (!user.mfaEnabled || !user.mfaSecretEncrypted) {
      throw DomainError.invalid('MFA is not enabled for this account');
    }
    const secret = this.crypto.decryptSecret(user.mfaSecretEncrypted);
    if (!verifyTotp(secret, code)) throw new DomainError('MFA_INVALID', 'That authenticator code is incorrect', 422);
    await this.prisma.userSession.update({
      where: { id: auth.session.id },
      data: { mfaVerifiedAt: new Date(), lastUsedAt: new Date() },
    });
    await this.audit.record({
      actorId: user.id,
      actorEmail: user.email,
      action: 'AUTH_MFA_VERIFIED',
      entityType: 'User',
      entityId: user.id,
      ipHash: meta.ipHash,
      userAgent: meta.userAgent,
    });
    return { message: 'Verified.' };
  }

  async disableMfa(
    auth: RequestAuth,
    password: string,
    code: string,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.user.id } });
    if (!user.mfaEnabled || !user.mfaSecretEncrypted) {
      throw DomainError.invalid('MFA is not enabled for this account');
    }
    const validPassword = await this.passwords.verifyPassword(user.passwordHash, password);
    if (!validPassword) throw DomainError.unauthorized('Password is incorrect');
    if (!verifyTotp(this.crypto.decryptSecret(user.mfaSecretEncrypted), code)) {
      throw new DomainError('MFA_INVALID', 'That authenticator code is incorrect', 422);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { mfaEnabled: false, mfaSecretEncrypted: null },
      });
      await this.audit.record(
        {
          actorId: user.id,
          actorEmail: user.email,
          action: 'AUTH_MFA_DISABLED',
          entityType: 'User',
          entityId: user.id,
          ipHash: meta.ipHash,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });
    return { message: 'Two-factor authentication disabled.' };
  }

  private async issueSession(
    user: User & { roles: { role: Role }[] },
    response: Response,
    mfaRequired: boolean,
  ): Promise<{ csrfToken: string; expiresAt: Date }> {
    const sessionToken = this.crypto.randomToken(32);
    const csrfToken = this.crypto.randomToken(24);
    const expiresAt = sessionExpiry(this.config);
    await this.prisma.userSession.create({
      data: {
        userId: user.id,
        tokenHash: this.crypto.tokenHash(sessionToken),
        csrfHash: this.crypto.tokenHash(csrfToken),
        expiresAt,
        mfaVerifiedAt: mfaRequired ? null : new Date(),
        userAgent: null,
      },
    });
    setSessionCookies(response, this.config, { sessionToken, csrfToken, expiresAt });
    return { csrfToken, expiresAt };
  }

  private async sendVerificationEmail(email: string, name: string, token: string): Promise<void> {
    const link = `${this.config.appUrl}/verify-email?token=${encodeURIComponent(token)}`;
    await this.email.send({
      to: email,
      subject: 'Verify your PerkX email',
      text: `Hi ${name},\n\nWelcome to PerkX. Verify your email address within 24 hours:\n${link}\n\nIf you did not create this account, you can ignore this message.`,
    });
  }
}
