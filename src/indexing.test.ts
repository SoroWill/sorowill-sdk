import { describe, expect, it } from 'vitest';
import { SdkIndex } from './indexing';

interface Item {
  id: string;
  owner: string;
  status: string;
}

const make = () =>
  new SdkIndex<Item, string>({
    primaryKey: (i) => i.id,
    fields: { owner: (i) => i.owner, status: (i) => i.status },
  });

describe('SdkIndex', () => {
  it('creates indexes on upsert and answers equality lookups', () => {
    const idx = make();
    idx.upsertMany([
      { id: '1', owner: 'A', status: 'active' },
      { id: '2', owner: 'B', status: 'active' },
      { id: '3', owner: 'A', status: 'closed' },
    ]);
    expect(idx.size).toBe(3);
    expect(idx.lookup('owner', 'A').map((i) => i.id)).toEqual(['1', '3']);
    expect(idx.lookup('owner', 'missing')).toEqual([]);
  });

  it('answers multi-field lookups by intersection', () => {
    const idx = make();
    idx.upsertMany([
      { id: '1', owner: 'A', status: 'active' },
      { id: '2', owner: 'A', status: 'closed' },
    ]);
    expect(idx.lookupAll({ owner: 'A', status: 'closed' }).map((i) => i.id)).toEqual(['2']);
    expect(idx.lookupAll({ owner: 'A', status: 'nope' })).toEqual([]);
    expect(idx.lookupAll({})).toHaveLength(2);
  });

  it('maintains indexes when a record is replaced', () => {
    const idx = make();
    idx.upsert({ id: '1', owner: 'A', status: 'active' });
    idx.upsert({ id: '1', owner: 'B', status: 'active' });
    expect(idx.size).toBe(1);
    expect(idx.lookup('owner', 'A')).toEqual([]);
    expect(idx.lookup('owner', 'B')).toHaveLength(1);
  });

  it('removes index entries on delete and compacts empty buckets', () => {
    const idx = make();
    idx.upsert({ id: '1', owner: 'A', status: 'active' });
    expect(idx.delete('1')).toBe(true);
    expect(idx.delete('1')).toBe(false);
    expect(idx.lookup('owner', 'A')).toEqual([]);
    expect(idx.stats()).toEqual({ records: 0, fields: 2, buckets: 0 });
  });

  it('throws for fields that are not indexed', () => {
    expect(() => make().lookup('unknown', 'x')).toThrow(/not indexed/);
  });

  it('rebuild re-indexes from scratch', () => {
    const idx = make();
    idx.upsert({ id: '1', owner: 'A', status: 'active' });
    idx.rebuild([{ id: '2', owner: 'C', status: 'active' }]);
    expect(idx.has('1')).toBe(false);
    expect(idx.lookup('owner', 'C').map((i) => i.id)).toEqual(['2']);
  });
});
