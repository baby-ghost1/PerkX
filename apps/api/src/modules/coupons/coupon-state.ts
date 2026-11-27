import type { CouponStatus } from '@perkx/contracts';
import { DomainError } from '../../common/errors/domain-error';

/**
 * Coupon lifecycle. Approvals and publication are separate transitions and
 * neither can be reached from DRAFT directly.
 */
const TRANSITIONS: Record<CouponStatus, CouponStatus[]> = {
  DRAFT: ['SUBMITTED', 'WITHDRAWN'],
  SUBMITTED: ['UNDER_REVIEW', 'REJECTED', 'WITHDRAWN'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED', 'WITHDRAWN', 'SUSPENDED'],
  APPROVED: ['PUBLISHED', 'WITHDRAWN', 'SUSPENDED'],
  REJECTED: ['SUBMITTED', 'WITHDRAWN'],
  PUBLISHED: ['RESERVED', 'EXPIRED', 'WITHDRAWN', 'SUSPENDED'],
  RESERVED: ['PUBLISHED', 'SOLD', 'EXPIRED', 'SUSPENDED'],
  SOLD: ['DELIVERED', 'DISPUTED', 'REFUNDED'],
  DELIVERED: ['COMPLETED', 'DISPUTED', 'REFUNDED'],
  COMPLETED: ['DISPUTED', 'REFUNDED'],
  DISPUTED: ['COMPLETED', 'REFUNDED'],
  REFUNDED: [],
  EXPIRED: [],
  WITHDRAWN: [],
  SUSPENDED: ['PUBLISHED', 'REJECTED', 'WITHDRAWN'],
};

export function canTransitionCoupon(from: CouponStatus, to: CouponStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertCouponTransition(from: CouponStatus, to: CouponStatus): void {
  if (!canTransitionCoupon(from, to)) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      `A coupon cannot move from ${from} to ${to}`,
      409,
    );
  }
}

export function couponTransitions(from: CouponStatus): CouponStatus[] {
  return [...TRANSITIONS[from]];
}

export function realizableBenefitPaise(faceValuePaise: number, maxDiscountPaise: number | null | undefined): number {
  if (!Number.isSafeInteger(faceValuePaise) || faceValuePaise <= 0) {
    throw new Error('Face value must be positive integer paise');
  }
  if (maxDiscountPaise && maxDiscountPaise > 0) {
    return Math.min(faceValuePaise, maxDiscountPaise);
  }
  return faceValuePaise;
}

export function computeSavings(benefitPaise: number, askingPricePaise: number): number {
  return benefitPaise - askingPricePaise;
}
