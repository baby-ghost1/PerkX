export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'INVALID_STATE_TRANSITION'
  | 'COUPON_UNAVAILABLE'
  | 'COUPON_NOT_TRANSFERABLE'
  | 'COUPON_EXPIRED'
  | 'DUPLICATE_COUPON_CODE'
  | 'DUPLICATE_PROOF'
  | 'SELLER_NOT_VERIFIED'
  | 'SELLER_KYC_REQUIRED'
  | 'PAYMENT_FAILED'
  | 'PAYMENT_NOT_CONFIGURED'
  | 'PAYMENT_ALREADY_CAPTURED'
  | 'RESERVATION_EXPIRED'
  | 'RESERVATION_NOT_FOUND'
  | 'INSUFFICIENT_FUNDS'
  | 'ADMIN_MFA_REQUIRED'
  | 'MFA_REQUIRED'
  | 'MFA_INVALID'
  | 'FEATURE_DISABLED'
  | 'UPLOAD_REJECTED'
  | 'OUT_OF_STOCK'
  | 'INTERNAL_ERROR';

/**
 * Expected business failure. The API maps these to stable machine-readable
 * codes; anything else is treated as an internal error.
 */
export class DomainError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly statusCode = 400,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'DomainError';
  }

  static notFound(message = 'Resource not found'): DomainError {
    return new DomainError('NOT_FOUND', message, 404);
  }

  static unauthorized(message = 'Please sign in to continue'): DomainError {
    return new DomainError('UNAUTHORIZED', message, 401);
  }

  static forbidden(message = 'You do not have access to this resource'): DomainError {
    return new DomainError('FORBIDDEN', message, 403);
  }

  static conflict(code: ErrorCode, message: string, details?: unknown): DomainError {
    return new DomainError(code, message, 409, details);
  }

  static invalid(message: string, details?: unknown): DomainError {
    return new DomainError('VALIDATION_ERROR', message, 422, details);
  }
}
