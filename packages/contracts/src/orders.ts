import { z } from 'zod';
import { uuid } from './validation';

export const createOrderSchema = z.object({
  couponId: uuid,
  quoteId: uuid.optional(),
});
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const orderListQuerySchema = z.object({
  status: z
    .enum([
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
    ])
    .optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const createReviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional(),
});
export type CreateReviewInput = z.infer<typeof createReviewSchema>;

export const createDisputeSchema = z.object({
  reason: z.enum([
    'CODE_INVALID',
    'CODE_ALREADY_USED',
    'TERMS_NOT_AS_DESCRIBED',
    'EXPIRED',
    'OTHER',
  ]),
  description: z
    .string()
    .trim()
    .min(20, 'Explain what went wrong so the team can investigate')
    .max(2000),
});
export type CreateDisputeInput = z.infer<typeof createDisputeSchema>;

export const resolveDisputeSchema = z
  .object({
    outcome: z.enum(['REFUND_BUYER', 'REJECT_BUYER']),
    note: z.string().trim().min(10, 'Add a resolution note').max(2000),
    refundAmountPaise: z.number().int().min(100).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.refundAmountPaise && value.outcome !== 'REFUND_BUYER') {
      ctx.addIssue({
        code: 'custom',
        path: ['refundAmountPaise'],
        message: 'A refund amount is only valid when refunding the buyer',
      });
    }
  });
export type ResolveDisputeInput = z.infer<typeof resolveDisputeSchema>;
