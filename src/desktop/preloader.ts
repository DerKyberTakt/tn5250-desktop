/**
 * Cold-start loading animation. A full-window overlay with a grid of dots: a ring-shaped wave
 * expands from the centre while a dot-matrix counter runs 000% to 100%. The count is the real
 * start of the app: the shell reports how far it has come (progress()), and the count runs up to
 * that. When the app is ready, one faster sweep crosses the window and the overlay fades out with
 * a slight zoom. A quick start still shows the picture for a moment (LOOK.minShow).
 *
 * The maths lives in small pure functions (exported for tests). The canvas drawing is the only
 * part that needs a browser.
 */

export interface PreloaderOptions {
  label?: string;
  /** Seconds the picture shows at least, however quick the start was. */
  minShow?: number;
  parent?: HTMLElement;
}

export interface Preloader {
  /** How far the start has come, 0 to 1. The count runs up to it and never back. */
  progress(fraction: number): void;
  /** The app is ready: the count runs to 100 and the exit plays. */
  finish(): void;
  /** Resolves when the overlay is gone (or at once when it never showed). */
  readonly done: Promise<void>;
}

/** Look and timing. Lengths are CSS px, times are seconds. */
export const LOOK = {
  background: '#050608',
  reveal: '#12151c',
  core: '#eef6ff',
  halo: '#4da6ff',
  text: '#ebf4ff',
  textOpacity: 0.75,
  pitch: 37,
  coreSize: 2.15,
  restBrightness: 0.34,
  restRadius: 0.055,
  litRadius: 0.24,
  dotGain: 0.55,
  glow: 0.35,
  shimmer: 0.25,
  crestWidth: 0.035,
  crestGain: 1,
  tailGain: 0.42,
  tailLength: 0.3,
  aheadLength: 0.03,
  rays: 1,
  rayCount: 24,
  flares: 0.8,
  haze: 0.09,
  vignette: 0.35,
  counterSize: 14,
  labelSize: 11,
  gap: 14,
  minShow: 0.45,
  /** How quickly the count closes in on what the start has reached (time constant). */
  follow: 0.11,
  exitSweep: 0.55,
  exitFadeDelay: 0.12,
  exitFade: 0.42,
  exitZoom: 1.03,
  /** The picture never stays longer than this, even if finish() is never called. */
  safety: 12,
} as const;

export const DEFAULT_LABEL = 'TN5250 // INIT';

/** Total length of the exit: the sweep, or the delayed fade, whichever ends last. */
export const EXIT_TOTAL = Math.max(LOOK.exitSweep, LOOK.exitFadeDelay + LOOK.exitFade);

// ---------------------------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------------------------

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v: number): number => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};

/** Solver for a CSS cubic-bezier(x1, y1, x2, y2) easing curve. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (s: number): number => ((ax * s + bx) * s + cx) * s;
  const sy = (s: number): number => ((ay * s + by) * s + cy) * s;
  const dx = (s: number): number => (3 * ax * s + 2 * bx) * s + cx;
  return (x: number): number => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let s = x;
    for (let i = 0; i < 8; i++) {
      const err = sx(s) - x;
      if (Math.abs(err) < 1e-6) return sy(s);
      const d = dx(s);
      if (Math.abs(d) < 1e-6) break;
      s -= err / d;
    }
    let lo = 0;
    let hi = 1;
    s = x;
    for (let i = 0; i < 32; i++) {
      const v = sx(s);
      if (Math.abs(v - x) < 1e-6) break;
      if (v < x) lo = s;
      else hi = s;
      s = (lo + hi) / 2;
    }
    return sy(s);
  };
}

/**
 * The count `dt` seconds later, on its way from `shown` to `target`: quick at first, slower as it
 * closes in, never back and never past the target. The last bit is taken in one step, or the count
 * would hang at 99.
 */
export function approach(shown: number, target: number, dt: number, follow: number = LOOK.follow): number {
  const goal = clamp01(target);
  if (!(dt > 0) || goal <= shown) return shown;
  if (!(follow > 0)) return goal;
  const next = shown + (goal - shown) * (1 - Math.exp(-dt / follow));
  return goal - next < 0.004 ? goal : next;
}

/**
 * Brightness 0..1 of a dot that is `distance` from the centre while the wave front is at `front`.
 * The crest is 1, the band just behind it fades through the tail, dots further ahead or behind
 * are 0 (the caller draws those at rest).
 */
export function dotLevel(distance: number, front: number, maxRadius: number): number {
  const d = distance - front;
  const w = Math.max(LOOK.crestWidth * maxRadius, 1e-6);
  if (d >= 0) {
    const ahead = Math.max(LOOK.aheadLength * maxRadius, 1e-6);
    if (d <= w * 0.7) return LOOK.crestGain;
    return LOOK.crestGain * (1 - smooth((d - w * 0.7) / (ahead + w * 0.3)));
  }
  const x = -d;
  if (x <= w) return LOOK.crestGain + (LOOK.tailGain - LOOK.crestGain) * smooth(x / w);
  const tail = Math.max(LOOK.tailLength * maxRadius, 1e-6);
  const s = clamp01((x - w) / tail);
  return LOOK.tailGain * Math.pow(1 - s, 1.3);
}

/** Counter text for a progress value: "000%" to "100%". */
export function counterText(p: number): string {
  const n = p >= 1 ? 100 : Math.max(0, Math.floor(p * 100 + 1e-9));
  return `${String(n).padStart(3, '0')}%`;
}

// 5x7 pixel font. Seven rows per glyph, "X" = lit.
const FONT: Record<string, string> = {
  ' ': '...../...../...../...../...../...../.....',
  '0': '.XXX./X...X/X..XX/X.X.X/XX..X/X...X/.XXX.',
  '1': '..X../.XX../..X../..X../..X../..X../.XXX.',
  '2': '.XXX./X...X/....X/...X./..X../.X.../XXXXX',
  '3': 'XXXXX/...X./..X../...X./....X/X...X/.XXX.',
  '4': '...X./..XX./.X.X./X..X./XXXXX/...X./...X.',
  '5': 'XXXXX/X..../XXXX./....X/....X/X...X/.XXX.',
  '6': '..XX./.X.../X..../XXXX./X...X/X...X/.XXX.',
  '7': 'XXXXX/....X/...X./..X../.X.../.X.../.X...',
  '8': '.XXX./X...X/X...X/.XXX./X...X/X...X/.XXX.',
  '9': '.XXX./X...X/X...X/.XXXX/....X/...X./.XX..',
  A: '.XXX./X...X/X...X/XXXXX/X...X/X...X/X...X',
  B: 'XXXX./X...X/X...X/XXXX./X...X/X...X/XXXX.',
  C: '.XXX./X...X/X..../X..../X..../X...X/.XXX.',
  D: 'XXXX./X...X/X...X/X...X/X...X/X...X/XXXX.',
  E: 'XXXXX/X..../X..../XXXX./X..../X..../XXXXX',
  F: 'XXXXX/X..../X..../XXXX./X..../X..../X....',
  G: '.XXX./X...X/X..../X.XXX/X...X/X...X/.XXXX',
  H: 'X...X/X...X/X...X/XXXXX/X...X/X...X/X...X',
  I: '.XXX./..X../..X../..X../..X../..X../.XXX.',
  J: '..XXX/...X./...X./...X./...X./X..X./.XX..',
  K: 'X...X/X..X./X.X../XX.../X.X../X..X./X...X',
  L: 'X..../X..../X..../X..../X..../X..../XXXXX',
  M: 'X...X/XX.XX/X.X.X/X.X.X/X...X/X...X/X...X',
  N: 'X...X/XX..X/X.X.X/X..XX/X...X/X...X/X...X',
  O: '.XXX./X...X/X...X/X...X/X...X/X...X/.XXX.',
  P: 'XXXX./X...X/X...X/XXXX./X..../X..../X....',
  Q: '.XXX./X...X/X...X/X...X/X.X.X/X..X./.XX.X',
  R: 'XXXX./X...X/X...X/XXXX./X.X../X..X./X...X',
  S: '.XXXX/X..../X..../.XXX./....X/....X/XXXX.',
  T: 'XXXXX/..X../..X../..X../..X../..X../..X..',
  U: 'X...X/X...X/X...X/X...X/X...X/X...X/.XXX.',
  V: 'X...X/X...X/X...X/X...X/X...X/.X.X./..X..',
  W: 'X...X/X...X/X...X/X.X.X/X.X.X/XX.XX/X...X',
  X: 'X...X/X...X/.X.X./..X../.X.X./X...X/X...X',
  Y: 'X...X/X...X/.X.X./..X../..X../..X../..X..',
  Z: 'XXXXX/....X/...X./..X../.X.../X..../XXXXX',
  '%': 'XX..X/XX..X/...X./..X../.X.../X..XX/X..XX',
  '/': '....X/....X/...X./..X../.X.../X..../X....',
  '.': '...../...../...../...../...../.XX../.XX..',
  '-': '...../...../...../XXXXX/...../...../.....',
  ':': '...../.XX../.XX../...../.XX../.XX../.....',
};

/** The seven rows of a character ("X" = lit pixel, "." = off), or undefined when there is none. */
export function glyphRows(char: string): readonly string[] | undefined {
  const raw = FONT[char] ?? FONT[char.toUpperCase()];
  return raw === undefined ? undefined : raw.split('/');
}

// ---------------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------------

type RGB = readonly [number, number, number];

function parseHex(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const CORE = parseHex(LOOK.core);
const HALO = parseHex(LOOK.halo);
const TEXT = parseHex(LOOK.text);

function rgba(c: RGB, a: number): string {
  return `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a.toFixed(3)})`;
}
function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Small seeded generator so the rays look the same every start. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Layout {
  w: number;
  h: number;
  dpr: number;
  cx: number;
  cy: number;
  maxR: number;
  xs: Float32Array;
  ys: Float32Array;
  dist: Float32Array;
  phase: Float32Array;
  count: number;
}

function buildLayout(w: number, h: number, dpr: number): Layout {
  const pitch = LOOK.pitch;
  const cols = Math.ceil(w / pitch) + 1;
  const rows = Math.ceil(h / pitch) + 1;
  const count = cols * rows;
  const xs = new Float32Array(count);
  const ys = new Float32Array(count);
  const dist = new Float32Array(count);
  const phase = new Float32Array(count);
  const cx = w / 2;
  const cy = h / 2;
  const rnd = seeded(5250);
  let n = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = cx + (c - (cols - 1) / 2) * pitch;
      const y = cy + (r - (rows - 1) / 2) * pitch;
      xs[n] = x;
      ys[n] = y;
      dist[n] = Math.hypot(x - cx, y - cy);
      phase[n] = rnd() * Math.PI * 2;
      n++;
    }
  }
  return { w, h, dpr, cx, cy, maxR: Math.hypot(w, h) / 2, xs, ys, dist, phase, count };
}

interface Ray {
  angle: number;
  half: number;
  strength: number;
}

function buildRays(): Ray[] {
  const rnd = seeded(2425);
  const rays: Ray[] = [];
  const n = LOOK.rayCount;
  for (let i = 0; i < n; i++) {
    const angle = ((i + (rnd() - 0.5) * 0.7) / n) * Math.PI * 2;
    const half = (0.004 + rnd() * 0.016) * Math.PI;
    const flare = rnd() < 0.3 ? 1 : 0.25 + rnd() * 0.4;
    rays.push({ angle, half, strength: 0.35 + 0.65 * (1 - LOOK.flares + LOOK.flares * flare) });
  }
  return rays;
}

/** Draws one dot-matrix string centred on (cx, y). `cell` is the size of one pixel of the font. */
function drawText(ctx: CanvasRenderingContext2D, text: string, cx: number, y: number, cell: number, alpha: number): void {
  const track = cell * 1.6; // extra space between letters
  const glyphW = 5 * cell;
  const total = text.length * glyphW + (text.length - 1) * (cell + track);
  let x = cx - total / 2;
  ctx.beginPath();
  for (const ch of text) {
    const rows = glyphRows(ch);
    if (rows) {
      for (let r = 0; r < 7; r++) {
        const row = rows[r] ?? '';
        for (let c = 0; c < 5; c++) {
          if (row[c] === 'X') {
            ctx.moveTo(x + c * cell + cell * 0.5 + cell * 0.45, y + r * cell + cell * 0.5);
            ctx.arc(x + c * cell + cell * 0.5, y + r * cell + cell * 0.5, cell * 0.45, 0, Math.PI * 2);
          }
        }
      }
    }
    x += glyphW + cell + track;
  }
  ctx.fillStyle = rgba(TEXT, alpha);
  ctx.fill();
}

interface Frame {
  /** The count, 0..1. */
  p: number;
  /** Seconds since the exit began, or -1. */
  exitT: number;
  /** Seconds, for the shimmer. */
  time: number;
  label: string;
}

function drawFrame(ctx: CanvasRenderingContext2D, L: Layout, rays: readonly Ray[], f: Frame): void {
  const { w, h, cx, cy, maxR } = L;
  const exiting = f.exitT >= 0;
  const u = exiting ? clamp01(f.exitT / LOOK.exitSweep) : 0;
  const ue = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
  const tailExtent = (LOOK.tailLength + LOOK.crestWidth + 0.05) * maxR;

  // Main wave front, plus the second faster sweep while exiting.
  const front1 = exiting ? maxR + ue * tailExtent : f.p * maxR;
  const front2 = exiting ? ue * (maxR + tailExtent) : -1e9;
  const lead = Math.max(front1, front2);

  ctx.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = LOOK.background;
  ctx.fillRect(0, 0, w, h);

  // Haze: the area the wave has already crossed is slightly lifted.
  const hazeR = Math.max(1, Math.min(lead, maxR * 1.2));
  const haze = ctx.createRadialGradient(cx, cy, 0, cx, cy, hazeR);
  haze.addColorStop(0, rgba(parseHex(LOOK.reveal), 0));
  haze.addColorStop(0.7, rgba(parseHex(LOOK.reveal), 0.55));
  haze.addColorStop(1, rgba(HALO, LOOK.haze));
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, w, h);

  // Rays, only as far as the wave has travelled.
  if (LOOK.rays > 0 && lead > 4) {
    const rayR = Math.min(lead * 1.05 + 20, maxR * 1.3);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rayR);
    g.addColorStop(0, rgba(HALO, 0.12));
    g.addColorStop(0.5, rgba(HALO, 0.05));
    g.addColorStop(1, rgba(HALO, 0));
    ctx.fillStyle = g;
    ctx.globalCompositeOperation = 'lighter';
    for (const ray of rays) {
      ctx.globalAlpha = ray.strength * LOOK.rays * (exiting ? 1 - ue * 0.5 : 1);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(ray.angle - ray.half) * rayR, cy + Math.sin(ray.angle - ray.half) * rayR);
      ctx.lineTo(cx + Math.cos(ray.angle + ray.half) * rayR, cy + Math.sin(ray.angle + ray.half) * rayR);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // Dots. Those at rest go into one batched path.
  const pitch = LOOK.pitch;
  const restR = LOOK.restRadius * pitch;
  const litR = LOOK.litRadius * pitch;
  const restColor = mix(HALO, CORE, 0.2);
  const lit: number[] = [];
  ctx.beginPath();
  for (let i = 0; i < L.count; i++) {
    const d = L.dist[i] as number;
    const lv = Math.max(dotLevel(d, front1, maxR), exiting ? dotLevel(d, front2, maxR) : 0);
    if (lv < 0.02) {
      const x = L.xs[i] as number;
      const y = L.ys[i] as number;
      ctx.moveTo(x + restR, y);
      ctx.arc(x, y, restR, 0, Math.PI * 2);
    } else {
      lit.push(i, lv);
    }
  }
  ctx.fillStyle = rgba(restColor, Math.min(1, LOOK.restBrightness * 1.7));
  ctx.fill();

  for (let k = 0; k < lit.length; k += 2) {
    const i = lit[k] as number;
    const raw = lit[k + 1] as number;
    const shimmer = 1 + Math.sin(f.time * 6 + (L.phase[i] as number)) * LOOK.shimmer * 0.4;
    const lv = clamp01(raw * shimmer);
    const x = L.xs[i] as number;
    const y = L.ys[i] as number;
    const grow = clamp01(Math.pow(lv, 0.75) * (0.45 + LOOK.dotGain));
    const r = restR + (litR - restR) * grow;
    if (LOOK.glow > 0 && lv > 0.1) {
      ctx.fillStyle = rgba(HALO, LOOK.glow * lv * 0.45);
      ctx.beginPath();
      ctx.arc(x, y, r * 1.9, 0, Math.PI * 2);
      ctx.fill();
    }
    const color = mix(HALO, CORE, Math.pow(lv, 1.4));
    ctx.fillStyle = rgba(color, clamp01(LOOK.restBrightness + (1 - LOOK.restBrightness) * lv));
    ctx.beginPath();
    ctx.arc(x, y, Math.max(r, LOOK.coreSize * 0.5 * lv + restR * (1 - lv)), 0, Math.PI * 2);
    ctx.fill();
  }

  // Vignette.
  const vg = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.35, cx, cy, maxR * 1.05);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, `rgba(0,0,0,${LOOK.vignette})`);
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, w, h);

  // Counter and label.
  const counterCell = LOOK.counterSize / 5;
  const labelCell = LOOK.labelSize / 5;
  const counterH = counterCell * 7;
  const blockH = counterH + LOOK.gap + labelCell * 7;
  const top = cy - blockH / 2;
  drawText(ctx, counterText(f.p), cx, top, counterCell, LOOK.textOpacity);
  if (f.label) drawText(ctx, f.label, cx, top + counterH + LOOK.gap, labelCell, LOOK.textOpacity * 0.8);
}

// ---------------------------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------------------------

function reducedMotion(): boolean {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Start the preloader. Returns at once; the overlay removes itself when it is done. */
export function startPreloader(options: PreloaderOptions = {}): Preloader {
  const nothing: Preloader = { progress: () => undefined, finish: () => undefined, done: Promise.resolve() };
  if (reducedMotion()) return nothing;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return nothing;

  const minShow = options.minShow ?? LOOK.minShow;
  const label = options.label ?? DEFAULT_LABEL;
  const parent = options.parent ?? document.body;

  const overlay = document.createElement('div');
  overlay.id = 'preloader';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.position = 'fixed';
  overlay.style.inset = '0';
  overlay.style.zIndex = '2147483000';
  overlay.style.background = LOOK.background;
  overlay.append(canvas);
  parent.append(overlay);

  let resolveDone: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  let finished = false;
  let ended = false;
  /** How far the start has come, and what the count shows. */
  let target = 0;
  let shown = 0;
  let last = -1;
  let t0 = -1;
  let exitStart = -1;
  let raf = 0;
  let layout: Layout | undefined;
  const rays = buildRays();

  const size = (): void => {
    const rect = overlay.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width || window.innerWidth || 1));
    const h = Math.max(1, Math.round(rect.height || window.innerHeight || 1));
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    if (layout && layout.w === w && layout.h === h && layout.dpr === dpr) return;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    layout = buildLayout(w, h, dpr);
  };

  const end = (): void => {
    if (ended) return;
    ended = true;
    if (raf) cancelAnimationFrame(raf);
    clearTimeout(safety);
    window.removeEventListener('resize', onResize);
    overlay.remove();
    resolveDone();
  };

  const onResize = (): void => {
    size();
  };

  const frame = (ts: number): void => {
    raf = 0;
    if (ended) return;
    if (t0 < 0) t0 = ts;
    const t = (ts - t0) / 1000;
    // A frame that came late (the start was busy) moves the count by a tenth of a second at most.
    const dt = last < 0 ? 0 : Math.min(0.1, (ts - last) / 1000);
    last = ts;
    shown = approach(shown, finished ? 1 : target, dt);
    if (exitStart < 0 && finished && shown >= 1 && t >= minShow) exitStart = t;
    const exitT = exitStart < 0 ? -1 : t - exitStart;
    if (exitT >= EXIT_TOTAL) {
      end();
      return;
    }
    size();
    if (layout) {
      drawFrame(ctx, layout, rays, { p: shown, exitT, time: t, label });
    }
    if (exitT >= 0) {
      const k = clamp01((exitT - LOOK.exitFadeDelay) / LOOK.exitFade);
      const e = k * k * (3 - 2 * k);
      overlay.style.opacity = String(1 - e);
      overlay.style.transform = `scale(${1 + (LOOK.exitZoom - 1) * e})`;
    }
    raf = requestAnimationFrame(frame);
  };

  // Never stay for long, even if finish() is never called.
  const safety = setTimeout(end, LOOK.safety * 1000);

  window.addEventListener('resize', onResize);
  size();
  raf = requestAnimationFrame(frame);

  return {
    progress: (fraction) => {
      if (fraction > target) target = Math.min(1, fraction);
    },
    finish: () => {
      finished = true;
    },
    done,
  };
}
