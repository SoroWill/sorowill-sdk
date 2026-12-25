import { describe, expect, it } from 'vitest';
import { searchRecords, scoreTokenInText, tokenizeQuery } from './search';

interface Doc {
  title: string;
  notes?: string;
}

const docs: Doc[] = [
  { title: 'Alice trust', notes: 'family estate' },
  { title: 'Bob will', notes: 'alice is the beneficiary' },
  { title: 'Alicia' },
  { title: 'Carol', notes: 'nothing relevant' },
];

const options = {
  fields: {
    title: { get: (d: Doc) => d.title, weight: 3 },
    notes: { get: (d: Doc) => d.notes },
  },
};

describe('search', () => {
  it('tokenizes and normalizes queries', () => {
    expect(tokenizeQuery('  Alice   TRUST ')).toEqual(['alice', 'trust']);
    expect(tokenizeQuery('Alice', true)).toEqual(['Alice']);
    expect(tokenizeQuery('   ')).toEqual([]);
  });

  it('scores exact > prefix > substring', () => {
    expect(scoreTokenInText('alice', 'alice')).toBe(3);
    expect(scoreTokenInText('alicia', 'ali')).toBe(2);
    expect(scoreTokenInText('my alice', 'alice')).toBe(1);
    expect(scoreTokenInText('bob', 'alice')).toBe(0);
    expect(scoreTokenInText('Alice', 'alice', true)).toBe(0);
  });

  it('requires every token to match (AND)', () => {
    const hits = searchRecords(docs, 'alice trust', options);
    expect(hits.map((h) => h.record.title)).toEqual(['Alice trust']);
  });

  it('ranks by weighted score, then input order', () => {
    const hits = searchRecords(docs, 'alice', options);
    // 'Alicia' does not exact/prefix/substring-match 'alice' (it diverges at
    // the 5th character: "alic-i-a" vs "alic-e"), so under the documented
    // exact > prefix > substring algorithm only these two match.
    expect(hits.map((h) => h.record.title)).toEqual(['Alice trust', 'Bob will']);
    expect(hits[0]!.index).toBe(0);
  });

  it('applies limit, minScore and filter', () => {
    expect(searchRecords(docs, 'alice', { ...options, limit: 1 })).toHaveLength(1);
    expect(searchRecords(docs, 'alice', { ...options, minScore: 3 }).map((h) => h.record.title)).toEqual([
      'Alice trust',
    ]);
    expect(
      searchRecords(docs, 'alice', { ...options, filter: (d) => d.title !== 'Alicia' }).map((h) => h.record.title),
    ).toEqual(['Alice trust', 'Bob will']);
  });

  it('returns nothing for an empty query and rejects zero fields', () => {
    expect(searchRecords(docs, '  ', options)).toEqual([]);
    expect(() => searchRecords(docs, 'x', { fields: {} })).toThrow();
  });
});
