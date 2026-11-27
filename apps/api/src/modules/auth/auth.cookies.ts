import type { Response } from 'express';
import type { AppConfig } from '../../config/app-config.service';
import { CSRF_COOKIE, SESSION_COOKIE } from '../../common/auth/auth.types';

const DAY_MS = 24 * 60 * 60 * 1000;

export function setSessionCookies(
  response: Response,
  config: AppConfig,
  tokens: { sessionToken: string; csrfToken: string; expiresAt: Date },
): void {
  const base = {
    secure: config.secureCookies,
    sameSite: 'lax' as const,
    path: '/',
    expires: tokens.expiresAt,
  };
  response.cookie(SESSION_COOKIE, tokens.sessionToken, { ...base, httpOnly: true });
  response.cookie(CSRF_COOKIE, tokens.csrfToken, { ...base, httpOnly: false });
}

export function clearSessionCookies(response: Response, config: AppConfig): void {
  const base = {
    secure: config.secureCookies,
    sameSite: 'lax' as const,
    path: '/',
  };
  response.clearCookie(SESSION_COOKIE, { ...base, httpOnly: true });
  response.clearCookie(CSRF_COOKIE, { ...base, httpOnly: false });
}

export function sessionExpiry(config: AppConfig): Date {
  return new Date(Date.now() + config.sessionTtlDays * DAY_MS);
}
