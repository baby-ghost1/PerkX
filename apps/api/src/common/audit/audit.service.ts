import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.module';

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordHash',
  'code',
  'codeEncrypted',
  'couponCode',
  'mfaSecret',
  'mfaSecretEncrypted',
  'token',
  'tokenHash',
  'csrfHash',
  'panNumber',
  'panEncrypted',
  'secret',
  'signature',
  'authorization',
]);

/** Removes credential-like values before anything reaches the audit trail. */
export function sanitizeForAudit(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[depth-limit]';
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => sanitizeForAudit(item, depth + 1));
  if (typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(key)) {
        output[key] = '[redacted]';
      } else {
        output[key] = sanitizeForAudit(entry, depth + 1);
      }
    }
    return output;
  }
  if (typeof value === 'string' && value.length > 2000) return `${value.slice(0, 2000)}…`;
  return value;
}

export interface AuditInput {
  actorId?: string | null;
  actorEmail?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  ipHash?: string | null;
  userAgent?: string | null;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: AuditInput, tx?: Prisma.TransactionClient): Promise<void> {
    const db = tx ?? this.prisma;
    await db.auditLog.create({
      data: {
        actorId: input.actorId ?? null,
        actorEmail: input.actorEmail ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        before: input.before === undefined ? undefined : (sanitizeForAudit(input.before) as Prisma.InputJsonValue),
        after: input.after === undefined ? undefined : (sanitizeForAudit(input.after) as Prisma.InputJsonValue),
        ipHash: input.ipHash ?? null,
        userAgent: input.userAgent?.slice(0, 500) ?? null,
      },
    });
  }
}
