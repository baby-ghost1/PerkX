import { randomSuffix } from './pagination';

const COMBINING_MARKS = /[\u0300-\u036f]/g;

export function slugify(input: string): string {
  const base = input
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const safe = base.length >= 3 ? base : 'offer';
  return `${safe}-${randomSuffix(3)}`;
}

export function orderNumber(): string {
  const now = new Date();
  const date = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0'),
  ].join('');
  return `PX-${date}-${randomSuffix(4).toUpperCase()}`;
}
