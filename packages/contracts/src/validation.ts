import { z } from 'zod';

/** ISO-8601 instant with a timezone marker, normalised to UTC by the API. */
export const isoDateString = z
  .string()
  .trim()
  .refine((value) => !Number.isNaN(Date.parse(value)), { message: 'Must be a valid ISO date' });

export const uuid = z.string().uuid('Must be a valid identifier');

export const emailSchema = z
  .string()
  .trim()
  .max(254, 'Email is too long')
  .email('Enter a valid email address')
  .transform((value) => value.toLowerCase());

/**
 * Indian mobile number. Accepts spaces, dashes, 0/+91 prefixes and stores a
 * canonical +91XXXXXXXXXX value.
 */
export const indianPhoneSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/[\s()-]/g, ''))
  .transform((value) => {
    if (value.startsWith('0')) return `+91${value.slice(1)}`;
    if (value.startsWith('91') && value.length === 12) return `+${value}`;
    if (value.startsWith('+91')) return value;
    return `+91${value}`;
  })
  .refine((value) => /^\+91[6-9]\d{9}$/.test(value), {
    message: 'Enter a valid Indian mobile number',
  });

export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128, 'Password is too long')
  .regex(/[A-Za-z]/, 'Include at least one letter')
  .regex(/\d/, 'Include at least one number');

export const paginationSchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const paise = z
  .number()
  .int('Amount must be in whole paise')
  .min(100, 'Minimum amount is ₹1')
  .max(100_000_000, 'Amount exceeds the configured maximum');

export const optionalPaise = paise.optional();

export const isoFutureDate = isoDateString.refine(
  (value) => Date.parse(value) > Date.now(),
  'Date must be in the future',
);

export const apiErrorSchema = z.object({
  statusCode: z.number(),
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
  requestId: z.string().optional(),
});

export type ApiErrorBody = z.infer<typeof apiErrorSchema>;

export interface PageMeta {
  nextCursor: string | null;
  hasMore: boolean;
  total?: number;
}

export interface ApiData<T> {
  data: T;
}

export interface ApiList<T> {
  data: T[];
  meta: PageMeta;
}
