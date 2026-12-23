/**
 * SDK pagination helpers — offset, cursor, and total count.
 *
 * Provides reusable typed helpers for server-side and client-side pagination
 * so that every list endpoint in the SDK supports consistent offset/limit
 * and cursor-based access with correct metadata.
 *
 * @module
 */

import { InvalidCursorError, InvalidPaginationOptionsError } from './errors';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Options for paginating a list. */
export interface PaginationOptions {
  /**
   * Maximum number of items to return in this page. Alias for {@link limit};
   * when both are set, `limit` wins.
   */
  pageSize?: number;
  /** Maximum number of items to return in this page. */
  limit?: number;
  /** Number of items to skip from the start of the sorted result list. */
  offset?: number;
  /** Opaque cursor returned by the previous page, if any. */
  cursor?: string | undefined;
}

/** A page of items plus the metadata needed to fetch surrounding pages. */
export interface PaginatedResult<T> {
  /** The items in this page. */
  readonly items: T[];
  /**
   * Opaque cursor for the next page, or `null` when this is the last page.
   * Pass this value back as `cursor` on the next call to continue forward.
   */
  readonly nextCursor: string | null;
  /**
   * Opaque cursor for the previous page, or `null` when this is the first page.
   */
  readonly prevCursor: string | null;
  /** The offset of the first item in this page within the full result set. */
  readonly offset: number;
  /** The page size limit that was applied (the `limit` or `pageSize` value). */
  readonly limit: number | undefined;
  /**
   * Total number of items across all pages, when known.
   * `undefined` when the total is not available (e.g. live streams).
   */
  readonly total: number | undefined;
  /** Whether there are more items after this page. */
  readonly hasMore: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Resolves the effective page size from pagination options.
 *
 * `limit` takes precedence over `pageSize`. When neither is set, returns
 * `undefined` (meaning "no limit" / "return everything").
 */
export function resolvePageSize(options: PaginationOptions): number | undefined {
  const { limit, pageSize } = options;
  if (limit !== undefined) {
    return normalizeNonNegativeInteger(limit, 'limit') ?? undefined;
  }
  if (pageSize !== undefined) {
    return normalizeNonNegativeInteger(pageSize, 'pageSize') ?? undefined;
  }
  return undefined;
}

/**
 * Parses a cursor string into a numeric index.
 *
 * Cursors are encoded as decimal string indices into the full sorted result
 * list. Throws {@link InvalidCursorError} when the cursor is not a valid
 * non-negative integer string.
 */
export function parseCursor(cursor: string): number {
  const trimmed = cursor.trim();
  if (trimmed.length === 0) {
    throw new InvalidCursorError(cursor, 'cursor must not be empty');
  }
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 0) {
    throw new InvalidCursorError(
      cursor,
      `cursor must be a non-negative integer, got "${trimmed}"`,
    );
  }
  return num;
}

/**
 * Coerces a value to a non-negative integer, or returns `undefined` when the
 * value is `null`/`undefined`.
 *
 * Throws {@link InvalidPaginationOptionsError} when the value is not a
 * non-negative integer.
 */
export function normalizeNonNegativeInteger(
  value: number | null | undefined,
  optionName: string,
): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!Number.isInteger(value) || value < 0) {
    throw new InvalidPaginationOptionsError(optionName, value);
  }
  return value;
}

/**
 * Normalises a stream chunk size, defaulting to 20 when not set.
 *
 * Throws {@link InvalidPaginationOptionsError} when the value is not a
 * positive integer.
 */
export function normalizeStreamChunkSize(chunkSize?: number): number {
  if (chunkSize === undefined) {
    return 20;
  }
  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    throw new InvalidPaginationOptionsError('chunkSize', chunkSize);
  }
  return chunkSize;
}

/**
 * Normalises an optional stream limit. Passing `0` is treated as "no limit".
 *
 * Throws {@link InvalidPaginationOptionsError} when the value is not a
 * non-negative integer or is `null`/`undefined`.
 */
export function normalizeStreamLimit(limit?: number): number | undefined {
  if (limit === undefined) {
    return undefined;
  }
  if (!Number.isInteger(limit) || limit < 0) {
    throw new InvalidPaginationOptionsError('limit', limit);
  }
  return limit === 0 ? undefined : limit;
}

// ---------------------------------------------------------------------------
// Main paginate function
// ---------------------------------------------------------------------------

/**
 * Applies pagination to an array, returning either the plain array (when no
 * pagination options are supplied) or a {@link PaginatedResult} with cursor
 * and total metadata.
 *
 * This is the core pagination primitive used by every paginated SDK method.
 *
 * @param items - The full (unpaginated) result set.
 * @param options - Pagination options.
 * @returns The paginated result or the original array when no options are set.
 */
export function paginate<T>(
  items: readonly T[],
  options?: PaginationOptions,
): T[] | PaginatedResult<T> {
  if (
    !options ||
    (options.pageSize === undefined &&
      options.limit === undefined &&
      options.offset === undefined &&
      options.cursor === undefined)
  ) {
    return [...items];
  }

  const limit = resolvePageSize(options);
  const start =
    options.cursor !== undefined
      ? parseCursor(options.cursor)
      : (normalizeNonNegativeInteger(options.offset, 'offset') ?? 0);
  const pageSize = limit ?? Math.max(items.length - start, 0);
  const page = items.slice(start, start + pageSize);
  const nextIndex = start + page.length;
  const hasMore = nextIndex < items.length;

  return {
    items: page,
    nextCursor: hasMore ? String(nextIndex) : null,
    prevCursor: start > 0 ? String(Math.max(start - pageSize, 0)) : null,
    offset: start,
    limit,
    total: items.length,
    hasMore,
  };
}