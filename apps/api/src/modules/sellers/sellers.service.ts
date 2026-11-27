import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  SellerApplicationInput,
  SellerDashboardDto,
  SellerProfileDto,
} from '@perkx/contracts';
import { PrismaService } from '../../common/prisma/prisma.module';
import { DomainError } from '../../common/errors/domain-error';
import { CryptoService } from '../../common/security/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { NotificationsService } from '../../common/notifications/notifications.service';
import { orderInclude, mapOrder } from '../../common/orders/order.mapper';
import { mapSellerProfile } from './seller.mapper';

@Injectable()
export class SellersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async apply(userId: string, input: SellerApplicationInput): Promise<SellerProfileDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { sellerProfile: true, roles: true },
    });
    if (!user) throw DomainError.notFound('Account not found');
    if (!user.emailVerifiedAt) {
      throw new DomainError('FORBIDDEN', 'Verify your email before starting seller onboarding', 403);
    }

    const existing = user.sellerProfile;
    if (existing && ['PENDING', 'VERIFIED'].includes(existing.kycStatus)) {
      throw DomainError.conflict('CONFLICT', 'Your seller application is already in progress or approved');
    }
    if (existing && existing.kycStatus === 'SUSPENDED') {
      throw new DomainError('FORBIDDEN', 'Seller onboarding is suspended. Contact support.', 403);
    }

    const panEncrypted = this.crypto.encryptSecret(input.panNumber);
    const displayName = input.businessName || user.name;

    const profile = await this.prisma.$transaction(async (tx) => {
      const saved = existing
        ? await tx.sellerProfile.update({
            where: { id: existing.id },
            data: {
              displayName,
              legalName: input.legalName,
              businessName: input.businessName ?? null,
              panEncrypted,
              panLast4: input.panNumber.slice(-4),
              addressLine1: input.addressLine1,
              city: input.city,
              state: input.state,
              pincode: input.pincode,
              dateOfBirth: new Date(input.dateOfBirth),
              kycStatus: 'PENDING',
              rejectionReason: null,
            },
          })
        : await tx.sellerProfile.create({
            data: {
              userId,
              displayName,
              legalName: input.legalName,
              businessName: input.businessName ?? null,
              panEncrypted,
              panLast4: input.panNumber.slice(-4),
              addressLine1: input.addressLine1,
              city: input.city,
              state: input.state,
              pincode: input.pincode,
              dateOfBirth: new Date(input.dateOfBirth),
              kycStatus: 'PENDING',
            },
          });

      await tx.userRole.upsert({
        where: { userId_role: { userId, role: 'SELLER' } },
        create: { userId, role: 'SELLER' },
        update: {},
      });
      await tx.sellerVerification.create({
        data: {
          sellerId: saved.id,
          status: 'PENDING',
          automatedChecks: {
            emailVerified: true,
            panFormatValid: true,
            accountAgeDays: Math.floor((Date.now() - user.createdAt.getTime()) / (24 * 60 * 60 * 1000)),
            manualKycRequired: true,
          } as Prisma.InputJsonValue,
        },
      });
      await this.notifications.create(tx, {
        userId,
        type: 'SYSTEM',
        title: 'Seller application received',
        body: 'Our team will review your seller details. Verification is usually completed within two business days.',
        data: { sellerId: saved.id },
      });
      await this.audit.record(
        {
          actorId: userId,
          actorEmail: user.email,
          action: 'SELLER_APPLIED',
          entityType: 'SellerProfile',
          entityId: saved.id,
          after: { kycStatus: saved.kycStatus, legalName: input.legalName, panLast4: saved.panLast4 },
        },
        tx,
      );
      return saved;
    });

    return mapSellerProfile(profile);
  }

  async me(userId: string): Promise<SellerProfileDto | null> {
    const profile = await this.prisma.sellerProfile.findUnique({ where: { userId } });
    return profile ? mapSellerProfile(profile) : null;
  }

  async update(userId: string, input: { displayName?: string; bio?: string }): Promise<SellerProfileDto> {
    const profile = await this.prisma.sellerProfile.findUnique({ where: { userId } });
    if (!profile) throw DomainError.notFound('Seller profile not found');
    const updated = await this.prisma.sellerProfile.update({
      where: { id: profile.id },
      data: {
        ...(input.displayName ? { displayName: input.displayName } : {}),
        ...(input.bio !== undefined ? { bio: input.bio } : {}),
      },
    });
    return mapSellerProfile(updated);
  }

  async dashboard(userId: string): Promise<SellerDashboardDto> {
    const profile = await this.prisma.sellerProfile.findUnique({ where: { userId } });
    if (!profile) {
      return {
        profile: null,
        stats: {
          draftListings: 0,
          pendingReview: 0,
          publishedListings: 0,
          reservedListings: 0,
          lifetimeSalesCount: 0,
          lifetimeGrossSalesPaise: 0,
          pendingPayoutPaise: 0,
          eligiblePayoutPaise: 0,
          paidOutPaise: 0,
        },
        recentOrders: [],
      };
    }

    const [couponCounts, paidOrders, pendingPayout, eligiblePayout, paidOut, recentOrders] =
      await Promise.all([
        this.prisma.coupon.groupBy({
          by: ['status'],
          where: { sellerId: userId },
          _count: { _all: true },
        }),
        this.prisma.order.aggregate({
          where: {
            sellerId: userId,
            status: {
              in: [
                'PAYMENT_CONFIRMED',
                'DELIVERY_PENDING',
                'DELIVERED',
                'COMPLETED',
                'SETTLEMENT_ELIGIBLE',
                'SETTLED',
              ],
            },
          },
          _count: { _all: true },
          _sum: { listingPricePaise: true },
        }),
        this.prisma.order.aggregate({
          where: {
            sellerId: userId,
            settlement: null,
            status: { in: ['PAYMENT_CONFIRMED', 'DELIVERY_PENDING', 'DELIVERED'] },
          },
          _sum: { sellerNetPaise: true },
        }),
        this.prisma.settlement.aggregate({
          where: { sellerId: profile.id, status: 'ELIGIBLE' },
          _sum: { amountPaise: true },
        }),
        this.prisma.settlement.aggregate({
          where: { sellerId: profile.id, status: 'PAID' },
          _sum: { amountPaise: true },
        }),
        this.prisma.order.findMany({
          where: { sellerId: userId },
          include: orderInclude,
          orderBy: { createdAt: 'desc' },
          take: 5,
        }),
      ]);

    const countFor = (...statuses: string[]) =>
      couponCounts
        .filter((entry) => statuses.includes(entry.status))
        .reduce((sum, entry) => sum + entry._count._all, 0);

    return {
      profile: mapSellerProfile(profile),
      stats: {
        draftListings: countFor('DRAFT', 'REJECTED'),
        pendingReview: countFor('SUBMITTED', 'UNDER_REVIEW', 'APPROVED'),
        publishedListings: countFor('PUBLISHED'),
        reservedListings: countFor('RESERVED', 'SOLD'),
        lifetimeSalesCount: paidOrders._count._all,
        lifetimeGrossSalesPaise: paidOrders._sum.listingPricePaise ?? 0,
        pendingPayoutPaise: pendingPayout._sum.sellerNetPaise ?? 0,
        eligiblePayoutPaise: eligiblePayout._sum.amountPaise ?? 0,
        paidOutPaise: paidOut._sum.amountPaise ?? 0,
      },
      recentOrders: recentOrders.map((order) => mapOrder(order)),
    };
  }
}
