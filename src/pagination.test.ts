/**
 * Tests for SDK pagination helpers (#958).
 *
 * Covers offset pagination, cursor pagination, total count, and edge cases
 * (empty list, single item, invalid cursor, boundary limits).
 */
import { describe, it, expect } from 'vitest';
import {
  normalizeNonNegativeInteger,
  normalizeStreamChunkSize,
  normalizeStreamLimit,
  paginate,
  parseCursor,
  resolvePageSize,
  type PaginatedResult,
} from './pagination';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ITEMS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];

// ---------------------------------------------------------------------------
// resolvePageSize
// ---------------------------------------------------------------------------

describe('resolvePageSize', () => {
  it('returns undefined when neither limit nor pageSize is set', () => {
    expect(resolvePageSize({})).toBeUndefined();
  });

  it('returns limit when only limit is set', () => {
    expect(resolvePageSize({ limit: 5 })).toBe(5);
  });

  it('returns pageSize when only pageSize is set', () => {
    expect(resolvePageSize({ pageSize: 3 })).toBe(3);
  });

  it('prefers limit over pageSize when both are set', () => {
    expect(resolvePageSize({ limit: 5, pageSize: 3 })).toBe(5);
  });

  it('throws for negative limit', () => {
    expect(() => resolvePageSize({ limit: -1 })).toThrow();
  });
});

// ---------------------------------------------------------------------------
// parseCursor
// ---------------------------------------------------------------------------

describe('parseCursor', () => {
  it('parses a valid cursor string', () => {
    expect(parseCursor('3')).toBe(3);
    expect(parseCursor('0')).toBe(0);
    expect(parseCursor('99')).toBe(99);
  });

  it('trims whitespace', () => {
    expect(parseCursor('  5  ')).toBe(5);
  });

  it('throws for empty string', () => {
    expect(() => parseCursor('')).toThrow('cursor must not be empty');
  });

  it('throws for negative number', () => {
    expect(() => parseCursor('-1')).toThrow();
  });

  it('throws for non-integer string', () => {
    expect(() => parseCursor('abc')).toThrow();
    expect(() => parseCursor('3.5')).toThrow();
  });
});

// ---------------------------------------------------------------------------
// normalizeNonNegativeInteger
// ---------------------------------------------------------------------------

describe('normalizeNonNegativeInteger', () => {
  it('returns undefined for undefined/null', () => {
    expect(normalizeNonNegativeInteger(undefined, 'test')).toBeUndefined();
    expect(normalizeNonNegativeInteger(null, 'test')).toBeUndefined();
  });

  it('passes through non-negative integers', () => {
    expect(normalizeNonNegativeInteger(0, 'test')).toBe(0);
    expect(normalizeNonNegativeInteger(5, 'test')).toBe(5);
  });

  it('throws for negative numbers', () => {
    expect(() => normalizeNonNegativeInteger(-1, 'offset')).toThrow('offset');
  });

  it('throws for non-integers', () => {
    expect(() => normalizeNonNegativeInteger(3.5, 'limit')).toThrow('limit');
  });
});

// ---------------------------------------------------------------------------
// normalizeStreamChunkSize
// ---------------------------------------------------------------------------

describe('normalizeStreamChunkSize', () => {
  it('defaults to 20 when undefined', () => {
    expect(normalizeStreamChunkSize()).toBe(20);
  });

  it('passes through positive integers', () => {
    expect(normalizeStreamChunkSize(10)).toBe(10);
  });

  it('throws for zero', () => {
    expect(() => normalizeStreamChunkSize(0)).toThrow();
  });

  it('throws for negative', () => {
    expect(() => normalizeStreamChunkSize(-5)).toThrow();
  });
});

// ---------------------------------------------------------------------------
// normalizeStreamLimit
// ---------------------------------------------------------------------------

describe('normalizeStreamLimit', () => {
  it('returns undefined when undefined', () => {
    expect(normalizeStreamLimit()).toBeUndefined();
  });

  it('treats 0 as undefined (no limit)', () => {
    expect(normalizeStreamLimit(0)).toBeUndefined();
  });

  it('passes through positive integers', () => {
    expect(normalizeStreamLimit(100)).toBe(100);
  });

  it('throws for negative', () => {
    expect(() => normalizeStreamLimit(-1)).toThrow();
  });
});

// ---------------------------------------------------------------------------
// paginate – basic (no options → plain array)
// ---------------------------------------------------------------------------

describe('paginate (no options)', () => {
  it('returns a copy of the array when no pagination options are given', () => {
    const result = paginate(ITEMS);
    expect(result).toEqual(ITEMS);
    expect(result).not.toBe(ITEMS); // it's a copy
  });

  it('returns a copy when options object is empty', () => {
    const result = paginate(ITEMS, {});

    expect(result).toEqual(ITEMS);
  });

  it('returns empty array for empty input', () => {
    const result = paginate([]);
    expect(result).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// paginate – offset/limit
// ---------------------------------------------------------------------------

describe('paginate (offset/limit)', () => {
  it('returns a page with correct items and metadata', () => {
    const result = paginate(ITEMS, { offset: 2, limit: 4 }) as PaginatedResult<string>;
    expect(result.items).toEqual(['c', 'd', 'e', 'f']);
    expect(result.offset).toBe(2);
    expect(result.limit).toBe(4);
    expect(result.total).toBe(10);
    expect(result.hasMore).toBe(true);
    expect(result.nextCursor).toBe('6');
    expect(result.prevCursor).toBe('0');
  });

  it('handles the first page', () => {
    const result = paginate(ITEMS, { limit: 5 }) as PaginatedResult<string>;
    expect(result.items).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(result.offset).toBe(0);
    expect(result.prevCursor).toBeNull();
    expect(result.hasMore).toBe(true);
  });

  it('handles the last page (partial)', () => {
    const result = paginate(ITEMS, { offset: 8, limit: 5 }) as PaginatedResult<string>;
    expect(result.items).toEqual(['i', 'j']);
    expect(result.offset).toBe(8);
    expect(result.hasMore).toBe(false);
    expect(result.nextCursor).toBeNull();
  });

  it('supports pageSize alias', () => {
    const result = paginate(ITEMS, { offset: 0, pageSize: 3 }) as PaginatedResult<string>;
    expect(result.items).toEqual(['a', 'b', 'c']);
  });

  it('throws for invalid offset', () => {
    expect(() => paginate(ITEMS, { offset: -1, limit: 5 })).toThrow();
  });
});

// ---------------------------------------------------------------------------
// paginate – cursor
// ---------------------------------------------------------------------------

describe('paginate (cursor)', () => {
  it('starts from the cursor position', () => {
    const result = paginate(ITEMS, { cursor: '3', limit: 3 }) as PaginatedResult<string>;
    expect(result.items).toEqual(['d', 'e', 'f']);
    expect(result.offset).toBe(3);
  });

  it('cursor takes precedence over offset', () => {
    const result = paginate(ITEMS, {
      cursor: '5',
      offset: 0,
      limit: 3,
    }) as PaginatedResult<string>;
    expect(result.items).toEqual(['f', 'g', 'h']);
    expect(result.offset).toBe(5);
  });

  it('returns no nextCursor on last page', () => {
    const result = paginate(ITEMS, { cursor: '9', limit: 5 }) as PaginatedResult<string>;
    expect(result.items).toEqual(['j']);
    expect(result.nextCursor).toBeNull();
    expect(result.hasMore).toBe(false);
  });

  it('returns prevCursor on non-first pages', () => {
    const result = paginate(ITEMS, { cursor: '4', limit: 2 }) as PaginatedResult<string>;
    expect(result.items).toEqual(['e', 'f']);
    // prevCursor = max(start - pageSize, 0) = max(4 - 2, 0) = 2, same formula
    // the "returns a page with correct items and metadata" test above verifies.
    expect(result.prevCursor).toBe('2');
  });

  it('throws for invalid cursor', () => {
    expect(() => paginate(ITEMS, { cursor: 'abc' })).toThrow();
  });
});

// ---------------------------------------------------------------------------
// paginate – total count
// ---------------------------------------------------------------------------

describe('paginate (total count)', () => {
  it('always reports the full array length as total', () => {
    const r1 = paginate(ITEMS, { offset: 0, limit: 3 }) as PaginatedResult<string>;
    expect(r1.total).toBe(10);

    const r2 = paginate(ITEMS, { offset: 9, limit: 3 }) as PaginatedResult<string>;
    expect(r2.total).toBe(10);

    const r3 = paginate(ITEMS, { cursor: '5', limit: 2 }) as PaginatedResult<string>;
    expect(r3.total).toBe(10);
  });

  it('reports total 0 for empty arrays', () => {
    const result = paginate([], { limit: 5 }) as PaginatedResult<never>;
    expect(result.total).toBe(0);
    expect(result.items).toEqual([]);
    expect(result.hasMore).toBe(false);
    expect(result.nextCursor).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// paginate – single-item list
// ---------------------------------------------------------------------------

describe('paginate (single-item list)', () => {
  const single = ['only'];

  it('returns the item on the first page', () => {
    const result = paginate(single, { limit: 5 }) as PaginatedResult<string>;
    expect(result.items).toEqual(['only']);
    expect(result.hasMore).toBe(false);
    expect(result.nextCursor).toBeNull();
  });

  it('returns empty when offset is past the end', () => {
    const result = paginate(single, { offset: 1, limit: 5 }) as PaginatedResult<string>;
    expect(result.items).toEqual([]);
    expect(result.hasMore).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// paginate – boundary limit values
// ---------------------------------------------------------------------------

describe('paginate (boundary limit values)', () => {
  it('handles limit larger than total', () => {
    const result = paginate(ITEMS, { limit: 100 }) as PaginatedResult<string>;
    expect(result.items).toEqual(ITEMS);
    expect(result.hasMore).toBe(false);
    expect(result.nextCursor).toBeNull();
  });

  it('handles limit of 0', () => {
    // limit=0 gets normalized and treated as 0 via normalizeNonNegativeInteger
    // This will throw since 0 is a non-negative integer
    // Actually, resolvePageSize passes it through normalizeNonNegativeInteger which allows 0
    // Then pageSize = 0, slice gives empty, but pageSize could be limit ?? Math.max(...)
    // limit is 0, so pageSize = 0, items.slice(start, start+0) = []
    const result = paginate(ITEMS, { limit: 0 }) as PaginatedResult<string>;
    expect(result.items).toEqual([]);
    expect(result.hasMore).toBe(true);
    expect(result.offset).toBe(0);
  });

  it('handles offset past the last item', () => {
    const result = paginate(ITEMS, { offset: 20, limit: 5 }) as PaginatedResult<string>;
    expect(result.items).toEqual([]);
    expect(result.hasMore).toBe(false);
    expect(result.offset).toBe(20);
  });
});

// ---------------------------------------------------------------------------
// paginate – two-way: cursor chain produces same results as offset chain
// ---------------------------------------------------------------------------

describe('paginate (cursor consistency)', () => {
  it('cursor-based traversal produces the same pages as offset-based traversal', () => {
    const pageSize = 3;
    let cursor: string | undefined;
    const cursorPages: string[][] = [];

    for (;;) {
      const page = paginate(ITEMS, { cursor, limit: pageSize }) as PaginatedResult<string>;
      cursorPages.push(page.items);
      if (!page.hasMore) break;
      cursor = page.nextCursor ?? undefined;
    }

    // Same traversal via offset
    const offsetPages: string[][] = [];
    for (let offset = 0; offset < ITEMS.length; offset += pageSize) {
      const page = paginate(ITEMS, { offset, limit: pageSize }) as PaginatedResult<string>;
      offsetPages.push(page.items);
    }

    expect(cursorPages).toEqual(offsetPages);
  });
});