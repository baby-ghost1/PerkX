import type { Prisma } from '@prisma/client';
import type { CouponDetailDto, CouponSummaryDto, FeeBreakdownDto } from '@perkx/contracts';
import { sellerSummary } from '../sellers/seller.mapper';

export const couponSummaryInclude = {
  brand: true,
  category: true,
  listing: true,
  seller: { include: { sellerProfile: true } },
} satisfies Prisma.CouponInclude;

export type CouponSummaryRow = Prisma.CouponGetPayload<{ include: typeof couponSummaryInclude }>;

export const couponDetailInclude = {
  ...couponSummaryInclude,
  priceHistory: { orderBy: { createdAt: 'desc' }, take: 20 },
} satisfies Prisma.CouponInclude;

export type CouponDetailRow = Prisma.CouponGetPayload<{ include: typeof couponDetailInclude }>;

export function discountLabel(coupon: {
  type: string;
  faceValuePaise: number;
  maxDiscountPaise: number | null;
  discountPercentBps: number | null;
}): string {
  const inr = (paise: number) =>
    new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(
      paise / 100,
    );
  switch (coupon.type) {
    case 'PERCENT_DISCOUNT':
      return coupon.discountPercentBps
        ? `${(coupon.discountPercentBps / 100).toFixed(coupon.discountPercentBps % 100 === 0 ? 0 : 1)}% off${
            coupon.maxDiscountPaise ? ` up to ${inr(coupon.maxDiscountPaise)}` : ''
          }`
        : 'Percentage discount';
    case 'FLAT_DISCOUNT':
      return `${inr(coupon.faceValuePaise)} off`;
    case 'CASHBACK':
      return `${inr(coupon.faceValuePaise)} cashback`;
    case 'FREEBIE':
      return 'Freebie offer';
    case 'GIFT_VOUCHER':
      return `${inr(coupon.faceValuePaise)} gift voucher`;
    default:
      return `${inr(coupon.faceValuePaise)} value`;
  }
}

export function mapCouponSummary(coupon: CouponSummaryRow): CouponSummaryDto {
  return {
    id: coupon.id,
    title: coupon.title,
    slug: coupon.slug,
    brand: {
      id: coupon.brand.id,
      name: coupon.brand.name,
      slug: coupon.brand.slug,
      logoUrl: coupon.brand.logoUrl,
    },
    category: {
      id: coupon.category.id,
      name: coupon.category.name,
      slug: coupon.category.slug,
    },
    type: coupon.type,
    eligibilityType: coupon.eligibilityType,
    faceValuePaise: coupon.faceValuePaise,
    maxDiscountPaise: coupon.maxDiscountPaise,
    minPurchasePaise: coupon.minPurchasePaise,
    listingPricePaise: coupon.listing?.askingPricePaise ?? 0,
    realizableBenefitPaise: coupon.realizableBenefitPaise,
    potentialSavingsPaise: coupon.potentialSavingsPaise,
    discountLabel: discountLabel(coupon),
    expiryAt: coupon.expiryAt.toISOString(),
    publishedAt: (coupon.publishedAt ?? coupon.createdAt).toISOString(),
    seller: sellerSummary(coupon.seller),
    salesCount: coupon.salesCount,
    viewsCount: coupon.viewsCount,
  };
}

export function mapCouponDetail(
  coupon: CouponDetailRow,
  buyerQuote: FeeBreakdownDto,
  viewerId: string | null,
): CouponDetailDto {
  const isOwner = viewerId === coupon.sellerId;
  const listingActive = coupon.listing?.status === 'ACTIVE';
  return {
    ...mapCouponSummary(coupon),
    description: coupon.description,
    restrictions: coupon.restrictions,
    eligibilityDetails: coupon.eligibilityDetails,
    discountPercentBps: coupon.discountPercentBps,
    status: coupon.status,
    priceHistory: [...coupon.priceHistory]
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((point) => ({ pricePaise: point.pricePaise, changedAt: point.createdAt.toISOString() })),
    buyerQuote,
    isOwner,
    isPurchasable:
      coupon.status === 'PUBLISHED' &&
      listingActive &&
      coupon.expiryAt.getTime() > Date.now() &&
      !isOwner &&
      coupon.seller.sellerProfile?.kycStatus === 'VERIFIED',
  };
}
