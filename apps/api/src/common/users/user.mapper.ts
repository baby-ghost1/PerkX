import type { Role } from '@prisma/client';
import type { UserDto } from '@perkx/contracts';
import type { SafeUser } from '../../common/auth/auth.types';

export function toUserDto(user: {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  status: string;
  emailVerifiedAt: Date | null;
  mfaEnabled: boolean;
  createdAt: Date;
  roles: { role: Role }[] | Role[];
}): UserDto {
  const roles = user.roles.map((entry) => (typeof entry === 'string' ? entry : entry.role));
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    roles,
    status: user.status as UserDto['status'],
    emailVerified: Boolean(user.emailVerifiedAt),
    mfaEnabled: user.mfaEnabled,
    createdAt: user.createdAt.toISOString(),
  };
}

export function toSafeUser(user: {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  roles: { role: Role }[];
  status: string;
  emailVerifiedAt: Date | null;
  mfaEnabled: boolean;
  createdAt: Date;
}): SafeUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    phone: user.phone,
    roles: user.roles.map((entry) => entry.role),
    status: user.status,
    emailVerifiedAt: user.emailVerifiedAt,
    mfaEnabled: user.mfaEnabled,
    createdAt: user.createdAt,
  };
}
