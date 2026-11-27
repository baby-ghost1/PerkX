import type { Prisma } from '@prisma/client';
import type { OrderDetailDto, OrderDto, SellerSummaryDto } from '@perkx/contracts';

export const orderInclude = {
  coupon: { include: { brand: true } },
  item: true,
  payment: true,
  dispute: true,
  review: true,
  settlement: true,
  reservation: true,
  events: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.OrderInclude;

export type OrderFull = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

export function mapOrder(order: OrderFull): OrderDto {
  const snapshot = (order.feeSnapshot ?? {}) as Record<string, unknown>;
  const feeConfigVersion = Number(snapshot.configVersion ?? 0);
  const feeConfigId = typeof snapshot.configId === 'string' ? snapshot.configId : (order.feeConfigId ?? '');
  const codeAvailable = ['DELIVERED', 'COMPLETED', 'DISPUTED', 'REFUND_PENDING'].includes(order.status);
  const disputeOpen = Boolean(order.dispute);
  const disputeDeadline = order.deliveredAt
    ? new Date(order.deliveredAt.getTime() + 7 * 24 * 60 * 60 * 1000)
    : null;

  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    buyerId: order.buyerId,
    sellerId: order.sellerId,
    coupon: {
      couponId: order.couponId,
      title: order.item?.titleSnapshot ?? order.coupon.title,
      brandName: order.item?.brandNameSnapshot ?? order.coupon.brand.name,
      brandSlug: order.coupon.brand.slug,
      expiryAt: (order.item?.expiryAtSnapshot ?? order.coupon.expiryAt).toISOString(),
      faceValuePaise: order.item?.faceValuePaise ?? order.coupon.faceValuePaise,
      codeAvailable,
    },
    amounts: {
      listingPricePaise: order.listingPricePaise,
      sellerCommissionPaise: order.sellerCommissionPaise,
      taxOnCommissionPaise: order.taxOnCommissionPaise,
      sellerNetPaise: order.sellerNetPaise,
      buyerServiceFeePaise: order.buyerServiceFeePaise,
      taxOnBuyerFeePaise: order.taxOnBuyerFeePaise,
      buyerTotalPaise: order.buyerTotalPaise,
      platformGrossRevenuePaise: order.platformGrossRevenuePaise,
      taxTotalPaise: order.taxTotalPaise,
      configId: feeConfigId,
      configVersion: feeConfigVersion,
      calculatedAt: order.createdAt.toISOString(),
    },
    paymentStatus: order.payment?.status ?? null,
    paymentProvider: order.payment?.provider ?? null,
    createdAt: order.createdAt.toISOString(),
    reservationExpiresAt: order.reservation?.expiresAt.toISOString() ?? null,
    paidAt: order.paidAt?.toISOString() ?? null,
    deliveredAt: order.deliveredAt?.toISOString() ?? null,
    completedAt: order.completedAt?.toISOString() ?? null,
    settlementEligibleAt: order.settlementEligibleAt?.toISOString() ?? null,
    canComplete: order.status === 'DELIVERED' && Boolean(order.paidAt),
    canDispute:
      Boolean(order.paidAt) &&
      ['DELIVERED', 'COMPLETED'].includes(order.status) &&
      !disputeOpen &&
      (!disputeDeadline || disputeDeadline.getTime() > Date.now()),
    canReview: order.status === 'COMPLETED' && !order.review,
    disputeId: order.dispute?.id ?? null,
    reviewId: order.review?.id ?? null,
  };
}

export function orderTimeline(order: OrderFull): { at: string; label: string }[] {
  return order.events.map((event) => ({
    at: event.createdAt.toISOString(),
    label: event.note ?? event.type,
  }));
}

export function mapOrderDetail(order: OrderFull, seller: SellerSummaryDto | null): OrderDetailDto {
  return {
    ...mapOrder(order),
    seller,
    deliveryNote: order.deliveryNote,
    timeline: orderTimeline(order),
  };
}
