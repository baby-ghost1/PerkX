/**
 * Shared vocabulary for the marketplace.
 *
 * These string unions deliberately mirror the Prisma enums. They are the
 * contract between web and API and must never diverge silently: the API has a
 * compile-time check where Prisma values are assigned to these types.
 */

export const USER_ROLES = ['USER', 'SELLER', 'ADMIN', 'SUPER_ADMIN'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const USER_STATUSES = ['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'CLOSED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const SELLER_KYC_STATUSES = [
  'NOT_STARTED',
  'PENDING',
  'VERIFIED',
  'REJECTED',
  'SUSPENDED',
] as const;
export type SellerKycStatus = (typeof SELLER_KYC_STATUSES)[number];

export const COUPON_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'PUBLISHED',
  'RESERVED',
  'SOLD',
  'DELIVERED',
  'COMPLETED',
  'DISPUTED',
  'REFUNDED',
  'EXPIRED',
  'WITHDRAWN',
  'SUSPENDED',
] as const;
export type CouponStatus = (typeof COUPON_STATUSES)[number];

export const COUPON_TYPES = [
  'PERCENT_DISCOUNT',
  'FLAT_DISCOUNT',
  'CASHBACK',
  'FREEBIE',
  'GIFT_VOUCHER',
  'OTHER',
] as const;
export type CouponType = (typeof COUPON_TYPES)[number];

export const ELIGIBILITY_TYPES = [
  'ALL_CUSTOMERS',
  'NEW_CUSTOMERS',
  'SELECTED_CUSTOMERS',
  'BANK_OFFER',
  'OTHER',
] as const;
export type EligibilityType = (typeof ELIGIBILITY_TYPES)[number];

export const ORDER_STATUSES = [
  'CREATED',
  'RESERVED',
  'PAYMENT_PENDING',
  'PAYMENT_FAILED',
  'PAYMENT_CONFIRMED',
  'DELIVERY_PENDING',
  'DELIVERED',
  'DISPUTED',
  'COMPLETED',
  'REFUND_PENDING',
  'REFUNDED',
  'CANCELLED',
  'SETTLEMENT_ELIGIBLE',
  'SETTLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = [
  'CREATED',
  'PENDING',
  'CAPTURED',
  'FAILED',
  'REFUNDED',
  'PARTIALLY_REFUNDED',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const REFUND_STATUSES = [
  'REQUESTED',
  'APPROVED',
  'PROCESSING',
  'PROCESSED',
  'REJECTED',
  'FAILED',
] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export const DISPUTE_STATUSES = [
  'OPEN',
  'UNDER_REVIEW',
  'RESOLVED_BUYER',
  'RESOLVED_SELLER',
  'CLOSED',
] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

export const SETTLEMENT_STATUSES = [
  'NOT_ELIGIBLE',
  'ON_HOLD',
  'ELIGIBLE',
  'PROCESSING',
  'PAID',
  'FAILED',
] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

export const RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const VERIFICATION_DECISIONS = [
  'APPROVED',
  'REJECTED',
  'CHANGES_REQUESTED',
  'SUSPENDED',
] as const;
export type VerificationDecision = (typeof VERIFICATION_DECISIONS)[number];

export const MARKETPLACE_SORTS = [
  'newest',
  'price_asc',
  'price_desc',
  'savings_desc',
  'expiring_soon',
  'trending',
] as const;
export type MarketplaceSort = (typeof MARKETPLACE_SORTS)[number];

export const NOTIFICATION_TYPES = [
  'LISTING_APPROVED',
  'LISTING_REJECTED',
  'LISTING_NEEDS_CHANGES',
  'ORDER_PAID',
  'ORDER_DELIVERED',
  'ORDER_COMPLETED',
  'PAYMENT_FAILED',
  'DISPUTE_OPENED',
  'DISPUTE_RESOLVED',
  'REFUND_PROCESSED',
  'SETTLEMENT_ELIGIBLE',
  'SETTLEMENT_PAID',
  'SECURITY',
  'SYSTEM',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Ledger account codes. Kept here so the admin UI can group balances. */
export const LEDGER_ACCOUNTS = {
  ESCROW_CASH: 'ESCROW_CASH',
  SELLER_PAYABLE: 'SELLER_PAYABLE',
  PLATFORM_REVENUE: 'PLATFORM_REVENUE',
  TAX_PAYABLE: 'TAX_PAYABLE',
  REFUND_PAYABLE: 'REFUND_PAYABLE',
  PROVIDER_FEES: 'PROVIDER_FEES',
} as const;
