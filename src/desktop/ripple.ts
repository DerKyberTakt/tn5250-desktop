/**
 * Water-drop ripple over one element. An SVG displacement filter bends whatever the element
 * shows (DOM, canvas, iframes) in travelling rings; a light canvas on top adds crest highlights.
 * Both come from the same small map that is redrawn every frame and removed at the end.
 */

export interface RippleOptions {
  /** Total time in ms until the surface is still again (default 1700). */
  duration?: number;
  /** Largest displacement in CSS px (default 18). */
  strength?: number;
  /** Called after each frame with the ms spent on the map work (for measuring). */
  onFrame?: (ms: number) => void;
}

/** Shape of one ripple, derived from the target size so the rings reach the farthest corner. */
export interface WaveParams {
  wavelength: number; // px between rings
  speed: number; // px per ms, front of the ring packet
  duration: number; // ms
  strength: number; // px
  reach: number; // px, distance scale of the amplitude fall-off
}

const REACH_AT = 0.55; // share of the duration at which the front reaches the farthest corner
const RISE_MS = 120;
const MAP_WIDTH = 160;
const BIN = 2; // px per amplitude table entry
const STILL = 1e-3;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Wave parameters for a drop that must reach `maxR` px away. Rings are kept gentle enough not to fold. */
export function waveParams(maxR: number, duration: number, strength: number): WaveParams {
  const wavelength = Math.max(40, strength * 7);
  return {
    wavelength,
    speed: Math.max(maxR, wavelength) / (duration * REACH_AT),
    duration,
    strength,
    reach: 0.6 * maxR + wavelength,
  };
}

/** Distance from the drop point to the farthest corner of a w x h box. */
export function farthestCorner(w: number, h: number, x: number, y: number): number {
  return Math.hypot(Math.max(x, w - x), Math.max(y, h - y));
}

/** Overall damping with time: 1 at the drop, 0 when the surface is still. */
export function damping(t: number, p: WaveParams): number {
  const u = clamp(t / p.duration, 0, 1);
  return (1 - u) * (1 - 0.4 * u);
}

/** Share of the amplitude at distance r and time t from the ring packet shape: sharp front, trailing rings fading. */
export function ringShape(r: number, t: number, p: WaveParams): number {
  const behind = p.speed * t - r; // > 0 inside the packet
  if (behind < 0) {
    const a = -behind / (0.35 * p.wavelength);
    return Math.exp(-a * a);
  }
  return Math.exp(-behind / (2.2 * p.wavelength));
}

function amplitude(r: number, t: number, p: WaveParams): number {
  if (t <= 0 || t >= p.duration) return 0;
  const rise = clamp(t / RISE_MS, 0, 1);
  const core = clamp(r / (0.5 * p.wavelength), 0, 1);
  return rise * rise * (3 - 2 * rise) * core * damping(t, p) * ringShape(r, t, p) / (1 + r / p.reach);
}

function phase(r: number, t: number, p: WaveParams): number {
  return (2 * Math.PI * (r - p.speed * t)) / p.wavelength;
}

/** Wave height at distance r and time t, in -1..1 (the first ring is the strongest). */
export function waveHeight(r: number, t: number, p: WaveParams): number {
  return amplitude(r, t, p) * Math.cos(phase(r, t, p));
}

/** Slope of the surface along the radius, in -1..1; light and dark spots on the crests follow it. */
export function waveSlope(r: number, t: number, p: WaveParams): number {
  return -amplitude(r, t, p) * Math.sin(phase(r, t, p));
}

/** Displacement in px of the picture at offset (dx, dy) from the drop point, pointing along the radius. */
export function displacementAt(dx: number, dy: number, t: number, p: WaveParams): { x: number; y: number } {
  const r = Math.hypot(dx, dy);
  if (r === 0) return { x: 0, y: 0 };
  const d = p.strength * waveHeight(r, t, p);
  return { x: (d * dx) / r, y: (d * dy) / r };
}

/** Displacement in px (-strength..strength) to a map byte; 128 is no displacement. */
export function encodeDisplacement(d: number, strength: number): number {
  if (strength <= 0) return 128;
  return clamp(Math.round(128 + (d / strength) * 127), 1, 255);
}

export function decodeDisplacement(byte: number, strength: number): number {
  return ((byte - 128) / 127) * strength;
}

/** The feDisplacementMap `scale` that turns map bytes back into px. */
export function mapScale(strength: number): number {
  return (255 / 127) * strength;
}

// --- DOM part ---

const SVGNS = 'http://www.w3.org/2000/svg';
const LIGHT_X = -0.6;
const LIGHT_Y = -0.8;

interface Active {
  stop(): void;
}

const running = new WeakMap<HTMLElement, Active>();
let root: SVGSVGElement | null = null;
let rootUsers = 0;
let serial = 0;

function supported(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  return typeof SVGFEDisplacementMapElement !== 'undefined' && typeof requestAnimationFrame === 'function';
}

function acquireRoot(): SVGSVGElement {
  if (!root || !root.isConnected) {
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.position = 'absolute';
    svg.style.pointerEvents = 'none';
    document.body.appendChild(svg);
    root = svg;
  }
  rootUsers++;
  return root;
}

function releaseRoot(): void {
  rootUsers--;
  if (rootUsers <= 0 && root) {
    root.remove();
    root = null;
    rootUsers = 0;
  }
}

/** Per map pixel data that does not change while the size and the drop point stay the same. */
interface Grid {
  w: number;
  h: number;
  mw: number;
  mh: number;
  bin: Uint16Array;
  vx: Float32Array; // unit radial x times the edge taper
  vy: Float32Array;
  light: Float32Array; // unit radial . light direction
  bins: number;
}

function buildGrid(w: number, h: number, lx: number, ly: number, strength: number): Grid {
  const mw = Math.max(2, Math.min(MAP_WIDTH, Math.ceil(w)));
  const mh = clamp(Math.round((mw * h) / w), 2, 320);
  const n = mw * mh;
  const bins = Math.ceil(farthestCorner(w, h, lx, ly) / BIN) + 2;
  const g: Grid = {
    w, h, mw, mh, bins,
    bin: new Uint16Array(n),
    vx: new Float32Array(n),
    vy: new Float32Array(n),
    light: new Float32Array(n),
  };
  for (let j = 0; j < mh; j++) {
    const py = ((j + 0.5) * h) / mh;
    for (let i = 0; i < mw; i++) {
      const px = ((i + 0.5) * w) / mw;
      const dx = px - lx;
      const dy = py - ly;
      const r = Math.hypot(dx, dy);
      const ux = r > 0 ? dx / r : 0;
      const uy = r > 0 ? dy / r : 0;
      // Fade the push out over the last `strength` px so no transparent gap is pulled in at the edge.
      const edge = clamp(Math.min(px, w - px, py, h - py) / Math.max(strength, 1), 0, 1);
      const k = j * mw + i;
      g.bin[k] = Math.min(bins - 1, Math.round(r / BIN));
      g.vx[k] = ux * edge;
      g.vy[k] = uy * edge;
      g.light[k] = ux * LIGHT_X + uy * LIGHT_Y;
    }
  }
  return g;
}

function toData(c: HTMLCanvasElement): string {
  return c.toDataURL('image/png');
}

/** Distorts `target` as if a drop fell at the client point; resolves when the surface is still again. */
export function waterRipple(target: HTMLElement, at: { x: number; y: number }, options: RippleOptions = {}): Promise<void> {
  if (!supported()) return Promise.resolve();
  const duration = Math.max(200, options.duration ?? 1700);
  const strength = clamp(options.strength ?? 18, 1, 80);
  const first = target.getBoundingClientRect();
  if (first.width < 4 || first.height < 4 || !target.isConnected) return Promise.resolve();

  const mapCanvas = document.createElement('canvas');
  const lightCanvas = document.createElement('canvas');
  const mapMaybe = mapCanvas.getContext('2d');
  const lightMaybe = lightCanvas.getContext('2d');
  if (!mapMaybe || !lightMaybe) return Promise.resolve();
  // Named again so the functions below see them as there (a check does not reach into a function).
  const mapCtx: CanvasRenderingContext2D = mapMaybe;
  const lightCtx: CanvasRenderingContext2D = lightMaybe;

  running.get(target)?.stop(); // restart: the old run puts the original filter back first
  const prevFilter = target.style.filter;

  const svg = acquireRoot();
  const id = `tn-ripple-${++serial}`;
  const filter = document.createElementNS(SVGNS, 'filter');
  filter.setAttribute('id', id);
  filter.setAttribute('x', '0');
  filter.setAttribute('y', '0');
  filter.setAttribute('width', '1');
  filter.setAttribute('height', '1');
  filter.setAttribute('color-interpolation-filters', 'sRGB');
  const feImage = document.createElementNS(SVGNS, 'feImage');
  feImage.setAttribute('x', '0');
  feImage.setAttribute('y', '0');
  feImage.setAttribute('preserveAspectRatio', 'none');
  feImage.setAttribute('result', 'map');
  const feDisp = document.createElementNS(SVGNS, 'feDisplacementMap');
  feDisp.setAttribute('in', 'SourceGraphic');
  feDisp.setAttribute('in2', 'map');
  feDisp.setAttribute('scale', String(mapScale(strength)));
  feDisp.setAttribute('xChannelSelector', 'R');
  feDisp.setAttribute('yChannelSelector', 'G');
  filter.append(feImage, feDisp);
  svg.appendChild(filter);

  const overlay = lightCanvas;
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.position = 'fixed';
  overlay.style.pointerEvents = 'none';
  overlay.style.zIndex = '2147483000';
  document.body.appendChild(overlay);

  const lx = at.x - first.left;
  const ly = at.y - first.top;
  let grid: Grid | null = null;
  let mapImg: ImageData | null = null;
  let lightImg: ImageData | null = null;
  let table = new Float32Array(0);
  let slopeTable = new Float32Array(0);
  let raf = 0;
  let timer = 0;
  let finished = false;
  let resolveRun: () => void = () => undefined;
  const start = performance.now();
  const p0 = { w: first.width, h: first.height };

  function finish(): void {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    target.style.filter = prevFilter;
    filter.remove();
    overlay.remove();
    mapCanvas.width = 0;
    lightCanvas.width = 0;
    grid = null;
    mapImg = null;
    lightImg = null;
    table = new Float32Array(0);
    slopeTable = new Float32Array(0);
    if (running.get(target) === handle) running.delete(target);
    releaseRoot();
    resolveRun();
  }
  const handle: Active = { stop: finish };
  running.set(target, handle);

  function frame(): void {
    if (finished) return;
    const t = performance.now() - start;
    if (!target.isConnected || t >= duration) return finish();
    const t0 = performance.now();
    const rect = target.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return finish();
    if (!grid || Math.abs(grid.w - rect.width) > 1 || Math.abs(grid.h - rect.height) > 1) {
      grid = buildGrid(rect.width, rect.height, lx, ly, strength);
      mapCanvas.width = lightCanvas.width = grid.mw;
      mapCanvas.height = lightCanvas.height = grid.mh;
      mapImg = mapCtx.createImageData(grid.mw, grid.mh);
      lightImg = lightCtx.createImageData(grid.mw, grid.mh);
      table = new Float32Array(grid.bins);
      slopeTable = new Float32Array(grid.bins);
      feImage.setAttribute('width', String(rect.width));
      feImage.setAttribute('height', String(rect.height));
    }
    const g = grid;
    const md = mapImg;
    const ld = lightImg;
    if (!md || !ld) return finish();
    const wp = waveParams(farthestCorner(p0.w, p0.h, lx, ly), duration, strength);
    for (let i = 0; i < g.bins; i++) {
      const r = i * BIN;
      table[i] = waveHeight(r, t, wp);
      slopeTable[i] = waveSlope(r, t, wp);
    }
    const k127 = 127;
    const m = md.data;
    const l = ld.data;
    const n = g.mw * g.mh;
    for (let k = 0; k < n; k++) {
      const b = g.bin[k] ?? 0;
      const a = table[b] ?? 0;
      m[k * 4] = 128 + Math.round(a * (g.vx[k] ?? 0) * k127);
      m[k * 4 + 1] = 128 + Math.round(a * (g.vy[k] ?? 0) * k127);
      m[k * 4 + 2] = 128;
      m[k * 4 + 3] = 255;
      const s = (slopeTable[b] ?? 0) * (g.light[k] ?? 0);
      if (s > STILL) {
        l[k * 4] = l[k * 4 + 1] = l[k * 4 + 2] = 255;
        l[k * 4 + 3] = Math.min(255, Math.round(s * 95));
      } else if (s < -STILL) {
        l[k * 4] = l[k * 4 + 1] = l[k * 4 + 2] = 0;
        l[k * 4 + 3] = Math.min(255, Math.round(-s * 40));
      } else {
        l[k * 4 + 3] = 0;
      }
    }
    mapCtx.putImageData(md, 0, 0);
    lightCtx.putImageData(ld, 0, 0);
    feImage.setAttribute('href', toData(mapCanvas));
    overlay.style.left = `${rect.left}px`;
    overlay.style.top = `${rect.top}px`;
    overlay.style.width = `${rect.width}px`;
    overlay.style.height = `${rect.height}px`;
    if (target.style.filter !== `url(#${id})`) target.style.filter = `url(#${id})`;
    options.onFrame?.(performance.now() - t0);
    raf = requestAnimationFrame(frame);
  }

  return new Promise<void>((resolve) => {
    resolveRun = resolve;
    timer = window.setTimeout(finish, duration + 500); // a hidden page pauses rAF; do not hold the filter forever
    raf = requestAnimationFrame(frame);
  });
}
