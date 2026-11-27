import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.service';

/**
 * Authenticated encryption for coupon codes (AES-256-GCM).
 *
 * Ciphertext format: v1:<iv b64>:<tag b64>:<ciphertext b64>
 * The key is supplied through the environment today; production deployments
 * should source it from a managed KMS and re-wrap on rotation.
 */
@Injectable()
export class CryptoService {
  private readonly key: Buffer;
  private readonly pepper: string;
  private readonly keyId = 'k1';

  constructor(config: AppConfig) {
    this.key = config.couponEncryptionKey;
    this.pepper = config.couponCodePepper;
  }

  encryptCouponCode(plaintext: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [
      'v1',
      this.keyId,
      iv.toString('base64'),
      tag.toString('base64'),
      ciphertext.toString('base64'),
    ].join(':');
  }

  decryptCouponCode(payload: string): string {
    const parts = payload.split(':');
    if (parts.length !== 5) throw new Error('Unsupported coupon ciphertext');
    const [version, , ivB64, tagB64, ciphertextB64] = parts;
    if (version !== 'v1' || !ivB64 || !tagB64 || !ciphertextB64) {
      throw new Error('Unsupported coupon ciphertext');
    }
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(ciphertextB64, 'base64')),
      decipher.final(),
    ]);
    return plaintext.toString('utf8');
  }

  /** Stable normalized hash used for cross-listing duplicate detection. */
  couponCodeHash(code: string): string {
    const normalized = code.replace(/\s+/g, '').toUpperCase();
    return createHmac('sha256', this.pepper).update(normalized).digest('hex');
  }

  /** Opaque session token hash. Tokens are 256-bit random values. */
  tokenHash(token: string): string {
    return createHmac('sha256', this.pepper).update(`session:${token}`).digest('hex');
  }

  /** Purpose-bound token hash prevents a token from one flow being reused in another. */
  hashToken(purpose: string, token: string): string {
    return createHmac('sha256', this.pepper).update(`${purpose}:${token}`).digest('hex');
  }

  sha256Buffer(buffer: Buffer): string {
    return createHmac('sha256', this.pepper).update(buffer).digest('hex');
  }

  /** Hash network identifiers so operational logs never retain raw IPs. */
  ipHash(ip: string | undefined): string | null {
    if (!ip) return null;
    return createHmac('sha256', this.pepper).update(`ip:${ip}`).digest('hex').slice(0, 24);
  }

  randomToken(bytes = 32): string {
    return randomBytes(bytes).toString('base64url');
  }

  constantTimeEqual(a: string, b: string): boolean {
    const first = Buffer.from(a);
    const second = Buffer.from(b);
    if (first.length !== second.length) return false;
    return timingSafeEqual(first, second);
  }

  hmacHex(payload: string | Buffer, secret: string): string {
    return createHmac('sha256', secret).update(payload).digest('hex');
  }

  /** TOTP secrets are as sensitive as passwords; encrypt before persistence. */
  encryptSecret(plaintext: string): string {
    return this.encryptCouponCode(plaintext);
  }

  decryptSecret(payload: string): string {
    return this.decryptCouponCode(payload);
  }
}
