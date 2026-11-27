import { SetMetadata } from '@nestjs/common';
import type { Role } from '@prisma/client';

export const IS_PUBLIC_KEY = 'perkx:isPublic';
export const OPTIONAL_AUTH_KEY = 'perkx:optionalAuth';
export const ALLOW_PENDING_MFA_KEY = 'perkx:allowPendingMfa';
export const ROLES_KEY = 'perkx:roles';

/** Route is reachable without a session. Invalid sessions are ignored. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Resolve a viewer when present, but allow anonymous access. */
export const OptionalAuth = () => SetMetadata(OPTIONAL_AUTH_KEY, true);

/** Allow an authenticated admin whose MFA is not yet verified (MFA flows only). */
export const AllowPendingMfa = () => SetMetadata(ALLOW_PENDING_MFA_KEY, true);

export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
