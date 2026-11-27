import { Injectable } from '@nestjs/common';
import type { FeeConfig, Prisma } from '@prisma/client';
import { applyBps } from '../../common/utils/money';
import { PrismaService } from '../../common/prisma/prisma.module';

export interface FeeBreakdown {
  listingPricePaise: number;
  sellerCommissionPaise: number;
  taxOnCommissionPaise: number;
  sellerNetPaise: number;
  buyerServiceFeePaise: number;
  taxOnBuyerFeePaise: number;
  buyerTotalPaise: number;
  platformGrossRevenuePaise: number;
  taxTotalPaise: number;
  configId: string;
  configVersion: number;
  calculatedAt: string;
}

export interface FeeSnapshot extends FeeBreakdown {
  sellerCommissionBps: number;
  buyerServiceFeeBps: number;
  taxBps: number;
}

/**
 * Single source of truth for order economics. Fees are configuration-driven,
 * never hardcoded. Both fee types may be enabled independently via bps values.
 */
@Injectable()
export class FeeService {
  constructor(private readonly prisma: PrismaService) {}

  async getActiveConfig(tx?: Prisma.TransactionClient): Promise<FeeConfig> {
    const db = tx ? tx.feeConfig : this.prisma.feeConfig;
    const config = await db.findFirst({
      where: { active: true },
      orderBy: { version: 'desc' },
    });
    if (!config) {
      throw new Error('No active fee configuration. Seed or configure fees before accepting orders.');
    }
    return config;
  }

  calculate(listingPricePaise: number, config: Pick<FeeConfig, 'id' | 'version' | 'sellerCommissionBps' | 'buyerServiceFeeBps' | 'taxBps'>): FeeBreakdown {
    if (!Number.isSafeInteger(listingPricePaise) || listingPricePaise < 100) {
      throw new Error('Listing price must be at least ₹1 in integer paise');
    }
    if (
      config.sellerCommissionBps < 0 ||
      config.buyerServiceFeeBps < 0 ||
      config.taxBps < 0 ||
      config.sellerCommissionBps > 5000 ||
      config.buyerServiceFeeBps > 5000 ||
      config.taxBps > 5000
    ) {
      throw new Error('Fee configuration outside safe bounds');
    }

    const sellerCommissionPaise = applyBps(listingPricePaise, config.sellerCommissionBps);
    const taxOnCommissionPaise = applyBps(sellerCommissionPaise, config.taxBps);
    const sellerNetPaise = listingPricePaise - sellerCommissionPaise - taxOnCommissionPaise;
    const buyerServiceFeePaise = applyBps(listingPricePaise, config.buyerServiceFeeBps);
    const taxOnBuyerFeePaise = applyBps(buyerServiceFeePaise, config.taxBps);
    const buyerTotalPaise = listingPricePaise + buyerServiceFeePaise + taxOnBuyerFeePaise;
    const platformGrossRevenuePaise = sellerCommissionPaise + buyerServiceFeePaise;
    const taxTotalPaise = taxOnCommissionPaise + taxOnBuyerFeePaise;

    this.assertBalanced({
      listingPricePaise,
      sellerCommissionPaise,
      taxOnCommissionPaise,
      sellerNetPaise,
      buyerServiceFeePaise,
      taxOnBuyerFeePaise,
      buyerTotalPaise,
      platformGrossRevenuePaise,
      taxTotalPaise,
    });

    return {
      listingPricePaise,
      sellerCommissionPaise,
      taxOnCommissionPaise,
      sellerNetPaise,
      buyerServiceFeePaise,
      taxOnBuyerFeePaise,
      buyerTotalPaise,
      platformGrossRevenuePaise,
      taxTotalPaise,
      configId: config.id,
      configVersion: config.version,
      calculatedAt: new Date().toISOString(),
    };
  }

  toSnapshot(breakdown: FeeBreakdown, config: Pick<FeeConfig, 'sellerCommissionBps' | 'buyerServiceFeeBps' | 'taxBps'>): FeeSnapshot {
    return {
      ...breakdown,
      sellerCommissionBps: config.sellerCommissionBps,
      buyerServiceFeeBps: config.buyerServiceFeeBps,
      taxBps: config.taxBps,
    };
  }

  /**
   * buyerTotal - sellerNet = platform gross + all taxes.
   * This identity is asserted at every quote and again by ledger validation.
   */
  assertBalanced(fee: Omit<FeeBreakdown, 'configId' | 'configVersion' | 'calculatedAt'>): void {
    const left = fee.buyerTotalPaise - fee.sellerNetPaise;
    const right = fee.platformGrossRevenuePaise + fee.taxTotalPaise;
    if (left !== right) {
      throw new Error(`Fee breakdown does not balance: ${left} != ${right}`);
    }
    if (fee.sellerNetPaise < 0) throw new Error('Seller net cannot be negative');
    if (fee.sellerCommissionPaise + fee.taxOnCommissionPaise > fee.listingPricePaise) {
      throw new Error('Deductions exceed the listing price');
    }
  }
}
