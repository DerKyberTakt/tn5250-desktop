/**
 * Toast notifications that a small Go gopher carries away.
 *
 * A toast slides in at the bottom right. When its time is up the gopher peeks out from behind the
 * right edge of the card, blinks, reaches across the card with both arms until its paws hook over
 * the left edge, and pulls the card off the window. Every step is a CSS class set from a timer, so
 * it also works where animations do not run. The look lives in static/toast.css.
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
/** Time of each step of the sequence, counted from the moment the gopher starts. */
const AT_BLINK = 400;
const AT_REACH = 850;
const AT_PULL = 1250;
const AT_COLLAPSE = 1700;
const COLLAPSE_MS = 220;
const FADE_MS = 200;
/** After a hover the toast waits at least this long before the gopher comes back. */
const MIN_AFTER_HOVER = 1200;
const MIN_GOPHER = 46;
const ARM_OVERSHOOT = 18;

const PHASE_CLASSES = ['toast--peek', 'toast--blink', 'toast--reach', 'toast--pull'];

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
  steps: number[];
  committed: boolean;
  leaving: boolean;
}

let stack: HTMLElement | null = null;
let toasts: Toast[] = [];

/** The gopher, drawn as a simple front view. Colours are its own and ignore the app theme. */
const GOPHER_SVG =
  '<svg viewBox="0 0 64 64" width="100%" height="100%" aria-hidden="true" focusable="false">' +
  '<circle cx="12" cy="17" r="7" fill="#6ad7e5" stroke="#3fb6c7" stroke-width="2"/>' +
  '<circle cx="52" cy="17" r="7" fill="#6ad7e5" stroke="#3fb6c7" stroke-width="2"/>' +
  '<rect x="6" y="6" width="52" height="56" rx="24" fill="#6ad7e5" stroke="#3fb6c7" stroke-width="2"/>' +
  '<circle cx="22.5" cy="26" r="9.5" fill="#ffffff" stroke="#3fb6c7" stroke-width="1.5"/>' +
  '<circle cx="41.5" cy="26" r="9.5" fill="#ffffff" stroke="#3fb6c7" stroke-width="1.5"/>' +
  '<circle cx="24" cy="27.5" r="4" fill="#111111"/>' +
  '<circle cx="40" cy="27.5" r="4" fill="#111111"/>' +
  '<circle cx="25.4" cy="26" r="1.3" fill="#ffffff"/>' +
  '<circle cx="41.4" cy="26" r="1.3" fill="#ffffff"/>' +
  '<circle class="toast-lid" cx="22.5" cy="26" r="10" fill="#6ad7e5"/>' +
  '<circle class="toast-lid" cx="41.5" cy="26" r="10" fill="#6ad7e5"/>' +
  '<ellipse cx="32" cy="41" rx="10" ry="7.5" fill="#f6d2a2" stroke="#d9a96c" stroke-width="1"/>' +
  '<rect x="28.4" y="43.5" width="3.4" height="6.5" rx="1.4" fill="#ffffff" stroke="#c9ad86" stroke-width="0.8"/>' +
  '<rect x="32.2" y="43.5" width="3.4" height="6.5" rx="1.4" fill="#ffffff" stroke="#c9ad86" stroke-width="0.8"/>' +
  '<ellipse cx="32" cy="36.5" rx="4" ry="2.8" fill="#3a2a22"/>' +
  '<ellipse cx="30.9" cy="35.6" rx="1.2" ry="0.7" fill="#ffffff" opacity="0.55"/>' +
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

function clearTimers(t: Toast): void {
  window.clearTimeout(t.stayTimer);
  t.stayTimer = undefined;
  for (const s of t.steps) window.clearTimeout(s);
  t.steps = [];
}

function div(cls: string, parent?: HTMLElement): HTMLElement {
  const el = document.createElement('div');
  el.className = cls;
  parent?.append(el);
  return el;
}

function buildArm(side: 'top' | 'bottom', rig: HTMLElement): void {
  const arm = div(`toast-arm toast-arm--${side}`, rig);
  arm.setAttribute('aria-hidden', 'true');
  div('toast-arm-bar', arm);
  div('toast-arm-paw', arm);
}

function defaultStay(text: string): number {
  return Math.min(MAX_STAY, Math.max(DEFAULT_STAY, 2000 + text.length * 55));
}

/** Put a toast that has only peeked back into hiding. A toast that is already reaching cannot turn back. */
function retract(t: Toast): void {
  if (t.committed) return;
  for (const s of t.steps) window.clearTimeout(s);
  t.steps = [];
  t.el.classList.remove(...PHASE_CLASSES);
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

function start(t: Toast): void {
  if (t.leaving) return;
  window.clearTimeout(t.stayTimer);
  t.stayTimer = undefined;
  if (t.calm) {
    t.committed = true;
    t.el.classList.add('toast--fadeout');
    t.steps.push(
      window.setTimeout(() => {
        dismissNow(t);
      }, FADE_MS),
    );
    return;
  }
  for (const s of t.steps) window.clearTimeout(s);
  t.steps = [];
  const h = t.card.offsetHeight;
  const size = Math.max(MIN_GOPHER, h);
  t.rig.style.setProperty('--g-size', `${size}px`);
  t.rig.style.setProperty('--g-peek', `${Math.round(size * 0.78)}px`);
  t.el.classList.add('toast--peek');
  const at = (ms: number, fn: () => void): void => {
    t.steps.push(window.setTimeout(fn, ms));
  };
  at(AT_BLINK, () => t.el.classList.add('toast--blink'));
  at(AT_REACH, () => {
    t.committed = true;
    const w = t.card.getBoundingClientRect().width || t.card.offsetWidth;
    t.rig.style.setProperty('--arm-len', `${Math.round(w + ARM_OVERSHOOT)}px`);
    t.el.classList.add('toast--reach');
  });
  at(AT_PULL, () => t.el.classList.add('toast--pull'));
  at(AT_COLLAPSE, () => collapse(t));
}

export function showToast(text: string, options: ToastOptions = {}): void {
  const host = ensureStack();
  const stay = options.stay ?? defaultStay(text);

  // The same text while its toast is still up: restart that toast instead of adding a second one.
  const same = toasts.find((t) => t.text === text && !t.committed && !t.leaving);
  if (same) {
    retract(same);
    same.stay = stay;
    armStay(same, stay);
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
    gopher.innerHTML = GOPHER_SVG;
    buildArm('top', rig);
    buildArm('bottom', rig);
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
    steps: [],
    committed: false,
    leaving: false,
  };
  toasts.push(t);

  el.addEventListener('mouseenter', () => {
    if (t.committed || t.leaving) return;
    t.remaining = Math.max(0, t.deadline - Date.now());
    window.clearTimeout(t.stayTimer);
    t.stayTimer = undefined;
    retract(t);
  });
  el.addEventListener('mouseleave', () => {
    if (t.committed || t.leaving) return;
    armStay(t, Math.max(t.remaining, MIN_AFTER_HOVER));
  });
  el.addEventListener('click', () => {
    if (t.leaving || t.committed) return;
    t.committed = true;
    window.clearTimeout(t.stayTimer);
    t.stayTimer = undefined;
    // A gopher that is already out simply carries on; otherwise it comes now.
    if (t.steps.length === 0) start(t);
  });

  armStay(t, stay);
}
