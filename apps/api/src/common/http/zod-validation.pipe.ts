import type { PipeTransform } from '@nestjs/common';
import { ZodType } from 'zod';
import { DomainError } from '../errors/domain-error';

/** Validates an input with a shared Zod schema and replaces it with parsed output. */
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        'Some inputs are invalid',
        422,
        result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      );
    }
    return result.data;
  }
}
