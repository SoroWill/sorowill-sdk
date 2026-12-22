export interface CompatMapping {
  legacyName: string;
  replacement: string;
  removeInVersion: string;
  migrationNote: string;
}

const COMPAT_MAPPINGS: CompatMapping[] = [
  {
    legacyName: 'createWillV1',
    replacement: 'SoroWillClient.createWill',
    removeInVersion: '2.0.0',
    migrationNote: 'Pass options object with explicit network and contractId.',
  },
  {
    legacyName: 'getWillStatusLegacy',
    replacement: 'SoroWillClient.getWill',
    removeInVersion: '2.0.0',
    migrationNote: 'Use typed WillState returned by getWill().',
  },
];

const emittedWarnings = new Set<string>();

export function emitDeprecationWarning(
  legacyName: string,
  logger: (message: string) => void = (msg) => console.warn(msg),
): string | null {
  const mapping = COMPAT_MAPPINGS.find((m) => m.legacyName === legacyName);
  if (!mapping) return null;
  const msg = `[SoroWill SDK Deprecation] "${mapping.legacyName}" is deprecated and will be removed in ${mapping.removeInVersion}. Use "${mapping.replacement}" instead. ${mapping.migrationNote}`;
  if (!emittedWarnings.has(legacyName)) {
    emittedWarnings.add(legacyName);
    logger(msg);
  }
  return msg;
}

export function resetDeprecationWarnings(): void {
  emittedWarnings.clear();
}

export function resolveCompatAlias<T extends Record<string, unknown>>(
  legacyInput: T,
  logger?: (message: string) => void,
): T & { __compatNormalized: true } {
  emitDeprecationWarning('createWillV1', logger);
  return { ...legacyInput, __compatNormalized: true };
}

export function getMigrationPath(): CompatMapping[] {
  return [...COMPAT_MAPPINGS];
}
