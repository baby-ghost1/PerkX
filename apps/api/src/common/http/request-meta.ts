import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { CryptoService } from '../security/crypto.service';

export interface RequestMeta {
  ipHash: string | null;
  userAgent: string | null;
}

export function requestMeta(request: Request, crypto: CryptoService): RequestMeta {
  const rawIp =
    (request.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() || request.ip;
  return {
    ipHash: crypto.ipHash(rawIp),
    userAgent: (request.headers['user-agent'] as string | undefined)?.slice(0, 500) ?? null,
  };
}

export function newRequestId(): string {
  return randomUUID();
}
