import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CouponDetailDto, CouponSummaryDto, MarketplaceQuery } from '@perkx/contracts';
import { PrismaService } from '../../common/prisma/prisma.module';
import { DomainError } from '../../common/errors/domain-error';
import { decodeCursor, encodeCursor } from '../../common/utils/pagination';
import { FeeService } from '../pricing/fee.service';
import { couponDetailInclude, couponSummaryInclude, mapCouponDetail, mapCouponSummary } from '../coupons/coupon.mapper';

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class MarketplaceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fees: FeeService,
  ) {}

  async search(query: MarketplaceQuery) {
    const offset = decodeCursor(query.cursor);
    const now = new Date();
    const where: Prisma.CouponWhereInput = {
      status: 'PUBLISHED',
      deletedAt: null,
      expiryAt: { gt: now },
      listing: { status: 'ACTIVE' },
      seller: { sellerProfile: { kycStatus: 'VERIFIED' } },
    };

    if (query.category) {
      where.category = { slug: query.category, active: true };
    }
    if (query.brand) {
      where.brand = { slug: query.brand, active: true };
    }
    if (query.q) {
      where.OR = [
        { title: { contains: query.q, mode: 'insensitive' } },
        { description: { contains: query.q, mode: 'insensitive' } },
        { brand: { name: { contains: query.q, mode: 'insensitive' } } },
      ];
    }
    if (query.minPricePaise !== undefined || query.maxPricePaise !== undefined) {
      where.listing = {
        status: 'ACTIVE',
        askingPricePaise: {
          ...(query.minPricePaise !== undefined ? { gte: query.minPricePaise } : {}),
          ...(query.maxPricePaise !== undefined ? { lte: query.maxPricePaise } : {}),
        },
      };
    }
    if (query.minSavingsPaise !== undefined) {
      where.potentialSavingsPaise = { gte: query.minSavingsPaise };
    }
    if (query.expiryWithinDays !== undefined) {
      where.expiryAt = {
        gt: now,
        lte: new Date(now.getTime() + query.expiryWithinDays * DAY_MS),
      };
    }
    if (query.eligibility) where.eligibilityType = query.eligibility;

    const orderBy: Prisma.CouponOrderByWithRelationInput[] =
      query.sort === 'price_asc'
        ? [{ listing: { askingPricePaise: 'asc' } }, { id: 'asc' }]
        : query.sort === 'price_desc'
          ? [{ listing: { askingPricePaise: 'desc' } }, { id: 'desc' }]
          : query.sort === 'savings_desc'
            ? [{ potentialSavingsPaise: 'desc' }, { id: 'desc' }]
            : query.sort === 'expiring_soon'
              ? [{ expiryAt: 'asc' }, { id: 'asc' }]
              : query.sort === 'trending'
                ? [{ salesCount: 'desc' }, { viewsCount: 'desc' }, { publishedAt: 'desc' }]
                : [{ publishedAt: 'desc' }, { id: 'desc' }];

    const [rows, total] = await Promise.all([
      this.prisma.coupon.findMany({
        where,
        include: couponSummaryInclude,
        orderBy,
        skip: offset,
        take: query.limit + 1,
      }),
      this.prisma.coupon.count({ where }),
    ]);

    const hasMore = rows.length > query.limit;
    const data = hasMore ? rows.slice(0, query.limit) : rows;
    return {
      data: data.map(mapCouponSummary) as CouponSummaryDto[],
      meta: {
        nextCursor: hasMore ? encodeCursor(offset + query.limit) : null,
        hasMore,
        total,
      },
    };
  }

  async detail(identifier: string, viewerId: string | null): Promise<CouponDetailDto> {
    const coupon = await this.prisma.coupon.findFirst({
      where: {
        OR: [{ slug: identifier }, { id: identifier }],
        status: 'PUBLISHED',
        deletedAt: null,
        expiryAt: { gt: new Date() },
        listing: { status: 'ACTIVE' },
      },
      include: couponDetailInclude,
    });
    if (!coupon) throw DomainError.notFound('This listing is no longer available');

    if (viewerId !== coupon.sellerId) {
      void this.prisma.coupon
        .update({ where: { id: coupon.id }, data: { viewsCount: { increment: 1 } } })
        .catch(() => undefined);
    }

    const config = await this.fees.getActiveConfig();
    const fee = this.fees.calculate(coupon.listing!.askingPricePaise, config);
    return mapCouponDetail(coupon, fee, viewerId);
  }
}
