import type {
  CouponStatus,
  CouponType,
  DisputeStatus,
  EligibilityType,
  NotificationType,
  OrderStatus,
  PaymentStatus,
  RefundStatus,
  RiskLevel,
  SellerKycStatus,
  SettlementStatus,
  UserRole,
  UserStatus,
} from './enums';
import type { PageMeta } from './validation';

export interface UserDto {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  roles: UserRole[];
  status: UserStatus;
  emailVerified: boolean;
  mfaEnabled: boolean;
  createdAt: string;
}

export interface AuthSessionDto {
  user: UserDto;
  csrfToken: string;
  sessionExpiresAt: string;
  mfaRequired: boolean;
}

export interface SessionDto {
  id: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  userAgent: string | null;
  ipLabel: string | null;
  current: boolean;
}

export interface BrandDto {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  description: string | null;
}

export interface CategoryDto {
  id: string;
  name: string;
  slug: string;
  description: string | null;
}

export interface SellerSummaryDto {
  displayName: string;
  verified: boolean;
  ratingAverage: number | null;
  completedSales: number;
  memberSince: string;
}

export interface CouponSummaryDto {
  id: string;
  title: string;
  slug: string;
  brand: Pick<BrandDto, 'id' | 'name' | 'slug' | 'logoUrl'>;
  category: Pick<CategoryDto, 'id' | 'name' | 'slug'>;
  type: CouponType;
  eligibilityType: EligibilityType;
  faceValuePaise: number;
  maxDiscountPaise: number | null;
  minPurchasePaise: number | null;
  listingPricePaise: number;
  realizableBenefitPaise: number;
  potentialSavingsPaise: number;
  discountLabel: string;
  expiryAt: string;
  publishedAt: string;
  seller: SellerSummaryDto | null;
  salesCount: number;
  viewsCount: number;
}

export interface CouponDetailDto extends CouponSummaryDto {
  description: string;
  restrictions: string | null;
  eligibilityDetails: string | null;
  discountPercentBps: number | null;
  status: CouponStatus;
  priceHistory: Array<{ pricePaise: number; changedAt: string }>;
  /** Buyer-facing fee quote for the current price. */
  buyerQuote: FeeBreakdownDto;
  isOwner: boolean;
  isPurchasable: boolean;
}

export interface FeeBreakdownDto {
  listingPricePaise: number;
  sellerCommissionPaise: number;
  taxOnCommissionPaise: number;
  sellerNetPaise: number;
  buyerServiceFeePaise: number;
  taxOnBuyerFeePaise: number;
  buyerTotalPaise: number;
  platformGrossRevenuePaise: number;
  taxTotalPaise: number;
  configId: string;
  configVersion: number;
  calculatedAt: string;
}

export interface PricingFactorsDto {
  categoryFactorBps: number;
  demandFactorBps: number;
  expiryFactorBps: number;
  restrictionFactorBps: number;
}

export interface PriceSuggestionDto {
  quoteId: string;
  realizableBenefitPaise: number;
  suggestedPricePaise: number;
  minAllowedPricePaise: number;
  maxAllowedPricePaise: number;
  factors: PricingFactorsDto;
  modelVersion: string;
  expiresAt: string;
  comparableListings: number;
  reasons: string[];
}

export interface PaymentIntentDto {
  id: string;
  provider: 'SANDBOX' | 'RAZORPAY';
  providerOrderId: string;
  amountPaise: number;
  status: PaymentStatus;
  sandbox: boolean;
  expiresAt: string;
}

export interface CreateOrderResultDto {
  order: OrderDto;
  paymentIntent: PaymentIntentDto;
}

export interface OrderCouponSnapshotDto {
  couponId: string;
  title: string;
  brandName: string;
  brandSlug: string;
  expiryAt: string;
  faceValuePaise: number;
  codeAvailable: boolean;
}

export interface OrderDto {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  buyerId: string;
  sellerId: string;
  coupon: OrderCouponSnapshotDto;
  amounts: FeeBreakdownDto;
  paymentStatus: PaymentStatus | null;
  paymentProvider: 'SANDBOX' | 'RAZORPAY' | null;
  createdAt: string;
  reservationExpiresAt: string | null;
  paidAt: string | null;
  deliveredAt: string | null;
  completedAt: string | null;
  settlementEligibleAt: string | null;
  canComplete: boolean;
  canDispute: boolean;
  canReview: boolean;
  disputeId: string | null;
  reviewId: string | null;
}

export interface RevealedCouponDto {
  orderId: string;
  code: string;
  revealedAt: string;
  instructions: string;
}

export interface OrderDetailDto extends OrderDto {
  seller: SellerSummaryDto | null;
  deliveryNote: string | null;
  timeline: Array<{ at: string; label: string }>;
}

export interface DisputeDto {
  id: string;
  orderId: string;
  orderNumber: string;
  raisedById: string;
  reason: string;
  description: string;
  status: DisputeStatus;
  resolutionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface RefundDto {
  id: string;
  orderId: string;
  amountPaise: number;
  status: RefundStatus;
  reason: string;
  createdAt: string;
  processedAt: string | null;
}

export interface NotificationDto {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export interface ReviewDto {
  id: string;
  orderId: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  authorName: string;
}

export interface SellerProfileDto {
  id: string;
  userId: string;
  displayName: string;
  bio: string | null;
  kycStatus: SellerKycStatus;
  rejectionReason: string | null;
  verifiedAt: string | null;
  ratingAverage: number | null;
  completedSales: number;
  createdAt: string;
}

export interface SellerDashboardDto {
  profile: SellerProfileDto | null;
  stats: {
    draftListings: number;
    pendingReview: number;
    publishedListings: number;
    reservedListings: number;
    lifetimeSalesCount: number;
    lifetimeGrossSalesPaise: number;
    /** Funds held until buyer protection window ends. Not withdrawable. */
    pendingPayoutPaise: number;
    /** Funds eligible for admin-processed payout. */
    eligiblePayoutPaise: number;
    paidOutPaise: number;
  };
  recentOrders: OrderDto[];
}

export interface PriceHistoryPointDto {
  pricePaise: number;
  changedAt: string;
  actor: 'SELLER' | 'SYSTEM';
}

export interface PolicyDto {
  id: string;
  name: string;
  type: 'BRAND_BLOCK' | 'TYPE_BLOCK' | 'KEYWORD_BLOCK';
  value: string;
  active: boolean;
}

export interface VerificationCheckDto {
  key: string;
  label: string;
  passed: boolean;
  severity: 'INFO' | 'WARNING' | 'BLOCKER';
  detail?: string;
}

export interface AdminCouponDto {
  id: string;
  title: string;
  status: CouponStatus;
  type: CouponType;
  brandName: string;
  categoryName: string;
  sellerName: string;
  sellerEmail: string;
  faceValuePaise: number;
  askingPricePaise: number;
  riskScore: number;
  riskLevel: RiskLevel;
  riskReasons: string[];
  submittedAt: string | null;
  expiryAt: string;
  proofCount: number;
  checks: VerificationCheckDto[];
  codeMasked: string;
}

export interface AdminUserDto {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  status: UserStatus;
  roles: UserRole[];
  emailVerified: boolean;
  completedOrders: number;
  sellerKycStatus: SellerKycStatus | null;
  createdAt: string;
}

export interface AdminMetricsDto {
  users: { total: number; newThisWeek: number; suspended: number };
  sellers: { verified: number; pendingKyc: number };
  coupons: { published: number; awaitingReview: number; blocked: number };
  orders: {
    total: number;
    paid: number;
    completed: number;
    disputed: number;
  };
  finance: {
    gmvPaise: number;
    platformGrossRevenuePaise: number;
    taxCollectedPaise: number;
    sellerPayablePaise: number;
    eligiblePayoutsPaise: number;
    paidOutPaise: number;
    refundedPaise: number;
  };
  risk: { highRiskOpen: number };
  generatedAt: string;
}

export interface AdminSellerDto {
  sellerId: string;
  userId: string;
  displayName: string;
  legalName: string;
  email: string;
  phone: string | null;
  kycStatus: SellerKycStatus;
  panMasked: string | null;
  submittedAt: string;
  verifiedAt: string | null;
  rejectionReason: string | null;
  completedSales: number;
}

export interface SettlementDto {
  id: string;
  sellerId: string;
  sellerName: string;
  orderId: string;
  orderNumber: string;
  amountPaise: number;
  status: SettlementStatus;
  eligibleAt: string;
  processedAt: string | null;
  providerTransferId: string | null;
  failureReason: string | null;
}

export interface AuditLogDto {
  id: string;
  actorId: string | null;
  actorEmail: string | null;
  action: string;
  entityType: string;
  entityId: string;
  createdAt: string;
  ipLabel: string | null;
}

export interface LedgerAccountBalanceDto {
  code: string;
  name: string;
  type: 'ASSET' | 'LIABILITY' | 'INCOME' | 'EXPENSE' | 'EQUITY';
  balancePaise: number;
}

export interface LedgerTransactionDto {
  id: string;
  type: string;
  referenceType: string;
  referenceId: string;
  description: string;
  idempotencyKey: string;
  createdAt: string;
  entries: Array<{
    accountCode: string;
    accountName: string;
    debitPaise: number;
    creditPaise: number;
  }>;
  balances: boolean;
}

export interface AdminDisputeDto extends DisputeDto {
  buyerName: string;
  sellerName: string;
  amountPaise: number;
  orderStatus: OrderStatus;
}

export interface ReviewsPage {
  data: ReviewDto[];
  meta: PageMeta;
}

export interface AuditLogPage {
  data: AuditLogDto[];
  meta: PageMeta;
}

export interface LedgerTransactionPage {
  data: LedgerTransactionDto[];
  meta: PageMeta;
}

export interface ApiMessageDto {
  message: string;
}
