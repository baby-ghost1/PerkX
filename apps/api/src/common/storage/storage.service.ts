import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { AppConfig } from '../../config/app-config.service';
import { DomainError } from '../errors/domain-error';
import { CryptoService } from '../security/crypto.service';

const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);
const MAX_FILENAME = 180;

interface StoredObject {
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

/**
 * Private file storage boundary. The local adapter writes outside the web root
 * and files are only served by an authorised controller. Production should use
 * the S3-compatible adapter plus an asynchronous malware scanner; the interface
 * and metadata persisted here are ready for that.
 */
@Injectable()
export class StorageService {
  constructor(
    private readonly config: AppConfig,
    private readonly crypto: CryptoService,
  ) {}

  async savePrivate(buffer: Buffer, originalName: string, declaredMime: string): Promise<StoredObject> {
    if (buffer.length === 0) throw new DomainError('UPLOAD_REJECTED', 'The file is empty', 422);
    if (buffer.length > this.config.maxUploadBytes) {
      throw new DomainError('UPLOAD_REJECTED', 'The file exceeds the upload limit', 413);
    }
    const mimeType = this.detectMime(buffer, declaredMime);
    if (!ALLOWED_MIME.has(mimeType)) {
      throw new DomainError('UPLOAD_REJECTED', 'Only PNG, JPEG, WebP and PDF proof files are accepted', 422);
    }

    const safeOriginal = originalName.replace(/[^\w.\- ]+/g, '_').slice(0, MAX_FILENAME) || 'proof';
    const storageKey = `proofs/${new Date().toISOString().slice(0, 10)}/${randomBytes(16).toString('hex')}-${safeOriginal}`;
    const absolute = this.absolutePath(storageKey);
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, buffer, { mode: 0o600 });

    return {
      storageKey,
      mimeType,
      sizeBytes: buffer.length,
      sha256: this.crypto.sha256Buffer(buffer),
    };
  }

  async readPrivate(storageKey: string): Promise<Buffer> {
    try {
      return await readFile(this.absolutePath(storageKey));
    } catch {
      throw DomainError.notFound('Proof file not found');
    }
  }

  async deletePrivate(storageKey: string): Promise<void> {
    try {
      await unlink(this.absolutePath(storageKey));
    } catch {
      // Deleting an absent object is idempotent.
    }
  }

  private absolutePath(storageKey: string): string {
    const root = resolve(this.config.uploadDir);
    const absolute = resolve(join(root, storageKey));
    if (!absolute.startsWith(`${root}\\`) && !absolute.startsWith(`${root}/`)) {
      throw new DomainError('UPLOAD_REJECTED', 'Invalid storage path', 422);
    }
    return absolute;
  }

  private detectMime(buffer: Buffer, declared: string): string {
    if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      return 'image/png';
    }
    if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
    if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
    if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
      return 'image/webp';
    }
    // Some email exports are text-based; only accept declarations for plain text
    // with an explicit proof kind elsewhere. Reject unknown binary content.
    if (declared === 'text/plain' && buffer.length < 2_000_000) return declared;
    return 'application/octet-stream';
  }
}
