import { describe, expect, it } from 'vitest';
import {
  decimalToStroops,
  mapKeys,
  stroopsToDecimal,
  TransformerRegistry,
  TransformError,
} from './transformers';

describe('decimalToStroops / stroopsToDecimal', () => {
  it('converts decimal strings and numbers to stroops', () => {
    expect(decimalToStroops('1.5')).toBe(15_000_000n);
    expect(decimalToStroops('-1.5')).toBe(-15_000_000n);
    expect(decimalToStroops(2)).toBe(20_000_000n);
    expect(decimalToStroops('10')).toBe(100_000_000n);
    expect(() => decimalToStroops('abc')).toThrow(TransformError);
  });

  it('converts stroops back to decimal strings, trimming trailing zeros', () => {
    expect(stroopsToDecimal(15_000_000n)).toBe('1.5');
    expect(stroopsToDecimal(-15_000_000n)).toBe('-1.5');
    expect(stroopsToDecimal(100_000_000n)).toBe('10');
    expect(stroopsToDecimal('20000000')).toBe('2');
  });
});

describe('mapKeys', () => {
  it('recursively renames keys in nested objects and arrays, leaving primitives alone', () => {
    const input = { fooBar: 1, nested: { bazQux: [{ oneTwo: 2 }] } };
    const snake = mapKeys(input, (k) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`));
    expect(snake).toEqual({ foo_bar: 1, nested: { baz_qux: [{ one_two: 2 }] } });
    expect(mapKeys('plain', () => 'x')).toBe('plain');
    expect(mapKeys(null, () => 'x')).toBeNull();
  });
});

describe('TransformerRegistry', () => {
  it('registers builtins by default and supports has/formats', () => {
    const registry = new TransformerRegistry();
    expect(registry.has('decimal', 'stroops')).toBe(true);
    expect(registry.has('same', 'same')).toBe(true);
    expect(registry.has('nope', 'nope2')).toBe(false);
    expect(registry.formats().length).toBeGreaterThan(0);
  });

  it('converts between every builtin format pair', () => {
    const registry = new TransformerRegistry();
    expect(registry.convert('decimal', 'stroops', '1.5')).toBe(15_000_000n);
    expect(registry.convert('stroops', 'decimal', 15_000_000n)).toBe('1.5');
    expect(registry.convert('unix', 'iso', 0)).toBe('1970-01-01T00:00:00.000Z');
    expect(registry.convert('iso', 'unix', '1970-01-01T00:00:00.000Z')).toBe(0);
    expect(() => registry.convert('iso', 'unix', 'nope')).toThrow(TransformError);
    expect(registry.convert('camel', 'snake', { fooBar: 1 })).toEqual({ foo_bar: 1 });
    expect(registry.convert('snake', 'camel', { foo_bar: 1 })).toEqual({ fooBar: 1 });
    expect(registry.convert('json', 'object', '{"a":1}')).toEqual({ a: 1 });
    expect(registry.convert('object', 'json', { a: 1n })).toBe('{"a":"1"}');
  });

  it('returns input unchanged for identical formats and throws for unknown pairs', () => {
    const registry = new TransformerRegistry(false);
    expect(registry.convert('x', 'x', 'same')).toBe('same');
    expect(() => registry.convert('a', 'b', 'x')).toThrow(TransformError);
  });

  it('register adds custom transforms and pipe chains conversions', () => {
    const registry = new TransformerRegistry(false);
    registry.register('a', 'b', (v: string) => v.toUpperCase());
    registry.register('b', 'c', (v: string) => `${v}!`);
    expect(registry.pipe([['a', 'b'], ['b', 'c']], 'hi')).toBe('HI!');
  });
});
