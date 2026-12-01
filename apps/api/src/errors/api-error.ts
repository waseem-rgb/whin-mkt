import type { ErrorCode } from './messages.js';

/** A problem with one field of the request, e.g. a missing name. */
export type FieldProblem = { field: string; code: ErrorCode };

/**
 * An error the caller can fix, sent in the standard error format (see ApiErrorFilter):
 * a machine code plus a message in the caller's language.
 */
export class ApiError extends Error {
  override name = 'ApiError';

  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    readonly fields: FieldProblem[] = [],
    /** Extra answer headers, e.g. Retry-After on a 429 (M00-10). */
    readonly headers: Record<string, string> = {},
    /** M01-01: extra facts for the caller, e.g. the existing contact a duplicate matches. */
    readonly details?: Record<string, unknown>,
  ) {
    super(code);
  }

  static notFound(): ApiError {
    return new ApiError(404, 'not_found');
  }

  static forbidden(): ApiError {
    return new ApiError(403, 'forbidden');
  }

  static conflict(): ApiError {
    return new ApiError(409, 'conflict');
  }

  static invalidFields(fields: FieldProblem[]): ApiError {
    return new ApiError(400, 'validation_failed', fields);
  }
}
