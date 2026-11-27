import { z } from 'zod';
import { uuid } from './validation';

export const adminCouponQuerySchema = z.object({
  status: z
    .enum([
      'SUBMITTED',
      'UNDER_REVIEW',
      'APPROVED',
      'REJECTED',
      'PUBLISHED',
      'SUSPENDED',
      'RESERVED',
      'SOLD',
      'DELIVERED',
      'COMPLETED',
      'DISPUTED',
      'REFUNDED',
    ])
    .optional(),
  risk: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  q: z.string().trim().max(120).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const adminUserQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'CLOSED']).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const suspendUserSchema = z.object({
  suspended: z.boolean(),
  reason: z.string().trim().min(10).max(1000),
});
export type SuspendUserInput = z.infer<typeof suspendUserSchema>;

export const reviewSellerSchema = z
  .object({
    decision: z.enum(['VERIFIED', 'REJECTED', 'SUSPENDED']),
    reason: z.string().trim().max(1000).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.decision !== 'VERIFIED' && (!value.reason || value.reason.length < 10)) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: 'Provide a reason for this decision',
      });
    }
  });
export type ReviewSellerInput = z.infer<typeof reviewSellerSchema>;

export const feeConfigSchema = z.object({
  name: z.string().trim().min(3).max(80),
  sellerCommissionBps: z.number().int().min(0).max(3000),
  buyerServiceFeeBps: z.number().int().min(0).max(3000),
  taxBps: z.number().int().min(0).max(2800),
  notes: z.string().trim().max(500).optional(),
});
export type FeeConfigInput = z.infer<typeof feeConfigSchema>;

export const pricingConfigSchema = z.object({
  name: z.string().trim().min(3).max(80),
  minPricePercentBps: z.number().int().min(100).max(5000),
  maxPricePercentBps: z.number().int().min(3000).max(10000),
  newListingDemandFactorBps: z.number().int().min(5000).max(15000),
  demandStepBps: z.number().int().min(0).max(1000),
  minDemandFactorBps: z.number().int().min(5000).max(20000),
  maxDemandFactorBps: z.number().int().min(5000).max(30000),
  expiryTiers: z
    .array(
      z.object({
        maxDays: z.number().int().min(0).max(3650),
        factorBps: z.number().int().min(3000).max(12000),
      }),
    )
    .min(1)
    .max(12),
  restrictionFactorBps: z.array(z.number().int().min(3000).max(12000)).min(1).max(10),
  notes: z.string().trim().max(500).optional(),
});
export type PricingConfigInput = z.infer<typeof pricingConfigSchema>;

export const featureFlagSchema = z.object({
  key: z
    .string()
    .trim()
    .regex(/^[a-z0-9_.-]{3,60}$/, 'Use lowercase letters, numbers, dots, dashes'),
  description: z.string().trim().min(3).max(200),
  enabled: z.boolean(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

export const processSettlementSchema = z.object({
  settlementId: uuid,
});
export type ProcessSettlementInput = z.infer<typeof processSettlementSchema>;

export const adminLedgerQuerySchema = z.object({
  referenceType: z.string().trim().max(60).optional(),
  referenceId: z.string().trim().max(80).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
