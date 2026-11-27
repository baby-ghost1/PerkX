import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { ZodType } from 'zod';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  mfaCodeSchema,
  mfaDisableSchema,
  registerSchema,
  resetPasswordSchema,
  revokeSessionSchema,
  verifyEmailSchema,
  type AuthSessionDto,
  type LoginInput,
  type RegisterInput,
} from '@perkx/contracts';
import { AllowPendingMfa, Public } from '../../common/auth/auth.decorators';
import { CurrentAuth } from '../../common/auth/current-user.decorator';
import type { AuthenticatedRequest, RequestAuth } from '../../common/auth/auth.types';
import { CsrfGuard } from '../../common/auth/session-auth.guard';
import { ZodValidationPipe } from '../../common/http/zod-validation.pipe';
import { requestMeta } from '../../common/http/request-meta';
import { CryptoService } from '../../common/security/crypto.service';
import { AppConfig } from '../../config/app-config.service';
import { AuthService } from './auth.service';
import { clearSessionCookies } from './auth.cookies';

const pipe = <T>(schema: ZodType<T>) => new ZodValidationPipe(schema);

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: AppConfig,
    private readonly crypto: CryptoService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a buyer/seller account' })
  async register(@Body(pipe(registerSchema)) body: RegisterInput, @Req() request: Request) {
    const result = await this.auth.register(body, requestMeta(request, this.crypto));
    return { data: result };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign in and establish an HttpOnly session' })
  async login(
    @Body(pipe(loginSchema)) body: LoginInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ data: AuthSessionDto }> {
    const result = await this.auth.login(body, response, requestMeta(request, this.crypto));
    return { data: result };
  }

  @Post('logout')
  @AllowPendingMfa()
  @UseGuards(CsrfGuard)
  @HttpCode(HttpStatus.OK)
  async logout(
    @CurrentAuth() auth: RequestAuth,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.auth.logout(auth, response, requestMeta(request, this.crypto));
    return { data: { message: 'Signed out' } };
  }

  @Get('me')
  @AllowPendingMfa()
  @ApiCookieAuth()
  async me(@CurrentAuth() auth: RequestAuth, @Req() request: Request) {
    const cookie = (request.cookies as Record<string, string> | undefined)?.perkx_csrf ?? '';
    return { data: await this.auth.me(auth, cookie) };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  async verifyEmail(
    @Body(pipe(verifyEmailSchema)) body: { token: string },
  ) {
    return { data: await this.auth.verifyEmail(body.token) };
  }

  @Public()
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  async resendVerification(@Body(pipe(forgotPasswordSchema)) body: { email: string }) {
    return { data: await this.auth.resendVerification(body.email) };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body(pipe(forgotPasswordSchema)) body: { email: string }) {
    return { data: await this.auth.forgotPassword(body.email) };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  async resetPassword(
    @Body(pipe(resetPasswordSchema)) body: { token: string; password: string },
    @Req() request: Request,
  ) {
    return {
      data: await this.auth.resetPassword(body.token, body.password, requestMeta(request, this.crypto)),
    };
  }

  @Post('change-password')
  @UseGuards(CsrfGuard)
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentAuth() auth: RequestAuth,
    @Body(pipe(changePasswordSchema)) body: { currentPassword: string; newPassword: string },
    @Req() request: Request,
  ) {
    return {
      data: await this.auth.changePassword(
        auth,
        body.currentPassword,
        body.newPassword,
        requestMeta(request, this.crypto),
      ),
    };
  }

  @Get('sessions')
  @AllowPendingMfa()
  async sessions(@CurrentAuth() auth: RequestAuth) {
    return { data: await this.auth.listSessions(auth) };
  }

  @Delete('sessions/:sessionId')
  @AllowPendingMfa()
  @UseGuards(CsrfGuard)
  async revokeSession(
    @CurrentAuth() auth: RequestAuth,
    @Param(pipe(revokeSessionSchema)) params: { sessionId: string },
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.revokeSession(auth, params.sessionId, requestMeta(request, this.crypto));
    if (result.current) clearSessionCookies(response, this.config);
    return { data: result };
  }

  @Post('mfa/setup')
  @AllowPendingMfa()
  @UseGuards(CsrfGuard)
  @HttpCode(HttpStatus.OK)
  async setupMfa(@CurrentAuth() auth: RequestAuth) {
    return { data: await this.auth.setupMfa(auth) };
  }

  @Post('mfa/enable')
  @AllowPendingMfa()
  @UseGuards(CsrfGuard)
  @HttpCode(HttpStatus.OK)
  async enableMfa(
    @CurrentAuth() auth: RequestAuth,
    @Body(pipe(mfaCodeSchema)) body: { code: string },
    @Req() request: Request,
  ) {
    return { data: await this.auth.enableMfa(auth, body.code, requestMeta(request, this.crypto)) };
  }

  @Post('mfa/verify')
  @AllowPendingMfa()
  @UseGuards(CsrfGuard)
  @HttpCode(HttpStatus.OK)
  async verifyMfa(
    @CurrentAuth() auth: RequestAuth,
    @Body(pipe(mfaCodeSchema)) body: { code: string },
    @Req() request: Request,
  ) {
    return { data: await this.auth.verifyMfa(auth, body.code, requestMeta(request, this.crypto)) };
  }

  @Post('mfa/disable')
  @AllowPendingMfa()
  @UseGuards(CsrfGuard)
  @HttpCode(HttpStatus.OK)
  async disableMfa(
    @CurrentAuth() auth: RequestAuth,
    @Body(pipe(mfaDisableSchema)) body: { password: string; code: string },
    @Req() request: Request,
  ) {
    return {
      data: await this.auth.disableMfa(auth, body.password, body.code, requestMeta(request, this.crypto)),
    };
  }
}
