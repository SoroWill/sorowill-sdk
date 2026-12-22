/**
 * Gesture recognition (#868).
 *
 * {@link GestureRecognizer} turns a stream of pointer positions into gestures.
 * Built-in gestures: `tap`, `doubletap`, `longpress`, `swipe` (with a
 * direction) and `pinch` (two pointers). Custom gestures are registered with
 * {@link GestureRecognizer.register} as functions over the pointer path.
 * Touch is supported through Pointer Events (`attach`), which cover touch,
 * pen and mouse; the recognizer itself is DOM-free and can be fed manually.
 */

export interface GesturePoint {
  x: number;
  y: number;
  /** Timestamp in milliseconds. */
  t: number;
}

export type SwipeDirection = 'left' | 'right' | 'up' | 'down';

export interface GestureEvent {
  type: string;
  /** Last point of the gesture. */
  point: GesturePoint;
  direction?: SwipeDirection;
  /** For `pinch`: ratio of final to initial finger distance. */
  scale?: number;
}

/** A custom gesture: inspect the path and return an event (or `undefined` for no match). */
export type GestureMatcher = (path: readonly GesturePoint[]) => Omit<GestureEvent, 'point'> | undefined;

export interface GestureOptions {
  /** Max movement (px) for a tap. Default 10. */
  tapSlop?: number;
  /** Max duration (ms) for a tap. Default 250. */
  tapMaxMs?: number;
  /** Max gap (ms) between taps for a double tap. Default 300. */
  doubleTapMs?: number;
  /** Hold time (ms) for a long press. Default 500. */
  longPressMs?: number;
  /** Min travel (px) for a swipe. Default 40. */
  swipeMinDistance?: number;
  /** Max duration (ms) for a swipe. Default 600. */
  swipeMaxMs?: number;
}

const distance = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

export class GestureRecognizer {
  private readonly opts: Required<GestureOptions>;
  private readonly listeners = new Map<string, Set<(e: GestureEvent) => void>>();
  private readonly custom = new Map<string, GestureMatcher>();
  private readonly paths = new Map<number, GesturePoint[]>();
  private pinchStart: number | undefined;
  private lastTap: GesturePoint | undefined;
  private longPressTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: GestureOptions = {}) {
    this.opts = {
      tapSlop: options.tapSlop ?? 10,
      tapMaxMs: options.tapMaxMs ?? 250,
      doubleTapMs: options.doubleTapMs ?? 300,
      longPressMs: options.longPressMs ?? 500,
      swipeMinDistance: options.swipeMinDistance ?? 40,
      swipeMaxMs: options.swipeMaxMs ?? 600,
    };
  }

  /** Subscribes to a gesture type (or `'*'` for all). Returns an unsubscribe function. */
  on(type: string, listener: (e: GestureEvent) => void): () => void {
    const set = this.listeners.get(type) ?? new Set<(e: GestureEvent) => void>();
    this.listeners.set(type, set);
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  /** Registers a custom gesture matcher, checked on pointer release. */
  register(name: string, matcher: GestureMatcher): this {
    this.custom.set(name, matcher);
    return this;
  }

  pointerDown(id: number, point: GesturePoint): void {
    this.paths.set(id, [point]);
    if (this.paths.size === 2) this.pinchStart = this.pointerDistance();
    this.clearLongPress();
    if (this.paths.size === 1) {
      this.longPressTimer = setTimeout(() => {
        const path = this.paths.get(id);
        const last = path?.[path.length - 1];
        if (path && last && distance(path[0] as GesturePoint, last) <= this.opts.tapSlop) {
          this.paths.delete(id);
          this.emit({ type: 'longpress', point: last });
        }
      }, this.opts.longPressMs);
    }
  }

  pointerMove(id: number, point: GesturePoint): void {
    this.paths.get(id)?.push(point);
  }

  pointerUp(id: number, point: GesturePoint): void {
    const path = this.paths.get(id);
    if (!path) return;
    path.push(point);
    this.clearLongPress();
    const multi = this.paths.size >= 2;
    if (multi && this.pinchStart !== undefined) {
      const end = this.pointerDistance();
      if (this.pinchStart > 0 && end > 0) this.emit({ type: 'pinch', point, scale: end / this.pinchStart });
      this.pinchStart = undefined;
      this.paths.clear();
      return;
    }
    this.paths.delete(id);
    this.classify(path);
  }

  pointerCancel(id: number): void {
    this.paths.delete(id);
    this.clearLongPress();
  }

  /** Listens to Pointer Events on `element` (touch, pen and mouse). Returns a detach function. */
  attach(element: HTMLElement): () => void {
    const pt = (e: PointerEvent): GesturePoint => ({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    const down = (e: PointerEvent): void => this.pointerDown(e.pointerId, pt(e));
    const move = (e: PointerEvent): void => this.pointerMove(e.pointerId, pt(e));
    const up = (e: PointerEvent): void => this.pointerUp(e.pointerId, pt(e));
    const cancel = (e: PointerEvent): void => this.pointerCancel(e.pointerId);
    element.addEventListener('pointerdown', down);
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', up);
    element.addEventListener('pointercancel', cancel);
    return () => {
      element.removeEventListener('pointerdown', down);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', up);
      element.removeEventListener('pointercancel', cancel);
    };
  }

  private classify(path: GesturePoint[]): void {
    const first = path[0] as GesturePoint;
    const last = path[path.length - 1] as GesturePoint;
    const dist = distance(first, last);
    const duration = last.t - first.t;

    for (const [name, matcher] of this.custom) {
      const match = matcher(path);
      if (match) {
        this.emit({ ...match, type: match.type || name, point: last });
        return;
      }
    }
    if (dist >= this.opts.swipeMinDistance && duration <= this.opts.swipeMaxMs) {
      const dx = last.x - first.x;
      const dy = last.y - first.y;
      const direction: SwipeDirection = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
      this.emit({ type: 'swipe', point: last, direction });
      return;
    }
    if (dist <= this.opts.tapSlop && duration <= this.opts.tapMaxMs) {
      const prev = this.lastTap;
      if (prev && last.t - prev.t <= this.opts.doubleTapMs && distance(prev, last) <= this.opts.tapSlop * 3) {
        this.lastTap = undefined;
        this.emit({ type: 'doubletap', point: last });
      } else {
        this.lastTap = last;
        this.emit({ type: 'tap', point: last });
      }
    }
  }

  private pointerDistance(): number {
    const [a, b] = [...this.paths.values()].map((p) => p[p.length - 1] as GesturePoint);
    return a && b ? distance(a, b) : 0;
  }

  private clearLongPress(): void {
    if (this.longPressTimer !== undefined) clearTimeout(this.longPressTimer);
    this.longPressTimer = undefined;
  }

  private emit(event: GestureEvent): void {
    for (const key of [event.type, '*']) {
      for (const listener of this.listeners.get(key) ?? []) listener(event);
    }
  }
}
