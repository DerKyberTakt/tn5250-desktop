/**
 * Toast notifications that a small Go gopher pushes out of the window.
 *
 * A toast slides in at the bottom right and stays. About 40 % into the stay the gopher looks out from
 * behind the right edge of the card, blinks and ducks back (a small event; the card stays put). When
 * the stay is over the gopher walks to the left behind the card (head and feet show above and below
 * it), comes out on the left, turns to face right, puts its hands on the card's left edge, leans in
 * and pushes the card out of the window to the right, walking after it. Every step is a CSS class set
 * from a timer, so it also works where animations do not run. The look lives in static/toast.css.
 */

export interface ToastOptions {
  /** Milliseconds the toast stays before the gopher comes; default 4200, longer for long text. */
  stay?: number;
  kind?: 'info' | 'error';
}

/** For the About window. */
export const GOPHER_CREDIT =
  'The Go gopher was designed by Renée French and is licensed under the Creative Commons 4.0 Attribution licence.';

const MAX_TOASTS = 3;
const DEFAULT_STAY = 4200;
const MAX_STAY = 14000;

/** The peek starts at this share of the stay time. It is skipped when it would not end before the stay does. */
export const PEEK_FRACTION = 0.4;
/** Peek timing, counted from the moment the gopher looks out. */
export const PEEK_BLINK_AT = 380;
export const PEEK_DUCK_AT = 1100;
export const PEEK_DUCK_MS = 320;
export const PEEK_TOTAL = PEEK_DUCK_AT + PEEK_DUCK_MS;
/** Exit steps. Each lasts this long; the classes toast--walk, --turn, --lean and --push are added in turn. */
export const WALK_MS = 1000;
export const TURN_MS = 260;
export const LEAN_MS = 260;
export const PUSH_MS = 700;
export const COLLAPSE_MS = 220;
export const FADE_MS = 200;
/** Moments of the exit, counted from the moment the walk starts. */
export const AT_TURN = WALK_MS;
export const AT_LEAN = AT_TURN + TURN_MS;
export const AT_PUSH = AT_LEAN + LEAN_MS;
export const AT_COLLAPSE = AT_PUSH + PUSH_MS;
/** After a hover the toast waits at least this long before the gopher comes back. */
export const MIN_AFTER_HOVER = 1200;

const MIN_GOPHER = 56;
const MAX_GOPHER = 72;
/** How far the head rises above the card's top edge while the gopher walks behind it. */
const HEAD_RISE = 12;
/** SVG units (viewBox 64 wide): right edge of the hands at rest, and with the hands raised to push. */
const REST_TIP = 64;
const PUSH_TIP = 68;
/** Share of the gopher's width that shows beyond the card's right edge while it peeks. */
const PEEK_OUT = 0.62;
/** Gap to the card's left edge when the gopher has come out, and the step it leans in. */
const OUT_GAP = 10;
const LEAN_STEP = 12;

const PEEK_CLASSES = ['toast--peek', 'toast--blink'];

interface Toast {
  el: HTMLElement;
  rig: HTMLElement;
  card: HTMLElement;
  text: string;
  calm: boolean;
  stay: number;
  stayTimer: number | undefined;
  deadline: number;
  remaining: number;
  peekTimers: number[];
  peekEndAt: number;
  peeked: boolean;
  hovering: boolean;
  steps: number[];
  /** The exit was asked for (stay over or click). */
  committed: boolean;
  /** The walk has begun. */
  exiting: boolean;
  leaving: boolean;
}

let stack: HTMLElement | null = null;
let toasts: Toast[] = [];

/** The gopher in a front view with legs and arms. Colours are its own and ignore the app theme. */
const GOPHER_SVG =
  '<svg viewBox="0 0 64 80" width="100%" height="100%" aria-hidden="true" focusable="false">' +
  '<g class="toast-legs">' +
  '<g class="toast-leg toast-leg-l"><rect x="14" y="50" width="16" height="24" rx="7" fill="#6ad7e5" stroke="#3fb6c7" stroke-width="2"/></g>' +
  '<g class="toast-leg toast-leg-r"><rect x="34" y="50" width="16" height="24" rx="7" fill="#6ad7e5" stroke="#3fb6c7" stroke-width="2"/></g>' +
  '</g>' +
  '<circle cx="12" cy="17" r="7" fill="#6ad7e5" stroke="#3fb6c7" stroke-width="2"/>' +
  '<circle cx="52" cy="17" r="7" fill="#6ad7e5" stroke="#3fb6c7" stroke-width="2"/>' +
  '<rect x="6" y="6" width="52" height="50" rx="22" fill="#6ad7e5" stroke="#3fb6c7" stroke-width="2"/>' +
  '<g class="toast-face">' +
  '<circle cx="22.5" cy="26" r="9.5" fill="#ffffff" stroke="#3fb6c7" stroke-width="1.5"/>' +
  '<circle cx="41.5" cy="26" r="9.5" fill="#ffffff" stroke="#3fb6c7" stroke-width="1.5"/>' +
  '<g class="toast-look">' +
  '<circle cx="24" cy="27.5" r="4" fill="#111111"/>' +
  '<circle cx="40" cy="27.5" r="4" fill="#111111"/>' +
  '<circle cx="25.4" cy="26" r="1.3" fill="#ffffff"/>' +
  '<circle cx="41.4" cy="26" r="1.3" fill="#ffffff"/>' +
  '</g>' +
  '<circle class="toast-lid" cx="22.5" cy="26" r="10" fill="#6ad7e5"/>' +
  '<circle class="toast-lid" cx="41.5" cy="26" r="10" fill="#6ad7e5"/>' +
  '<ellipse cx="32" cy="41" rx="10" ry="7.5" fill="#f6d2a2" stroke="#d9a96c" stroke-width="1"/>' +
  '<rect x="28.4" y="43.5" width="3.4" height="6.5" rx="1.4" fill="#ffffff" stroke="#c9ad86" stroke-width="0.8"/>' +
  '<rect x="32.2" y="43.5" width="3.4" height="6.5" rx="1.4" fill="#ffffff" stroke="#c9ad86" stroke-width="0.8"/>' +
  '<ellipse cx="32" cy="36.5" rx="4" ry="2.8" fill="#3a2a22"/>' +
  '<ellipse cx="30.9" cy="35.6" rx="1.2" ry="0.7" fill="#ffffff" opacity="0.55"/>' +
  '</g>' +
  '<g class="toast-hand toast-hand-l"><ellipse cx="5" cy="44" rx="4.5" ry="7" fill="#6ad7e5" stroke="#3fb6c7" stroke-width="1.6"/></g>' +
  '<g class="toast-hand toast-hand-r"><ellipse cx="59" cy="44" rx="4.5" ry="7" fill="#6ad7e5" stroke="#3fb6c7" stroke-width="1.6"/></g>' +
  '</svg>';

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function ensureStack(): HTMLElement {
  if (stack?.isConnected) return stack;
  // A new container means the old toasts are gone with the old one.
  for (const t of toasts) clearTimers(t);
  toasts = [];
  const existing = document.getElementById('toasts');
  if (existing) {
    stack = existing;
    return stack;
  }
  const el = document.createElement('div');
  el.id = 'toasts';
  el.setAttribute('aria-live', 'polite');
  document.body.append(el);
  stack = el;
  return el;
}

function clearPeek(t: Toast): void {
  for (const s of t.peekTimers) window.clearTimeout(s);
  t.peekTimers = [];
  t.peekEndAt = 0;
}

function clearTimers(t: Toast): void {
  window.clearTimeout(t.stayTimer);
  t.stayTimer = undefined;
  clearPeek(t);
  for (const s of t.steps) window.clearTimeout(s);
  t.steps = [];
}

function div(cls: string, parent?: HTMLElement): HTMLElement {
  const el = document.createElement('div');
  el.className = cls;
  parent?.append(el);
  return el;
}

function defaultStay(text: string): number {
  return Math.min(MAX_STAY, Math.max(DEFAULT_STAY, 2000 + text.length * 55));
}

/**
 * Measure the card and hand the geometry to the style sheet as custom properties. The gopher is drawn
 * in a 64-wide box; k is the scale from drawing units to pixels.
 */
function layout(t: Toast): void {
  const w = t.card.offsetWidth || 240;
  const h = t.card.offsetHeight || 40;
  const size = Math.round(Math.min(MAX_GOPHER, Math.max(MIN_GOPHER, h + 16)));
  const k = size / 64;
  const hide = w - REST_TIP * k - 2;
  const peekTop = h / 2 - 31 * k;
  const walkTop = -(HEAD_RISE + 6 * k);
  const set = (name: string, value: string): void => t.rig.style.setProperty(name, value);
  const px = (n: number): string => `${Math.round(n * 10) / 10}px`;
  set('--g-size', px(size));
  set('--g-h', px(size * 1.25));
  set('--g-top', px(peekTop));
  set('--g-lift', px(walkTop - peekTop));
  set('--gx-hide', px(hide));
  set('--gx-peek', px(hide + PEEK_OUT * size));
  set('--gx-out', px(-PUSH_TIP * k - OUT_GAP));
  set('--g-lean', px(LEAN_STEP));
  // Far enough that the gopher, to the left of the card, is out of the window too.
  set('--push-dist', px(Math.max(0, window.innerWidth - t.rig.getBoundingClientRect().left) + size + 40));
  set('--peek-duck-ms', `${PEEK_DUCK_MS}ms`);
  set('--walk-ms', `${WALK_MS}ms`);
  set('--turn-ms', `${TURN_MS}ms`);
  set('--lean-ms', `${LEAN_MS}ms`);
  set('--push-ms', `${PUSH_MS}ms`);
}

function armStay(t: Toast, ms: number): void {
  window.clearTimeout(t.stayTimer);
  t.deadline = Date.now() + ms;
  t.stayTimer = window.setTimeout(() => start(t), ms);
}

function dismissNow(t: Toast): void {
  clearTimers(t);
  t.leaving = true;
  t.el.remove();
  toasts = toasts.filter((x) => x !== t);
}

/** Close the gap the toast leaves behind, then drop the element. */
function collapse(t: Toast): void {
  toasts = toasts.filter((x) => x !== t);
  t.leaving = true;
  const el = t.el;
  el.style.height = `${el.offsetHeight}px`;
  void el.offsetHeight;
  el.classList.add('toast--collapsing');
  el.style.height = '0px';
  t.steps.push(window.setTimeout(() => el.remove(), COLLAPSE_MS));
}

/** Look out from behind the right edge, blink, duck back. The card does not move. */
function peek(t: Toast): void {
  if (t.hovering || t.committed || t.leaving || t.peeked) return;
  if (t.deadline - Date.now() < PEEK_TOTAL) return;
  t.peeked = true;
  layout(t);
  t.peekEndAt = Date.now() + PEEK_TOTAL;
  t.el.classList.add('toast--peek');
  const at = (ms: number, fn: () => void): void => {
    t.peekTimers.push(window.setTimeout(fn, ms));
  };
  at(PEEK_BLINK_AT, () => t.el.classList.add('toast--blink'));
  at(PEEK_DUCK_AT, () => t.el.classList.remove(...PEEK_CLASSES));
  at(PEEK_TOTAL, () => {
    t.peekEndAt = 0;
  });
}

function schedulePeek(t: Toast, stay: number): void {
  clearPeek(t);
  if (t.calm) return;
  t.peekTimers.push(window.setTimeout(() => peek(t), Math.round(stay * PEEK_FRACTION)));
}

function start(t: Toast): void {
  if (t.leaving || t.exiting) return;
  window.clearTimeout(t.stayTimer);
  t.stayTimer = undefined;
  if (t.calm) {
    t.committed = true;
    t.exiting = true;
    t.el.classList.add('toast--fadeout');
    t.steps.push(
      window.setTimeout(() => {
        dismissNow(t);
      }, FADE_MS),
    );
    return;
  }
  // A peek that is under way ducks back first.
  const wait = t.peekEndAt - Date.now();
  if (wait > 0) {
    t.stayTimer = window.setTimeout(() => start(t), wait + 1);
    return;
  }
  clearPeek(t);
  t.committed = true;
  t.exiting = true;
  layout(t);
  t.el.classList.remove(...PEEK_CLASSES);
  t.el.classList.add('toast--walk');
  const at = (ms: number, fn: () => void): void => {
    t.steps.push(window.setTimeout(fn, ms));
  };
  at(AT_TURN, () => t.el.classList.add('toast--turn'));
  at(AT_LEAN, () => t.el.classList.add('toast--lean'));
  at(AT_PUSH, () => t.el.classList.add('toast--push'));
  at(AT_COLLAPSE, () => collapse(t));
}

export function showToast(text: string, options: ToastOptions = {}): void {
  const host = ensureStack();
  const stay = options.stay ?? defaultStay(text);

  // The same text while its toast is still up: restart that toast instead of adding a second one.
  const same = toasts.find((t) => t.text === text && !t.committed && !t.leaving);
  if (same) {
    clearPeek(same);
    same.peeked = false;
    same.el.classList.remove(...PEEK_CLASSES);
    same.stay = stay;
    armStay(same, stay);
    schedulePeek(same, stay);
    return;
  }

  while (toasts.length >= MAX_TOASTS) {
    const oldest = toasts[0];
    if (!oldest) break;
    dismissNow(oldest);
  }

  const calm = reducedMotion();
  const el = div('toast');
  if (calm) el.classList.add('toast--calm');
  if (options.kind === 'error') {
    el.classList.add('toast--error');
    el.dataset.kind = 'error';
  }
  const rig = div('toast-rig', el);
  const card = div('toast-card', rig);
  card.setAttribute('role', 'status');
  card.textContent = text;
  if (!calm) {
    const gopher = div('toast-gopher', rig);
    gopher.setAttribute('aria-hidden', 'true');
    const lift = div('toast-gopher-lift', gopher);
    const bob = div('toast-gopher-bob', lift);
    const pose = div('toast-gopher-pose', bob);
    pose.innerHTML = GOPHER_SVG;
  }
  host.append(el);

  const t: Toast = {
    el,
    rig,
    card,
    text,
    calm,
    stay,
    stayTimer: undefined,
    deadline: 0,
    remaining: stay,
    peekTimers: [],
    peekEndAt: 0,
    peeked: false,
    hovering: false,
    steps: [],
    committed: false,
    exiting: false,
    leaving: false,
  };
  toasts.push(t);

  // A hover holds the toast: the walk does not start while the pointer is on it. A peek under way finishes.
  el.addEventListener('mouseenter', () => {
    if (t.committed || t.leaving) return;
    t.hovering = true;
    t.remaining = Math.max(0, t.deadline - Date.now());
    window.clearTimeout(t.stayTimer);
    t.stayTimer = undefined;
  });
  el.addEventListener('mouseleave', () => {
    t.hovering = false;
    if (t.committed || t.leaving) return;
    armStay(t, Math.max(t.remaining, MIN_AFTER_HOVER));
  });
  el.addEventListener('click', () => {
    if (t.leaving || t.committed) return;
    t.committed = true;
    window.clearTimeout(t.stayTimer);
    t.stayTimer = undefined;
    start(t);
  });

  armStay(t, stay);
  schedulePeek(t, stay);
}
