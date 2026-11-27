import { Injectable } from '@nestjs/common';
import type { CouponType } from '@perkx/contracts';
import { PrismaService } from '../../common/prisma/prisma.module';
import { DomainError } from '../../common/errors/domain-error';

const INHERENTLY_NON_TRANSFERABLE = [
  /non[-\s]?transferable/i,
  /not\s+transferable/i,
  /cannot\s+be\s+(resold|transferred|assigned)/i,
  /account[-\s]?specific/i,
  /linked\s+to\s+your\s+account/i,
  /only\s+valid\s+for\s+the\s+original\s+account/i,
  /non[-\s]?assignable/i,
];

export interface PolicyViolation {
  policy: string;
  reason: string;
}

/**
 * Fail-closed statutory blocks. These remain in force even if the policy table
 * is empty or misconfigured; database policies can only add restrictions.
 */
const HARD_BLOCKED_TYPES: Partial<Record<CouponType, string>> = {
  GIFT_VOUCHER:
    'Gift vouchers and prepaid payment instruments are not listed while their resale treatment is under legal review.',
};

/**
 * Transferability policy gate. Possessing a code is never sufficient evidence
 * that it may be resold. Policies are database-driven and fail closed for
 * explicitly prohibited types and dangerous transferability language.
 */
@Injectable()
export class PolicyService {
  constructor(private readonly prisma: PrismaService) {}

  async violations(input: {
    type: CouponType;
    brandSlug: string;
    brandId: string;
    text: string;
  }): Promise<PolicyViolation[]> {
    const policies = await this.prisma.couponPolicy.findMany({ where: { active: true } });
    const violations: PolicyViolation[] = [];
    const haystack = input.text.toLowerCase();

    const hardBlock = HARD_BLOCKED_TYPES[input.type];
    if (hardBlock) {
      violations.push({ policy: 'Restricted instrument type', reason: hardBlock });
    }

    for (const policy of policies) {
      if (policy.type === 'TYPE_BLOCK' && policy.value.toUpperCase() === input.type) {
        violations.push({ policy: policy.name, reason: policy.reason });
      }
      if (
        policy.type === 'BRAND_BLOCK' &&
        (policy.value.toLowerCase() === input.brandSlug.toLowerCase() ||
          policy.value === input.brandId)
      ) {
        violations.push({ policy: policy.name, reason: policy.reason });
      }
      if (policy.type === 'KEYWORD_BLOCK' && haystack.includes(policy.value.toLowerCase())) {
        violations.push({ policy: policy.name, reason: policy.reason });
      }
    }

    if (INHERENTLY_NON_TRANSFERABLE.some((pattern) => pattern.test(input.text))) {
      violations.push({
        policy: 'Transferability language',
        reason:
          'The listing states or implies the coupon is tied to an account or cannot be transferred. Such coupons cannot be listed.',
      });
    }

    return violations;
  }

  async assertTransferable(input: {
    type: CouponType;
    brandSlug: string;
    brandId: string;
    text: string;
  }): Promise<void> {
    const violations = await this.violations(input);
    if (violations.length > 0) {
      throw new DomainError(
        'COUPON_NOT_TRANSFERABLE',
        violations[0]!.reason,
        422,
        { policy: violations[0]!.policy, violations },
      );
    }
  }
}
