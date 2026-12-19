/**
 * AR/VR support via WebXR (#866).
 *
 * The WebXR types are declared structurally here (only the members used), so
 * the SDK needs no WebXR type package and every call can be pointed at a fake
 * `XRSystem` in tests through the `xr` parameter.
 *
 * - **WebXR integration**: {@link XRSessionManager} starts and ends sessions.
 * - **Device support**: {@link detectXRSupport} reports which modes the device
 *   can run.
 * - **Interaction models**: select / squeeze events are forwarded to
 *   {@link XRInteractionHandlers} for controllers, hands or gaze.
 */

export type XRMode = 'inline' | 'immersive-vr' | 'immersive-ar';

export interface XRInputSourceLike {
  readonly handedness?: 'none' | 'left' | 'right';
  readonly targetRayMode?: 'gaze' | 'tracked-pointer' | 'screen' | 'transient-pointer';
  readonly hand?: unknown;
}

export interface XRInputSourceEventLike {
  readonly inputSource: XRInputSourceLike;
}

export interface XRSessionLike {
  addEventListener(type: string, listener: (event: never) => void): void;
  removeEventListener(type: string, listener: (event: never) => void): void;
  end(): Promise<void>;
}

export interface XRSystemLike {
  isSessionSupported(mode: XRMode): Promise<boolean>;
  requestSession(mode: XRMode, init?: { requiredFeatures?: string[]; optionalFeatures?: string[] }): Promise<XRSessionLike>;
}

export type XRSupport = Record<XRMode, boolean>;

export class XRNotSupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XRNotSupportedError';
  }
}

function defaultXr(): XRSystemLike | undefined {
  return typeof navigator === 'undefined' ? undefined : (navigator as unknown as { xr?: XRSystemLike }).xr;
}

/** Which XR modes the current device supports. All `false` when WebXR is absent. */
export async function detectXRSupport(xr: XRSystemLike | undefined = defaultXr()): Promise<XRSupport> {
  const support: XRSupport = { inline: false, 'immersive-vr': false, 'immersive-ar': false };
  if (!xr) return support;
  for (const mode of Object.keys(support) as XRMode[]) {
    try {
      support[mode] = await xr.isSessionSupported(mode);
    } catch {
      support[mode] = false;
    }
  }
  return support;
}

export interface XRInteractionHandlers {
  onSelect?: (source: XRInputSourceLike) => void;
  onSqueeze?: (source: XRInputSourceLike) => void;
  onEnd?: () => void;
}

export interface XRStartOptions {
  requiredFeatures?: string[];
  optionalFeatures?: string[];
}

export class XRSessionManager {
  private session: XRSessionLike | undefined;
  private cleanup: Array<() => void> = [];

  constructor(private readonly xr: XRSystemLike | undefined = defaultXr()) {}

  get active(): boolean {
    return this.session !== undefined;
  }

  /** Starts a session in `mode` and wires interaction events to `handlers`. */
  async start(mode: XRMode, handlers: XRInteractionHandlers = {}, options: XRStartOptions = {}): Promise<XRSessionLike> {
    if (!this.xr) throw new XRNotSupportedError('WebXR is not available on this device');
    if (this.session) throw new Error('An XR session is already active');
    if (!(await this.xr.isSessionSupported(mode))) throw new XRNotSupportedError(`XR mode "${mode}" is not supported`);

    const init: { requiredFeatures?: string[]; optionalFeatures?: string[] } = {};
    if (options.requiredFeatures) init.requiredFeatures = options.requiredFeatures;
    if (options.optionalFeatures) init.optionalFeatures = options.optionalFeatures;
    const session = await this.xr.requestSession(mode, init);
    this.session = session;

    const listen = (type: string, fn: (event: XRInputSourceEventLike) => void): void => {
      const listener = fn as unknown as (event: never) => void;
      session.addEventListener(type, listener);
      this.cleanup.push(() => session.removeEventListener(type, listener));
    };
    listen('select', (e) => handlers.onSelect?.(e.inputSource));
    listen('squeeze', (e) => handlers.onSqueeze?.(e.inputSource));
    const onEnd = (): void => {
      this.release();
      handlers.onEnd?.();
    };
    session.addEventListener('end', onEnd as unknown as (event: never) => void);
    this.cleanup.push(() => session.removeEventListener('end', onEnd as unknown as (event: never) => void));
    return session;
  }

  /** Ends the active session, if any. */
  async stop(): Promise<void> {
    const session = this.session;
    if (!session) return;
    await session.end();
    this.release();
  }

  private release(): void {
    for (const fn of this.cleanup.splice(0)) fn();
    this.session = undefined;
  }
}

/** Classifies an input source into the interaction model it represents. */
export function interactionModel(source: XRInputSourceLike): 'hand' | 'controller' | 'gaze' | 'screen' {
  if (source.hand) return 'hand';
  if (source.targetRayMode === 'gaze') return 'gaze';
  if (source.targetRayMode === 'screen') return 'screen';
  return 'controller';
}
