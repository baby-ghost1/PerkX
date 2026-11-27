import { randomBytes } from 'node:crypto';
import { DomainError } from '../errors/domain-error';

const CURSOR_PREFIX = 'o1';

/** Opaque offset cursors keep stable pagination without exposing internals. */
export function encodeCursor(offset: number): string | null {
  if (offset <= 0) return null;
  return Buffer.from(`${CURSOR_PREFIX}:${offset}`, 'utf8').toString('base64url');
}

export function decodeCursor(cursor?: string): number {
  if (!cursor) return 0;
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const [prefix, value] = raw.split(':');
    if (prefix !== CURSOR_PREFIX || !value) throw new Error('bad cursor');
    const offset = Number(value);
    if (!Number.isInteger(offset) || offset < 0 || offset > 100_000) throw new Error('bad cursor');
    return offset;
  } catch {
    throw DomainError.invalid('Invalid pagination cursor');
  }
}

export interface PageResult<T> {
  data: T[];
  meta: { nextCursor: string | null; hasMore: boolean };
}

export function toPage<T>(rows: T[], limit: number, offset: number): PageResult<T> {
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  return {
    data,
    meta: { nextCursor: hasMore ? encodeCursor(offset + limit) : null, hasMore },
  };
}

export function randomSuffix(bytes = 4): string {
  return randomBytes(bytes).toString('hex');
}
