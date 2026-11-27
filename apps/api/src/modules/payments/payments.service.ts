import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { AppConfig } from '../../config/app-config.service';
import { DomainError } from '../../common/errors/domain-error';
import { AuditService } from '../../common/audit/audit.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import { NotificationsService } from '../../common/notifications/notifications.service';
import { LedgerService } from '../ledger/ledger.service';
import {
  SandboxPaymentProvider,
  type PaymentProvider,
} from './payment.provider';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CaptureOutcome {
  orderId: string;
  applied: boolean;
  late: boolean;
  alreadyProcessed: boolean;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Only the sandbox provider exists in this build. Production env validation
   * refuses PAYMENT_PROVIDER=sandbox, so a live provider would need a real
   * adapter plus provider approval before this could be reached.
   */
  get provider(): PaymentProvider {
    if (this.config.isProduction) {
      throw new DomainError(
        'PAYMENT_NOT_CONFIGURED',
        'No live payment provider is configured. Payments are disabled in this build.',
        503,
      );
    }
    return new SandboxPaymentProvider(this.config.paymentWebhookSecret);
  }

  async capture(paymentId: string): Promise<CaptureOutcome> {
    const outcome = await this.runSerializable((tx) => this.applyCapture(tx, paymentId));
    if (outcome.late && outcome.applied) {
      // A capture that arrived after the reservation expired is refunded
      // immediately rather than entering escrow.
      await this.autoRefundLateCapture(outcome.orderId);
    }
    return outcome;
  }

  async captureByProviderOrderId(providerOrderId: string): Promise<CaptureOutcome | null> {
    const payment = await this.prisma.payment.findUnique({
      where: { providerOrderId },
      select: { id: true },
    });
    if (!payment) return null;
    return this.capture(payment.id);
  }

  async failPayment(paymentId: string, reason: string): Promise<{ orderId: string; applied: boolean }> {
    return this.runSerializable(async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        include: { order: { include: { reservation: true } } },
      });
      if (!payment) throw DomainError.notFound('Payment not found');
      if (payment.status === 'FAILED') return { orderId: payment.orderId, applied: false };
      if (payment.status === 'CAPTURED' || payment.status === 'REFUNDED') {
        throw new DomainError('PAYMENT_ALREADY_CAPTURED', 'This payment has already been captured', 409);
      }

      const paid = await tx.payment.updateMany({
        where: { id: payment.id, status: { in: ['CREATED', 'PENDING'] } },
        data: { status: 'FAILED', failureReason: reason.slice(0, 500) },
      });
      if (paid.count === 0) return { orderId: payment.orderId, applied: false };

      await tx.order.updateMany({
        where: { id: payment.orderId, status: { in: ['CREATED', 'PAYMENT_PENDING', 'RESERVED'] } },
        data: { status: 'PAYMENT_FAILED' },
      });
      await this.releaseReservation(tx, payment.orderId, 'PAYMENT_FAILED');
      await tx.orderEvent.create({
        data: {
          orderId: payment.orderId,
          type: 'PAYMENT_FAILED',
          note: reason.slice(0, 500),
        },
      });
      const order = await tx.order.findUniqueOrThrow({ where: { id: payment.orderId } });
      await this.notifications.create(tx, {
        userId: order.buyerId,
        type: 'PAYMENT_FAILED',
        title: 'Payment could not be completed',
        body: `${reason}. The coupon has been released back to the marketplace and you were not charged.`,
        data: { orderId: order.id },
      });
      await this.audit.record(
        {
          action: 'PAYMENT_FAILED',
          entityType: 'Payment',
          entityId: payment.id,
          after: { orderId: order.id, reason },
        },
        tx,
      );
      return { orderId: order.id, applied: true };
    });
  }

  /**
   * Provider webhook entry point. The signature is verified before any state
   * is touched, and the unique (provider, providerEventId) key makes replay
   * harmless.
   */
  async handleWebhook(input: {
    rawBody: string;
    signature: string | undefined;
    payload: { id: string; type: string; data: Record<string, unknown> };
  }): Promise<{ eventId: string; duplicate: boolean; orderId: string | null }> {
    let signatureValid = true;
    try {
      this.provider.verifyWebhook(input.rawBody, input.signature);
    } catch (error) {
      signatureValid = false;
      await this.prisma.paymentWebhookEvent
        .create({
          data: {
            provider: 'SANDBOX',
            providerEventId: input.payload.id ?? `unsigned_${Date.now()}`,
            eventType: input.payload.type ?? 'unknown',
            payload: input.payload as Prisma.InputJsonValue,
            signatureValid: false,
            status: 'FAILED',
            lastError: error instanceof Error ? error.message : 'Signature verification failed',
          },
        })
        .catch(() => undefined);
      throw new DomainError('FORBIDDEN', 'Invalid webhook signature', 401);
    }

    let event;
    try {
      event = await this.prisma.paymentWebhookEvent.create({
        data: {
          provider: 'SANDBOX',
          providerEventId: input.payload.id,
          eventType: input.payload.type,
          payload: input.payload as Prisma.InputJsonValue,
          signatureValid: true,
        },
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        const existing = await this.prisma.paymentWebhookEvent.findFirst({
          where: { provider: 'SANDBOX', providerEventId: input.payload.id },
          select: { id: true },
        });
        return { eventId: existing?.id ?? 'unknown', duplicate: true, orderId: null };
      }
      throw error;
    }

    let orderId: string | null = null;
    try {
      const providerOrderId = String(input.payload.data?.providerOrderId ?? '');
      if (!providerOrderId) throw new Error('Webhook payload missing providerOrderId');

      if (input.payload.type === 'payment.captured') {
        const outcome = await this.captureByProviderOrderId(providerOrderId);
        orderId = outcome?.orderId ?? null;
      } else if (input.payload.type === 'payment.failed') {
        const payment = await this.prisma.payment.findUnique({
          where: { providerOrderId },
          select: { id: true },
        });
        if (payment) {
          const failed = await this.failPayment(
            payment.id,
            String(input.payload.data?.message ?? 'Provider reported a failed payment'),
          );
          orderId = failed.orderId;
        }
      } else {
        await this.prisma.paymentWebhookEvent.update({
          where: { id: event.id },
          data: { status: 'IGNORED', processedAt: new Date() },
        });
        return { eventId: event.id, duplicate: false, orderId: null };
      }

      await this.prisma.paymentWebhookEvent.update({
        where: { id: event.id },
        data: { status: 'PROCESSED', processedAt: new Date(), attempts: 1 },
      });
      return { eventId: event.id, duplicate: false, orderId };
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          level: 'error',
          msg: 'Webhook processing failed',
          eventId: event.id,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      await this.prisma.paymentWebhookEvent
        .update({
          where: { id: event.id },
          data: {
            status: 'FAILED',
            attempts: { increment: 1 },
            lastError: error instanceof Error ? error.message : String(error),
          },
        })
        .catch(() => undefined);
      throw error;
    }
  }

  private async applyCapture(tx: Prisma.TransactionClient, paymentId: string): Promise<CaptureOutcome> {
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      include: {
        order: { include: { reservation: true, platformFee: true, seller: { include: { sellerProfile: true } } } },
      },
    });
    if (!payment) throw DomainError.notFound('Payment not found');
    if (payment.status === 'CAPTURED') {
      return { orderId: payment.orderId, applied: false, late: false, alreadyProcessed: true };
    }
    if (payment.status === 'REFUNDED') {
      return { orderId: payment.orderId, applied: false, late: true, alreadyProcessed: true };
    }
    if (payment.status === 'FAILED') {
      throw new DomainError('PAYMENT_FAILED', 'This payment previously failed', 409);
    }

    const order = payment.order;
    const reservationActive =
      order.reservation && order.reservation.status === 'ACTIVE' && order.reservation.expiresAt.getTime() > Date.now();
    const orderUnpaid = ['CREATED', 'RESERVED', 'PAYMENT_PENDING'].includes(order.status);
    const sellerOk = order.seller.sellerProfile?.kycStatus === 'VERIFIED';
    const late = !orderUnpaid || !reservationActive || !sellerOk;

    const intent = await this.provider.capture({
      providerOrderId: payment.providerOrderId,
      amountPaise: payment.amountPaise,
    });

    const captured = await tx.payment.updateMany({
      where: { id: payment.id, status: { in: ['CREATED', 'PENDING'] } },
      data: { status: 'CAPTURED', capturedAt: new Date(), providerPaymentId: intent.providerPaymentId },
    });
    if (captured.count === 0) {
      const fresh = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
      if (fresh.status === 'CAPTURED') {
        return { orderId: order.id, applied: false, late, alreadyProcessed: true };
      }
      throw new DomainError('PAYMENT_FAILED', 'The payment could not be captured', 409);
    }

    if (late) {
      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          type: 'LATE_CAPTURE',
          note: !orderUnpaid
            ? 'Payment arrived after the order was cancelled; funds are held for an automatic refund.'
            : !sellerOk
              ? 'Payment captured but seller KYC is not verified; funds held for automatic refund.'
              : 'Payment arrived after the reservation expired; funds are held for an automatic refund.',
        },
      });
      await this.audit.record(
        {
          action: 'PAYMENT_CAPTURED_LATE',
          entityType: 'Payment',
          entityId: payment.id,
          after: { orderId: order.id, amountPaise: payment.amountPaise },
        },
        tx,
      );
      return { orderId: order.id, applied: true, late: true, alreadyProcessed: false };
    }

    // Normal escrow capture: conditional writes are the double-sell guard.
    const confirmed = await tx.order.updateMany({
      where: { id: order.id, status: { in: ['CREATED', 'RESERVED', 'PAYMENT_PENDING'] } },
      data: { status: 'PAYMENT_CONFIRMED', paidAt: new Date() },
    });
    if (confirmed.count === 0) {
      throw new DomainError('CONFLICT', 'Order state changed while capturing payment', 409);
    }

    await tx.orderEvent.create({
      data: {
        orderId: order.id,
        type: 'PAYMENT_CONFIRMED',
        note: `Payment captured into escrow (${this.inr(payment.amountPaise)})`,
      },
    });

    const now = new Date();
    const delivered = await tx.order.updateMany({
      where: { id: order.id, status: { in: ['PAYMENT_CONFIRMED', 'DELIVERY_PENDING'] } },
      data: { status: 'DELIVERED', deliveredAt: now },
    });
    if (delivered.count === 0) {
      throw new DomainError('CONFLICT', 'Order state changed while releasing the coupon', 409);
    }

    const holdMs =
      Math.max(
        this.config.buyerProtectionDays,
        this.config.disputeWindowDays,
        this.config.settlementHoldDays,
      ) * DAY_MS;
    const settlementEligibleAt = new Date(now.getTime() + holdMs);
    await tx.order.update({
      where: { id: order.id },
      data: { settlementEligibleAt },
    });

    const couponUpdate = await tx.coupon.updateMany({
      where: { id: order.couponId, status: { in: ['RESERVED', 'PUBLISHED'] } },
      data: { status: 'DELIVERED', soldAt: now },
    });
    if (couponUpdate.count === 0) {
      throw new DomainError('CONFLICT', 'Coupon state changed while releasing it', 409);
    }
    await tx.couponListing.updateMany({
      where: { couponId: order.couponId },
      data: { status: 'CLOSED' },
    });
    if (order.reservation) {
      await tx.couponReservation.updateMany({
        where: { id: order.reservation.id, status: 'ACTIVE' },
        data: { status: 'CONSUMED' },
      });
    }

    await tx.orderEvent.create({
      data: {
        orderId: order.id,
        type: 'DELIVERED',
        note: 'Coupon code released to the buyer. Buyer protection window started.',
      },
    });

    const existingSettlement = await tx.settlement.findUnique({ where: { orderId: order.id } });
    if (!existingSettlement) {
      await tx.settlement.create({
        data: {
          orderId: order.id,
          sellerId: order.sellerId,
          amountPaise: order.sellerNetPaise,
          status: 'NOT_ELIGIBLE',
          eligibleAt: settlementEligibleAt,
        },
      });
    }

    if (!order.platformFee) {
      await tx.platformFee.create({
        data: {
          orderId: order.id,
          sellerCommissionPaise: order.sellerCommissionPaise,
          buyerServiceFeePaise: order.buyerServiceFeePaise,
          taxOnBuyerFeePaise: order.taxOnBuyerFeePaise,
          taxOnCommissionPaise: order.taxOnCommissionPaise,
          platformGrossRevenuePaise: order.platformGrossRevenuePaise,
          configSnapshot: order.feeSnapshot as Prisma.InputJsonValue,
        },
      });
    }

    await this.ledger.postPaymentCaptured(tx, {
      orderId: order.id,
      paymentId: payment.id,
      buyerTotalPaise: order.buyerTotalPaise,
      sellerNetPaise: order.sellerNetPaise,
      platformGrossRevenuePaise: order.platformGrossRevenuePaise,
      taxTotalPaise: order.taxTotalPaise,
    });

    await this.notifications.create(tx, {
      userId: order.buyerId,
      type: 'ORDER_PAID',
      title: 'Payment confirmed',
      body: 'Your payment is held in escrow and the coupon code is now available on your order page.',
      data: { orderId: order.id },
    });
    await this.notifications.create(tx, {
      userId: order.sellerId,
      type: 'ORDER_PAID',
      title: 'Coupon sold',
      body: 'Your coupon was sold. Funds stay in escrow until the buyer protection window ends.',
      data: { orderId: order.id },
    });
    await this.outbox.enqueue(tx, {
      type: 'order.delivered',
      aggregateType: 'Order',
      aggregateId: order.id,
      payload: { orderId: order.id, buyerId: order.buyerId, sellerId: order.sellerId },
    });
    await this.audit.record(
      {
        action: 'PAYMENT_CAPTURED',
        entityType: 'Order',
        entityId: order.id,
        after: { amountPaise: payment.amountPaise, settlementEligibleAt: settlementEligibleAt.toISOString() },
      },
      tx,
    );

    return { orderId: order.id, applied: true, late: false, alreadyProcessed: false };
  }

  private async autoRefundLateCapture(orderId: string): Promise<void> {
    const payment = await this.prisma.payment.findUniqueOrThrow({
      where: { orderId },
      include: { order: { include: { reservation: true } } },
    });
    if (payment.status !== 'CAPTURED') return;

    const refund = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.refund.findUnique({
        where: { idempotencyKey: `late:${payment.id}` },
      });
      if (existing) return existing;
      await this.ledger.postLateCapture(tx, {
        orderId,
        paymentId: payment.id,
        amountPaise: payment.amountPaise,
      });
      return tx.refund.create({
        data: {
          orderId,
          paymentId: payment.id,
          amountPaise: payment.amountPaise,
          status: 'REQUESTED',
          reason: 'Payment captured after the reservation expired; refunded automatically',
          idempotencyKey: `late:${payment.id}`,
        },
      });
    });

    const intent = await this.provider.refund({
      providerPaymentId: payment.providerPaymentId ?? 'sbx_pay_unknown',
      amountPaise: payment.amountPaise,
      idempotencyKey: `late:${payment.id}`,
      reason: 'Reservation expired',
    });
    if (intent.status !== 'PROCESSED') {
      this.logger.error(
        JSON.stringify({ level: 'error', msg: 'Sandbox refund failed', refundId: refund.id }),
      );
      return;
    }

    await this.runSerializable(async (tx) => {
      const updated = await tx.refund.updateMany({
        where: { id: refund.id, status: { in: ['REQUESTED', 'APPROVED', 'PROCESSING'] } },
        data: { status: 'PROCESSED', processedAt: new Date(), providerRefundId: intent.providerRefundId },
      });
      if (updated.count === 0) return;
      await this.ledger.postLateRefund(tx, {
        orderId,
        refundId: refund.id,
        amountPaise: payment.amountPaise,
      });
      await tx.payment.updateMany({
        where: { id: payment.id, status: 'CAPTURED' },
        data: { status: 'REFUNDED' },
      });
      await tx.order.updateMany({
        where: { id: orderId, status: { notIn: ['REFUNDED', 'SETTLED'] } },
        data: { status: 'REFUNDED' },
      });
      await tx.coupon.updateMany({
        where: { id: payment.order.couponId, status: { notIn: ['REFUNDED', 'WITHDRAWN', 'EXPIRED'] } },
        data: { status: 'REFUNDED' },
      });
      if (payment.order.reservation) {
        await tx.couponReservation.updateMany({
          where: { id: payment.order.reservation.id, status: { in: ['ACTIVE'] } },
          data: { status: 'RELEASED' },
        });
      }
      await tx.orderEvent.create({
        data: {
          orderId,
          type: 'AUTO_REFUNDED',
          note: 'Payment arrived outside the reservation window and was refunded automatically.',
        },
      });
      await this.notifications.create(tx, {
        userId: payment.order.buyerId,
        type: 'REFUND_PROCESSED',
        title: 'Late payment refunded',
        body: `The reservation for this order had expired, so ${this.inr(payment.amountPaise)} was refunded to your original payment method.`,
        data: { orderId, refundId: refund.id },
      });
      await this.audit.record(
        {
          action: 'LATE_CAPTURE_REFUNDED',
          entityType: 'Order',
          entityId: orderId,
          after: { refundId: refund.id, amountPaise: payment.amountPaise },
        },
        tx,
      );
    });
  }

  /**
   * Admin-approved refund of a captured payment. The provider refund is
   * requested outside the business transaction and the transaction is
   * idempotent, so a retry can never double-spend.
   */
  async refundCapturedOrder(input: {
    orderId: string;
    amountPaise: number;
    reason: string;
    requestedById: string;
    approvedById: string;
  }): Promise<{ refundId: string; providerRefundId: string }> {
    const order = await this.prisma.order.findUnique({
      where: { id: input.orderId },
      include: { payment: true, settlement: true, coupon: true },
    });
    if (!order) throw DomainError.notFound('Order not found');
    if (!order.payment || order.payment.status !== 'CAPTURED') {
      throw new DomainError('PAYMENT_FAILED', 'Only a captured payment can be refunded', 409);
    }
    if (order.settlement && ['PROCESSING', 'PAID'].includes(order.settlement.status)) {
      throw new DomainError(
        'CONFLICT',
        'The seller has already been paid for this order. Payout recovery must be handled outside the product.',
        409,
      );
    }
    if (input.amountPaise !== order.buyerTotalPaise) {
      throw DomainError.invalid(
        `This build supports full refunds only. The refundable amount is ${this.inr(order.buyerTotalPaise)}.`,
      );
    }

    const refund = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.refund.findFirst({
        where: { orderId: order.id, status: { in: ['REQUESTED', 'APPROVED', 'PROCESSING', 'PROCESSED'] } },
      });
      if (existing) return existing;
      const created = await tx.refund.create({
        data: {
          orderId: order.id,
          paymentId: order.payment!.id,
          amountPaise: order.buyerTotalPaise,
          status: 'APPROVED',
          reason: input.reason.slice(0, 500),
          requestedById: input.requestedById,
          approvedById: input.approvedById,
          idempotencyKey: `order-refund:${order.id}`,
        },
      });
      await tx.order.updateMany({
        where: { id: order.id, status: { notIn: ['REFUND_PENDING', 'REFUNDED'] } },
        data: { status: 'REFUND_PENDING' },
      });
      await tx.orderEvent.create({
        data: { orderId: order.id, type: 'REFUND_APPROVED', note: input.reason.slice(0, 500) },
      });
      await tx.settlement.updateMany({
        where: { orderId: order.id, status: { in: ['NOT_ELIGIBLE', 'ON_HOLD', 'ELIGIBLE'] } },
        data: { status: 'NOT_ELIGIBLE', failureReason: 'Order refunded to buyer' },
      });
      return created;
    });
    if (refund.status === 'PROCESSED') {
      return { refundId: refund.id, providerRefundId: refund.providerRefundId ?? 'already_processed' };
    }

    const intent = await this.provider.refund({
      providerPaymentId: order.payment.providerPaymentId ?? 'sbx_pay_unknown',
      amountPaise: order.buyerTotalPaise,
      idempotencyKey: `order-refund:${order.id}`,
      reason: input.reason.slice(0, 100),
    });
    if (intent.status !== 'PROCESSED') {
      await this.prisma.refund.updateMany({
        where: { id: refund.id, status: { in: ['REQUESTED', 'APPROVED', 'PROCESSING'] } },
        data: { status: 'FAILED', failureReason: intent.failureReason ?? 'Provider rejected the refund' },
      });
      throw new DomainError('PAYMENT_FAILED', 'The provider rejected the refund. Try again later.', 409);
    }

    await this.runSerializable(async (tx) => {
      const updated = await tx.refund.updateMany({
        where: { id: refund.id, status: { in: ['REQUESTED', 'APPROVED', 'PROCESSING'] } },
        data: { status: 'PROCESSED', processedAt: new Date(), providerRefundId: intent.providerRefundId },
      });
      if (updated.count === 0) return;

      await this.ledger.postRefund(tx, {
        orderId: order.id,
        refundId: refund.id,
        buyerTotalPaise: order.buyerTotalPaise,
        sellerNetPaise: order.sellerNetPaise,
        platformGrossRevenuePaise: order.platformGrossRevenuePaise,
        taxTotalPaise: order.taxTotalPaise,
      });
      await tx.payment.updateMany({
        where: { id: order.payment!.id, status: 'CAPTURED' },
        data: { status: 'REFUNDED' },
      });
      await tx.order.updateMany({
        where: { id: order.id, status: { notIn: ['REFUNDED', 'SETTLED'] } },
        data: { status: 'REFUNDED' },
      });
      await tx.coupon.updateMany({
        where: { id: order.couponId, status: { notIn: ['REFUNDED', 'WITHDRAWN', 'EXPIRED'] } },
        data: { status: 'REFUNDED' },
      });
      await tx.orderEvent.create({
        data: { orderId: order.id, type: 'REFUND_PROCESSED', note: 'Buyer refunded in full' },
      });
      await this.notifications.create(tx, {
        userId: order.buyerId,
        type: 'REFUND_PROCESSED',
        title: 'Refund processed',
        body: `${this.inr(order.buyerTotalPaise)} has been refunded to your original payment method.`,
        data: { orderId: order.id, refundId: refund.id },
      });
      await this.notifications.create(tx, {
        userId: order.sellerId,
        type: 'SYSTEM',
        title: 'Order refunded',
        body: 'The order was resolved in the buyer’s favour and the listing was returned to the seller.',
        data: { orderId: order.id },
      });
      await this.audit.record(
        {
          actorId: input.approvedById,
          action: 'REFUND_PROCESSED',
          entityType: 'Order',
          entityId: order.id,
          after: { refundId: refund.id, amountPaise: order.buyerTotalPaise, reason: input.reason },
        },
        tx,
      );
    });

    return { refundId: refund.id, providerRefundId: intent.providerRefundId };
  }

  private async releaseReservation(
    tx: Prisma.TransactionClient,
    orderId: string,
    _reason: string,
  ): Promise<void> {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { reservation: true },
    });
    if (order.reservation && order.reservation.status === 'ACTIVE') {
      await tx.couponReservation.update({
        where: { id: order.reservation.id },
        data: { status: 'RELEASED', releasedAt: new Date() },
      });
    }
    await tx.coupon.updateMany({
      where: { id: order.couponId, status: 'RESERVED' },
      data: { status: 'PUBLISHED' },
    });
    await tx.couponListing.updateMany({
      where: { couponId: order.couponId },
      data: { status: 'ACTIVE' },
    });
    await tx.order.updateMany({
      where: { id: orderId, status: { in: ['CREATED', 'RESERVED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'] } },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    });
  }

  private async runSerializable<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(fn, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
      } catch (error) {
        lastError = error;
        const code = (error as { code?: string }).code;
        if (code === 'P2034' || code === 'P2028') continue;
        throw error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Transaction could not be completed');
  }

  private inr(paise: number): string {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 2,
    }).format(paise / 100);
  }
}
