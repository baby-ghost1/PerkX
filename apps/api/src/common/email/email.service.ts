import { Injectable, Logger } from '@nestjs/common';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { AppConfig } from '../../config/app-config.service';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Email transport boundary.
 *
 * This build ships a development file transport so verification/reset links can
 * be inspected locally. A production deployment must provide an approved SMTP
 * or transactional-email adapter before enabling sign-up. The interface is
 * intentionally small so that can be swapped without touching auth logic.
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(private readonly config: AppConfig) {}

  async send(message: EmailMessage): Promise<void> {
    if (this.config.isProduction) {
      // Fail closed rather than silently dropping verification mail.
      throw new Error(
        'No production email transport configured. Set up an approved transactional email adapter before go-live.',
      );
    }

    const dir = join(this.config.uploadDir, '..', 'dev-mailbox');
    await mkdir(dir, { recursive: true });
    const fileName = `${Date.now()}-${randomBytes(4).toString('hex')}.json`;
    await writeFile(
      join(dir, fileName),
      JSON.stringify({ ...message, sentAt: new Date().toISOString() }, null, 2),
      { encoding: 'utf8', mode: 0o600 },
    );
    this.logger.log(
      JSON.stringify({ level: 'info', msg: 'Development email written', to: message.to, subject: message.subject, fileName }),
    );
  }
}
