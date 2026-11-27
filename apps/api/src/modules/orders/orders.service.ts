import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CreateOrderInput,
  CreateReviewInput,
  CreateDisputeInput,
  FeeBreakdownDto,
  OrderDetailDto,
  OrderDto,
  PaymentIntentDto,
} from '@perkx/contracts';
import { PrismaService } from '../../common/prisma/prisma.module';
import { AppConfig } from '../../config/app-config.service';
import { DomainError } from '../../common/errors/domain-error';
import { CryptoService } from '../../common/security/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import { NotificationsService } from '../../common/notifications/notifications.service';
import { decodeCursor, encodeCursor } from '../../common/utils/pagination';
import { orderNumber } from '../../common/utils/identifiers';
import { mapOrder, orderInclude, mapOrderDetail } from '../../common/orders/order.mapper';
import { sellerSummary } from '../sellers/seller.mapper';
import { FeeService } from '../pricing/fee.service';
import { PaymentsService } from '../payments/payments.service';
import { CODE_REVEAL_STATUSES, UNPAID_STATUSES } from './order-state';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface OrderCreateResult {
  order: OrderDto;
  paymentIntent: PaymentIntentDto;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly fees: FeeService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly notifications: NotificationsService,
    private readonly payments: PaymentsService,
  ) {}

  async quote(userId: string, input: { couponId: string }) {
    const coupon = await this.loadPurchasableCoupon(input.couponId, userId);
    const config = await this.fees.getActiveConfig();
    const fee = this.fees.calculate(coupon.listing!.askingPricePaise, config);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    const quote = await this.prisma.priceQuote.create({
      data: {
        couponId: coupon.id,
        actorId: userId,
        quoteType: 'BUYER_CHECKOUT',
        inputSnapshot: {
          couponId: coupon.id,
          listingPricePaise: coupon.listing!.askingPricePaise,
          sellerId: coupon.sellerId,
        } as Prisma.InputJsonValue,
        outputSnapshot: { ...fee } as Prisma.InputJsonValue,
        listingPricePaise: fee.listingPricePaise,
        buyerTotalPaise: fee.buyerTotalPaise,
        sellerNetPaise: fee.sellerNetPaise,
        modelVersion: `fee-v${config.version}`,
        expiresAt,
      },
    });

    return {
      quoteId: quote.id,
      expiresAt: expiresAt.toISOString(),
      fee: fee as FeeBreakdownDto,
      savings: {
        realizableBenefitPaise: coupon.realizableBenefitPaise,
        potentialSavingsPaise: coupon.potentialSavingsPaise,
      },
    };
  }

  async create(
    userId: string,
    input: CreateOrderInput,
    idempotencyKey: string | null,
  ): Promise<OrderCreateResult> {
    if (idempotencyKey) {
      const existing = await this.prisma.order.findFirst({
        where: { buyerId: userId, idempotencyKey },
        include: orderInclude,
      });
      if (existing) {
        const payment = await this.prisma.payment.findUnique({ where: { orderId: existing.id } });
        if (payment) {
          return { order: mapOrder(existing), paymentIntent: this.toIntent(payment) };
        }
      }
    }

    const coupon = await this.loadPurchasableCoupon(input.couponId, userId);
    const buyer = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!buyer.emailVerifiedAt) {
      throw new DomainError('FORBIDDEN', 'Verify your email before buying', 403);
    }

    const result = await this.runSerializable(async (tx) => {
      const reserved = await tx.coupon.updateMany({
        where: { id: coupon.id, status: 'PUBLISHED', expiryAt: { gt: new Date() } },
        data: { status: 'RESERVED' },
      });
      if (reserved.count === 0) {
        throw new DomainError('COUPON_UNAVAILABLE', 'Someone just bought this listing', 409);
      }
      await tx.couponListing.updateMany({
        where: { couponId: coupon.id, status: 'ACTIVE' },
        data: { status: 'PAUSED' },
      });

      const config = await this.fees.getActiveConfig(tx);
      let listingPricePaise = coupon.listing!.askingPricePaise;
      if (input.quoteId) {
        const quote = await tx.priceQuote.findUnique({ where: { id: input.quoteId } });
        const valid =
          quote &&
          quote.quoteType === 'BUYER_CHECKOUT' &&
          quote.couponId === coupon.id &&
          quote.actorId === userId &&
          quote.expiresAt.getTime() > Date.now();
        if (!valid) {
          throw DomainError.invalid('Your checkout quote expired. Refresh the page and try again.');
        }
        // Never trust a stale price: charge the current listing price.
        listingPricePaise = quote.listingPricePaise ?? listingPricePaise;
        if (listingPricePaise !== coupon.listing!.askingPricePaise) {
          listingPricePaise = coupon.listing!.askingPricePaise;
        }
      }
      const fee = this.fees.calculate(listingPricePaise, config);
      const now = new Date();
      const reservationExpiresAt = new Date(now.getTime() + this.config.reservationTtlMinutes * 60 * 1000);

      const order = await tx.order.create({
        data: {
          orderNumber: orderNumber(),
          buyerId: userId,
          sellerId: coupon.sellerId,
          couponId: coupon.id,
          listingId: coupon.listing!.id,
          status: 'CREATED',
          listingPricePaise: fee.listingPricePaise,
          buyerServiceFeePaise: fee.buyerServiceFeePaise,
          taxOnBuyerFeePaise: fee.taxOnBuyerFeePaise,
          buyerTotalPaise: fee.buyerTotalPaise,
          sellerCommissionPaise: fee.sellerCommissionPaise,
          taxOnCommissionPaise: fee.taxOnCommissionPaise,
          sellerNetPaise: fee.sellerNetPaise,
          platformGrossRevenuePaise: fee.platformGrossRevenuePaise,
          taxTotalPaise: fee.taxTotalPaise,
          feeConfigId: fee.configId,
          feeSnapshot: fee as unknown as Prisma.InputJsonValue,
          priceSnapshot: {
            couponId: coupon.id,
            listingPricePaise: fee.listingPricePaise,
            quoteId: input.quoteId ?? null,
            modelVersion: `fee-v${config.version}`,
          } as Prisma.InputJsonValue,
          idempotencyKey,
          item: {
            create: {
              couponId: coupon.id,
              titleSnapshot: coupon.title,
              brandNameSnapshot: coupon.brand.name,
              faceValuePaise: coupon.faceValuePaise,
              expiryAtSnapshot: coupon.expiryAt,
            },
          },
          platformFee: {
            create: {
              sellerCommissionPaise: fee.sellerCommissionPaise,
              buyerServiceFeePaise: fee.buyerServiceFeePaise,
              taxOnBuyerFeePaise: fee.taxOnBuyerFeePaise,
              taxOnCommissionPaise: fee.taxOnCommissionPaise,
              platformGrossRevenuePaise: fee.platformGrossRevenuePaise,
              configSnapshot: fee as unknown as Prisma.InputJsonValue,
            },
          },
          reservation: {
            create: {
              couponId: coupon.id,
              buyerId: userId,
              status: 'ACTIVE',
              expiresAt: reservationExpiresAt,
            },
          },
        },
      });

      await tx.order.updateMany({
        where: { id: order.id, status: 'CREATED' },
        data: { status: 'PAYMENT_PENDING' },
      });
      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          type: 'RESERVED',
          note: `Listing reserved for ${this.config.reservationTtlMinutes} minutes`,
        },
      });

      const intent = await this.payments.provider.createIntent({
        orderId: order.id,
        amountPaise: fee.buyerTotalPaise,
        idempotencyKey: `order:${order.id}`,
      });
      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          provider: intent.provider,
          providerOrderId: intent.providerOrderId,
          amountPaise: fee.buyerTotalPaise,
          status: 'CREATED',
          idempotencyKey: `order:${order.id}`,
        },
      });

      await this.audit.record(
        {
          actorId: userId,
          actorEmail: buyer.email,
          action: 'ORDER_CREATED',
          entityType: 'Order',
          entityId: order.id,
          after: {
            couponId: coupon.id,
            buyerTotalPaise: fee.buyerTotalPaise,
            reservationExpiresAt: reservationExpiresAt.toISOString(),
          },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'order.created',
        aggregateType: 'Order',
        aggregateId: order.id,
        payload: { orderId: order.id, buyerId: userId, sellerId: coupon.sellerId },
      });

      const full = await tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: orderInclude,
      });
      return { order: full, payment, reservationExpiresAt };
    });

    return {
      order: mapOrder(result.order),
      paymentIntent: this.toIntent({
        ...result.payment,
        expiresAt: result.reservationExpiresAt,
      }),
    };
  }

  async listPurchases(
    userId: string,
    query: { status?: string; cursor?: string; limit: number },
  ): Promise<{ data: OrderDto[]; meta: { nextCursor: string | null; hasMore: boolean; total?: number } }> {
    const offset = decodeCursor(query.cursor);
    const where: Prisma.OrderWhereInput = {
      buyerId: userId,
      ...(query.status ? { status: query.status as never } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: orderInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: query.limit + 1,
      }),
      this.prisma.order.count({ where }),
    ]);
    const hasMore = rows.length > query.limit;
    const data = (hasMore ? rows.slice(0, query.limit) : rows).map(mapOrder);
    return { data, meta: { nextCursor: hasMore ? encodeCursor(offset + query.limit) : null, hasMore, total } };
  }

  async listSales(
    userId: string,
    query: { status?: string; cursor?: string; limit: number },
  ): Promise<{ data: OrderDto[]; meta: { nextCursor: string | null; hasMore: boolean; total?: number } }> {
    const offset = decodeCursor(query.cursor);
    const where: Prisma.OrderWhereInput = {
      sellerId: userId,
      ...(query.status ? { status: query.status as never } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: orderInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: query.limit + 1,
      }),
      this.prisma.order.count({ where }),
    ]);
    const hasMore = rows.length > query.limit;
    const data = (hasMore ? rows.slice(0, query.limit) : rows).map(mapOrder);
    return { data, meta: { nextCursor: hasMore ? encodeCursor(offset + query.limit) : null, hasMore, total } };
  }

  async detail(userId: string, roles: string[], orderId: string): Promise<OrderDetailDto> {
    const order = await this.prisma.order.findFirst({
      where: {
        id: orderId,
        OR: [{ buyerId: userId }, { sellerId: userId }],
      },
      include: { ...orderInclude, seller: { include: { sellerProfile: true } } },
    });
    if (!order) {
      const isAdmin = roles.includes('ADMIN') || roles.includes('SUPER_ADMIN');
      if (!isAdmin) throw DomainError.notFound('Order not found');
      const adminOrder = await this.prisma.order.findFirst({
        where: { id: orderId },
        include: { ...orderInclude, seller: { include: { sellerProfile: true } } },
      });
      if (!adminOrder) throw DomainError.notFound('Order not found');
      return mapOrderDetail(adminOrder, sellerSummary(adminOrder.seller));
    }
    return mapOrderDetail(order, sellerSummary(order.seller));
  }

  async revealCode(userId: string, roles: string[], orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId },
      include: { coupon: { include: { brand: true } }, payment: true },
    });
    if (!order) throw DomainError.notFound('Order not found');
    const isBuyer = order.buyerId === userId;
    const isAdmin = roles.includes('ADMIN') || roles.includes('SUPER_ADMIN');
    if (!isBuyer && !isAdmin) throw DomainError.forbidden();
    if (!isBuyer) {
      // Admins can inspect an order but never see a code: it is not part of
      // the admin surface.
      throw DomainError.forbidden('Coupon codes are only ever shown to the buyer');
    }
    if (!CODE_REVEAL_STATUSES.includes(order.status)) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'The coupon code is not available for this order',
        409,
      );
    }
    if (!order.paidAt || !order.payment || order.payment.status === 'REFUNDED') {
      throw new DomainError('INVALID_STATE_TRANSITION', 'This order has no captured payment', 409);
    }

    const code = this.crypto.decryptCouponCode(order.coupon.codeEncrypted);
    await this.audit.record({
      actorId: userId,
      action: 'COUPON_CODE_REVEALED',
      entityType: 'Order',
      entityId: order.id,
      after: { couponId: order.couponId },
    });
    const instructions = [
      `Apply this code during checkout on ${order.coupon.brand.name}.`,
      order.coupon.eligibilityDetails ? `Eligibility: ${order.coupon.eligibilityDetails}` : null,
      order.coupon.restrictions ? `Restrictions: ${order.coupon.restrictions}` : null,
      `Valid until ${order.coupon.expiryAt.toDateString()} (check the exact terms before paying).`,
      'If the code fails, raise a dispute from the order page before the protection window ends.',
    ]
      .filter(Boolean)
      .join('\n');

    return {
      orderId: order.id,
      code,
      revealedAt: new Date().toISOString(),
      instructions,
    };
  }

  async complete(userId: string, orderId: string): Promise<OrderDetailDto> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, buyerId: userId },
      include: { ...orderInclude, seller: { include: { sellerProfile: true } } },
    });
    if (!order) throw DomainError.notFound('Order not found');
    if (order.status !== 'DELIVERED' || !order.paidAt) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'Only a delivered order can be marked complete',
        409,
      );
    }

    await this.runSerializable(async (tx) => {
      const updated = await tx.order.updateMany({
        where: { id: order.id, status: 'DELIVERED' },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });
      if (updated.count === 0) return;
      await tx.coupon.updateMany({
        where: { id: order.couponId, status: 'DELIVERED' },
        data: { status: 'COMPLETED' },
      });
      await tx.sellerProfile.updateMany({
        where: { id: order.seller.sellerProfile?.id ?? '__none__' },
        data: { completedSales: { increment: 1 } },
      });
      await tx.orderEvent.create({
        data: { orderId: order.id, type: 'COMPLETED', note: 'Buyer confirmed delivery' },
      });
      await this.notifications.create(tx, {
        userId: order.sellerId,
        type: 'ORDER_COMPLETED',
        title: 'Order completed',
        body: 'The buyer confirmed the coupon works. It will become payable after the protection window.',
        data: { orderId: order.id },
      });
      await this.audit.record(
        { actorId: userId, action: 'ORDER_COMPLETED', entityType: 'Order', entityId: order.id },
        tx,
      );
    });

    const fresh = await this.prisma.order.findFirstOrThrow({
      where: { id: order.id },
      include: { ...orderInclude, seller: { include: { sellerProfile: true } } },
    });
    return mapOrderDetail(fresh, sellerSummary(fresh.seller));
  }

  async review(userId: string, orderId: string, input: CreateReviewInput) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, buyerId: userId },
      include: { review: true },
    });
    if (!order) throw DomainError.notFound('Order not found');
    if (order.status !== 'COMPLETED') {
      throw new DomainError('INVALID_STATE_TRANSITION', 'You can review only completed orders', 409);
    }
    if (order.review) throw DomainError.conflict('CONFLICT', 'You already reviewed this order');

    await this.runSerializable(async (tx) => {
      const created = await tx.review.create({
        data: {
          orderId: order.id,
          authorId: userId,
          subjectId: order.sellerId,
          rating: input.rating,
          comment: input.comment ?? null,
          status: 'PUBLISHED',
        },
      });
      const seller = await tx.sellerProfile.findUnique({ where: { userId: order.sellerId } });
      if (seller) {
        await tx.sellerProfile.update({
          where: { id: seller.id },
          data: {
            ratingSum: seller.ratingSum + input.rating,
            ratingCount: seller.ratingCount + 1,
          },
        });
      }
      await this.notifications.create(tx, {
        userId: order.sellerId,
        type: 'ORDER_COMPLETED',
        title: 'New review',
        body: `Your buyer left ${input.rating}★ feedback on order ${order.orderNumber}.`,
        data: { orderId: order.id, reviewId: created.id },
      });
      await this.audit.record(
        {
          actorId: userId,
          action: 'REVIEW_CREATED',
          entityType: 'Order',
          entityId: order.id,
          after: { rating: input.rating },
        },
        tx,
      );
    });

    const review = await this.prisma.review.findUnique({ where: { orderId: order.id } });
    return {
      data: {
        id: review!.id,
        orderId: order.id,
        rating: review!.rating,
        comment: review!.comment,
        createdAt: review!.createdAt.toISOString(),
        authorName: (await this.prisma.user.findUniqueOrThrow({ where: { id: userId } })).name,
      },
    };
  }

  async openDispute(userId: string, orderId: string, input: CreateDisputeInput) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, buyerId: userId },
      include: { dispute: true, reservation: true },
    });
    if (!order) throw DomainError.notFound('Order not found');
    if (order.dispute) throw DomainError.conflict('CONFLICT', 'A dispute already exists for this order');
    if (!order.paidAt) throw new DomainError('INVALID_STATE_TRANSITION', 'This order was never paid', 409);
    if (!['DELIVERED', 'COMPLETED', 'SETTLEMENT_ELIGIBLE'].includes(order.status)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'This order cannot be disputed', 409);
    }
    const deliveredAt = order.deliveredAt ?? order.paidAt;
    const deadline = deliveredAt.getTime() + this.config.disputeWindowDays * DAY_MS;
    if (Date.now() > deadline) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        `The dispute window for this order closed on ${new Date(deadline).toDateString()}`,
        409,
      );
    }

    await this.runSerializable(async (tx) => {
      await tx.dispute.create({
        data: {
          orderId: order.id,
          raisedById: userId,
          reason: input.reason,
          description: input.description,
          status: 'OPEN',
        },
      });
      const updated = await tx.order.updateMany({
        where: { id: order.id, status: { in: ['DELIVERED', 'COMPLETED', 'SETTLEMENT_ELIGIBLE'] } },
        data: { status: 'DISPUTED' },
      });
      if (updated.count === 0) {
        throw new DomainError('CONFLICT', 'The order state changed; refresh and retry', 409);
      }
      await tx.coupon.updateMany({
        where: { id: order.couponId, status: { in: ['SOLD', 'DELIVERED', 'COMPLETED'] } },
        data: { status: 'DISPUTED' },
      });
      await tx.settlement.updateMany({
        where: { orderId: order.id, status: { in: ['NOT_ELIGIBLE', 'ON_HOLD', 'ELIGIBLE'] } },
        data: { status: 'ON_HOLD', failureReason: 'Dispute in progress' },
      });
      await tx.orderEvent.create({
        data: { orderId: order.id, type: 'DISPUTE_OPENED', note: input.description.slice(0, 500) },
      });
      await this.notifications.create(tx, {
        userId: order.sellerId,
        type: 'DISPUTE_OPENED',
        title: 'Dispute opened',
        body: 'A buyer reported a problem with this order. Respond from the support dashboard.',
        data: { orderId: order.id },
      });
      const admins = await tx.userRole.findMany({ where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] } } });
      for (const admin of admins) {
        await this.notifications.create(tx, {
          userId: admin.userId,
          type: 'DISPUTE_OPENED',
          title: `Dispute opened on ${order.orderNumber}`,
          body: input.description.slice(0, 200),
          data: { orderId: order.id },
        });
      }
      await this.audit.record(
        {
          actorId: userId,
          action: 'DISPUTE_OPENED',
          entityType: 'Order',
          entityId: order.id,
          after: { reason: input.reason },
        },
        tx,
      );
    });

    const dispute = await this.prisma.dispute.findUnique({ where: { orderId: order.id } });
    return {
      id: dispute!.id,
      orderId: order.id,
      orderNumber: order.orderNumber,
      raisedById: userId,
      reason: dispute!.reason,
      description: dispute!.description,
      status: dispute!.status,
      resolutionNote: dispute!.resolutionNote,
      createdAt: dispute!.createdAt.toISOString(),
      resolvedAt: dispute!.resolvedAt?.toISOString() ?? null,
    };
  }

  async cancel(userId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, buyerId: userId },
      include: { reservation: true, payment: true },
    });
    if (!order) throw DomainError.notFound('Order not found');
    if (!UNPAID_STATUSES.includes(order.status)) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'A paid order cannot be cancelled. Open a dispute instead.',
        409,
      );
    }

    await this.runSerializable(async (tx) => {
      if (order.payment) {
        await tx.payment.updateMany({
          where: { id: order.payment!.id, status: { in: ['CREATED', 'PENDING'] } },
          data: { status: 'FAILED', failureReason: 'Cancelled by buyer before payment' },
        });
      }
      if (order.reservation) {
        await tx.couponReservation.updateMany({
          where: { id: order.reservation.id, status: 'ACTIVE' },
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
        where: { id: order.id, status: { in: ['CREATED', 'PAYMENT_PENDING', 'PAYMENT_FAILED', 'RESERVED'] } },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      await tx.orderEvent.create({
        data: { orderId: order.id, type: 'CANCELLED', note: 'Cancelled by buyer before payment' },
      });
      await this.notifications.create(tx, {
        userId: order.sellerId,
        type: 'SYSTEM',
        title: 'Reservation released',
        body: 'A buyer cancelled before paying. Your listing is live again.',
        data: { orderId: order.id },
      });
      await this.audit.record(
        { actorId: userId, action: 'ORDER_CANCELLED', entityType: 'Order', entityId: order.id },
        tx,
      );
    });

    return { data: { message: 'Order cancelled' } };
  }

  private async loadPurchasableCoupon(couponId: string, viewerId: string) {
    const coupon = await this.prisma.coupon.findFirst({
      where: { id: couponId, deletedAt: null },
      include: {
        brand: true,
        category: true,
        listing: true,
        seller: { include: { sellerProfile: true } },
      },
    });
    if (!coupon || coupon.status !== 'PUBLISHED' || coupon.listing?.status !== 'ACTIVE') {
      throw new DomainError('COUPON_UNAVAILABLE', 'This listing is no longer available', 409);
    }
    if (coupon.expiryAt.getTime() <= Date.now()) {
      throw new DomainError('COUPON_EXPIRED', 'This coupon has expired', 422);
    }
    if (coupon.sellerId === viewerId) {
      throw DomainError.invalid('You cannot buy your own listing');
    }
    if (coupon.seller.sellerProfile?.kycStatus !== 'VERIFIED') {
      throw new DomainError(
        'SELLER_NOT_VERIFIED',
        'This seller is not fully verified yet, so the listing cannot be sold',
        409,
      );
    }
    return coupon;
  }

  private toIntent(payment: {
    id: string;
    provider: string;
    providerOrderId: string;
    amountPaise: number;
    status: string;
    expiresAt?: Date;
  }): PaymentIntentDto {
    return {
      id: payment.id,
      provider: payment.provider as PaymentIntentDto['provider'],
      providerOrderId: payment.providerOrderId,
      amountPaise: payment.amountPaise,
      status: payment.status as PaymentIntentDto['status'],
      sandbox: payment.provider === 'SANDBOX',
      expiresAt: (payment.expiresAt ?? new Date(Date.now() + this.config.reservationTtlMinutes * 60_000)).toISOString(),
    };
  }

  private async runSerializable<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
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
}
