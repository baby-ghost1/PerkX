import type { Role, SellerProfile, User } from '@prisma/client';
import type { SellerProfileDto, SellerSummaryDto } from '@perkx/contracts';

export function mapSellerProfile(profile: SellerProfile): SellerProfileDto {
  return {
    id: profile.id,
    userId: profile.userId,
    displayName: profile.displayName,
    bio: profile.bio,
    kycStatus: profile.kycStatus,
    rejectionReason: profile.rejectionReason,
    verifiedAt: profile.verifiedAt?.toISOString() ?? null,
    ratingAverage:
      profile.ratingCount > 0 ? Number((profile.ratingSum / profile.ratingCount).toFixed(2)) : null,
    completedSales: profile.completedSales,
    createdAt: profile.createdAt.toISOString(),
  };
}

export function sellerSummary(seller: {
  createdAt: Date;
  sellerProfile: Pick<SellerProfile, 'displayName' | 'kycStatus' | 'ratingSum' | 'ratingCount' | 'completedSales'> | null;
}): SellerSummaryDto | null {
  if (!seller.sellerProfile) return null;
  return {
    displayName: seller.sellerProfile.displayName,
    verified: seller.sellerProfile.kycStatus === 'VERIFIED',
    ratingAverage:
      seller.sellerProfile.ratingCount > 0
        ? Number((seller.sellerProfile.ratingSum / seller.sellerProfile.ratingCount).toFixed(2))
        : null,
    completedSales: seller.sellerProfile.completedSales,
    memberSince: seller.createdAt.toISOString(),
  };
}
