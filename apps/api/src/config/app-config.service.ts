import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from './env';

/** Typed access to validated configuration. */
@Injectable()
export class AppConfig {
  constructor(private readonly config: ConfigService<Env, true>) {}

  private get<K extends keyof Env>(key: K): Env[K] {
    return this.config.get(key, { infer: true });
  }

  get nodeEnv(): Env['NODE_ENV'] {
    return this.get('NODE_ENV');
  }

  get isProduction(): boolean {
    return this.get('NODE_ENV') === 'production';
  }

  get isTest(): boolean {
    return this.get('NODE_ENV') === 'test';
  }

  get port(): number {
    return this.get('PORT');
  }

  get appUrl(): string {
    return this.get('APP_URL');
  }

  get apiUrl(): string {
    return this.get('API_URL');
  }

  get corsOrigins(): string[] {
    return this.get('CORS_ORIGINS');
  }

  get databaseUrl(): string {
    return this.get('DATABASE_URL');
  }

  get redisUrl(): string | undefined {
    return this.get('REDIS_URL');
  }

  get couponEncryptionKey(): Buffer {
    return Buffer.from(this.get('COUPON_ENCRYPTION_KEY'), 'base64');
  }

  get couponCodePepper(): string {
    return this.get('COUPON_CODE_PEPPER');
  }

  get sessionCookieSecret(): string {
    return this.get('SESSION_COOKIE_SECRET');
  }

  get sessionTtlDays(): number {
    return this.get('SESSION_TTL_DAYS');
  }

  get paymentProvider(): Env['PAYMENT_PROVIDER'] {
    return this.get('PAYMENT_PROVIDER');
  }

  get paymentWebhookSecret(): string {
    return this.get('PAYMENT_WEBHOOK_SECRET');
  }

  get uploadDir(): string {
    return this.get('UPLOAD_DIR');
  }

  get maxUploadBytes(): number {
    return this.get('MAX_UPLOAD_BYTES');
  }

  get buyerProtectionDays(): number {
    return this.get('BUYER_PROTECTION_DAYS');
  }

  get settlementHoldDays(): number {
    return this.get('SETTLEMENT_HOLD_DAYS');
  }

  get reservationTtlMinutes(): number {
    return this.get('RESERVATION_TTL_MINUTES');
  }

  get disputeWindowDays(): number {
    return this.get('DISPUTE_WINDOW_DAYS');
  }

  get logLevel(): Env['LOG_LEVEL'] {
    return this.get('LOG_LEVEL');
  }

  get sentryDsn(): string | undefined {
    return this.get('SENTRY_DSN');
  }

  get storageConfig() {
    return {
      endpoint: this.get('S3_ENDPOINT'),
      region: this.get('S3_REGION'),
      bucket: this.get('S3_BUCKET'),
      accessKeyId: this.get('S3_ACCESS_KEY_ID'),
      secretAccessKey: this.get('S3_SECRET_ACCESS_KEY'),
    };
  }

  get smtpUrl(): string | undefined {
    return this.get('SMTP_URL');
  }

  get secureCookies(): boolean {
    return this.isProduction;
  }
}
