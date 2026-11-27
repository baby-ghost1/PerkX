import { z } from 'zod';
import {
  COUPON_TYPES,
  ELIGIBILITY_TYPES,
  MARKETPLACE_SORTS,
  VERIFICATION_DECISIONS,
} from './enums';
import { isoFutureDate, paise, uuid } from './validation';

const title = z.string().trim().min(8, 'Give the offer a descriptive title').max(120);
const description = z
  .string()
  .trim()
  .min(20, 'Describe the offer, how it was obtained and any caveats')
  .max(2000);
const restrictions = z.string().trim().max(1000).optional();
const eligibilityDetails = z.string().trim().max(500).optional();

export const createCouponSchema = z
  .object({
    brandId: uuid,
    categoryId: uuid,
    title,
    description,
    type: z.enum(COUPON_TYPES),
    faceValuePaise: paise,
    maxDiscountPaise: paise.optional(),
    minPurchasePaise: paise.optional(),
    discountPercentBps: z.number().int().min(100).max(10000).optional(),
    expiryAt: isoFutureDate,
    eligibilityType: z.enum(ELIGIBILITY_TYPES),
    eligibilityDetails,
    restrictions,
    code: z.string().trim().min(4, 'Coupon code is too short').max(256),
    askingPricePaise: paise,
    minAcceptablePayoutPaise: paise.optional(),
    transferabilityAttested: z.literal(true, {
      message: 'You must confirm the coupon may lawfully be transferred',
    }),
    termsAccepted: z.literal(true, { message: 'You must accept the listing terms' }),
  })
  .superRefine((value, ctx) => {
    if (value.minAcceptablePayoutPaise && value.minAcceptablePayoutPaise > value.askingPricePaise) {
      ctx.addIssue({
        code: 'custom',
        path: ['minAcceptablePayoutPaise'],
        message: 'Minimum payout cannot exceed the asking price',
      });
    }
    if (value.maxDiscountPaise && value.maxDiscountPaise > value.faceValuePaise) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxDiscountPaise'],
        message: 'Maximum discount cannot exceed the face value',
      });
    }
    if (value.minPurchasePaise && value.minPurchasePaise < 1) {
      ctx.addIssue({ code: 'custom', path: ['minPurchasePaise'], message: 'Invalid minimum purchase' });
    }
    if (value.type === 'PERCENT_DISCOUNT' && !value.discountPercentBps) {
      ctx.addIssue({
        code: 'custom',
        path: ['discountPercentBps'],
        message: 'Percentage offers require a discount percentage',
      });
    }
  });
export type CreateCouponInput = z.infer<typeof createCouponSchema>;

export const updateCouponSchema = z.object({
  title: title.optional(),
  description: description.optional(),
  categoryId: uuid.optional(),
  faceValuePaise: paise.optional(),
  maxDiscountPaise: paise.optional(),
  minPurchasePaise: paise.optional(),
  discountPercentBps: z.number().int().min(100).max(10000).optional(),
  expiryAt: isoFutureDate.optional(),
  eligibilityType: z.enum(ELIGIBILITY_TYPES).optional(),
  eligibilityDetails,
  restrictions,
  askingPricePaise: paise.optional(),
  minAcceptablePayoutPaise: paise.optional(),
  code: z.string().trim().min(4).max(256).optional(),
});
export type UpdateCouponInput = z.infer<typeof updateCouponSchema>;

export const submitCouponSchema = z.object({
  attestation: z.literal(true, {
    message: 'You must attest that the coupon is unused and transferable',
  }),
});

export const reviewCouponSchema = z
  .object({
    decision: z.enum(VERIFICATION_DECISIONS),
    reason: z.string().trim().max(1000).optional(),
    sellerMessage: z.string().trim().max(1000).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.decision !== 'APPROVED' && (!value.reason || value.reason.length < 10)) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: 'Give a clear internal reason (at least 10 characters)',
      });
    }
  });
export type ReviewCouponInput = z.infer<typeof reviewCouponSchema>;

export const couponListQuerySchema = z.object({
  status: z
    .enum([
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
    ])
    .optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const marketplaceQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  category: z.string().trim().max(80).optional(),
  brand: z.string().trim().max(80).optional(),
  minPricePaise: z.coerce.number().int().min(0).max(100_000_000).optional(),
  maxPricePaise: z.coerce.number().int().min(0).max(100_000_000).optional(),
  minSavingsPaise: z.coerce.number().int().min(0).max(100_000_000).optional(),
  expiryWithinDays: z.coerce.number().int().min(1).max(365).optional(),
  eligibility: z.enum(ELIGIBILITY_TYPES).optional(),
  sort: z.enum(MARKETPLACE_SORTS).default('newest'),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(48).default(24),
});
export type MarketplaceQuery = z.infer<typeof marketplaceQuerySchema>;

export const priceSuggestionQuerySchema = z.object({
  brandId: uuid,
  categoryId: uuid,
  faceValuePaise: paise,
  maxDiscountPaise: paise.optional(),
  expiryAt: isoFutureDate,
  restrictionsCount: z.coerce.number().int().min(0).max(20).default(0),
  eligibilityType: z.enum(ELIGIBILITY_TYPES),
});
export type PriceSuggestionQuery = z.infer<typeof priceSuggestionQuerySchema>;

export const checkoutQuoteSchema = z.object({ couponId: uuid });
export type CheckoutQuoteInput = z.infer<typeof checkoutQuoteSchema>;

export const proofKindSchema = z.enum(['SCREENSHOT', 'PDF', 'EMAIL', 'OTHER']);
