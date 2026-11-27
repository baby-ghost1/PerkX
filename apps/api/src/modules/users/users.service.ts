import { Injectable } from '@nestjs/common';
import type { UpdateProfileInput } from '@perkx/contracts';
import { PrismaService } from '../../common/prisma/prisma.module';
import { DomainError } from '../../common/errors/domain-error';
import { toUserDto } from '../../common/users/user.mapper';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { roles: true, profile: true, sellerProfile: true },
    });
    if (!user) throw DomainError.notFound('Account not found');
    return {
      user: toUserDto(user),
      profile: {
        city: user.profile?.city ?? null,
        state: user.profile?.state ?? null,
        pincode: user.profile?.pincode ?? null,
        marketingOptIn: user.profile?.marketingOptIn ?? false,
      },
      seller: user.sellerProfile
        ? {
            id: user.sellerProfile.id,
            displayName: user.sellerProfile.displayName,
            kycStatus: user.sellerProfile.kycStatus,
            verifiedAt: user.sellerProfile.verifiedAt?.toISOString() ?? null,
            ratingAverage:
              user.sellerProfile.ratingCount > 0
                ? Number((user.sellerProfile.ratingSum / user.sellerProfile.ratingCount).toFixed(2))
                : null,
            completedSales: user.sellerProfile.completedSales,
          }
        : null,
    };
  }

  async updateProfile(userId: string, input: UpdateProfileInput) {
    if (input.phone) {
      const phoneOwner = await this.prisma.user.findUnique({ where: { phone: input.phone } });
      if (phoneOwner && phoneOwner.id !== userId) {
        throw DomainError.conflict('CONFLICT', 'This mobile number is already linked to another account');
      }
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(input.phone ? { phone: input.phone } : {}),
        },
      });
      if (input.city !== undefined || input.state !== undefined || input.pincode !== undefined) {
        await tx.userProfile.upsert({
          where: { userId },
          create: {
            userId,
            city: input.city ?? null,
            state: input.state ?? null,
            pincode: input.pincode ?? null,
          },
          update: {
            ...(input.city !== undefined ? { city: input.city } : {}),
            ...(input.state !== undefined ? { state: input.state } : {}),
            ...(input.pincode !== undefined ? { pincode: input.pincode } : {}),
          },
        });
      }
    });
    return this.getProfile(userId);
  }
}
