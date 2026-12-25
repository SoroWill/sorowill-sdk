import { afterEach, describe, expect, it, vi } from 'vitest';
import { isWasmSupported, loadWasmModule, WasmError, WasmModule, WasmModuleCache } from './wasm';

/** Minimal valid WASM binary: magic + version, no sections, no exports. */
const EMPTY_WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);

describe('isWasmSupported', () => {
  it('is true in this Node test environment', () => {
    expect(isWasmSupported()).toBe(true);
  });
});

describe('WasmModule', () => {
  function makeModule(): WasmModule {
    const memory = new WebAssembly.Memory({ initial: 1 });
    const alloc = vi.fn().mockReturnValue(0);
    const add = (a: number, b: number) => a + b;
    const instance = { exports: { memory, alloc, add } } as unknown as WebAssembly.Instance;
    return new WasmModule({} as WebAssembly.Module, instance);
  }

  it('call() invokes an exported function and throws WasmError when missing', () => {
    const module = makeModule();
    expect(module.call('add', 2, 3)).toBe(5);
    expect(() => module.call('missing')).toThrow(WasmError);
  });

  it('exports getter exposes the raw export object', () => {
    const module = makeModule();
    expect(module.exports.add).toBeInstanceOf(Function);
  });

  it('writeBytes/readBytes round-trip through linear memory', () => {
    const module = makeModule();
    const ptr = module.writeBytes(new Uint8Array([1, 2, 3]));
    expect(ptr).toBe(0);
    expect(Array.from(module.readBytes(0, 3))).toEqual([1, 2, 3]);
  });

  it('writeString/readString round-trip a UTF-8 string', () => {
    const module = makeModule();
    const { ptr, length } = module.writeString('hi');
    expect(module.readString(ptr, length)).toBe('hi');
  });

  it('throws WasmError when the module has no memory export', () => {
    const instance = { exports: { add: () => 1 } } as unknown as WebAssembly.Instance;
    const module = new WasmModule({} as WebAssembly.Module, instance);
    expect(() => module.readBytes(0, 1)).toThrow(WasmError);
  });
});

describe('loadWasmModule', () => {
  afterEach(() => vi.restoreAllMocks());

  it('loads from a BufferSource', async () => {
    const module = await loadWasmModule(EMPTY_WASM);
    expect(module).toBeInstanceOf(WasmModule);
  });

  it('loads from a Response via instantiateStreaming when available', async () => {
    const response = new Response(EMPTY_WASM, { headers: { 'Content-Type': 'application/wasm' } });
    const module = await loadWasmModule(response);
    expect(module).toBeInstanceOf(WasmModule);
  });

  it('falls back to arrayBuffer + instantiate when instantiateStreaming is unavailable', async () => {
    const original = WebAssembly.instantiateStreaming;
    // @ts-expect-error -- deleting to force the fallback path
    delete WebAssembly.instantiateStreaming;
    try {
      const response = new Response(EMPTY_WASM.slice());
      const module = await loadWasmModule(response);
      expect(module).toBeInstanceOf(WasmModule);
    } finally {
      WebAssembly.instantiateStreaming = original;
    }
  });

  it('loads from a URL/string via fetch', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(EMPTY_WASM, { status: 200, headers: { 'Content-Type': 'application/wasm' } }),
      ),
    );
    const module = await loadWasmModule('https://example.test/mod.wasm');
    expect(module).toBeInstanceOf(WasmModule);
    vi.unstubAllGlobals();
  });

  it('wraps a failed fetch as WasmError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    await expect(loadWasmModule('https://example.test/mod.wasm')).rejects.toThrow(WasmError);
    vi.unstubAllGlobals();
  });

  it('wraps invalid module bytes as WasmError', async () => {
    await expect(loadWasmModule(new Uint8Array([1, 2, 3]))).rejects.toThrow(WasmError);
  });
});

describe('WasmModuleCache', () => {
  it('loads each key once and caches the promise', async () => {
    const cache = new WasmModuleCache();
    const source = vi.fn().mockReturnValue(EMPTY_WASM);
    const a = await cache.load('k', source);
    const b = await cache.load('k', source);
    expect(a).toBe(b);
    expect(source).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failure, allowing a retry', async () => {
    const cache = new WasmModuleCache();
    const source = vi.fn().mockReturnValueOnce(new Uint8Array([1])).mockReturnValueOnce(EMPTY_WASM);
    await expect(cache.load('k', source)).rejects.toThrow(WasmError);
    await expect(cache.load('k', source)).resolves.toBeInstanceOf(WasmModule);
  });

  it('clear() drops all cached entries', async () => {
    const cache = new WasmModuleCache();
    await cache.load('k', () => EMPTY_WASM);
    cache.clear();
    const source = vi.fn().mockReturnValue(EMPTY_WASM);
    await cache.load('k', source);
    expect(source).toHaveBeenCalledTimes(1);
  });
});
