/**
 * In-memory secondary indexes for fast record lookup (#954).
 *
 * An `SdkIndex` keeps a primary map of records keyed by a primary key, plus one
 * inverted index per indexed field (value -> set of primary keys). Equality
 * lookups on indexed fields therefore cost O(matches) instead of O(records).
 */

/** Extracts the indexed value of a field from a record. */
export type IndexFieldExtractor<T> = (record: T) => unknown;

/** Options for constructing an {@link SdkIndex}. */
export interface SdkIndexOptions<T, K> {
  /** Returns the unique primary key of a record. */
  primaryKey: (record: T) => K;
  /** Named extractors for every field that should be indexed. */
  fields: Record<string, IndexFieldExtractor<T>>;
}

/** Summary statistics about an index. */
export interface SdkIndexStats {
  /** Number of records stored. */
  records: number;
  /** Number of indexed fields. */
  fields: number;
  /** Total number of distinct (field, value) buckets across all fields. */
  buckets: number;
}

/**
 * Secondary-indexed record store.
 *
 * Values are compared with `Map` semantics (SameValueZero): primitives match by
 * value, objects match by reference. Index an object field only if its
 * identity is meaningful, or index a derived primitive instead.
 *
 * @example
 * ```ts
 * const idx = new SdkIndex<Will, string>({
 *   primaryKey: (w) => w.id,
 *   fields: { owner: (w) => w.owner, status: (w) => w.status },
 * });
 * idx.upsert(will);
 * idx.lookup('owner', 'GABC...'); // all wills owned by GABC...
 * ```
 */
export class SdkIndex<T, K = string> {
  private readonly primaryKeyOf: (record: T) => K;
  private readonly extractors: Map<string, IndexFieldExtractor<T>>;
  private readonly records = new Map<K, T>();
  /** field -> (value -> primary keys holding that value) */
  private readonly buckets = new Map<string, Map<unknown, Set<K>>>();

  constructor(options: SdkIndexOptions<T, K>) {
    this.primaryKeyOf = options.primaryKey;
    this.extractors = new Map(Object.entries(options.fields));
    for (const field of this.extractors.keys()) {
      this.buckets.set(field, new Map());
    }
  }

  /** Number of stored records. */
  get size(): number {
    return this.records.size;
  }

  /** Names of the indexed fields. */
  get fields(): string[] {
    return Array.from(this.extractors.keys());
  }

  /** Whether a record with this primary key is stored. */
  has(key: K): boolean {
    return this.records.has(key);
  }

  /** Returns the record stored under a primary key, if any. */
  get(key: K): T | undefined {
    return this.records.get(key);
  }

  /**
   * Inserts a record, or replaces the existing record with the same primary
   * key. Index entries for the previous version are removed first, so stale
   * values never remain in the index.
   */
  upsert(record: T): void {
    const key = this.primaryKeyOf(record);
    const previous = this.records.get(key);
    if (previous !== undefined) {
      this.unindex(key, previous);
    }
    this.records.set(key, record);
    this.index(key, record);
  }

  /** Inserts or replaces every record in the iterable. */
  upsertMany(records: Iterable<T>): void {
    for (const record of records) {
      this.upsert(record);
    }
  }

  /**
   * Removes the record with the given primary key.
   *
   * @returns true if a record was removed.
   */
  delete(key: K): boolean {
    const existing = this.records.get(key);
    if (existing === undefined) {
      return false;
    }
    this.unindex(key, existing);
    this.records.delete(key);
    return true;
  }

  /** Removes all records and index entries. */
  clear(): void {
    this.records.clear();
    for (const bucket of this.buckets.values()) {
      bucket.clear();
    }
  }

  /**
   * Returns every record whose indexed `field` equals `value`.
   *
   * @throws {Error} if the field is not indexed.
   */
  lookup(field: string, value: unknown): T[] {
    const keys = this.bucketFor(field).get(value);
    if (keys === undefined) {
      return [];
    }
    return Array.from(keys, (key) => this.records.get(key) as T);
  }

  /**
   * Returns records matching every `field = value` pair in `criteria`.
   * The smallest candidate bucket drives the intersection, so the cost is
   * bounded by the most selective condition.
   *
   * An empty criteria object returns all records.
   *
   * @throws {Error} if any field is not indexed.
   */
  lookupAll(criteria: Record<string, unknown>): T[] {
    const entries = Object.entries(criteria);
    if (entries.length === 0) {
      return Array.from(this.records.values());
    }

    const candidateSets: Set<K>[] = [];
    for (const [field, value] of entries) {
      const keys = this.bucketFor(field).get(value);
      if (keys === undefined || keys.size === 0) {
        return [];
      }
      candidateSets.push(keys);
    }

    candidateSets.sort((a, b) => a.size - b.size);
    // `entries.length >= 1` here (empty criteria returned above), and the
    // loop above either returns early or pushes one set per entry, so
    // candidateSets always has at least one element.
    const [smallest, ...rest] = candidateSets as [Set<K>, ...Set<K>[]];
    const result: T[] = [];
    for (const key of smallest) {
      if (rest.every((set) => set.has(key))) {
        result.push(this.records.get(key) as T);
      }
    }
    return result;
  }

  /** Returns every stored record in insertion order. */
  values(): T[] {
    return Array.from(this.records.values());
  }

  /**
   * Discards all index state and re-indexes the given records from scratch.
   * Use after an extractor's behaviour changes or to recover from external
   * mutation of indexed records.
   */
  rebuild(records: Iterable<T>): void {
    this.clear();
    this.upsertMany(records);
    this.compact();
  }

  /**
   * Drops empty buckets left behind by deletions so memory does not grow with
   * the number of distinct values ever seen.
   */
  compact(): void {
    for (const bucket of this.buckets.values()) {
      for (const [value, keys] of bucket) {
        if (keys.size === 0) {
          bucket.delete(value);
        }
      }
    }
  }

  /** Summary statistics for diagnostics. */
  stats(): SdkIndexStats {
    let buckets = 0;
    for (const bucket of this.buckets.values()) {
      buckets += bucket.size;
    }
    return { records: this.records.size, fields: this.extractors.size, buckets };
  }

  private bucketFor(field: string): Map<unknown, Set<K>> {
    const bucket = this.buckets.get(field);
    if (bucket === undefined) {
      throw new Error(`SdkIndex: field "${field}" is not indexed`);
    }
    return bucket;
  }

  private index(key: K, record: T): void {
    for (const [field, extract] of this.extractors) {
      const bucket = this.buckets.get(field) as Map<unknown, Set<K>>;
      const value = extract(record);
      let keys = bucket.get(value);
      if (keys === undefined) {
        keys = new Set<K>();
        bucket.set(value, keys);
      }
      keys.add(key);
    }
  }

  private unindex(key: K, record: T): void {
    for (const [field, extract] of this.extractors) {
      const bucket = this.buckets.get(field) as Map<unknown, Set<K>>;
      const value = extract(record);
      const keys = bucket.get(value);
      if (keys !== undefined) {
        keys.delete(key);
        if (keys.size === 0) {
          bucket.delete(value);
        }
      }
    }
  }
}
