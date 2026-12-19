/**
 * The card a dragged tab turns into: the tab's title (a session with its letter and the small state dot
 * under it, as in the tab bar) over a small picture of the tab's content. Shared by the shell page (the
 * card that follows the pointer inside the window) and the ghost window (outside it).
 */
import { PAINT_NOW_EVENT } from '../shared/paintNow';

/** What the card shows; the shell fills it in from the tab (DragHost.card), the ghost page gets it as JSON. */
export interface TabCard {
  title: string;
  /** A session's letter: the title's first character, drawn with the state dot under it. */
  letter?: string;
  /** The session's state ("connected", "connecting", "disconnected", "idle"): the colour of the dot. */
  status?: string;
  /** A picture of the tab's content: a data: URL. */
  picture?: string;
  /** Trusted inline SVG markup from the app's own icon table, for a tab that has no picture. */
  icon?: string;
}

/** Width of the card in px (ghost.css: .tab-card; the ghost window in app_ghost.go is sized for it). */
export const CARD_WIDTH = 230;

/** Largest degree of lean (rotation) a card takes from the pointer's speed. */
export const LEAN_MAX = 9;

/** The card's lean in degrees for a pointer speed in px per ms (to the right is positive): bounded, soft near the limit. */
export function leanTarget(vx: number): number {
  if (!Number.isFinite(vx)) return 0;
  return LEAN_MAX * Math.tanh(vx * 2.4);
}

/** One step of easing the lean toward its target over dtMs (an exponential approach, so it is frame-rate independent). */
export function easeLean(current: number, target: number, dtMs: number): number {
  const k = 1 - Math.exp(-Math.max(0, dtMs) / 90);
  return current + (target - current) * k;
}

/** The size a picture of w x h takes inside maxWidth x maxHeight, keeping its proportions; never larger than the picture itself. */
export function fitSize(w: number, h: number, maxWidth: number, maxHeight: number): { width: number; height: number } | undefined {
  if (!(w > 0 && h > 0 && maxWidth > 0 && maxHeight > 0)) return undefined;
  const scale = Math.min(1, maxWidth / w, maxHeight / h);
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** The title split for display: the letter (when it starts the title) and what follows it, so the two read as one word. */
export function cardHead(card: TabCard): { letter: string; rest: string } {
  const letter = card.letter ?? '';
  if (letter && card.title.startsWith(letter)) return { letter, rest: card.title.slice(letter.length) };
  return { letter, rest: card.title };
}

function safeStatus(status: string | undefined): string {
  return status && /^[a-z-]{1,20}$/.test(status) ? status : 'idle';
}

/** The title row of a card: the letter with its state dot, then the rest of the title. Text only, never markup. */
export function cardTitle(card: TabCard): HTMLElement {
  const title = document.createElement('span');
  title.className = 'tab-card-title';
  const { letter, rest } = cardHead(card);
  if (letter) {
    const l = document.createElement('span');
    l.className = `letter ${safeStatus(card.status)}`;
    l.textContent = letter;
    title.append(l);
  }
  title.append(rest);
  return title;
}

/** The card element: the title row, and under it the picture (or the tab's icon, or an empty frame). */
export function buildCard(card: TabCard): HTMLElement {
  const root = document.createElement('div');
  root.className = 'tab-card';
  const head = document.createElement('div');
  head.className = 'tab-card-head';
  head.append(cardTitle(card));
  const pic = document.createElement('div');
  pic.className = 'tab-card-pic';
  if (card.picture && card.picture.startsWith('data:image/')) {
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    img.src = card.picture;
    pic.append(img);
  } else if (card.icon) {
    pic.classList.add('icon');
    const icon = document.createElement('span');
    icon.className = 'tab-card-icon';
    // The app's own icon table (trusted markup), never anything from a session.
    icon.innerHTML = card.icon;
    pic.append(icon);
  } else {
    pic.classList.add('empty');
  }
  root.append(head, pic);
  return root;
}

/** The card the ghost window got as JSON (from Go); undefined when it is not one. */
export function cardFromJson(json: string | undefined): TabCard | undefined {
  if (!json) return undefined;
  try {
    const v: unknown = JSON.parse(json);
    if (typeof v !== 'object' || v === null) return undefined;
    const o = v as Record<string, unknown>;
    if (typeof o['title'] !== 'string') return undefined;
    const card: TabCard = { title: o['title'] };
    for (const k of ['letter', 'status', 'picture', 'icon'] as const) {
      const value = o[k];
      if (typeof value === 'string' && value) card[k] = value;
    }
    return card;
  } catch {
    return undefined;
  }
}

/**
 * A small picture of what a session frame shows: its largest <canvas> drawn into a canvas of at most
 * maxWidth x maxHeight and returned as a data URL (JPEG). undefined when there is nothing to draw:
 * the frame is of another origin, holds no canvas, or the canvas has no size.
 */
export function screenPicture(frame: HTMLIFrameElement, maxWidth: number, maxHeight: number): string | undefined {
  try {
    const doc = frame.contentDocument;
    if (!doc) return undefined;
    let best: HTMLCanvasElement | undefined;
    for (const c of Array.from(doc.querySelectorAll('canvas'))) {
      if (c.width > 0 && c.height > 0 && (!best || c.width * c.height > best.width * best.height)) best = c;
    }
    if (!best) return undefined;
    // The renderer paints once a frame: it puts down what is still queued before the pixels are read.
    best.dispatchEvent(new Event(PAINT_NOW_EVENT));
    const size = fitSize(best.width, best.height, maxWidth, maxHeight);
    if (!size) return undefined;
    const out = document.createElement('canvas');
    out.width = size.width;
    out.height = size.height;
    const ctx = out.getContext('2d');
    if (!ctx) return undefined;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(best, 0, 0, size.width, size.height);
    const url = out.toDataURL('image/jpeg', 0.85);
    return url.startsWith('data:image/') ? url : undefined;
  } catch {
    return undefined;
  }
}
