import type { CanActivate, ExecutionContext} from '@nestjs/common';
import { Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.module';
import { CryptoService } from '../security/crypto.service';
import { DomainError } from '../errors/domain-error';
import {
  ALLOW_PENDING_MFA_KEY,
  IS_PUBLIC_KEY,
  OPTIONAL_AUTH_KEY,
  ROLES_KEY,
} from './auth.decorators';
import {
  CSRF_COOKIE,
  SESSION_COOKIE,
  type AuthenticatedRequest,
  type RequestSession,
  type SafeUser,
} from './auth.types';

/**
 * Resolves opaque server-side sessions. Cookies are HttpOnly; the bearer path
 * exists for trusted automation and tests. No JWT is used, so revocation is
 * immediate.
 */
@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const isOptional = this.reflector.getAllAndOverride<boolean>(OPTIONAL_AUTH_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const resolved = await this.resolveSession(request);
    if (!resolved) {
      if (isPublic || isOptional) return true;
      throw DomainError.unauthorized();
    }

    request.auth = resolved;

    const allowPending = this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_MFA_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const isAdmin = resolved.user.roles.some((role) => role === 'ADMIN' || role === 'SUPER_ADMIN');
    if (isAdmin && resolved.user.mfaEnabled && !resolved.session.mfaVerifiedAt && !allowPending) {
      throw new DomainError(
        'MFA_REQUIRED',
        'Verify your authenticator code before continuing',
        403,
      );
    }

    // Sliding activity marker, bounded to avoid a write on every request.
    const lastUsedAge = Date.now() - resolved.session.lastUsedAt.getTime();
    if (lastUsedAge > 5 * 60 * 1000) {
      void this.prisma.userSession
        .update({
          where: { id: resolved.session.id },
          data: { lastUsedAt: new Date() },
        })
        .catch(() => undefined);
    }

    return true;
  }

  private async resolveSession(
    request: AuthenticatedRequest,
  ): Promise<{ user: SafeUser; session: RequestSession; method: 'cookie' | 'bearer' } | null> {
    const cookieToken = (request.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
    const header = request.headers.authorization;
    const bearerToken =
      typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : null;
    const token = cookieToken || bearerToken;
    if (!token || token.length < 20) return null;

    const tokenHash = this.crypto.tokenHash(token);
    const session = await this.prisma.userSession.findUnique({
      where: { tokenHash },
      include: {
        user: { include: { roles: true } },
      },
    });
    if (!session) return null;
    if (session.revokedAt || session.expiresAt.getTime() <= Date.now()) return null;
    if (session.user.status === 'SUSPENDED' || session.user.status === 'CLOSED') {
      if (cookieToken) return null;
      throw DomainError.forbidden('This account is not active');
    }

    const user: SafeUser = {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      phone: session.user.phone,
      roles: session.user.roles.map((entry) => entry.role),
      status: session.user.status,
      emailVerifiedAt: session.user.emailVerifiedAt,
      mfaEnabled: session.user.mfaEnabled,
      createdAt: session.user.createdAt,
    };

    return {
      user,
      session: {
        id: session.id,
        expiresAt: session.expiresAt,
        mfaVerifiedAt: session.mfaVerifiedAt,
        csrfHash: session.csrfHash,
        lastUsedAt: session.lastUsedAt,
      },
      method: cookieToken ? 'cookie' : 'bearer',
    };
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const roles = request.auth?.user.roles ?? [];
    const allowed = required.some((role) => {
      if (role === 'ADMIN') return roles.includes('ADMIN') || roles.includes('SUPER_ADMIN');
      return roles.includes(role);
    });
    if (!allowed) throw DomainError.forbidden();
    return true;
  }
}

/**
 * Require an MFA-verified admin session for every privileged operation.
 * Enrollment is mandatory; a password alone never opens the admin surface.
 */
@Injectable()
export class AdminMfaGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const auth = request.auth;
    if (!auth) throw DomainError.unauthorized();
    const isAdmin = auth.user.roles.some((role) => role === 'ADMIN' || role === 'SUPER_ADMIN');
    if (!isAdmin) throw DomainError.forbidden();
    if (!auth.user.mfaEnabled) {
      throw new DomainError(
        'ADMIN_MFA_REQUIRED',
        'Set up authenticator-based MFA before accessing admin operations',
        403,
      );
    }
    if (!auth.session.mfaVerifiedAt) {
      throw new DomainError('MFA_REQUIRED', 'Verify your authenticator code to continue', 403);
    }
    const verifiedAge = Date.now() - auth.session.mfaVerifiedAt.getTime();
    if (verifiedAge > 12 * 60 * 60 * 1000) {
      throw new DomainError('MFA_REQUIRED', 'Your MFA verification has expired', 403);
    }
    return true;
  }
}

/** Double-submit CSRF protection for cookie-authenticated mutations. */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly crypto: CryptoService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return true;
    if (!request.auth) return true;
    if (request.auth.method === 'bearer') return true;
    const headerToken = request.headers['x-csrf-token'];
    const cookieToken = (request.cookies as Record<string, string> | undefined)?.[CSRF_COOKIE];
    if (typeof headerToken !== 'string' || !cookieToken) {
      throw new DomainError('FORBIDDEN', 'Missing CSRF token', 403);
    }
    if (!this.crypto.constantTimeEqual(headerToken, cookieToken)) {
      throw new DomainError('FORBIDDEN', 'Invalid CSRF token', 403);
    }
    if (!this.crypto.constantTimeEqual(this.crypto.tokenHash(headerToken), request.auth.session.csrfHash)) {
      throw new DomainError('FORBIDDEN', 'Invalid CSRF token', 403);
    }
    return true;
  }
}
