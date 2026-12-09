import { ZodError } from 'zod';

export type RepositoryErrorCode =
  | 'NOT_FOUND'
  | 'VALIDATION_FAILED'
  | 'CONFLICT'
  | 'STORAGE_QUOTA_EXCEEDED'
  | 'DATABASE_UNAVAILABLE'
  | 'CORRUPTED_DATA'
  | 'CONFIRMATION_REQUIRED'
  | 'UNKNOWN';

export class RepositoryError extends Error {
  constructor(
    readonly code: RepositoryErrorCode,
    message: string,
    /** Field-level validation messages keyed by top-level field name. */
    readonly fieldErrors: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'RepositoryError';
  }
}

/** Normalizes Dexie, DOM and Zod failures into RepositoryError. */
export function toRepositoryError(error: unknown): RepositoryError {
  if (error instanceof RepositoryError) return error;
  if (error instanceof ZodError) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of error.issues) {
      const key = String(issue.path[0] ?? '_');
      fieldErrors[key] ??= issue.message;
    }
    return new RepositoryError('VALIDATION_FAILED', 'Some fields are invalid.', fieldErrors);
  }
  const name = innerName(error);
  switch (name) {
    case 'QuotaExceededError':
      return new RepositoryError(
        'STORAGE_QUOTA_EXCEEDED',
        'The browser has run out of storage space for this site. Free up space or remove large documents.',
      );
    case 'ConstraintError':
      return new RepositoryError('CONFLICT', 'A record with the same identity already exists.');
    case 'DatabaseClosedError':
    case 'OpenFailedError':
    case 'MissingAPIError':
    case 'InvalidStateError':
      return new RepositoryError('DATABASE_UNAVAILABLE', 'Local storage is not available right now.');
    default:
      return new RepositoryError('UNKNOWN', 'A local storage operation failed.');
  }
}

function innerName(error: unknown): string | undefined {
  let current: unknown = error;
  let last: string | undefined;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth += 1) {
    const name = (current as { name?: unknown }).name;
    if (typeof name === 'string') {
      last = name;
      if (name === 'QuotaExceededError' || name === 'ConstraintError') return name;
    }
    current = (current as { inner?: unknown }).inner;
  }
  return last;
}

/** Runs a repository operation and normalizes any failure. */
export async function guard<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw toRepositoryError(error);
  }
}
