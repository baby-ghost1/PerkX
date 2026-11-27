import { Injectable } from '@nestjs/common';
import type { RiskLevel } from '@perkx/contracts';
import { PrismaService } from '../../common/prisma/prisma.module';
import { PolicyService } from './policy.service';

export interface VerificationCheck {
  key: string;
  label: string;
  passed: boolean;
  severity: 'INFO' | 'WARNING' | 'BLOCKER';
  detail?: string;
}

export interface VerificationEvaluation {
  checks: VerificationCheck[];
  blockers: VerificationCheck[];
  warnings: VerificationCheck[];
  riskScore: number;
  riskLevel: RiskLevel;
  reasons: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class AutomatedVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: PolicyService,
  ) {}

  async evaluate(couponId: string): Promise<VerificationEvaluation> {
    const coupon = await this.prisma.coupon.findUnique({
      where: { id: couponId },
      include: {
        brand: true,
        category: true,
        proofs: true,
        listing: true,
        seller: { include: { sellerProfile: true } },
      },
    });
    if (!coupon) throw new Error('Coupon not found for verification');

    const checks: VerificationCheck[] = [];
    const reasons: string[] = [];
    let riskScore = 0;
    const threshold = (level: RiskLevel) => {
      const rank = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 } as const;
      return rank[level];
    };
    let minimumRiskLevel: RiskLevel = 'LOW';

    const add = (
      key: string,
      label: string,
      passed: boolean,
      severity: VerificationCheck['severity'],
      detail: string | undefined,
      score: number,
      minimumLevel?: RiskLevel,
    ) => {
      checks.push({ key, label, passed, severity, detail });
      if (!passed) {
        riskScore += score;
        if (detail) reasons.push(detail);
        if (minimumLevel && threshold(minimumLevel) > threshold(minimumRiskLevel)) {
          minimumRiskLevel = minimumLevel;
        }
      }
    };

    // Attestation and evidence
    add(
      'attestation',
      'Transferability attestation',
      Boolean(coupon.transferabilityAttestedAt),
      'BLOCKER',
      'Seller has not attested that the coupon is unused and lawfully transferable.',
      25,
      'HIGH',
    );
    add(
      'proof',
      'Verification evidence',
      coupon.proofs.length > 0,
      'BLOCKER',
      'No proof of ownership/authenticity has been uploaded.',
      20,
      'HIGH',
    );

    // Expiry
    const daysToExpiry = Math.ceil((coupon.expiryAt.getTime() - Date.now()) / DAY_MS);
    add(
      'expiry',
      'Coupon expiry',
      daysToExpiry > 0,
      'BLOCKER',
      `Coupon expires in ${daysToExpiry} day(s) or has already expired.`,
      40,
      'CRITICAL',
    );
    if (daysToExpiry > 0 && daysToExpiry <= 7) {
      riskScore += daysToExpiry <= 2 ? 15 : 8;
      reasons.push(`Coupon expires very soon (${daysToExpiry} day(s)).`);
      minimumRiskLevel = threshold(minimumRiskLevel) < threshold('MEDIUM') ? 'MEDIUM' : minimumRiskLevel;
    }
    if (daysToExpiry > 730) {
      riskScore += 5;
      reasons.push('Expiry date is more than two years away.');
    }

    // Pricing sanity
    const asking = coupon.listing?.askingPricePaise ?? 0;
    const benefit = coupon.realizableBenefitPaise;
    if (asking <= 0) {
      add('pricing', 'Asking price', false, 'BLOCKER', 'Listing has no asking price.', 20, 'HIGH');
    } else if (asking > benefit) {
      add(
        'pricing',
        'Asking price vs realizable benefit',
        false,
        'BLOCKER',
        'Asking price is higher than the realizable benefit, so the buyer would not save money.',
        30,
        'HIGH',
      );
    } else {
      add('pricing', 'Asking price vs realizable benefit', true, 'INFO', undefined, 0);
      if (asking > benefit * 0.85) {
        riskScore += 8;
        reasons.push('Asking price is close to the full benefit, leaving a very small buyer saving.');
      }
      if (asking < benefit * 0.15) {
        riskScore += 10;
        reasons.push('Asking price is unusually low relative to the benefit.');
      }
    }

    const text = [coupon.title, coupon.description, coupon.restrictions ?? '', coupon.eligibilityDetails ?? ''].join('\n');
    const policyViolations = await this.policies.violations({
      type: coupon.type,
      brandSlug: coupon.brand.slug,
      brandId: coupon.brandId,
      text,
    });
    add(
      'policy',
      'Coupon eligibility policy',
      policyViolations.length === 0,
      'BLOCKER',
      policyViolations.map((violation) => violation.reason).join(' '),
      50,
      'CRITICAL',
    );

    // Duplicate code: schema uniqueness is the first line of defence; this is a defence in depth check.
    const duplicateCode = await this.prisma.coupon.findFirst({
      where: { codeHash: coupon.codeHash, id: { not: coupon.id } },
      select: { id: true },
    });
    add(
      'duplicate_code',
      'Duplicate coupon code',
      !duplicateCode,
      'BLOCKER',
      'This coupon code is linked to another listing on PerkX.',
      60,
      'CRITICAL',
    );

    // Duplicate evidence across listings is a strong fraud signal.
    let duplicateProof = false;
    if (coupon.proofs.length > 0) {
      const hashes = coupon.proofs.map((proof) => proof.sha256);
      const other = await this.prisma.couponProof.findFirst({
        where: { sha256: { in: hashes }, couponId: { not: coupon.id } },
        select: { id: true },
      });
      duplicateProof = Boolean(other);
    }
    add(
      'duplicate_proof',
      'Proof reuse detection',
      !duplicateProof,
      'BLOCKER',
      'The uploaded evidence appears on another listing.',
      60,
      'CRITICAL',
    );

    // Seller trust
    const seller = coupon.seller;
    add(
      'seller_kyc',
      'Seller KYC',
      seller.sellerProfile?.kycStatus === 'VERIFIED',
      'BLOCKER',
      'Seller KYC is not verified.',
      20,
      'HIGH',
    );
    add(
      'seller_email',
      'Seller email verification',
      Boolean(seller.emailVerifiedAt),
      'BLOCKER',
      'Seller email is not verified.',
      10,
      'MEDIUM',
    );
    const accountAgeDays = Math.floor((Date.now() - seller.createdAt.getTime()) / DAY_MS);
    if (accountAgeDays < 7) {
      riskScore += accountAgeDays < 1 ? 12 : 6;
      reasons.push(`Seller account is new (${accountAgeDays} day(s) old).`);
      minimumRiskLevel = threshold(minimumRiskLevel) < threshold('MEDIUM') ? 'MEDIUM' : minimumRiskLevel;
    }

    const rejectedCount = await this.prisma.coupon.count({
      where: { sellerId: coupon.sellerId, status: 'REJECTED' },
    });
    if (rejectedCount >= 2) {
      riskScore += Math.min(rejectedCount * 4, 20);
      reasons.push(`Seller has ${rejectedCount} previously rejected listing(s).`);
    }

    if (coupon.faceValuePaise >= 50_000_00) {
      riskScore += 10;
      reasons.push('High face-value coupon requires extra scrutiny.');
    }
    if (coupon.discountPercentBps && coupon.discountPercentBps > 9000) {
      riskScore += 8;
      reasons.push('Discount exceeds 90%, which is unusual.');
    }
    if (/test|sample|xxxx|123456/i.test(text)) {
      riskScore += 8;
      reasons.push('Listing text contains placeholder-like terms.');
    }

    if (coupon.proofs.length > 0) {
      const totalProofBytes = coupon.proofs.reduce((sum, proof) => sum + proof.sizeBytes, 0);
      if (totalProofBytes > 15 * 1024 * 1024) {
        riskScore += 3;
        reasons.push('Large amount of evidence submitted.');
      }
    }

    riskScore = Math.min(100, riskScore);
    let level: RiskLevel =
      riskScore >= 85 ? 'CRITICAL' : riskScore >= 60 ? 'HIGH' : riskScore >= 25 ? 'MEDIUM' : 'LOW';
    if (threshold(minimumRiskLevel) > threshold(level)) level = minimumRiskLevel;

    const blockers = checks.filter((check) => !check.passed && check.severity === 'BLOCKER');
    const warnings = checks.filter((check) => !check.passed && check.severity === 'WARNING');

    return { checks, blockers, warnings, riskScore, riskLevel: level, reasons };
  }
}
