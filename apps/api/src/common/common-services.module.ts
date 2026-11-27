import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit/audit.service';
import { EmailService } from './email/email.service';
import { NotificationsService } from './notifications/notifications.service';
import { OutboxService } from './outbox/outbox.service';
import { CryptoService } from './security/crypto.service';
import { StorageService } from './storage/storage.service';

/** Cross-cutting services shared by business modules. */
@Global()
@Module({
  providers: [CryptoService, AuditService, OutboxService, NotificationsService, EmailService, StorageService],
  exports: [CryptoService, AuditService, OutboxService, NotificationsService, EmailService, StorageService],
})
export class CommonServicesModule {}
