/**
 * Data visualization (#864): dependency-free SVG charts.
 *
 * Each function returns a self-contained SVG string — drop it into the DOM or
 * save it to a file. Charts are interactive in the sense that every data point
 * carries a native `<title>` tooltip and `data-index` / `data-label` /
 * `data-value` attributes, so apps can attach their own handlers with
 * {@link attachChartHandlers}. All labels are XML-escaped.
 */

export interface DataPoint {
  label: string;
  value: number;
}

export interface ChartOptions {
  width?: number;
  height?: number;
  title?: string;
  /** Colors cycled through for series / slices. */
  colors?: string[];
  /** Formats values shown in tooltips. */
  formatValue?: (value: number) => string;
}

const DEFAULT_COLORS = ['#2563eb', '#16a34a', '#dc2626', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#4b5563'];
const MARGIN = { top: 36, right: 16, bottom: 40, left: 48 };

export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch] as string);
}

const num = (n: number): string => String(Math.round(n * 100) / 100);

function frame(opts: Required<Pick<ChartOptions, 'width' | 'height'>> & ChartOptions, body: string): string {
  const title = opts.title ? `<text x="${num(opts.width / 2)}" y="22" text-anchor="middle" font-size="16" font-family="sans-serif">${escapeXml(opts.title)}</text>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${opts.width} ${opts.height}" width="${opts.width}" height="${opts.height}" role="img">${title}${body}</svg>`;
}

function resolve(options: ChartOptions): Required<Pick<ChartOptions, 'width' | 'height'>> & ChartOptions & { colors: string[]; formatValue: (v: number) => string } {
  return {
    ...options,
    width: options.width ?? 480,
    height: options.height ?? 300,
    colors: options.colors?.length ? options.colors : DEFAULT_COLORS,
    formatValue: options.formatValue ?? ((v) => String(v)),
  };
}

function pointAttrs(i: number, p: DataPoint, fmt: (v: number) => string): { attrs: string; tip: string } {
  return {
    attrs: `data-index="${i}" data-label="${escapeXml(p.label)}" data-value="${p.value}"`,
    tip: `<title>${escapeXml(p.label)}: ${escapeXml(fmt(p.value))}</title>`,
  };
}

function axes(w: number, h: number, max: number): string {
  const x0 = MARGIN.left;
  const y0 = h - MARGIN.bottom;
  const plotH = h - MARGIN.top - MARGIN.bottom;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const y = y0 - f * plotH;
    return `<line x1="${x0}" x2="${w - MARGIN.right}" y1="${num(y)}" y2="${num(y)}" stroke="#e5e7eb"/><text x="${x0 - 6}" y="${num(y + 4)}" text-anchor="end" font-size="10" font-family="sans-serif">${num(max * f)}</text>`;
  });
  return ticks.join('') + `<line x1="${x0}" x2="${w - MARGIN.right}" y1="${y0}" y2="${y0}" stroke="#374151"/>`;
}

function niceMax(values: number[]): number {
  const max = Math.max(0, ...values);
  return max === 0 ? 1 : max;
}

export function barChart(data: readonly DataPoint[], options: ChartOptions = {}): string {
  const o = resolve(options);
  const max = niceMax(data.map((d) => d.value));
  const plotW = o.width - MARGIN.left - MARGIN.right;
  const plotH = o.height - MARGIN.top - MARGIN.bottom;
  const slot = plotW / Math.max(1, data.length);
  const bars = data.map((d, i) => {
    const h = (Math.max(0, d.value) / max) * plotH;
    const x = MARGIN.left + i * slot + slot * 0.15;
    const y = o.height - MARGIN.bottom - h;
    const { attrs, tip } = pointAttrs(i, d, o.formatValue);
    return `<g><rect ${attrs} x="${num(x)}" y="${num(y)}" width="${num(slot * 0.7)}" height="${num(h)}" fill="${o.colors[i % o.colors.length]}">${tip}</rect><text x="${num(x + slot * 0.35)}" y="${o.height - MARGIN.bottom + 14}" text-anchor="middle" font-size="10" font-family="sans-serif">${escapeXml(d.label)}</text></g>`;
  });
  return frame(o, axes(o.width, o.height, max) + bars.join(''));
}

export function lineChart(data: readonly DataPoint[], options: ChartOptions = {}): string {
  const o = resolve(options);
  const max = niceMax(data.map((d) => d.value));
  const plotW = o.width - MARGIN.left - MARGIN.right;
  const plotH = o.height - MARGIN.top - MARGIN.bottom;
  const step = data.length > 1 ? plotW / (data.length - 1) : 0;
  const pts = data.map((d, i) => ({ x: MARGIN.left + (data.length > 1 ? i * step : plotW / 2), y: o.height - MARGIN.bottom - (Math.max(0, d.value) / max) * plotH, d }));
  const color = o.colors[0] as string;
  const path = pts.length > 1 ? `<polyline fill="none" stroke="${color}" stroke-width="2" points="${pts.map((p) => `${num(p.x)},${num(p.y)}`).join(' ')}"/>` : '';
  const dots = pts.map((p, i) => {
    const { attrs, tip } = pointAttrs(i, p.d, o.formatValue);
    return `<g><circle ${attrs} cx="${num(p.x)}" cy="${num(p.y)}" r="4" fill="${color}">${tip}</circle><text x="${num(p.x)}" y="${o.height - MARGIN.bottom + 14}" text-anchor="middle" font-size="10" font-family="sans-serif">${escapeXml(p.d.label)}</text></g>`;
  });
  return frame(o, axes(o.width, o.height, max) + path + dots.join(''));
}

export function pieChart(data: readonly DataPoint[], options: ChartOptions = {}): string {
  const o = resolve(options);
  const total = data.reduce((sum, d) => sum + Math.max(0, d.value), 0);
  const cx = o.width / 2;
  const cy = o.height / 2 + 12;
  const r = Math.min(o.width, o.height - 40) / 2 - 8;
  let angle = -Math.PI / 2;
  const slices = total === 0 ? [] : data.map((d, i) => {
    const sweep = (Math.max(0, d.value) / total) * Math.PI * 2;
    const a0 = angle;
    angle += sweep;
    const { attrs, tip } = pointAttrs(i, d, o.formatValue);
    const fill = o.colors[i % o.colors.length];
    if (sweep >= Math.PI * 2 - 1e-9) return `<circle ${attrs} cx="${num(cx)}" cy="${num(cy)}" r="${num(r)}" fill="${fill}">${tip}</circle>`;
    const x0 = cx + r * Math.cos(a0);
    const y0 = cy + r * Math.sin(a0);
    const x1 = cx + r * Math.cos(angle);
    const y1 = cy + r * Math.sin(angle);
    return `<path ${attrs} d="M${num(cx)},${num(cy)} L${num(x0)},${num(y0)} A${num(r)},${num(r)} 0 ${sweep > Math.PI ? 1 : 0} 1 ${num(x1)},${num(y1)} Z" fill="${fill}">${tip}</path>`;
  });
  return frame(o, slices.join(''));
}

// ---------------------------------------------------------------------------
// Cluster scatter plot
// ---------------------------------------------------------------------------

export interface ClusterPoint {
  /** X-axis coordinate (feature index 0). */
  x: number;
  /** Y-axis coordinate (feature index 1). */
  y: number;
  /** Cluster id the point belongs to. */
  clusterId: number;
  /** Optional label shown in the tooltip. */
  label?: string;
}

/**
 * Render a 2-D scatter plot of clustered items. Each cluster gets its own
 * colour. Centroids are drawn as larger diamonds.
 *
 * @param points  One entry per data item (must include `x`, `y`, `clusterId`).
 * @param centroids  One `[x, y]` pair per cluster (may be an empty array).
 * @param options  Standard chart options.
 */
export function clusterScatterPlot(
  points: readonly ClusterPoint[],
  centroids: readonly [number, number][],
  options: ChartOptions = {},
): string {
  const o = resolve(options);
  const plotW = o.width - MARGIN.left - MARGIN.right;
  const plotH = o.height - MARGIN.top - MARGIN.bottom;

  const allX = [...points.map((p) => p.x), ...centroids.map((c) => c[0])];
  const allY = [...points.map((p) => p.y), ...centroids.map((c) => c[1])];
  const minX = allX.length ? Math.min(...allX) : 0;
  const maxX = allX.length ? Math.max(...allX) : 1;
  const minY = allY.length ? Math.min(...allY) : 0;
  const maxY = allY.length ? Math.max(...allY) : 1;
  const rangeX = maxX === minX ? 1 : maxX - minX;
  const rangeY = maxY === minY ? 1 : maxY - minY;

  const toSvgX = (x: number): number => MARGIN.left + ((x - minX) / rangeX) * plotW;
  const toSvgY = (y: number): number => o.height - MARGIN.bottom - ((y - minY) / rangeY) * plotH;

  // Axes.
  const x0 = MARGIN.left;
  const y0 = o.height - MARGIN.bottom;
  const axisLines =
    `<line x1="${x0}" x2="${x0 + plotW}" y1="${y0}" y2="${y0}" stroke="#374151"/>` +
    `<line x1="${x0}" x2="${x0}" y1="${MARGIN.top}" y2="${y0}" stroke="#374151"/>`;

  // Data points.
  const dots = points.map((p, i) => {
    const cx = num(toSvgX(p.x));
    const cy = num(toSvgY(p.y));
    const color = o.colors[p.clusterId % o.colors.length];
    const tip = `<title>${escapeXml(p.label ?? `(${p.x}, ${p.y})`)}: cluster ${p.clusterId}</title>`;
    return `<circle data-index="${i}" data-cluster="${p.clusterId}" cx="${cx}" cy="${cy}" r="4" fill="${color}" opacity="0.75">${tip}</circle>`;
  });

  // Centroid diamonds.
  const centroidMarkers = centroids.map((c, ci) => {
    const cx = toSvgX(c[0]);
    const cy = toSvgY(c[1]);
    const r = 7;
    const pts = `${num(cx)},${num(cy - r)} ${num(cx + r)},${num(cy)} ${num(cx)},${num(cy + r)} ${num(cx - r)},${num(cy)}`;
    const color = o.colors[ci % o.colors.length];
    return `<polygon data-centroid="${ci}" points="${pts}" fill="${color}" stroke="#fff" stroke-width="1.5"><title>Centroid ${ci} (${num(c[0])}, ${num(c[1])})</title></polygon>`;
  });

  return frame(o, axisLines + dots.join('') + centroidMarkers.join(''));
}

/**
 * Adds click/hover handlers to every data point inside `root` (an element that
 * contains the rendered SVG). Returns a function that removes the listeners.
 */
export function attachChartHandlers(
  root: Element,
  handlers: { onClick?: (point: DataPoint & { index: number }) => void; onHover?: (point: (DataPoint & { index: number }) | null) => void },
): () => void {
  const read = (target: EventTarget | null): (DataPoint & { index: number }) | null => {
    const el = target instanceof Element ? target.closest('[data-index]') : null;
    if (!el) return null;
    return { index: Number(el.getAttribute('data-index')), label: el.getAttribute('data-label') ?? '', value: Number(el.getAttribute('data-value')) };
  };
  const click = (e: Event): void => {
    const p = read(e.target);
    if (p) handlers.onClick?.(p);
  };
  const over = (e: Event): void => handlers.onHover?.(read(e.target));
  root.addEventListener('click', click);
  root.addEventListener('mouseover', over);
  return () => {
    root.removeEventListener('click', click);
    root.removeEventListener('mouseover', over);
  };
}
