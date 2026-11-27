import { z } from 'zod';
import { indianPhoneSchema } from './validation';

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  phone: indianPhoneSchema.optional(),
  city: z.string().trim().min(2).max(80).optional(),
  state: z.string().trim().min(2).max(80).optional(),
  pincode: z
    .string()
    .trim()
    .regex(/^[1-9]\d{5}$/, 'Enter a valid 6-digit PIN code')
    .optional(),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const sellerApplicationSchema = z.object({
  legalName: z.string().trim().min(2).max(120),
  businessName: z.string().trim().max(120).optional(),
  panNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{5}\d{4}[A-Z]$/, 'Enter a valid PAN'),
  addressLine1: z.string().trim().min(5).max(200),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  pincode: z
    .string()
    .trim()
    .regex(/^[1-9]\d{5}$/, 'Enter a valid 6-digit PIN code'),
  dateOfBirth: z.string().refine((value) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return false;
    const age = (Date.now() - date.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
    return age >= 18 && age < 120;
  }, 'You must be at least 18 years old'),
  acceptSellerTerms: z.literal(true, {
    message: 'You must accept the seller terms and transferability policy',
  }),
});
export type SellerApplicationInput = z.infer<typeof sellerApplicationSchema>;

export const sellerProfileUpdateSchema = z.object({
  displayName: z.string().trim().min(2).max(60).optional(),
  bio: z.string().trim().max(400).optional(),
});

export const followUpstreamSchema = z.object({
  reference: z.string().trim().min(3).max(120),
});
