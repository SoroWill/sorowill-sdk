/**
 * Full-text-style search over SDK records with ranking and filtering (#955).
 *
 * Matching is token based: the query is split on whitespace and every token
 * must match at least one searchable field (AND semantics). Each field match
 * contributes a score weighted by the field's `weight`; exact field matches
 * outrank prefix matches, which outrank substring matches.
 */

/** A searchable field of a record. */
export interface SearchField<T> {
  /** Returns the text to search, or undefined/null when there is none. */
  get: (record: T) => string | null | undefined;
  /** Relative importance of matches in this field. Defaults to 1. */
  weight?: number;
}

/** Options for {@link searchRecords}. */
export interface SearchOptions<T> {
  /** Fields to search. At least one is required. */
  fields: Record<string, SearchField<T>>;
  /** Match case-sensitively. Defaults to false. */
  caseSensitive?: boolean;
  /** Maximum number of results to return. */
  limit?: number;
  /** Discard results whose score is below this value. */
  minScore?: number;
  /** Optional pre-filter; only records passing it are searched. */
  filter?: (record: T) => boolean;
}

/** A ranked search hit. */
export interface SearchResult<T> {
  record: T;
  score: number;
  /** Position of the record in the input array. */
  index: number;
}

const EXACT = 3;
const PREFIX = 2;
const SUBSTRING = 1;

/** Splits a query into lowercase-or-verbatim tokens. */
export function tokenizeQuery(query: string, caseSensitive = false): string[] {
  const normalized = caseSensitive ? query : query.toLowerCase();
  return normalized.split(/\s+/).filter((token) => token.length > 0);
}

/**
 * Scores a single token against a single text value.
 * Returns 0 when the token does not occur in the text.
 */
export function scoreTokenInText(text: string, token: string, caseSensitive = false): number {
  const haystack = caseSensitive ? text : text.toLowerCase();
  if (haystack === token) {
    return EXACT;
  }
  if (haystack.startsWith(token)) {
    return PREFIX;
  }
  if (haystack.includes(token)) {
    return SUBSTRING;
  }
  return 0;
}

/**
 * Searches records and returns the matches ranked best-first.
 *
 * Ranking: higher score first; ties keep input order (stable).
 *
 * @example
 * ```ts
 * const hits = searchRecords(wills, 'alice trust', {
 *   fields: {
 *     name: { get: (w) => w.name, weight: 3 },
 *     notes: { get: (w) => w.notes },
 *   },
 *   limit: 20,
 * });
 * ```
 */
export function searchRecords<T>(records: readonly T[], query: string, options: SearchOptions<T>): SearchResult<T>[] {
  const fieldEntries = Object.values(options.fields);
  if (fieldEntries.length === 0) {
    throw new Error('searchRecords: at least one searchable field is required');
  }

  const caseSensitive = options.caseSensitive ?? false;
  const tokens = tokenizeQuery(query, caseSensitive);
  if (tokens.length === 0) {
    return [];
  }

  const minScore = options.minScore ?? 0;
  const results: SearchResult<T>[] = [];

  records.forEach((record, index) => {
    if (options.filter && !options.filter(record)) {
      return;
    }

    // Read each field once per record, not once per token.
    const texts = fieldEntries.map((field) => ({
      value: field.get(record),
      weight: field.weight ?? 1,
    }));

    let total = 0;
    for (const token of tokens) {
      let best = 0;
      for (const { value, weight } of texts) {
        if (typeof value !== 'string' || value.length === 0) {
          continue;
        }
        const s = scoreTokenInText(value, token, caseSensitive) * weight;
        if (s > best) {
          best = s;
        }
      }
      if (best === 0) {
        return; // AND semantics: every token must match somewhere.
      }
      total += best;
    }

    if (total >= minScore) {
      results.push({ record, score: total, index });
    }
  });

  results.sort((a, b) => b.score - a.score || a.index - b.index);

  return options.limit !== undefined ? results.slice(0, Math.max(0, options.limit)) : results;
}
