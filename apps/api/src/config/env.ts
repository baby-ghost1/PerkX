import { z } from 'zod';

const csvOrigins = z
  .string()
  .default('http://localhost:3000')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    APP_URL: z.string().url().default('http://localhost:3000'),
    API_URL: z.string().url().default('http://localhost:4000'),
    CORS_ORIGINS: csvOrigins,
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    REDIS_URL: z.string().url().optional().or(z.literal('')).transform((v) => v || undefined),
    COUPON_ENCRYPTION_KEY: z
      .string()
      .min(1, 'COUPON_ENCRYPTION_KEY is required')
      .refine(
        (value) => {
          try {
            return Buffer.from(value, 'base64').length === 32;
          } catch {
            return false;
          }
        },
        { message: 'COUPON_ENCRYPTION_KEY must be a base64-encoded 32-byte key' },
      ),
    COUPON_CODE_PEPPER: z.string().min(16, 'COUPON_CODE_PEPPER must be at least 16 characters'),
    SESSION_COOKIE_SECRET: z
      .string()
      .min(16, 'SESSION_COOKIE_SECRET must be at least 16 characters'),
    SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    PAYMENT_PROVIDER: z.enum(['sandbox']).default('sandbox'),
    PAYMENT_WEBHOOK_SECRET: z.string().min(16),
    UPLOAD_DIR: z.string().default('./var/uploads'),
    MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).max(20 * 1024 * 1024).default(5 * 1024 * 1024),
    BUYER_PROTECTION_DAYS: z.coerce.number().int().min(0).max(30).default(3),
    SETTLEMENT_HOLD_DAYS: z.coerce.number().int().min(0).max(60).default(7),
    RESERVATION_TTL_MINUTES: z.coerce.number().int().min(2).max(120).default(15),
    DISPUTE_WINDOW_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    SENTRY_DSN: z.string().url().optional().or(z.literal('')).transform((v) => v || undefined),
    S3_ENDPOINT: z.string().url().optional().or(z.literal('')).transform((v) => v || undefined),
    S3_REGION: z.string().optional(),
    S3_BUCKET: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    SMTP_URL: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      if (env.PAYMENT_PROVIDER === 'sandbox') {
        ctx.addIssue({
          code: 'custom',
          path: ['PAYMENT_PROVIDER'],
          message:
            'The sandbox payment provider is disabled in production. A provider-approved live adapter must be implemented and configured first.',
        });
      }
      for (const key of ['COUPON_ENCRYPTION_KEY', 'COUPON_CODE_PEPPER', 'SESSION_COOKIE_SECRET', 'PAYMENT_WEBHOOK_SECRET'] as const) {
        if (env[key].includes('REPLACE') || env[key].includes('change_me')) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} still contains a placeholder value`,
          });
        }
      }
    }
    if (env.S3_BUCKET && !env.S3_ACCESS_KEY_ID) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_ACCESS_KEY_ID'],
        message: 'S3 storage is partially configured',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
}
