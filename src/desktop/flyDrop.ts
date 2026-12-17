/**
 * A drop of liquid that is pulled out of a row (a bulge on its right edge, joined by a neck), lets go,
 * flies to a point on a curved path stretched along its travel, and squashes flat where it lands.
 * Same material as the tab liquid in tabDrag.ts (accent fill, lighter rim, SVG goo filter), but self-contained:
 * everything is set through the CSSOM, so no stylesheet is needed. The caller starts its own ripple when the
 * promise resolves (at the landing).
 */

export interface FlyOptions {
  /** ms for the whole flight (default 650). */
  duration?: number;
  /** CSS colour of the drop (default the theme accent, var(--tab-accent)). */
  color?: string;
  /** A few characters shown on the drop while it flies, e.g. a session letter. */
  label?: string;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Pt {
  x: number;
  y: number;
}

export const DEFAULT_DURATION = 650;
/** Shares of the duration: the bulge grows, the neck snaps, the flight ends and the squash follows. */
export const BULGE_END = 0.25;
export const SNAP_AT = 0.34;
export const FLIGHT_END = 0.88;
/** How far the bulge reaches out of the row's right edge (px). */
export const BULGE_OUT = 28;
export const NECK_MAX = 18;
export const NECK_MIN = 5.6;

const SVG_NS = 'http://www.w3.org/2000/svg';
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const easeOut = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);

/** Ease in, then out (quadratic). */
export function easeInOut(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

/** Eased progress along the path at a share u of the whole time: 0 until the drop lets go, 1 from the landing. */
export function flightProgress(u: number): number {
  return easeInOut((u - BULGE_END) / (FLIGHT_END - BULGE_END));
}

/** A point on the flight path at progress s (0..1): the straight line plus a sideways arc (up where it can), at most 50 px. */
export function pathPoint(a: Pt, b: Pt, s: number): Pt {
  const t = clamp01(s);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  if (d < 0.001) return { x: a.x, y: a.y };
  let nx = -dy / d;
  let ny = dx / d;
  if (ny > 0 || (ny === 0 && nx < 0)) {
    nx = -nx;
    ny = -ny;
  }
  const off = Math.min(50, d * 0.12) * Math.sin(Math.PI * t);
  return { x: a.x + dx * t + nx * off, y: a.y + dy * t + ny * off };
}

/** Speed (px per ms) of the drop at a share u of the whole time, from the path and the time the flight takes. */
export function flightSpeed(a: Pt, b: Pt, u: number, duration: number): number {
  const h = 0.004;
  const lo = Math.max(BULGE_END, u - h);
  const hi = Math.min(FLIGHT_END, u + h);
  if (hi <= lo) return 0;
  const p = pathPoint(a, b, flightProgress(lo));
  const q = pathPoint(a, b, flightProgress(hi));
  return Math.hypot(q.x - p.x, q.y - p.y) / ((hi - lo) * duration);
}

/** The drop's stretch along its direction of travel at a speed (px/ms); across is 1/sqrt(along), so its area stays. */
export function stretchFor(speed: number): { along: number; across: number } {
  const along = 1 + Math.min(1.1, Math.max(0, speed) * 0.5);
  return { along, across: 1 / Math.sqrt(along) };
}

/**
 * Width of the neck that joins the drop to the row: grows with the bulge, thins as the drop gets ready to go,
 * is still there when it lets go (BULGE_END) and snaps (0) at SNAP_AT.
 */
export function neckWidthAt(u: number): number {
  if (u <= 0 || u >= SNAP_AT) return 0;
  if (u < 0.08) return NECK_MAX * easeOut(u / 0.08);
  if (u < BULGE_END) return NECK_MAX + (NECK_MIN - NECK_MAX) * ((u - 0.08) / (BULGE_END - 0.08));
  return NECK_MIN * Math.pow(1 - (u - BULGE_END) / (SNAP_AT - BULGE_END), 1.5);
}

/** The neck's outline between two points: a spindle `width` thick in the middle, flaring toward both ends. Empty when thinner than 0.3. */
export function neckOutline(a: Pt, b: Pt, width: number): Pt[] {
  if (width < 0.3) return [];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 0.01) return [];
  const nx = -(b.y - a.y) / len;
  const ny = (b.x - a.x) / len;
  const mid = width / 2;
  const end = (width + Math.max(0, NECK_MAX * 1.5 - width) * 0.9) / 2;
  const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const side = (c: Pt, h: number, k: number): Pt => ({ x: c.x + nx * h * k, y: c.y + ny * h * k });
  return [side(a, end, 1), side(m, mid, 1), side(b, end, 1), side(b, end, -1), side(m, mid, -1), side(a, end, -1)];
}

/** The squash at the landing, at a share u of the whole time: 1 / 1 before it, flat and wide at the end, with its opacity. */
export function squashAt(u: number): { sx: number; sy: number; alpha: number } {
  const q = clamp01((u - FLIGHT_END) / (1 - FLIGHT_END));
  const e = 1 - (1 - q) * (1 - q);
  return { sx: 1 + 1.4 * e, sy: 1 - 0.88 * e, alpha: 1 - q * q * q };
}

/** Where things are at one moment. */
export interface DropFrame {
  blob: { x: number; y: number; angle: number; rx: number; ry: number; alpha: number };
  /** The swelling on the row's edge the neck grows from. */
  anchor: { x: number; y: number; r: number };
  neck: { from: Pt; to: Pt; width: number };
  droplets: { x: number; y: number; r: number; alpha: number }[];
}

export interface DropGeometry {
  from: Rect;
  to: Pt;
  duration: number;
}

const DROPLET_LAG = [0.09, 0.16, 0.23];
const DROPLET_SIZE = [0.32, 0.24, 0.17];
const DROPLET_SIDE = [4, -5, 3];

/** The drop's radius for a row of this height. */
export function dropRadius(rowHeight: number): number {
  return Math.max(9, Math.min(17, rowHeight * 0.45));
}

/** Everything that is drawn at a share u (0..1) of the whole time. */
export function dropFrame(u: number, g: DropGeometry): DropFrame {
  const time = clamp01(u);
  const edge = { x: g.from.left + g.from.width, y: g.from.top + g.from.height / 2 };
  const radius = dropRadius(g.from.height);
  const start = { x: edge.x + BULGE_OUT, y: edge.y };
  const swell = easeOut(time / BULGE_END);
  let centre: Pt;
  let angle = 0;
  let stretch = { along: 1, across: 1 };
  if (time < BULGE_END) {
    centre = { x: edge.x + BULGE_OUT * swell, y: edge.y };
  } else {
    const s = flightProgress(time);
    centre = pathPoint(start, g.to, s);
    const ahead = pathPoint(start, g.to, Math.min(1, s + 0.01));
    const behind = pathPoint(start, g.to, Math.max(0, s - 0.01));
    if (ahead.x !== behind.x || ahead.y !== behind.y) angle = Math.atan2(ahead.y - behind.y, ahead.x - behind.x);
    stretch = stretchFor(flightSpeed(start, g.to, time, g.duration));
  }
  const grown = radius * swell;
  const sq = squashAt(time);
  const landed = time > FLIGHT_END;
  if (landed) {
    angle = 0;
    stretch = { along: sq.sx, across: sq.sy };
  }
  const blob = { x: centre.x, y: centre.y, angle, rx: grown * stretch.along, ry: grown * stretch.across, alpha: sq.alpha };
  const holdRow = Math.max(6, Math.min(11, g.from.height * 0.3));
  const retract = clamp01((time - SNAP_AT) / 0.16);
  const anchor = {
    x: edge.x,
    y: edge.y,
    r: holdRow * easeOut(time / 0.1) * (1 - retract * retract * (3 - 2 * retract)),
  };
  const neck = { from: { x: edge.x - 3, y: edge.y }, to: centre, width: neckWidthAt(time) };
  const droplets: DropFrame['droplets'] = [];
  if (time > BULGE_END) {
    const s = flightProgress(time);
    const speed = flightSpeed(start, g.to, time, g.duration);
    const fade = (1 - clamp01((time - 0.8) / 0.08)) * clamp01(speed / 0.6) * clamp01(s / 0.08);
    for (let i = 0; i < DROPLET_LAG.length; i++) {
      const p = pathPoint(start, g.to, Math.max(0, s - (DROPLET_LAG[i] ?? 0)));
      droplets.push({
        x: p.x,
        y: p.y + (DROPLET_SIDE[i] ?? 0),
        r: radius * (DROPLET_SIZE[i] ?? 0.2),
        alpha: fade * (1 - i * 0.22),
      });
    }
  }
  return { blob, anchor, neck, droplets };
}

let flightCount = 0;

type Layer = { g: SVGElement; anchor: SVGCircleElement; neck: SVGPolygonElement; blob: SVGEllipseElement };

/** Whether this environment can draw the flight (not with reduced motion; not without matchMedia or requestAnimationFrame). */
function canAnimate(): boolean {
  if (typeof document === 'undefined' || typeof matchMedia !== 'function' || typeof requestAnimationFrame !== 'function') return false;
  return !matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** A drop leaves `from` (client rectangle of the row it comes out of), flies to `to` (client point) and lands. Resolves at the moment it lands. */
export function flyDrop(from: Rect, to: Pt, options: FlyOptions = {}): Promise<void> {
  if (!canAnimate()) return Promise.resolve();
  const duration = Math.max(100, options.duration ?? DEFAULT_DURATION);
  const geometry: DropGeometry = { from, to, duration };
  const accent = options.color ?? 'var(--tab-accent, #1f5fa8)';
  const fillColour = `color-mix(in srgb, ${accent} 30%, color-mix(in srgb, var(--chrome-fg, #1f1f1f) 14%, var(--chrome-bg, #ececec)))`;
  const rimColour = `color-mix(in srgb, ${accent} 72%, var(--chrome-bg, #ececec))`;
  const id = `fly-goo-${++flightCount}`;

  const svg = <K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string> = {}): SVGElementTagNameMap[K] => {
    const e = document.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  };
  const overlay = document.createElement('div');
  const os = overlay.style;
  os.position = 'fixed';
  os.left = '0';
  os.top = '0';
  os.width = '100%';
  os.height = '100%';
  os.zIndex = '100000';
  os.pointerEvents = 'none';
  os.overflow = 'visible';
  overlay.setAttribute('aria-hidden', 'true');
  const root = svg('svg', { width: '100%', height: '100%' });
  root.style.position = 'absolute';
  root.style.left = '0';
  root.style.top = '0';
  root.style.overflow = 'visible';
  const filter = svg('filter', { id, filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
  filter.append(
    svg('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: '4', result: 'blur' }),
    svg('feColorMatrix', { in: 'blur', type: 'matrix', values: '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -8' }),
  );
  const defs = svg('defs');
  defs.append(filter);
  const layer = (colour: string, stroke: number): Layer => {
    const g = svg('g', { filter: `url(#${id})` });
    const parts = { anchor: svg('circle'), neck: svg('polygon'), blob: svg('ellipse') };
    for (const e of Object.values(parts)) {
      e.style.fill = colour;
      if (stroke > 0) {
        e.style.stroke = colour;
        e.style.strokeWidth = `${stroke}px`;
        e.style.strokeLinejoin = 'round';
      }
    }
    g.append(parts.anchor, parts.neck, parts.blob);
    return { g, ...parts };
  };
  const rim = layer(rimColour, 3);
  const fill = layer(fillColour, 0);
  const trail = svg('g');
  const drops = DROPLET_LAG.map(() => {
    const c = svg('circle');
    c.style.fill = fillColour;
    c.style.stroke = rimColour;
    c.style.strokeWidth = '1.5px';
    return c;
  });
  trail.append(...drops);
  root.append(defs, rim.g, fill.g, trail);
  overlay.append(root);
  let tag: HTMLElement | undefined;
  if (options.label) {
    tag = document.createElement('div');
    const ts = tag.style;
    ts.position = 'absolute';
    ts.left = '0';
    ts.top = '0';
    ts.font = '600 11px/1 "Segoe UI", system-ui, sans-serif';
    ts.color = 'var(--chrome-fg, #1f1f1f)';
    ts.whiteSpace = 'nowrap';
    ts.willChange = 'transform';
    tag.textContent = options.label;
    overlay.append(tag);
  }
  document.body.append(overlay);

  const draw = (u: number): void => {
    const f = dropFrame(u, geometry);
    const { blob, anchor, neck } = f;
    const outline = neckOutline(neck.from, neck.to, neck.width)
      .map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`)
      .join(' ');
    for (const part of [rim, fill]) {
      part.anchor.setAttribute('cx', String(anchor.x));
      part.anchor.setAttribute('cy', String(anchor.y));
      part.anchor.setAttribute('r', String(Math.max(0, anchor.r)));
      part.neck.setAttribute('points', outline);
      part.blob.setAttribute('rx', String(Math.max(0, blob.rx)));
      part.blob.setAttribute('ry', String(Math.max(0, blob.ry)));
      part.blob.setAttribute('transform', `translate(${blob.x.toFixed(1)} ${blob.y.toFixed(1)}) rotate(${((blob.angle * 180) / Math.PI).toFixed(1)})`);
      part.g.setAttribute('opacity', blob.alpha.toFixed(3));
    }
    // The goo filter only needs the area the joined shapes cover.
    const reach = Math.max(blob.rx, blob.ry) + 4;
    let x0 = blob.x - reach;
    let y0 = blob.y - reach;
    let x1 = blob.x + reach;
    let y1 = blob.y + reach;
    if (anchor.r > 0.1) {
      x0 = Math.min(x0, anchor.x - anchor.r);
      y0 = Math.min(y0, anchor.y - anchor.r);
      x1 = Math.max(x1, anchor.x + anchor.r);
      y1 = Math.max(y1, anchor.y + anchor.r);
    }
    if (neck.width >= 0.3) {
      x0 = Math.min(x0, neck.from.x - NECK_MAX);
      y0 = Math.min(y0, neck.from.y - NECK_MAX);
      x1 = Math.max(x1, neck.from.x + NECK_MAX);
      y1 = Math.max(y1, neck.from.y + NECK_MAX);
    }
    const pad = 28;
    filter.setAttribute('x', String(x0 - pad));
    filter.setAttribute('y', String(y0 - pad));
    filter.setAttribute('width', String(x1 - x0 + 2 * pad));
    filter.setAttribute('height', String(y1 - y0 + 2 * pad));
    for (let i = 0; i < drops.length; i++) {
      const c = drops[i];
      const d = f.droplets[i];
      if (!c) continue;
      c.setAttribute('cx', String(d?.x ?? 0));
      c.setAttribute('cy', String(d?.y ?? 0));
      c.setAttribute('r', String(d ? d.r : 0));
      c.style.opacity = d ? d.alpha.toFixed(3) : '0';
    }
    if (tag) {
      tag.style.transform = `translate(${blob.x.toFixed(1)}px, ${blob.y.toFixed(1)}px) translate(-50%, -50%)`;
      tag.style.opacity = String(clamp01(blob.rx / dropRadius(from.height) - 0.4) * (blob.alpha > 0.9 ? 1 : blob.alpha));
    }
  };

  return new Promise<void>((resolve) => {
    let raf = 0;
    let t0 = -1;
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      clearTimeout(guard);
      overlay.remove();
      resolve();
    };
    const frame = (ts: number): void => {
      if (done) return;
      if (t0 < 0) t0 = ts;
      const u = (ts - t0) / duration;
      if (u >= 1) {
        finish();
        return;
      }
      draw(Math.max(0, u));
      raf = requestAnimationFrame(frame);
    };
    // A page that is hidden gets no animation frames: do not leave the caller waiting.
    const guard = setTimeout(finish, duration + 1500);
    draw(0);
    raf = requestAnimationFrame(frame);
  });
}
