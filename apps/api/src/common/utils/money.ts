/** Financial arithmetic. Everything is integer paise; never use floating point. */

export function assertIntegerPaise(value: number, field = 'amount'): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${field} must be a non-negative integer in paise`);
  }
}

/**
 * Applies a basis-point rate with deterministic half-up rounding.
 * One basis point is 1/100th of a percent (10,000 bps = 100%).
 */
export function applyBps(amountPaise: number, bps: number): number {
  assertIntegerPaise(amountPaise, 'amountPaise');
  if (!Number.isSafeInteger(bps) || bps < 0) {
    throw new Error('bps must be a non-negative integer');
  }
  const numerator = BigInt(amountPaise) * BigInt(bps);
  const result = (numerator + 5000n) / 10000n;
  const numeric = Number(result);
  if (!Number.isSafeInteger(numeric)) throw new Error('money overflow');
  return numeric;
}

export function multiplyFactors(amountPaise: number, factorsBps: number[]): number {
  assertIntegerPaise(amountPaise, 'amountPaise');
  let numerator = BigInt(amountPaise);
  let denominator = 1n;
  for (const factor of factorsBps) {
    if (!Number.isSafeInteger(factor) || factor < 0) throw new Error('invalid factor');
    numerator *= BigInt(factor);
    denominator *= 10000n;
  }
  // Round half up to the nearest paise.
  const result = (numerator * 2n + denominator) / (denominator * 2n);
  const numeric = Number(result);
  if (!Number.isSafeInteger(numeric)) throw new Error('money overflow');
  return numeric;
}

export function clampPaise(value: number, min: number, max: number): number {
  if (min > max) throw new Error('invalid price clamp');
  return Math.min(Math.max(value, min), max);
}

/** Rounds down to whole rupees for clean, explainable marketplace prices. */
export function roundToRupee(paise: number): number {
  return Math.max(100, Math.floor(paise / 100) * 100);
}

export function sumPaise(values: number[]): number {
  return values.reduce((total, value) => {
    assertIntegerPaise(value);
    return total + value;
  }, 0);
}

export function minPaise(...values: number[]): number {
  return Math.min(...values);
}

/** A display helper for logs; never use for computation. */
export function paiseToRupees(paise: number): number {
  return paise / 100;
}
