import type { Role } from '@prisma/client';
import type { Request } from 'express';

export const SESSION_COOKIE = 'perkx_session';
export const CSRF_COOKIE = 'perkx_csrf';
export const CSRF_HEADER = 'x-csrf-token';

export interface SafeUser {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  roles: Role[];
  status: string;
  emailVerifiedAt: Date | null;
  mfaEnabled: boolean;
  createdAt: Date;
}

export interface RequestSession {
  id: string;
  expiresAt: Date;
  mfaVerifiedAt: Date | null;
  csrfHash: string;
  lastUsedAt: Date;
}

export interface RequestAuth {
  user: SafeUser;
  session: RequestSession;
  method: 'cookie' | 'bearer';
}

export interface AuthenticatedRequest extends Request {
  auth?: RequestAuth;
  requestId?: string;
}
