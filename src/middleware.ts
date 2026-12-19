/**
 * Middleware pipeline for SDK requests and responses (#844).
 *
 * Three kinds of middleware are supported:
 * - request middleware runs before the handler and may rewrite the request;
 * - response middleware runs after the handler and may rewrite the response;
 * - error middleware runs when the handler or a middleware throws and may
 *   recover by returning a response, or rethrow / return nothing to fail.
 */

export interface MiddlewareRequest {
  method: string;
  args: unknown[];
  /** Free-form bag for middleware to share state with each other. */
  meta: Record<string, unknown>;
}

export type RequestMiddleware = (
  req: MiddlewareRequest,
) => MiddlewareRequest | void | Promise<MiddlewareRequest | void>;

export type ResponseMiddleware = (
  res: unknown,
  req: MiddlewareRequest,
) => unknown | Promise<unknown>;

export type ErrorMiddleware = (
  error: unknown,
  req: MiddlewareRequest,
) => { recovered: unknown } | void | Promise<{ recovered: unknown } | void>;

export class MiddlewareChain {
  private readonly requestFns: RequestMiddleware[] = [];
  private readonly responseFns: ResponseMiddleware[] = [];
  private readonly errorFns: ErrorMiddleware[] = [];

  useRequest(fn: RequestMiddleware): this {
    this.requestFns.push(fn);
    return this;
  }

  useResponse(fn: ResponseMiddleware): this {
    this.responseFns.push(fn);
    return this;
  }

  useError(fn: ErrorMiddleware): this {
    this.errorFns.push(fn);
    return this;
  }

  /** Removes a previously registered middleware of any kind. */
  remove(fn: RequestMiddleware | ResponseMiddleware | ErrorMiddleware): boolean {
    for (const list of [this.requestFns, this.responseFns, this.errorFns] as unknown[][]) {
      const i = list.indexOf(fn);
      if (i >= 0) {
        list.splice(i, 1);
        return true;
      }
    }
    return false;
  }

  /**
   * Runs request middleware, then `handler`, then response middleware (in
   * registration order). On failure the error middleware gets a chance to
   * recover; if none does, the original error is thrown.
   */
  async run<T>(
    method: string,
    args: unknown[],
    handler: (req: MiddlewareRequest) => Promise<T> | T,
  ): Promise<unknown> {
    let req: MiddlewareRequest = { method, args, meta: {} };
    try {
      for (const fn of [...this.requestFns]) {
        const next = await fn(req);
        if (next) req = next;
      }
      let res: unknown = await handler(req);
      for (const fn of [...this.responseFns]) {
        res = await fn(res, req);
      }
      return res;
    } catch (error) {
      for (const fn of [...this.errorFns]) {
        const outcome = await fn(error, req);
        if (outcome) return outcome.recovered;
      }
      throw error;
    }
  }

  /** Wraps `target` so every method call passes through the chain. */
  wrap<T extends object>(target: T): T {
    return new Proxy(target, {
      get: (obj, prop, receiver) => {
        const value = Reflect.get(obj, prop, receiver) as unknown;
        if (typeof value !== 'function' || typeof prop === 'symbol') return value;
        return (...args: unknown[]) =>
          this.run(prop, args, (req) =>
            (value as (...a: unknown[]) => unknown).apply(obj, req.args),
          );
      },
    });
  }
}
