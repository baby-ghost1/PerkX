import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  CouponSummaryDto,
  CreateCouponInput,
  FeeBreakdownDto,
  UpdateCouponInput,
} from '@perkx/contracts';
import { PrismaService } from '../../common/prisma/prisma.module';
import { DomainError } from '../../common/errors/domain-error';
import { CryptoService } from '../../common/security/crypto.service';
import { StorageService } from '../../common/storage/storage.service';
import { AuditService } from '../../common/audit/audit.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import { slugify } from '../../common/utils/identifiers';
import { decodeCursor, toPage } from '../../common/utils/pagination';
import { FeeService } from '../pricing/fee.service';
import { AutomatedVerificationService } from '../verification/automated-verification.service';
import { PolicyService } from '../verification/policy.service';
import { assertCouponTransition, realizableBenefitPaise } from './coupon-state';
import {
  couponDetailInclude,
  couponSummaryInclude,
  mapCouponDetail,
  mapCouponSummary,
} from './coupon.mapper';

const EDITABLE_STATUSES = ['DRAFT', 'REJECTED'] as const;
const PROOF_STATUSES = ['DRAFT', 'REJECTED', 'SUBMITTED'] as const;
const MAX_PROOFS = 6;

@Injectable()
export class CouponsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly fees: FeeService,
    private readonly policies: PolicyService,
    private readonly verification: AutomatedVerificationService,
  ) {}

  async create(userId: string, input: CreateCouponInput) {
    const seller = await this.requireSeller(userId);
    const [brand, category] = await Promise.all([
      this.prisma.brand.findUnique({ where: { id: input.brandId } }),
      this.prisma.category.findUnique({ where: { id: input.categoryId } }),
    ]);
    if (!brand || !brand.active) throw DomainError.invalid('Select an active brand');
    if (!category || !category.active) throw DomainError.invalid('Select an active category');

    const text = [input.title, input.description, input.restrictions ?? '', input.eligibilityDetails ?? ''].join('\n');
    await this.policies.assertTransferable({
      type: input.type,
      brandSlug: brand.slug,
      brandId: brand.id,
      text,
    });

    const benefit = realizableBenefitPaise(input.faceValuePaise, input.maxDiscountPaise);
    if (input.askingPricePaise > benefit) {
      throw DomainError.invalid(
        `Asking price cannot exceed the realizable benefit of ₹${(benefit / 100).toFixed(2)}. Buyers must save money.`,
      );
    }
    if (input.askingPricePaise < 100) throw DomainError.invalid('Asking price must be at least ₹1');

    const codeHash = this.crypto.couponCodeHash(input.code);
    const existingCode = await this.prisma.coupon.findUnique({ where: { codeHash } });
    if (existingCode) {
      throw DomainError.conflict(
        'DUPLICATE_COUPON_CODE',
        'This coupon code is already listed on PerkX. A code can only be sold once.',
      );
    }

    const coupon = await this.prisma.$transaction(async (tx) => {
      const created = await tx.coupon.create({
        data: {
          sellerId: userId,
          brandId: input.brandId,
          categoryId: input.categoryId,
          title: input.title,
          slug: slugify(input.title),
          description: input.description,
          type: input.type,
          faceValuePaise: input.faceValuePaise,
          maxDiscountPaise: input.maxDiscountPaise ?? null,
          minPurchasePaise: input.minPurchasePaise ?? null,
          discountPercentBps: input.discountPercentBps ?? null,
          realizableBenefitPaise: benefit,
          potentialSavingsPaise: benefit - input.askingPricePaise,
          expiryAt: new Date(input.expiryAt),
          eligibilityType: input.eligibilityType,
          eligibilityDetails: input.eligibilityDetails ?? null,
          restrictions: input.restrictions ?? null,
          status: 'DRAFT',
          codeEncrypted: this.crypto.encryptCouponCode(input.code),
          codeHash,
          transferabilityAttestedAt: new Date(),
          listing: {
            create: {
              status: 'DRAFT',
              askingPricePaise: input.askingPricePaise,
              minAcceptablePayoutPaise: input.minAcceptablePayoutPaise ?? null,
            },
          },
          priceHistory: {
            create: {
              pricePaise: input.askingPricePaise,
              source: 'SELLER_INITIAL',
              actorId: userId,
            },
          },
          ...(input.restrictions
            ? { restrictionItems: { create: { key: 'TEXT', value: input.restrictions } } }
            : {}),
        },
        include: { listing: true },
      });
      await this.audit.record(
        {
          actorId: userId,
          actorEmail: seller.email,
          action: 'COUPON_DRAFT_CREATED',
          entityType: 'Coupon',
          entityId: created.id,
          after: {
            brand: brand.name,
            faceValuePaise: input.faceValuePaise,
            askingPricePaise: input.askingPricePaise,
          },
        },
        tx,
      );
      return created;
    });

    return this.manage(userId, coupon.id);
  }

  async update(userId: string, couponId: string, input: UpdateCouponInput) {
    const seller = await this.requireSeller(userId);
    const coupon = await this.prisma.coupon.findFirst({
      where: { id: couponId, sellerId: userId, deletedAt: null },
      include: { listing: true, brand: true },
    });
    if (!coupon) throw DomainError.notFound('Listing not found');
    if (!EDITABLE_STATUSES.includes(coupon.status as (typeof EDITABLE_STATUSES)[number])) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'Only draft or rejected listings can be edited. Withdraw the listing to start over.',
        409,
      );
    }
    if (!coupon.listing) throw new Error('Listing row missing for coupon');

    if (input.categoryId) {
      const category = await this.prisma.category.findUnique({ where: { id: input.categoryId } });
      if (!category || !category.active) throw DomainError.invalid('Select an active category');
    }

    const faceValuePaise = input.faceValuePaise ?? coupon.faceValuePaise;
    const maxDiscountPaise =
      input.maxDiscountPaise !== undefined ? input.maxDiscountPaise : coupon.maxDiscountPaise;
    const benefit = realizableBenefitPaise(faceValuePaise, maxDiscountPaise);
    const askingPricePaise = input.askingPricePaise ?? coupon.listing.askingPricePaise;
    if (askingPricePaise > benefit) {
      throw DomainError.invalid(
        `Asking price cannot exceed the realizable benefit of ₹${(benefit / 100).toFixed(2)}.`,
      );
    }
    const minPayout =
      input.minAcceptablePayoutPaise !== undefined
        ? input.minAcceptablePayoutPaise
        : coupon.listing.minAcceptablePayoutPaise;
    if (minPayout && minPayout > askingPricePaise) {
      throw DomainError.invalid('Minimum payout cannot exceed the asking price');
    }

    let codeFields: { codeEncrypted: string; codeHash: string } | null = null;
    if (input.code) {
      const codeHash = this.crypto.couponCodeHash(input.code);
      const duplicate = await this.prisma.coupon.findFirst({
        where: { codeHash, id: { not: coupon.id } },
        select: { id: true },
      });
      if (duplicate) {
        throw DomainError.conflict(
          'DUPLICATE_COUPON_CODE',
          'This coupon code is already listed on PerkX. A code can only be sold once.',
        );
      }
      codeFields = { codeEncrypted: this.crypto.encryptCouponCode(input.code), codeHash };
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.coupon.update({
        where: { id: coupon.id },
        data: {
          ...(input.title ? { title: input.title } : {}),
          ...(input.description ? { description: input.description } : {}),
          ...(input.categoryId ? { categoryId: input.categoryId } : {}),
          ...(input.faceValuePaise !== undefined ? { faceValuePaise } : {}),
          ...(input.maxDiscountPaise !== undefined ? { maxDiscountPaise } : {}),
          ...(input.minPurchasePaise !== undefined ? { minPurchasePaise: input.minPurchasePaise } : {}),
          ...(input.discountPercentBps !== undefined ? { discountPercentBps: input.discountPercentBps } : {}),
          ...(input.expiryAt ? { expiryAt: new Date(input.expiryAt) } : {}),
          ...(input.eligibilityType ? { eligibilityType: input.eligibilityType } : {}),
          ...(input.eligibilityDetails !== undefined ? { eligibilityDetails: input.eligibilityDetails } : {}),
          ...(input.restrictions !== undefined ? { restrictions: input.restrictions } : {}),
          realizableBenefitPaise: benefit,
          potentialSavingsPaise: benefit - askingPricePaise,
          ...(codeFields ?? {}),
        },
      });
      await tx.couponListing.update({
        where: { couponId: coupon.id },
        data: {
          askingPricePaise,
          ...(input.minAcceptablePayoutPaise !== undefined
            ? { minAcceptablePayoutPaise: input.minAcceptablePayoutPaise }
            : {}),
        },
      });
      if (askingPricePaise !== coupon.listing!.askingPricePaise) {
        await tx.priceHistory.create({
          data: {
            couponId: coupon.id,
            pricePaise: askingPricePaise,
            source: 'SELLER_UPDATE',
            actorId: userId,
          },
        });
      }
      await this.audit.record(
        {
          actorId: userId,
          actorEmail: seller.email,
          action: 'COUPON_UPDATED',
          entityType: 'Coupon',
          entityId: coupon.id,
          before: { askingPricePaise: coupon.listing!.askingPricePaise, faceValuePaise: coupon.faceValuePaise },
          after: { askingPricePaise, faceValuePaise, codeChanged: Boolean(codeFields) },
        },
        tx,
      );
    });

    return this.manage(userId, coupon.id);
  }

  async submit(userId: string, couponId: string) {
    const seller = await this.requireSeller(userId);
    if (seller.sellerProfile?.kycStatus !== 'VERIFIED') {
      throw new DomainError(
        'SELLER_KYC_REQUIRED',
        'Complete seller verification before submitting a listing for review.',
        403,
      );
    }
    const coupon = await this.prisma.coupon.findFirst({
      where: { id: couponId, sellerId: userId, deletedAt: null },
      include: { proofs: true, brand: true, listing: true },
    });
    if (!coupon) throw DomainError.notFound('Listing not found');
    if (!['DRAFT', 'REJECTED'].includes(coupon.status)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'This listing has already been submitted', 409);
    }
    if (coupon.expiryAt.getTime() <= Date.now()) {
      throw new DomainError('COUPON_EXPIRED', 'Update the expiry date before submitting', 422);
    }
    if (coupon.proofs.length === 0) {
      throw DomainError.invalid('Upload at least one proof of ownership before submitting');
    }
    if (!coupon.listing) throw new Error('Listing row missing for coupon');

    const evaluation = await this.verification.evaluate(coupon.id);
    await this.prisma.$transaction(async (tx) => {
      await tx.coupon.update({
        where: { id: coupon.id },
        data: {
          riskScore: evaluation.riskScore,
          riskLevel: evaluation.riskLevel,
          riskReasons: evaluation.reasons as Prisma.InputJsonValue,
        },
      });
      await tx.couponVerification.create({
        data: {
          couponId: coupon.id,
          automatedChecks: {
            checks: evaluation.checks,
            reasons: evaluation.reasons,
          } as unknown as Prisma.InputJsonValue,
          riskScore: evaluation.riskScore,
          riskLevel: evaluation.riskLevel,
        },
      });
      await tx.riskAssessment.create({
        data: {
          couponId: coupon.id,
          userId,
          score: evaluation.riskScore,
          level: evaluation.riskLevel,
          reasons: evaluation.reasons as Prisma.InputJsonValue,
        },
      });
    });

    if (evaluation.blockers.length > 0) {
      throw new DomainError(
        'VALIDATION_ERROR',
        'Automated checks found issues that must be fixed before review',
        422,
        {
          riskLevel: evaluation.riskLevel,
          blockers: evaluation.blockers.map((blocker) => ({
            key: blocker.key,
            label: blocker.label,
            detail: blocker.detail,
          })),
        },
      );
    }

    await this.prisma.$transaction(async (tx) => {
      assertCouponTransition(coupon.status, 'SUBMITTED');
      await tx.coupon.update({
        where: { id: coupon.id },
        data: {
          status: 'SUBMITTED',
          submittedAt: new Date(),
          transferabilityAttestedAt: new Date(),
        },
      });
      await tx.couponListing.update({
        where: { couponId: coupon.id },
        data: { status: 'PAUSED' },
      });
      await this.outbox.enqueue(tx, {
        type: 'listing.submitted',
        aggregateType: 'Coupon',
        aggregateId: coupon.id,
        payload: { couponId: coupon.id, sellerId: userId, riskLevel: evaluation.riskLevel },
      });
      await this.audit.record(
        {
          actorId: userId,
          actorEmail: seller.email,
          action: 'COUPON_SUBMITTED',
          entityType: 'Coupon',
          entityId: coupon.id,
          after: { riskLevel: evaluation.riskLevel, riskScore: evaluation.riskScore },
        },
        tx,
      );
    });

    return this.manage(userId, coupon.id);
  }

  async withdraw(userId: string, couponId: string) {
    const seller = await this.requireSeller(userId);
    const coupon = await this.prisma.coupon.findFirst({
      where: { id: couponId, sellerId: userId, deletedAt: null },
      include: { listing: true, reservations: { where: { status: 'ACTIVE' } } },
    });
    if (!coupon) throw DomainError.notFound('Listing not found');
    if (!['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'PUBLISHED', 'REJECTED'].includes(coupon.status)) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'This listing cannot be withdrawn in its current state',
        409,
      );
    }
    if (coupon.reservations.length > 0) {
      throw DomainError.conflict(
        'CONFLICT',
        'A buyer is currently paying for this listing. Wait for the reservation to finish.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      assertCouponTransition(coupon.status, 'WITHDRAWN');
      await tx.coupon.update({ where: { id: coupon.id }, data: { status: 'WITHDRAWN' } });
      if (coupon.listing) {
        await tx.couponListing.update({
          where: { couponId: coupon.id },
          data: { status: 'CLOSED' },
        });
      }
      await this.audit.record(
        {
          actorId: userId,
          actorEmail: seller.email,
          action: 'COUPON_WITHDRAWN',
          entityType: 'Coupon',
          entityId: coupon.id,
        },
        tx,
      );
    });
    return this.manage(userId, coupon.id);
  }

  async addProof(
    userId: string,
    couponId: string,
    kind: 'SCREENSHOT' | 'PDF' | 'EMAIL' | 'OTHER',
    file: { buffer: Buffer; originalname: string; mimetype: string },
  ) {
    const seller = await this.requireSeller(userId);
    const coupon = await this.prisma.coupon.findFirst({
      where: { id: couponId, sellerId: userId, deletedAt: null },
      include: { proofs: true },
    });
    if (!coupon) throw DomainError.notFound('Listing not found');
    if (!PROOF_STATUSES.includes(coupon.status as (typeof PROOF_STATUSES)[number])) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'Proofs can only be changed while the listing is a draft, rejected, or awaiting review',
        409,
      );
    }
    if (coupon.proofs.length >= MAX_PROOFS) {
      throw DomainError.invalid(`You can attach at most ${MAX_PROOFS} proof files`);
    }

    const stored = await this.storage.savePrivate(file.buffer, file.originalname, file.mimetype);
    try {
      const duplicate = await this.prisma.couponProof.findFirst({
        where: { sha256: stored.sha256, couponId: { not: coupon.id } },
        select: { id: true },
      });
      if (duplicate) {
        throw DomainError.conflict(
          'DUPLICATE_PROOF',
          'This exact evidence file is already attached to another listing.',
        );
      }
      const sameFile = coupon.proofs.some((proof) => proof.sha256 === stored.sha256);
      if (sameFile) throw DomainError.conflict('DUPLICATE_PROOF', 'This file has already been attached');

      const proof = await this.prisma.couponProof.create({
        data: {
          couponId: coupon.id,
          kind,
          storageKey: stored.storageKey,
          fileName: file.originalname.slice(0, 180) || 'proof',
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
        },
      });
      await this.audit.record({
        actorId: userId,
        actorEmail: seller.email,
        action: 'COUPON_PROOF_UPLOADED',
        entityType: 'CouponProof',
        entityId: proof.id,
        after: { couponId: coupon.id, kind, mimeType: proof.mimeType, sizeBytes: proof.sizeBytes },
      });
      return {
        id: proof.id,
        kind: proof.kind,
        fileName: proof.fileName,
        mimeType: proof.mimeType,
        sizeBytes: proof.sizeBytes,
        createdAt: proof.createdAt.toISOString(),
      };
    } catch (error) {
      await this.storage.deletePrivate(stored.storageKey);
      throw error;
    }
  }

  async deleteProof(userId: string, couponId: string, proofId: string) {
    const coupon = await this.prisma.coupon.findFirst({
      where: { id: couponId, sellerId: userId, deletedAt: null },
    });
    if (!coupon) throw DomainError.notFound('Listing not found');
    if (!PROOF_STATUSES.includes(coupon.status as (typeof PROOF_STATUSES)[number])) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'Proofs cannot be changed at this stage', 409);
    }
    const proof = await this.prisma.couponProof.findFirst({
      where: { id: proofId, couponId: coupon.id },
    });
    if (!proof) throw DomainError.notFound('Proof not found');
    await this.prisma.couponProof.delete({ where: { id: proof.id } });
    await this.storage.deletePrivate(proof.storageKey);
    return { deleted: true };
  }

  async readProof(userId: string, roles: string[], couponId: string, proofId: string) {
    const proof = await this.prisma.couponProof.findFirst({
      where: { id: proofId, couponId },
      include: { coupon: { select: { sellerId: true } } },
    });
    if (!proof) throw DomainError.notFound('Proof not found');
    const isAdmin = roles.includes('ADMIN') || roles.includes('SUPER_ADMIN');
    if (proof.coupon.sellerId !== userId && !isAdmin) {
      throw DomainError.forbidden();
    }
    const buffer = await this.storage.readPrivate(proof.storageKey);
    return { buffer, mimeType: proof.mimeType, fileName: proof.fileName };
  }

  async listMine(userId: string, query: { status?: string; cursor?: string; limit: number }) {
    const offset = decodeCursor(query.cursor);
    const rows = await this.prisma.coupon.findMany({
      where: {
        sellerId: userId,
        deletedAt: null,
        ...(query.status ? { status: query.status as never } : {}),
      },
      include: couponSummaryInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: offset,
      take: query.limit + 1,
    });
    const page = toPage(rows, query.limit, offset);
    return {
      data: page.data.map(mapCouponSummary) as CouponSummaryDto[],
      meta: page.meta,
    };
  }

  async manage(userId: string, couponId: string) {
    const coupon = await this.prisma.coupon.findFirst({
      where: { id: couponId, sellerId: userId, deletedAt: null },
      include: {
        ...couponDetailInclude,
        proofs: { orderBy: { createdAt: 'desc' } },
        verifications: { orderBy: { createdAt: 'desc' }, take: 10 },
        restrictionItems: true,
      },
    });
    if (!coupon) throw DomainError.notFound('Listing not found');

    const config = await this.fees.getActiveConfig();
    const fee = this.fees.calculate(coupon.listing?.askingPricePaise ?? 100, config);
    const buyerQuote: FeeBreakdownDto = fee;

    const editable = EDITABLE_STATUSES.includes(coupon.status as (typeof EDITABLE_STATUSES)[number]);
    return {
      coupon: mapCouponDetail(coupon, buyerQuote, userId),
      listing: {
        status: coupon.listing?.status ?? null,
        askingPricePaise: coupon.listing?.askingPricePaise ?? 0,
        minAcceptablePayoutPaise: coupon.listing?.minAcceptablePayoutPaise ?? null,
        suggestedPricePaise: coupon.listing?.suggestedPricePaise ?? null,
        pricingModelVersion: coupon.listing?.pricingModelVersion ?? null,
      },
      proofs: coupon.proofs.map((proof) => ({
        id: proof.id,
        kind: proof.kind,
        fileName: proof.fileName,
        mimeType: proof.mimeType,
        sizeBytes: proof.sizeBytes,
        createdAt: proof.createdAt.toISOString(),
        reviewedAt: proof.reviewedAt?.toISOString() ?? null,
        rejectedReason: proof.rejectedReason,
      })),
      verifications: coupon.verifications.map((verification) => ({
        id: verification.id,
        decision: verification.decision,
        reason: verification.reason,
        sellerMessage: verification.sellerMessage,
        riskScore: verification.riskScore,
        riskLevel: verification.riskLevel,
        createdAt: verification.createdAt.toISOString(),
        reviewedAt: verification.reviewedAt?.toISOString() ?? null,
        checks: (verification.automatedChecks as { checks?: unknown } | null)?.checks ?? [],
      })),
      codeMasked: '••••••••',
      canEdit: editable,
      canSubmit: editable,
      canWithdraw: ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'PUBLISHED', 'REJECTED'].includes(
        coupon.status,
      ),
    };
  }

  async summaryForSeller(userId: string, couponId: string): Promise<CouponSummaryDto> {
    const coupon = await this.prisma.coupon.findFirstOrThrow({
      where: { id: couponId, sellerId: userId },
      include: couponSummaryInclude,
    });
    return mapCouponSummary(coupon);
  }

  private async requireSeller(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { sellerProfile: true },
    });
    if (!user) throw DomainError.notFound('Account not found');
    if (!user.emailVerifiedAt) {
      throw new DomainError('FORBIDDEN', 'Verify your email before listing a coupon', 403);
    }
    if (!user.sellerProfile) {
      throw new DomainError(
        'SELLER_KYC_REQUIRED',
        'Complete seller onboarding before listing a coupon',
        403,
      );
    }
    if (user.sellerProfile.kycStatus === 'SUSPENDED') {
      throw new DomainError('FORBIDDEN', 'Your seller account is suspended', 403);
    }
    if (user.sellerProfile.kycStatus === 'REJECTED') {
      throw new DomainError(
        'SELLER_KYC_REQUIRED',
        'Your seller application was rejected. Update your details and re-apply.',
        403,
      );
    }
    return user;
  }
}
