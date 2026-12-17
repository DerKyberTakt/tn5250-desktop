/**
 * The ghost window's page: the card of the dragged tab (its title over a picture of what it shows), drawn
 * in a transparent window that Go moves under the pointer while a tab is dragged outside its window
 * (app_ghost.go). The card (a TabCard as JSON), the name and the app's appearance arrive as the
 * "ghost:label" event; the page also asks for them once loaded, in case the event came before the page did.
 * The card leans with the speed of the window, as the card in the shell page does with the pointer's.
 */
import { goApp, wailsRuntime, type GhostInfo } from './bridge';
import { buildCard, cardFromJson, easeLean, leanTarget } from './tabCard';

/** The info as Go sends it: GhostInfo plus the card as JSON. */
type Info = Partial<GhostInfo> & { card?: string };

const ghost = document.getElementById('ghost');
let shown = '';
let cardEl: HTMLElement | undefined;

function reduced(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function show(info: Info | undefined): void {
  if (!ghost || !info) return;
  // Same scheme as the window the tab came out of (theme.css: data-theme forces one; absent = the system's).
  const root = document.documentElement;
  if (info.theme === 'light' || info.theme === 'dark') root.setAttribute('data-theme', info.theme);
  else root.removeAttribute('data-theme');
  const card = cardFromJson(info.card) ?? (info.label === undefined ? undefined : { title: info.label });
  if (!card) return;
  const key = JSON.stringify(card);
  if (key !== shown) {
    shown = key;
    cardEl = buildCard(card);
    ghost.replaceChildren(cardEl);
  }
  // A fresh growth each time the card appears.
  ghost.classList.remove('snap');
  void ghost.offsetWidth;
  ghost.classList.add('snap');
}

wailsRuntime().EventsOn('ghost:label', (data) => show(data as Info | undefined));
void goApp()
  .GhostLabel()
  .then((info) => (info as Info | undefined)?.label && show(info as Info))
  .catch(() => undefined);

// The lean: the window's speed (it is moved from Go) in place of the pointer's.
let last: { x: number; y: number; t: number } | undefined;
let vx = 0;
let lean = 0;
function tick(t: number): void {
  requestAnimationFrame(tick);
  if (reduced()) {
    if (cardEl) cardEl.style.rotate = '';
    last = undefined;
    return;
  }
  const dt = last ? Math.max(1, t - last.t) : 16;
  if (last && window.screenX !== last.x) vx = vx * 0.5 + ((window.screenX - last.x) / Math.max(dt, 8)) * 0.5;
  else vx *= Math.pow(0.5, dt / 60);
  last = { x: window.screenX, y: window.screenY, t };
  lean = easeLean(lean, leanTarget(vx), dt);
  if (cardEl) cardEl.style.rotate = `${lean.toFixed(2)}deg`;
}
requestAnimationFrame(tick);
