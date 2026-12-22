/**
 * WASM module support (#859).
 *
 * {@link loadWasmModule} instantiates a WebAssembly module from bytes, a
 * `Response`, or a URL, and returns a {@link WasmModule} wrapper with typed
 * export calls and helpers for moving strings and bytes through linear memory.
 * Loaded modules can be cached by key with {@link WasmModuleCache}.
 *
 * Interop convention for the memory helpers: the module exports `memory` and,
 * to receive data from JS, an `alloc(size: number): number` function.
 */

export type WasmSource = BufferSource | Response | URL | string;

export class WasmError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WasmError';
  }
}

export function isWasmSupported(): boolean {
  return typeof WebAssembly !== 'undefined' && typeof WebAssembly.instantiate === 'function';
}

export class WasmModule {
  constructor(
    readonly module: WebAssembly.Module,
    readonly instance: WebAssembly.Instance,
  ) {}

  get exports(): WebAssembly.Exports {
    return this.instance.exports;
  }

  /** Calls an exported function. Throws {@link WasmError} if it is missing. */
  call<R = unknown>(name: string, ...args: unknown[]): R {
    const fn = this.exports[name];
    if (typeof fn !== 'function') throw new WasmError(`WASM export "${name}" is not a function`);
    return (fn as (...a: unknown[]) => R)(...args);
  }

  private memory(): WebAssembly.Memory {
    const mem = this.exports['memory'];
    if (!(mem instanceof WebAssembly.Memory)) throw new WasmError('Module does not export "memory"');
    return mem;
  }

  /** Copies bytes out of linear memory. */
  readBytes(ptr: number, length: number): Uint8Array {
    return new Uint8Array(this.memory().buffer, ptr, length).slice();
  }

  /** Reads a UTF-8 string out of linear memory. */
  readString(ptr: number, length: number): string {
    return new TextDecoder().decode(this.readBytes(ptr, length));
  }

  /** Copies bytes into memory obtained from the module's `alloc` export; returns the pointer. */
  writeBytes(bytes: Uint8Array): number {
    const ptr = this.call<number>('alloc', bytes.length);
    new Uint8Array(this.memory().buffer, ptr, bytes.length).set(bytes);
    return ptr;
  }

  /** Writes a UTF-8 string; returns the pointer and byte length. */
  writeString(text: string): { ptr: number; length: number } {
    const bytes = new TextEncoder().encode(text);
    return { ptr: this.writeBytes(bytes), length: bytes.length };
  }
}

async function toResponse(source: URL | string): Promise<Response> {
  const response = await fetch(source);
  if (!response.ok) throw new WasmError(`Failed to fetch WASM module: HTTP ${response.status}`);
  return response;
}

/** Instantiates a module. `imports` supplies the host functions the module needs. */
export async function loadWasmModule(
  source: WasmSource,
  imports: WebAssembly.Imports = {},
): Promise<WasmModule> {
  if (!isWasmSupported()) throw new WasmError('WebAssembly is not supported in this environment');
  try {
    const input = typeof source === 'string' || source instanceof URL ? await toResponse(source) : source;
    if (input instanceof Response) {
      if (typeof WebAssembly.instantiateStreaming === 'function') {
        const { module, instance } = await WebAssembly.instantiateStreaming(input, imports);
        return new WasmModule(module, instance);
      }
      const { module, instance } = await WebAssembly.instantiate(await input.arrayBuffer(), imports);
      return new WasmModule(module, instance);
    }
    const { module, instance } = await WebAssembly.instantiate(input, imports);
    return new WasmModule(module, instance);
  } catch (error) {
    if (error instanceof WasmError) throw error;
    throw new WasmError(`Failed to load WASM module: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Loads each module once per key. */
export class WasmModuleCache {
  private readonly loaded = new Map<string, Promise<WasmModule>>();

  load(key: string, source: () => WasmSource | Promise<WasmSource>, imports: WebAssembly.Imports = {}): Promise<WasmModule> {
    let pending = this.loaded.get(key);
    if (!pending) {
      pending = Promise.resolve(source()).then((s) => loadWasmModule(s, imports));
      this.loaded.set(key, pending);
      // Do not cache failures: allow a retry.
      pending.catch(() => this.loaded.delete(key));
    }
    return pending;
  }

  clear(): void {
    this.loaded.clear();
  }
}
