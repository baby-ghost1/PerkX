import { Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';

/** Argon2id with OWASP-aligned parameters for interactive authentication. */
@Injectable()
export class PasswordService {
  private readonly options = {
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
    outputLen: 32,
  };

  private dummyHash?: Promise<string>;

  hashPassword(password: string): Promise<string> {
    return hash(password, this.options);
  }

  verifyPassword(hashed: string, password: string): Promise<boolean> {
    return verify(hashed, password, this.options);
  }

  /** Equalises response timing for unknown accounts. */
  async verifyDummy(password: string): Promise<void> {
    this.dummyHash ??= this.hashPassword('not-a-real-password-for-timing-only');
    const hashed = await this.dummyHash;
    await this.verifyPassword(hashed, password);
  }
}
