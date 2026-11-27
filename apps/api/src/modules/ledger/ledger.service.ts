import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Prisma} from '@prisma/client';
import { type LedgerTransactionType } from '@prisma/client';
import { LEDGER_ACCOUNTS } from '@perkx/contracts';
import { PrismaService } from '../../common/prisma/prisma.module';

export interface LedgerLine {
  accountCode: string;
  debitPaise?: number;
  creditPaise?: number;
}

export interface PostLedgerInput {
  type: LedgerTransactionType;
  referenceType: string;
  referenceId: string;
  description: string;
  idempotencyKey: string;
  lines: LedgerLine[];
}

export const LEDGER_ACCOUNT_DEFINITIONS = [
  { code: LEDGER_ACCOUNTS.ESCROW_CASH, name: 'Provider escrow cash', type: 'ASSET', normalBalance: 'DEBIT' },
  { code: LEDGER_ACCOUNTS.SELLER_PAYABLE, name: 'Seller payable', type: 'LIABILITY', normalBalance: 'CREDIT' },
  { code: LEDGER_ACCOUNTS.PLATFORM_REVENUE, name: 'Platform revenue', type: 'INCOME', normalBalance: 'CREDIT' },
  { code: LEDGER_ACCOUNTS.TAX_PAYABLE, name: 'Tax payable', type: 'LIABILITY', normalBalance: 'CREDIT' },
  { code: LEDGER_ACCOUNTS.REFUND_PAYABLE, name: 'Refund payable', type: 'LIABILITY', normalBalance: 'CREDIT' },
  { code: LEDGER_ACCOUNTS.PROVIDER_FEES, name: 'Payment provider fees', type: 'EXPENSE', normalBalance: 'DEBIT' },
] as const;

/** Pure validation used by both the service and tests. */
export function assertBalancedLines(lines: LedgerLine[]): void {
  if (lines.length < 2) throw new Error('A ledger transaction needs at least two lines');
  let debits = 0;
  let credits = 0;
  for (const line of lines) {
    const debit = line.debitPaise ?? 0;
    const credit = line.creditPaise ?? 0;
    if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit) || debit < 0 || credit < 0) {
      throw new Error('Ledger amounts must be non-negative integer paise');
    }
    if (debit > 0 && credit > 0) throw new Error('A line cannot be both debit and credit');
    if (debit === 0 && credit === 0) throw new Error('A line must have a debit or credit value');
    debits += debit;
    credits += credit;
  }
  if (debits !== credits) throw new Error(`Unbalanced ledger transaction: debits ${debits}, credits ${credits}`);
  if (debits === 0) throw new Error('Zero-value ledger transactions are not allowed');
}

@Injectable()
export class LedgerService implements OnModuleInit {
  private readonly logger = new Logger(LedgerService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Ledger accounts must exist before the first capture can post. */
  async onModuleInit(): Promise<void> {
    try {
      await this.ensureAccounts(this.prisma);
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          level: 'error',
          msg: 'Ledger accounts could not be ensured at startup',
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  async ensureAccounts(tx: Prisma.TransactionClient): Promise<void> {
    for (const account of LEDGER_ACCOUNT_DEFINITIONS) {
      await tx.ledgerAccount.upsert({
        where: { code: account.code },
        create: account,
        update: { name: account.name },
      });
    }
  }

  async post(tx: Prisma.TransactionClient, input: PostLedgerInput) {
    assertBalancedLines(input.lines);

    const existing = await tx.ledgerTransaction.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: { entries: { include: { account: true } } },
    });
    if (existing) {
      if (existing.referenceType !== input.referenceType || existing.referenceId !== input.referenceId) {
        throw new Error('Ledger idempotency key reused for a different reference');
      }
      return existing;
    }

    const codes = [...new Set(input.lines.map((line) => line.accountCode))];
    const accounts = await tx.ledgerAccount.findMany({ where: { code: { in: codes } } });
    const byCode = new Map(accounts.map((account) => [account.code, account]));
    for (const code of codes) {
      if (!byCode.has(code)) throw new Error(`Missing ledger account: ${code}`);
    }

    return tx.ledgerTransaction.create({
      data: {
        type: input.type,
        referenceType: input.referenceType,
        referenceId: input.referenceId,
        description: input.description,
        idempotencyKey: input.idempotencyKey,
        entries: {
          create: input.lines.map((line) => ({
            accountId: byCode.get(line.accountCode)!.id,
            debitPaise: line.debitPaise ?? 0,
            creditPaise: line.creditPaise ?? 0,
          })),
        },
      },
      include: { entries: { include: { account: true } } },
    });
  }

  async postPaymentCaptured(
    tx: Prisma.TransactionClient,
    input: {
      orderId: string;
      paymentId: string;
      buyerTotalPaise: number;
      sellerNetPaise: number;
      platformGrossRevenuePaise: number;
      taxTotalPaise: number;
    },
  ) {
    return this.post(tx, {
      type: 'PAYMENT_CAPTURED',
      referenceType: 'ORDER',
      referenceId: input.orderId,
      description: 'Buyer payment captured into provider escrow',
      idempotencyKey: `payment-captured:${input.paymentId}`,
      lines: [
        { accountCode: LEDGER_ACCOUNTS.ESCROW_CASH, debitPaise: input.buyerTotalPaise },
        { accountCode: LEDGER_ACCOUNTS.SELLER_PAYABLE, creditPaise: input.sellerNetPaise },
        { accountCode: LEDGER_ACCOUNTS.PLATFORM_REVENUE, creditPaise: input.platformGrossRevenuePaise },
        { accountCode: LEDGER_ACCOUNTS.TAX_PAYABLE, creditPaise: input.taxTotalPaise },
      ],
    });
  }

  async postRefund(
    tx: Prisma.TransactionClient,
    input: {
      orderId: string;
      refundId: string;
      buyerTotalPaise: number;
      sellerNetPaise: number;
      platformGrossRevenuePaise: number;
      taxTotalPaise: number;
    },
  ) {
    return this.post(tx, {
      type: 'REFUND_ISSUED',
      referenceType: 'ORDER',
      referenceId: input.orderId,
      description: 'Refund to buyer, reversing seller, revenue and tax allocations',
      idempotencyKey: `refund:${input.refundId}`,
      lines: [
        { accountCode: LEDGER_ACCOUNTS.SELLER_PAYABLE, debitPaise: input.sellerNetPaise },
        { accountCode: LEDGER_ACCOUNTS.PLATFORM_REVENUE, debitPaise: input.platformGrossRevenuePaise },
        { accountCode: LEDGER_ACCOUNTS.TAX_PAYABLE, debitPaise: input.taxTotalPaise },
        { accountCode: LEDGER_ACCOUNTS.ESCROW_CASH, creditPaise: input.buyerTotalPaise },
      ],
    });
  }

  /** Captured funds for a cancelled order are a pass-through liability. */
  async postLateCapture(tx: Prisma.TransactionClient, input: { orderId: string; paymentId: string; amountPaise: number }) {
    return this.post(tx, {
      type: 'PAYMENT_CAPTURED',
      referenceType: 'ORDER',
      referenceId: input.orderId,
      description: 'Payment captured after reservation expired; held for refund',
      idempotencyKey: `late-capture:${input.paymentId}`,
      lines: [
        { accountCode: LEDGER_ACCOUNTS.ESCROW_CASH, debitPaise: input.amountPaise },
        { accountCode: LEDGER_ACCOUNTS.REFUND_PAYABLE, creditPaise: input.amountPaise },
      ],
    });
  }

  async postLateRefund(tx: Prisma.TransactionClient, input: { orderId: string; refundId: string; amountPaise: number }) {
    return this.post(tx, {
      type: 'REFUND_ISSUED',
      referenceType: 'ORDER',
      referenceId: input.orderId,
      description: 'Refund of late payment',
      idempotencyKey: `late-refund:${input.refundId}`,
      lines: [
        { accountCode: LEDGER_ACCOUNTS.REFUND_PAYABLE, debitPaise: input.amountPaise },
        { accountCode: LEDGER_ACCOUNTS.ESCROW_CASH, creditPaise: input.amountPaise },
      ],
    });
  }

  async postPayout(
    tx: Prisma.TransactionClient,
    input: { orderId: string; settlementId: string; amountPaise: number },
  ) {
    return this.post(tx, {
      type: 'SELLER_PAYOUT',
      referenceType: 'SETTLEMENT',
      referenceId: input.settlementId,
      description: 'Seller payout transferred from provider escrow',
      idempotencyKey: `settlement-payout:${input.settlementId}`,
      lines: [
        { accountCode: LEDGER_ACCOUNTS.SELLER_PAYABLE, debitPaise: input.amountPaise },
        { accountCode: LEDGER_ACCOUNTS.ESCROW_CASH, creditPaise: input.amountPaise },
      ],
    });
  }

  async balances(prisma: PrismaService | Prisma.TransactionClient = this.prisma) {
    const accounts = await prisma.ledgerAccount.findMany({ include: { entries: true } });
    return accounts.map((account) => {
      const debits = account.entries.reduce((sum, entry) => sum + entry.debitPaise, 0);
      const credits = account.entries.reduce((sum, entry) => sum + entry.creditPaise, 0);
      const balancePaise =
        account.type === 'ASSET' || account.type === 'EXPENSE' ? debits - credits : credits - debits;
      return {
        code: account.code,
        name: account.name,
        type: account.type,
        balancePaise,
      };
    });
  }

  async listTransactions(params: { cursorOffset: number; limit: number; referenceType?: string; referenceId?: string }) {
    const where = {
      ...(params.referenceType ? { referenceType: params.referenceType } : {}),
      ...(params.referenceId ? { referenceId: params.referenceId } : {}),
    };
    const rows = await this.prisma.ledgerTransaction.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: params.cursorOffset,
      take: params.limit + 1,
      include: { entries: { include: { account: true } } },
    });
    const hasMore = rows.length > params.limit;
    const data = hasMore ? rows.slice(0, params.limit) : rows;
    return {
      rows: data.map((transaction) => ({
        id: transaction.id,
        type: transaction.type,
        referenceType: transaction.referenceType,
        referenceId: transaction.referenceId,
        description: transaction.description,
        idempotencyKey: transaction.idempotencyKey,
        createdAt: transaction.createdAt.toISOString(),
        entries: transaction.entries.map((entry) => ({
          accountCode: entry.account.code,
          accountName: entry.account.name,
          debitPaise: entry.debitPaise,
          creditPaise: entry.creditPaise,
        })),
        balances:
          transaction.entries.reduce((sum, entry) => sum + entry.debitPaise, 0) ===
          transaction.entries.reduce((sum, entry) => sum + entry.creditPaise, 0),
      })),
      hasMore,
    };
  }
}
