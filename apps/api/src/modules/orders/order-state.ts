import type { OrderStatus } from '@perkx/contracts';
import { DomainError } from '../../common/errors/domain-error';

/**
 * Order lifecycle. The database conditional update is always the source of
 * truth; this map only documents and pre-checks allowed movement.
 */
const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  CREATED: ['PAYMENT_PENDING', 'CANCELLED'],
  RESERVED: ['PAYMENT_PENDING', 'CANCELLED', 'PAYMENT_CONFIRMED'],
  PAYMENT_PENDING: ['PAYMENT_CONFIRMED', 'PAYMENT_FAILED', 'CANCELLED', 'REFUND_PENDING'],
  PAYMENT_FAILED: ['PAYMENT_PENDING', 'CANCELLED', 'REFUND_PENDING'],
  PAYMENT_CONFIRMED: ['DELIVERY_PENDING', 'DELIVERED', 'DISPUTED', 'REFUND_PENDING'],
  DELIVERY_PENDING: ['DELIVERED', 'DISPUTED', 'REFUND_PENDING'],
  DELIVERED: ['COMPLETED', 'DISPUTED', 'SETTLEMENT_ELIGIBLE', 'REFUND_PENDING'],
  DISPUTED: ['COMPLETED', 'REFUND_PENDING', 'SETTLEMENT_ELIGIBLE'],
  COMPLETED: ['SETTLEMENT_ELIGIBLE', 'DISPUTED', 'REFUND_PENDING'],
  SETTLEMENT_ELIGIBLE: ['SETTLED', 'DISPUTED', 'REFUND_PENDING'],
  SETTLED: ['DISPUTED'],
  REFUND_PENDING: ['REFUNDED'],
  REFUNDED: [],
  CANCELLED: [],
};

export function canTransitionOrder(from: OrderStatus, to: OrderStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertOrderTransition(from: OrderStatus, to: OrderStatus): void {
  if (!canTransitionOrder(from, to)) {
    throw new DomainError('INVALID_STATE_TRANSITION', `An order cannot move from ${from} to ${to}`, 409);
  }
}

/** Statuses in which the buyer may still receive the code. */
export const CODE_REVEAL_STATUSES: OrderStatus[] = ['DELIVERED', 'COMPLETED', 'DISPUTED'];

export const UNPAID_STATUSES: OrderStatus[] = ['CREATED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'];
