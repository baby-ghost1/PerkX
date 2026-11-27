import { Injectable } from '@nestjs/common';
import type { Prisma, PricingConfig } from '@prisma/client';
import { z } from 'zod';
import type { PriceSuggestionQuery, PriceSuggestionDto } from '@perkx/contracts';
import { PrismaService } from '../../common/prisma/prisma.module';
import { DomainError } from '../../common/errors/domain-error';
import { clampPaise, multiplyFactors, roundToRupee } from '../../common/utils/money';

const configShape = z.object({
  expiryTiers: z
    .array(z.object({ maxDays: z.number().int().positive(), factorBps: z.number().int().positive() }))
    .min(1),
  restrictionFactorBps: z.array(z.number().int().positive()).min(1),
});

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Deterministic, explainable seller pricing. Inputs and factors are snapshotted
 * with every quote. Historical demand comes only from actual paid orders; there
 * are no synthetic trend numbers.
 */
@Injectable()
export class PricingService {
  constructor(private readonly prisma: PrismaService) {}

  async getActiveConfig(tx?: Prisma.TransactionClient): Promise<PricingConfig> {
    const db = tx ? tx.pricingConfig : this.prisma.pricingConfig;
    const config = await db.findFirst({ where: { active: true }, orderBy: { version: 'desc' } });
    if (!config) {
      throw new Error('No active pricing configuration. Seed pricing before accepting listings.');
    }
    return config;
  }

  async suggest(input: PriceSuggestionQuery, actorId: string): Promise<PriceSuggestionDto> {
    const [config, brand, category] = await Promise.all([
      this.getActiveConfig(),
      this.prisma.brand.findUnique({ where: { id: input.brandId } }),
      this.prisma.category.findUnique({ where: { id: input.categoryId } }),
    ]);
    if (!brand || !brand.active) throw DomainError.invalid('Select an active brand');
    if (!category || !category.active) throw DomainError.invalid('Select an active category');

    const parsed = configShape.safeParse(config);
    if (!parsed.success) {
      throw new Error('Active pricing configuration is malformed');
    }

    const expiryAt = new Date(input.expiryAt);
    const daysRemaining = Math.ceil((expiryAt.getTime() - Date.now()) / DAY_MS);
    if (daysRemaining <= 0) throw new DomainError('COUPON_EXPIRED', 'The expiry date must be in the future', 422);

    const realizableBenefitPaise =
      input.maxDiscountPaise && input.maxDiscountPaise > 0
        ? Math.min(input.faceValuePaise, input.maxDiscountPaise)
        : input.faceValuePaise;

    const since = new Date(Date.now() - 90 * DAY_MS);
    const brandSales = await this.prisma.order.count({
      where: {
        coupon: { brandId: input.brandId },
        createdAt: { gte: since },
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
    });

    const categoryFactorBps = category.pricingFactorBps;
    const demandFactorBps = clampPaise(
      config.newListingDemandFactorBps + Math.min(brandSales, 50) * config.demandStepBps,
      config.minDemandFactorBps,
      config.maxDemandFactorBps,
    );

    const sortedTiers = [...parsed.data.expiryTiers].sort((a, b) => a.maxDays - b.maxDays);
    const expiryTier = sortedTiers.find((tier) => daysRemaining <= tier.maxDays) ?? sortedTiers[sortedTiers.length - 1]!;
    const expiryFactorBps = expiryTier.factorBps;
    const restrictionFactorBps =
      parsed.data.restrictionFactorBps[Math.min(input.restrictionsCount, parsed.data.restrictionFactorBps.length - 1)]!;

    const minAllowedPricePaise = Math.max(
      100,
      roundToRupee(Math.floor((realizableBenefitPaise * config.minPricePercentBps) / 10000)),
    );
    const maxAllowedPricePaise = Math.max(
      minAllowedPricePaise,
      roundToRupee(
        Math.min(
          realizableBenefitPaise,
          Math.floor((realizableBenefitPaise * config.maxPricePercentBps) / 10000),
        ),
      ),
    );

    const rawPrice = multiplyFactors(realizableBenefitPaise, [
      categoryFactorBps,
      demandFactorBps,
      expiryFactorBps,
      restrictionFactorBps,
    ]);
    const suggestedPricePaise = clampPaise(roundToRupee(rawPrice), minAllowedPricePaise, maxAllowedPricePaise);

    const comparableListings = await this.prisma.coupon.count({
      where: {
        status: 'PUBLISHED',
        categoryId: input.categoryId,
        expiryAt: { gt: new Date() },
      },
    });

    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const modelVersion = `pricing-v${config.version}`;
    const reasons = [
      `Realizable benefit is ${this.inr(realizableBenefitPaise)}${input.maxDiscountPaise ? ' (face value capped by maximum discount)' : ''}.`,
      `Category factor ${(categoryFactorBps / 100).toFixed(0)}% applied.`,
      brandSales > 0
        ? `${brandSales} paid marketplace sale${brandSales === 1 ? '' : 's'} for ${brand.name} in the last 90 days set the demand factor at ${(demandFactorBps / 100).toFixed(1)}%.`
        : `No recent paid sales for ${brand.name}; conservative new-listing demand factor applied.`,
      `${daysRemaining} day${daysRemaining === 1 ? '' : 's'} to expiry => ${(expiryFactorBps / 100).toFixed(0)}% expiry factor.`,
      `${input.restrictionsCount} recorded restriction${input.restrictionsCount === 1 ? '' : 's'} => ${(restrictionFactorBps / 100).toFixed(0)}% restriction factor.`,
      `Price limited to ${(config.minPricePercentBps / 100).toFixed(0)}%–${(config.maxPricePercentBps / 100).toFixed(0)}% of realizable benefit.`,
    ];

    const quote = await this.prisma.priceQuote.create({
      data: {
        actorId,
        quoteType: 'SELLER_SUGGESTION',
        inputSnapshot: {
          brandId: input.brandId,
          brandName: brand.name,
          categoryId: input.categoryId,
          categoryName: category.name,
          faceValuePaise: input.faceValuePaise,
          maxDiscountPaise: input.maxDiscountPaise ?? null,
          expiryAt: expiryAt.toISOString(),
          restrictionsCount: input.restrictionsCount,
          eligibilityType: input.eligibilityType,
        } as Prisma.InputJsonValue,
        outputSnapshot: {
          realizableBenefitPaise,
          suggestedPricePaise,
          minAllowedPricePaise,
          maxAllowedPricePaise,
          factors: {
            categoryFactorBps,
            demandFactorBps,
            expiryFactorBps,
            restrictionFactorBps,
          },
          brandSales,
          reasons,
        } as Prisma.InputJsonValue,
        suggestedPricePaise,
        modelVersion,
        expiresAt,
      },
    });

    return {
      quoteId: quote.id,
      realizableBenefitPaise,
      suggestedPricePaise,
      minAllowedPricePaise,
      maxAllowedPricePaise,
      factors: {
        categoryFactorBps,
        demandFactorBps,
        expiryFactorBps,
        restrictionFactorBps,
      },
      modelVersion,
      expiresAt: expiresAt.toISOString(),
      comparableListings,
      reasons,
    };
  }

  private inr(paise: number): string {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 2,
    }).format(paise / 100);
  }
}
