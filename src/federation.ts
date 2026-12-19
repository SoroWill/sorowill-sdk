/**
 * Module federation (#855): load SDK extension modules published by other
 * bundles or origins, with version management.
 *
 * A remote is described by a name, a version and a URL (or an inline loader).
 * Several versions of one remote can be registered; `load(name, range)` picks
 * the highest version that satisfies `range` and loads it through dynamic
 * `import()` (or a supplied `importer`, which is also how tests and non-browser
 * hosts provide modules). Loaded modules are cached per `name@version`.
 *
 * Supported ranges: an exact `1.2.3`, caret `^1.2.3` (same major), tilde
 * `~1.2.3` (same major and minor) and `*` (anything).
 *
 * Only load remotes from origins you trust: a federated module runs with the
 * full privileges of the host page.
 */

export interface SemVer {
  major: number;
  minor: number;
  patch: number;
}

export function parseVersion(version: string): SemVer {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!m) throw new FederationError(`Invalid version "${version}", expected MAJOR.MINOR.PATCH`);
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  return x.major - y.major || x.minor - y.minor || x.patch - y.patch;
}

/** `true` when `version` satisfies `range` (`*`, exact, `^` or `~`). */
export function versionSatisfies(version: string, range: string): boolean {
  const r = range.trim();
  if (r === '*' || r === '') return true;
  const v = parseVersion(version);
  const op = r[0] === '^' || r[0] === '~' ? r[0] : '';
  const base = parseVersion(op ? r.slice(1) : r);
  if (op === '^') return v.major === base.major && compareVersions(version, r.slice(1)) >= 0;
  if (op === '~') return v.major === base.major && v.minor === base.minor && v.patch >= base.patch;
  return compareVersions(version, r) === 0;
}

export class FederationError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'FederationError';
  }
}

export interface RemoteModule {
  name: string;
  version: string;
  /** URL of an ES module. Used with the importer. Ignored when `load` is given. */
  url?: string;
  /** Inline loader, used instead of `url`. */
  load?: () => Promise<unknown>;
}

export type Importer = (url: string) => Promise<unknown>;

const defaultImporter: Importer = (url) => import(/* @vite-ignore */ url) as Promise<unknown>;

export class FederatedModuleRegistry {
  private readonly remotes = new Map<string, RemoteModule[]>();
  private readonly loaded = new Map<string, Promise<unknown>>();

  constructor(private readonly importer: Importer = defaultImporter) {}

  /** Registers one version of a remote. Re-registering the same `name@version` replaces it. */
  register(remote: RemoteModule): this {
    parseVersion(remote.version);
    if (!remote.url && !remote.load) throw new FederationError(`Remote "${remote.name}" needs a url or a load function`);
    const versions = (this.remotes.get(remote.name) ?? []).filter((r) => r.version !== remote.version);
    versions.push(remote);
    versions.sort((a, b) => compareVersions(a.version, b.version));
    this.remotes.set(remote.name, versions);
    this.loaded.delete(`${remote.name}@${remote.version}`);
    return this;
  }

  /** Registered versions of `name`, lowest first. */
  versions(name: string): string[] {
    return (this.remotes.get(name) ?? []).map((r) => r.version);
  }

  /** The highest registered version of `name` satisfying `range`, if any. */
  resolve(name: string, range = '*'): RemoteModule | undefined {
    const candidates = this.remotes.get(name) ?? [];
    for (let i = candidates.length - 1; i >= 0; i--) {
      const candidate = candidates[i];
      if (candidate && versionSatisfies(candidate.version, range)) return candidate;
    }
    return undefined;
  }

  /** Dynamically loads the best matching version. Loaded modules are cached. */
  load<T = unknown>(name: string, range = '*'): Promise<T> {
    const remote = this.resolve(name, range);
    if (!remote) {
      const known = this.versions(name);
      return Promise.reject(
        new FederationError(
          known.length === 0
            ? `Unknown remote "${name}"`
            : `No version of "${name}" satisfies "${range}" (available: ${known.join(', ')})`,
        ),
      );
    }
    const key = `${remote.name}@${remote.version}`;
    let pending = this.loaded.get(key);
    if (!pending) {
      const source = remote.load ? remote.load() : this.importer(remote.url as string);
      pending = Promise.resolve(source).catch((cause: unknown) => {
        this.loaded.delete(key);
        throw new FederationError(`Failed to load remote "${key}"`, { cause });
      });
      this.loaded.set(key, pending);
    }
    return pending as Promise<T>;
  }
}
