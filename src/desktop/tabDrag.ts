/**
 * Dragging tabs: reorder inside the bar (the other tabs shuffle aside while the dragged
 * one follows the pointer), drop anywhere away from the bar to detach the tab into a
 * window of its own (so it works in a maximised window too), drop on another window of
 * the app to merge it there. The pure helpers (hit tests, ordering) are tested; TabDrag
 * wires them to pointer events.
 *
 * Pulling a tab away from the bar is drawn as liquid (see Liquid): the tab's slot and a blob under the
 * pointer are joined by a neck that thins the further it is pulled; at SNAP_PULL it snaps, the bar side
 * springs back and the blob becomes the card (tabCard.ts) that follows the pointer.
 */
import type { WindowBounds } from './bridge';
import { layoutRect, reducedMotion, settle } from './flip';
import { buildCard, cardTitle, easeLean, leanTarget, type TabCard } from './tabCard';

/** Pointer travel before a press becomes a drag. */
export const DRAG_THRESHOLD = 6;
/** Vertical distance from the tab bar within which a dragged tab still "clings" to it. */
export const BAR_REACH = 40;
/** How far into a neighbour the dragged tab's leading edge reaches before the two change places (part of the neighbour's width). */
export const PASS_FRACTION = 0.3;
/** Pointer travel the other way before the drag counts as turned round. */
export const TURN_SLACK = 6;

export interface Point {
  x: number;
  y: number;
}

export interface Span {
  left: number;
  right: number;
}

export function dragStarted(start: Point, now: Point): boolean {
  return Math.hypot(now.x - start.x, now.y - start.y) >= DRAG_THRESHOLD;
}

/**
 * Where a dragged tab lands among the other tabs (their spans in bar order, the dragged one left
 * out), judged by the tab's own leading edge and not by the pointer: travelling right it passes a
 * tab once its right edge is PASS_FRACTION into it, travelling left once its left edge is. (By the
 * pointer, a tab held in its middle had to cover its neighbour whole before the two changed places.)
 */
export function passIndex(others: Span[], dragged: Span, direction: 1 | -1): number {
  let i = 0;
  for (const s of others) {
    const reach = (s.right - s.left) * PASS_FRACTION;
    if (direction > 0 ? s.left + reach < dragged.right : s.right - reach < dragged.left) i++;
  }
  return i;
}

/** The way a drag travels along the bar, and the furthest it came that way. */
export interface Heading {
  direction: 1 | -1;
  far: number;
}

/** The heading after the pointer came to x: it turns only once the pointer is TURN_SLACK back from its furthest point. */
export function heading(was: Heading, x: number): Heading {
  if (was.direction > 0) {
    if (x >= was.far) return { direction: 1, far: x };
    return was.far - x > TURN_SLACK ? { direction: -1, far: x } : was;
  }
  if (x <= was.far) return { direction: -1, far: x };
  return x - was.far > TURN_SLACK ? { direction: 1, far: x } : was;
}

/** The list with item `from` moved so that it sits at `to` among the others. */
export function reorder<T>(list: T[], from: number, to: number): T[] {
  const out = list.slice();
  const [item] = out.splice(from, 1);
  if (item === undefined) return list.slice();
  out.splice(Math.max(0, Math.min(to, out.length)), 0, item);
  return out;
}

/**
 * The list with `item` moved to place `to` among the members of its own group (the tabs
 * of one bar), the other members keeping their places in the list.
 */
export function reorderWithin<T>(list: T[], inGroup: (t: T) => boolean, item: T, to: number): T[] {
  const group = list.filter(inGroup);
  const from = group.indexOf(item);
  if (from < 0) return list.slice();
  const moved = reorder(group, from, to);
  let i = 0;
  return list.map((t) => (inGroup(t) ? (moved[i++] as T) : t));
}

/** The window (other than `exclude`) under a screen point, if any. */
export function windowAt(windows: WindowBounds[], x: number, y: number, exclude: string): WindowBounds | undefined {
  return windows.find((w) => w.name !== exclude && x >= w.x && x < w.x + w.width && y >= w.y && y < w.y + w.height);
}

/** Top-left for a window detached at a screen point, so the pointer ends up on its tab. */
export function detachOrigin(x: number, y: number): Point {
  return { x: Math.max(0, Math.round(x - 60)), y: Math.max(0, Math.round(y - 64)) };
}

/** Whether a point (window coordinates) is within reach of the tab bar's rectangle. */
export function nearBar(bar: { top: number; bottom: number }, y: number): boolean {
  return y >= bar.top - BAR_REACH && y <= bar.bottom + BAR_REACH;
}

/** How far a dragged tab may be moved so it stays inside the bar. */
export function clampShift(dx: number, tab: Span, bar: Span): number {
  return Math.max(bar.left - tab.left, Math.min(dx, bar.right - tab.right));
}

/** The pointer's point clipped to the window, where a ring is drawn when the pointer crosses the edge. */
export function edgePoint(p: Point, width: number, height: number): Point {
  return { x: Math.max(0, Math.min(p.x, width - 1)), y: Math.max(0, Math.min(p.y, height - 1)) };
}

/** A rectangle in client coordinates. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The pull ends (the liquid snaps and the card forms) this far beyond where the tab stops clinging to the bar. */
export const SNAP_PULL = 70;
/** Over this much pull the blob rises out of the tab's slot to the pointer. */
export const RISE_PULL = 26;
/** Thickness of the neck where the tab leaves the bar, and just before it snaps (thinner than this the goo filter lets go by itself). */
export const NECK_MAX = 18;
export const NECK_MIN = 5.6;
/** Radius of the blob under the pointer at the start of the pull and at the snap. */
export const BLOB_MIN = 11;
export const BLOB_MAX = 16;
/** How far the tab's slot is drawn toward the pointer at the snap, at most. */
export const STRETCH_MAX = 8;
/** How long the burst after the snap lasts (the neck springs back, the blob wobbles and gives way to the card). */
export const SNAP_MS = 300;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/** How far the pointer is beyond where the tab stops clinging to the bar (nearBar and its horizontal reach): 0 while it clings. */
export function pullDistance(bar: { left: number; right: number; top: number; bottom: number }, p: Point): number {
  const ox = Math.max(bar.left - BAR_REACH - p.x, 0, p.x - (bar.right + BAR_REACH));
  const oy = Math.max(bar.top - BAR_REACH - p.y, 0, p.y - (bar.bottom + BAR_REACH));
  return Math.hypot(ox, oy);
}

/** Whether a pull of this length has snapped the liquid. */
export function hasSnapped(pull: number): boolean {
  return pull >= SNAP_PULL;
}

/** How thick the neck between the slot and the blob is at a pull: thick at first, thinner the further, gone (0) once snapped. */
export function neckWidth(pull: number): number {
  if (hasSnapped(pull)) return 0;
  const t = clamp01(pull / SNAP_PULL);
  return NECK_MIN + (NECK_MAX - NECK_MIN) * Math.pow(1 - t, 1.3);
}

/**
 * The outline of the neck between two points: a spindle that is `width` thick in the middle and flares toward
 * both ends (by `flare`, 0 to 1, of what is left up to 1.5 x NECK_MAX), so it runs into the slot and the blob like a
 * drop that is being pulled. Empty when there is no neck.
 */
export function neckPoints(from: Point, to: Point, width: number, flare: number): Point[] {
  if (width < 0.3) return [];
  const len = Math.hypot(to.x - from.x, to.y - from.y);
  if (len < 0.01) return [];
  const nx = -(to.y - from.y) / len;
  const ny = (to.x - from.x) / len;
  const mid = width / 2;
  const end = (width + Math.max(0, NECK_MAX * 1.5 - width) * clamp01(flare)) / 2;
  const m = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const side = (c: Point, h: number, k: number): Point => ({ x: c.x + nx * h * k, y: c.y + ny * h * k });
  return [side(from, end, 1), side(m, mid, 1), side(to, end, 1), side(to, end, -1), side(m, mid, -1), side(from, end, -1)];
}

/** The blob under the pointer swells a little as the neck thins. */
export function blobRadius(pull: number): number {
  return BLOB_MIN + (BLOB_MAX - BLOB_MIN) * clamp01(pull / SNAP_PULL);
}

/** The blob's centre: it rises out of the slot over the first RISE_PULL of the pull (ease out) and then sits under the pointer. */
export function blobCentre(slot: Point, pointer: Point, pull: number): Point {
  const t = clamp01(pull / RISE_PULL);
  const e = 1 - Math.pow(1 - t, 3);
  return { x: slot.x + (pointer.x - slot.x) * e, y: slot.y + (pointer.y - slot.y) * e };
}

/** How far the slot is drawn toward the pointer: the bar side stretches as it is pulled. */
export function slotStretch(pull: number): number {
  return Math.min(STRETCH_MAX, pull * 0.14);
}

/** The shapes of the liquid at one moment. */
export interface LiquidShape {
  slot: Box;
  from: Point;
  to: Point;
  blob: Point;
  radius: number;
  neck: number;
}

/** The shapes for a tab slot (shifted sideways by `shift` px, where the tab was let go of), a pointer and a pull. */
export function liquidShape(slot: Box, shift: number, pointer: Point, pull: number): LiquidShape {
  const cx = (slot.left + slot.right) / 2 + shift;
  const cy = (slot.top + slot.bottom) / 2;
  const d = Math.hypot(pointer.x - cx, pointer.y - cy) || 1;
  const s = slotStretch(pull);
  const ox = shift + ((pointer.x - cx) / d) * s;
  const oy = ((pointer.y - cy) / d) * s;
  const from = { x: cx + ((pointer.x - cx) / d) * s, y: cy + oy };
  const blob = blobCentre({ x: from.x, y: from.y }, pointer, pull);
  return {
    slot: { left: slot.left + ox, right: slot.right + ox, top: slot.top + oy, bottom: slot.bottom + oy },
    from,
    to: blob,
    blob,
    radius: blobRadius(pull),
    neck: neckWidth(pull),
  };
}

/** The burst after the snap, `tau` ms in: the neck's bar side retracts, the blob wobbles once, everything fades into the card. */
export function afterSnap(tau: number): { retract: number; wobble: number; fade: number } {
  const retract = clamp01(tau / 200);
  const wobble = 1 + 0.3 * Math.exp(-tau / 100) * Math.sin(tau / 30);
  const f = clamp01((tau - 80) / 180);
  return { retract, wobble, fade: 1 - f * f * (3 - 2 * f) };
}

/** A ghost of the tab that another window of the app draws when the pointer is outside this one. */
export interface GhostHost {
  /** The drag began: get the ghost window ready (it takes a moment to start). */
  prepare(): void;
  /** The card to show (a TabCard as JSON), sent before show(). */
  card?(json: string): void;
  show(label: string, screenX: number, screenY: number): void;
  move(screenX: number, screenY: number): void;
  hide(): void;
}

/**
 * A place in the window a dragged tab can be dropped on (the right half: a pane of its own;
 * the left half for the pane's tab: back among the others), in client coordinates. It is
 * outlined while the pointer is over it; drop() does it.
 */
export interface DropZone {
  left: number;
  top: number;
  width: number;
  height: number;
  label: string;
  drop(): void;
}

export interface DragHost<T> {
  /** The tab bar; children are the tab buttons in order. */
  bar: HTMLElement;
  /** The button of an item. */
  buttonOf(item: T): HTMLElement;
  /** Items in bar order. */
  items(): T[];
  /** Whether an item may leave the window (a session, not a settings page). */
  detachable(item: T): boolean;
  windows(): Promise<WindowBounds[]>;
  windowName: string;
  /** The dragged tab passed another one: put it at `to` now so the others slide aside (no other side effects). */
  onLiveReorder(item: T, to: number): void;
  /** The drop inside the bar; the order is already as shown. */
  onReorder(item: T, to: number): void;
  onDetach(item: T, origin: Point, at: Point): void;
  onMerge(item: T, window: string, at: Point): void;
  /** Where in this window the tab would land at this point, if anywhere (away from the bar). */
  dropZone?(item: T, at: Point): DropZone | undefined;
  /** Water-drop rings at a client point: the pointer left or came back through the window edge. */
  splash?(p: Point, kind: 'leave' | 'enter'): void;
  /** What the card that follows the pointer shows: title, session letter and state, a picture of the tab's content. Without it the card shows the tab's label. */
  card?(item: T): TabCard;
  ghost?: GhostHost;
  log(line: string): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
let liquidCount = 0;

/**
 * The overlay that draws the liquid: shapes (the tab's slot, the neck, the blob) in two filtered layers,
 * a wider one for the rim under the plain one, and the tab's title in a layer of its own that the filter
 * does not touch. The goo filter is a blur followed by a steep alpha curve, so shapes near each other run together.
 */
class Liquid {
  private readonly root: SVGSVGElement;
  private readonly filter: SVGFilterElement;
  private readonly label: HTMLElement;
  private readonly rim: { slot: SVGRectElement; neck: SVGPolygonElement; blob: SVGCircleElement };
  private readonly fill: { slot: SVGRectElement; neck: SVGPolygonElement; blob: SVGCircleElement };

  constructor(card: TabCard) {
    const id = `liquid-goo-${++liquidCount}`;
    const svg = (name: string, attrs: Record<string, string> = {}): SVGElement => {
      const e = document.createElementNS(SVG_NS, name);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      return e;
    };
    this.root = svg('svg', { class: 'liquid', 'aria-hidden': 'true' }) as SVGSVGElement;
    const defs = svg('defs');
    this.filter = svg('filter', { id, filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' }) as SVGFilterElement;
    this.filter.append(
      svg('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: '4', result: 'blur' }),
      svg('feColorMatrix', { in: 'blur', type: 'matrix', values: '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -8' }),
    );
    defs.append(this.filter);
    const layer = (cls: string): { g: SVGElement; slot: SVGRectElement; neck: SVGPolygonElement; blob: SVGCircleElement } => {
      const g = svg('g', { class: cls, filter: `url(#${id})` });
      const slot = svg('rect', { rx: '8', ry: '8' }) as SVGRectElement;
      const neck = svg('polygon') as SVGPolygonElement;
      const blob = svg('circle') as SVGCircleElement;
      g.append(slot, neck, blob);
      return { g, slot, neck, blob };
    };
    const rim = layer('liquid-rim');
    const fill = layer('liquid-fill');
    this.rim = rim;
    this.fill = fill;
    this.root.append(defs, rim.g, fill.g);
    this.label = document.createElement('div');
    this.label.className = 'liquid-label';
    this.label.append(cardTitle(card));
    document.body.append(this.root, this.label);
  }

  /** Draws the shapes; `burst` (after the snap) retracts the neck, wobbles the blob and fades everything. */
  render(shape: LiquidShape, burst?: { retract: number; wobble: number; fade: number }): void {
    const { slot, from, blob } = shape;
    let to = shape.to;
    let neck = shape.neck;
    let flare = 0.9;
    let radius = shape.radius;
    if (burst) {
      // The neck broke in the middle: its bar side runs back into the slot, the blob's side is already part of the blob.
      const mid = { x: from.x + (blob.x - from.x) * 0.45, y: from.y + (blob.y - from.y) * 0.45 };
      to = { x: mid.x + (from.x - mid.x) * burst.retract, y: mid.y + (from.y - mid.y) * burst.retract };
      neck = NECK_MIN * (1 - burst.retract);
      flare = 0.9 * (1 - burst.retract);
      radius = shape.radius * burst.wobble;
    }
    const w = slot.right - slot.left;
    const h = slot.bottom - slot.top;
    const outline = neckPoints(from, to, neck, flare)
      .map((q) => `${q.x.toFixed(2)},${q.y.toFixed(2)}`)
      .join(' ');
    for (const part of [this.rim, this.fill]) {
      part.slot.setAttribute('x', String(slot.left));
      part.slot.setAttribute('y', String(slot.top));
      part.slot.setAttribute('width', String(w));
      part.slot.setAttribute('height', String(h));
      part.neck.setAttribute('points', outline);
      part.blob.setAttribute('cx', String(blob.x));
      part.blob.setAttribute('cy', String(blob.y));
      part.blob.setAttribute('r', String(Math.max(0, radius)));
    }
    // The filter only works on the area the shapes cover (a blur of the whole window would be wasted).
    const pad = 28;
    const x0 = Math.min(slot.left, blob.x - radius, to.x) - pad;
    const y0 = Math.min(slot.top, blob.y - radius, to.y) - pad;
    const x1 = Math.max(slot.right, blob.x + radius, to.x) + pad;
    const y1 = Math.max(slot.bottom, blob.y + radius, to.y) + pad;
    this.filter.setAttribute('x', String(x0));
    this.filter.setAttribute('y', String(y0));
    this.filter.setAttribute('width', String(x1 - x0));
    this.filter.setAttribute('height', String(y1 - y0));
    this.root.style.opacity = burst ? String(burst.fade) : '';
    const ls = this.label.style;
    ls.left = `${slot.left}px`;
    ls.top = `${slot.top}px`;
    ls.width = `${w}px`;
    ls.height = `${h}px`;
    // The real tab springs back over the label: the label gives way to it quickly.
    ls.opacity = burst ? String(Math.max(0, 1 - burst.retract * 2.5)) : '';
  }

  remove(): void {
    this.root.remove();
    this.label.remove();
  }
}

/**
 * Pointer handling for one tab bar. A press on a tab that travels DRAG_THRESHOLD becomes a
 * drag: near the bar the tab itself follows the pointer and the others shuffle out of its
 * way; away from the bar a card (after a liquid pull) follows the pointer (a ghost window once the
 * pointer leaves this window), and the drop decides between reorder, detach and merge.
 * Escape cancels and puts the tab back where it was.
 */
export class TabDrag<T> {
  private press: { item: T; start: Point; pointerId: number; button: HTMLElement; grabDX: number; startIndex: number } | undefined;
  private dragging = false;
  private ghost: HTMLElement | undefined;
  private free = false;
  private outside = false;
  /** The outline of the place the tab would land on, while the pointer is over one. */
  private zoneEl: HTMLElement | undefined;
  /** The dragged button's laid-out place; measured again after every live reorder. */
  private base: DOMRect | undefined;
  /** Which way the tab travels along the bar. */
  private way: Heading = { direction: 1, far: 0 };
  /** What the card shows (the host's, or the tab's label). */
  private card: TabCard | undefined;
  private cardEl: HTMLElement | undefined;
  /** The liquid drawn while the tab is pulled (not with reduced motion), and the pointer / pull it is drawn for. */
  private liquid: Liquid | undefined;
  private pointer: Point = { x: 0, y: 0 };
  private pull = 0;
  /** The pull passed SNAP_PULL (or the pointer left the window): the card is out; it stays out until the pointer is back at the bar. */
  private snapped = false;
  /** When the snap burst began (performance.now), 0 when there is none. */
  private snapAt = 0;
  /** Where the tab was (px from its slot) when it was let go of, and when: the bar side slides back from there. */
  private lastDX = 0;
  private shiftFrom = 0;
  private pullAt = 0;
  /** The pointer's speed along x (px per ms), eased, and the card's lean (degrees) that follows it. */
  private vx = 0;
  private lean = 0;
  private lastMove: { x: number; t: number } | undefined;
  private raf: number | undefined;
  private lastFrame = 0;
  private readonly onKey = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape' && this.press) this.cancel();
  };

  constructor(private readonly host: DragHost<T>) {}

  /** Call for every tab button once it is in the bar. */
  /** `source`: another element that drags the item as its tab does (the head of the pane it stands in). */
  attach(item: T, source?: HTMLElement): void {
    const button = source ?? this.host.buttonOf(item);
    button.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || (ev.target instanceof HTMLElement && ev.target.closest('.close, .pane-key'))) return;
      const rect = button.getBoundingClientRect();
      this.press = { item, start: { x: ev.clientX, y: ev.clientY }, pointerId: ev.pointerId, button, grabDX: ev.clientX - rect.left, startIndex: this.host.items().indexOf(item) };
      this.dragging = false;
      button.addEventListener('pointermove', this.onMove);
      button.addEventListener('pointerup', this.onUp);
      button.addEventListener('pointercancel', this.onCancel);
      button.addEventListener('lostpointercapture', this.onCancel);
      document.addEventListener('keydown', this.onKey, true);
    });
  }

  get active(): boolean {
    return this.dragging;
  }

  /** The item left the bar (closed or moved away) while it may have been pressed. */
  detach(item: T): void {
    if (this.press?.item === item) this.release();
  }

  private nearBar(now: Point): boolean {
    // A tab that stands in a pane of its own is not one of the bar's: there is no order to put it in.
    if (this.press && !this.host.items().includes(this.press.item)) return false;
    const bar = this.host.bar.getBoundingClientRect();
    return nearBar(bar, now.y) && now.x >= bar.left - BAR_REACH && now.x <= bar.right + BAR_REACH;
  }

  private readonly onMove = (ev: PointerEvent): void => {
    const p = this.press;
    if (!p) return;
    const now = { x: ev.clientX, y: ev.clientY };
    if (!this.dragging) {
      if (!dragStarted(p.start, now)) return;
      this.dragging = true;
      this.way = { direction: now.x >= p.start.x ? 1 : -1, far: now.x };
      try {
        p.button.setPointerCapture(p.pointerId);
      } catch {
        // capture is best effort
      }
      p.button.classList.add('dragging');
      this.host.bar.classList.add('drag-active');
      this.ghost = this.makeGhost(p.button, p.item);
      this.host.ghost?.prepare();
      this.startFrames();
    }
    const near = this.nearBar(now);
    this.way = heading(this.way, now.x);
    this.pointer = now;
    // Across the window edge: this page cannot draw there, a ghost window takes over.
    const inside = now.x >= 0 && now.y >= 0 && now.x < window.innerWidth && now.y < window.innerHeight;
    if (near) {
      this.endPull();
      this.setFree(false);
      // Passing another tab: the order changes under the pointer, the others slide aside.
      const to = this.targetIndex(now.x);
      if (to !== this.host.items().indexOf(p.item)) {
        this.base = undefined;
        this.host.onLiveReorder(p.item, to);
      }
      this.follow(now.x);
    } else {
      this.unfollow();
      this.pull = pullDistance(this.host.bar.getBoundingClientRect(), now);
      // Nothing to pull a pane's own tab out of: it is the card at once.
      if (!this.snapped && (hasSnapped(this.pull) || !inside || reducedMotion() || !this.host.items().includes(p.item))) this.snap();
      if (this.snapped) {
        this.setFree(true);
      } else {
        this.setFree(false);
        this.startPull();
      }
    }
    this.moveGhost(now, ev.timeStamp);
    // While the tab is still being pulled it has nowhere to land: letting go there puts it back.
    this.showZone(!near && inside && this.snapped ? this.host.dropZone?.(p.item, now) : undefined);
    if (!inside && !this.outside) {
      this.outside = true;
      this.ghost?.classList.add('offscreen');
      this.host.splash?.(edgePoint(now, window.innerWidth, window.innerHeight), 'leave');
      if (this.card) this.host.ghost?.card?.(JSON.stringify(this.card));
      this.host.ghost?.show(this.label(p.button), ev.screenX, ev.screenY);
    } else if (inside && this.outside) {
      this.outside = false;
      this.ghost?.classList.remove('offscreen');
      this.host.ghost?.hide();
      this.host.splash?.(edgePoint(now, window.innerWidth, window.innerHeight), 'enter');
    } else if (this.outside) {
      this.host.ghost?.move(ev.screenX, ev.screenY);
    }
  };

  /** Keeps the dragged tab under the pointer, inside the bar. */
  private follow(x: number): void {
    const p = this.press;
    if (!p) return;
    if (!this.base) {
      p.button.style.transition = 'none';
      p.button.style.transform = '';
      this.base = p.button.getBoundingClientRect();
    }
    const bar = this.host.bar.getBoundingClientRect();
    const dx = clampShift(x - p.grabDX - this.base.left, { left: this.base.left, right: this.base.right }, { left: bar.left, right: bar.right });
    p.button.style.transition = 'none';
    p.button.style.transform = `translateX(${dx}px)`;
    this.lastDX = dx;
  }

  /** The tab goes back to its slot (the pointer left the bar, or the drag ended). */
  private unfollow(): void {
    const p = this.press;
    if (!p) return;
    this.base = undefined;
    settle(p.button);
  }

  private readonly onUp = (ev: PointerEvent): void => {
    const p = this.press;
    if (!p) return;
    if (!this.dragging) {
      this.release();
      return;
    }
    const now = { x: ev.clientX, y: ev.clientY };
    const near = this.nearBar(now);
    const screen = { x: ev.screenX, y: ev.screenY };
    const item = p.item;
    if (near) {
      const to = this.host.items().indexOf(item);
      this.release();
      this.host.onReorder(item, to);
      return;
    }
    // On a place of this window that takes the tab (the half that becomes its pane): it lands there.
    const inside = now.x >= 0 && now.y >= 0 && now.x < window.innerWidth && now.y < window.innerHeight;
    const zone = inside ? this.host.dropZone?.(item, now) : undefined;
    if (zone) {
      // The card shrinks into the drop point.
      this.release(true);
      zone.drop();
      this.dropGhost();
      return;
    }
    // Let go while the liquid still holds (not pulled free of the bar): it springs back, nothing detaches.
    if (!this.snapped && inside) {
      this.cancel();
      return;
    }
    if (!this.host.detachable(item)) {
      this.cancel();
      return;
    }
    // Away from the bar the tab leaves: into the window of the app under the pointer, or a new one.
    this.release(true);
    void this.host
      .windows()
      .catch(() => [] as WindowBounds[])
      .then((windows) => {
        const target = windowAt(windows, screen.x, screen.y, this.host.windowName);
        if (target) this.host.onMerge(item, target.name, screen);
        else this.host.onDetach(item, detachOrigin(screen.x, screen.y), screen);
        this.dropGhost();
      });
  };

  private readonly onCancel = (): void => {
    if (this.press) this.cancel();
  };

  /** Escape, a lost capture, or a drop that went nowhere: the tab returns to where it started. */
  private cancel(): void {
    const p = this.press;
    let back: Point | undefined;
    if (p && this.dragging) {
      this.putBack(p.item, p.startIndex);
      // A card that is out flies back to the tab's place in the bar.
      if (this.snapped && this.ghost && !this.outside && !reducedMotion()) {
        const r = layoutRect(p.button);
        back = { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
      }
    }
    this.release(back !== undefined);
    if (back) this.flyBack(back);
  }

  private putBack(item: T, index: number): void {
    if (this.host.items().indexOf(item) !== index && this.host.items().includes(item)) this.host.onLiveReorder(item, index);
  }

  /** Ends the press; with keepGhost the card stays for the detach animation. */
  private release(keepGhost = false): void {
    const p = this.press;
    if (!p) return;
    p.button.removeEventListener('pointermove', this.onMove);
    p.button.removeEventListener('pointerup', this.onUp);
    p.button.removeEventListener('pointercancel', this.onCancel);
    p.button.removeEventListener('lostpointercapture', this.onCancel);
    document.removeEventListener('keydown', this.onKey, true);
    try {
      p.button.releasePointerCapture(p.pointerId);
    } catch {
      // not captured
    }
    this.endPull();
    this.unfollow();
    p.button.classList.remove('dragging');
    this.host.bar.classList.remove('drag-active');
    if (this.outside) {
      this.outside = false;
      this.host.ghost?.hide();
    }
    if (!keepGhost) this.dropGhost(false);
    this.showZone(undefined);
    this.press = undefined;
    this.dragging = false;
  }

  /** Outlines the place the tab would land on, with a word on what happens there; undefined takes the outline away. */
  private showZone(zone: DropZone | undefined): void {
    if (!zone) {
      this.zoneEl?.remove();
      this.zoneEl = undefined;
      return;
    }
    if (!this.zoneEl) {
      this.zoneEl = document.createElement('div');
      this.zoneEl.className = 'drop-zone';
      this.zoneEl.append(document.createElement('span'));
      document.body.append(this.zoneEl);
    }
    const s = this.zoneEl.style;
    s.left = `${Math.round(zone.left)}px`;
    s.top = `${Math.round(zone.top)}px`;
    s.width = `${Math.round(zone.width)}px`;
    s.height = `${Math.round(zone.height)}px`;
    (this.zoneEl.firstElementChild as HTMLElement).textContent = zone.label;
  }

  private targetIndex(x: number): number {
    const p = this.press;
    if (!p) return 0;
    const others: Span[] = [];
    for (const item of this.host.items()) {
      if (item === p.item) continue;
      // Laid-out places: the others may still be sliding (FLIP) from where they were.
      const r = layoutRect(this.host.buttonOf(item));
      others.push({ left: r.left, right: r.right });
    }
    // Where the dragged tab is drawn: under the pointer where it was grabbed, kept inside the bar.
    const bar = this.host.bar.getBoundingClientRect();
    const own = layoutRect(p.button);
    const width = own.right - own.left;
    const left = Math.max(bar.left, Math.min(x - p.grabDX, bar.right - width));
    return passIndex(others, { left, right: left + width }, this.way.direction);
  }

  private label(button: HTMLElement): string {
    return button.querySelector('.label')?.textContent ?? '';
  }

  /** The positioner of the card; the card inside is what grows, leans and shrinks. */
  private makeGhost(button: HTMLElement, item: T): HTMLElement {
    let card: TabCard | undefined;
    try {
      card = this.host.card?.(item);
    } catch {
      card = undefined;
    }
    this.card = card ?? { title: this.label(button) };
    // Never two cards: one left from an earlier drag goes now.
    for (const old of Array.from(document.querySelectorAll('.tab-ghost'))) old.remove();
    const g = document.createElement('div');
    // Held until the pull is over: near the bar the tab itself is what moves, then the liquid.
    g.className = 'tab-ghost held';
    this.cardEl = buildCard(this.card);
    g.append(this.cardEl);
    document.body.append(g);
    return g;
  }

  private moveGhost(p: Point, t: number): void {
    // The pointer's speed, for the lean (events can come in bunches: not less than 8 ms apart).
    if (this.lastMove && t > this.lastMove.t) this.vx = this.vx * 0.5 + ((p.x - this.lastMove.x) / Math.max(8, t - this.lastMove.t)) * 0.5;
    this.lastMove = { x: p.x, t };
    if (!this.ghost) return;
    this.ghost.style.transform = `translate(${p.x}px, ${p.y}px)`;
  }

  /** The card shows (pulled free of the bar) or waits unseen (near the bar, or the liquid still holds). */
  private setFree(free: boolean): void {
    if (free === this.free || !this.ghost) return;
    this.free = free;
    this.ghost.classList.toggle('free', free);
    this.ghost.classList.toggle('held', !free);
    if (free) {
      // It grows out of the blob: a short spring (ghost.css).
      this.ghost.classList.remove('snap');
      void this.ghost.offsetWidth;
      this.ghost.classList.add('snap');
    }
  }

  /** The tab has just been let go of by the bar: its slot and a blob under the pointer are joined by the liquid. */
  private startPull(): void {
    const p = this.press;
    if (!p || this.liquid || reducedMotion()) return;
    this.liquid = new Liquid(this.card ?? { title: this.label(p.button) });
    p.button.classList.remove('liquid-show');
    p.button.classList.add('liquid-hide');
    this.shiftFrom = this.lastDX;
    this.pullAt = performance.now();
    this.drawLiquid(this.pullAt);
  }

  /** The pointer is back at the bar (or the drag ended): the liquid relaxes away, the tab shows again. */
  private endPull(): void {
    const p = this.press;
    this.snapped = false;
    this.snapAt = 0;
    this.pull = 0;
    if (!this.liquid) return;
    this.liquid.remove();
    this.liquid = undefined;
    this.showTab(p);
  }

  private showTab(p: { button: HTMLElement } | undefined): void {
    if (!p) return;
    p.button.classList.remove('liquid-hide');
    if (reducedMotion()) return;
    // It springs into its slot.
    p.button.classList.add('liquid-show');
    p.button.addEventListener('animationend', () => p.button.classList.remove('liquid-show'), { once: true });
  }

  /** The pull is over: the bar side springs back, the blob wobbles once and becomes the card. */
  /**
   * The card as it is shown from here on. Its picture is taken now and not at the start of the drag:
   * a tab that came to the front with the press has not drawn its screen yet at that moment.
   */
  private freshCard(): void {
    const p = this.press;
    if (!p || !this.cardEl || !this.host.card) return;
    let card: TabCard | undefined;
    try {
      card = this.host.card(p.item);
    } catch {
      card = undefined;
    }
    if (!card) return;
    this.card = card;
    const next = buildCard(card);
    this.cardEl.replaceWith(next);
    this.cardEl = next;
  }

  private snap(): void {
    this.freshCard();
    this.snapped = true;
    if (!this.liquid) return;
    this.snapAt = performance.now();
    this.showTab(this.press);
  }

  private drawLiquid(t: number): void {
    const p = this.press;
    if (!p || !this.liquid) return;
    const k = Math.max(0, Math.min(1, (t - this.pullAt) / 220));
    const shift = this.shiftFrom * Math.pow(1 - k, 3);
    const shape = liquidShape(layoutRect(p.button), shift, this.pointer, this.pull);
    this.liquid.render(shape, this.snapAt ? afterSnap(t - this.snapAt) : undefined);
  }

  private startFrames(): void {
    if (this.raf !== undefined) return;
    this.lastFrame = 0;
    this.raf = requestAnimationFrame(this.frame);
  }

  /** Every frame while a drag lasts: the liquid, the burst after the snap, the card's lean. */
  private readonly frame = (t: number): void => {
    this.raf = undefined;
    const dt = this.lastFrame ? Math.max(1, t - this.lastFrame) : 16;
    this.lastFrame = t;
    if (this.liquid) {
      if (this.snapAt && t - this.snapAt >= SNAP_MS) {
        this.liquid.remove();
        this.liquid = undefined;
        this.snapAt = 0;
      } else {
        this.drawLiquid(t);
      }
    }
    if (this.cardEl && this.snapped && !reducedMotion()) {
      // Still pointer: the speed dies away, the card comes back to level.
      if (this.lastMove && t - this.lastMove.t > 40) this.vx *= Math.pow(0.5, dt / 60);
      this.lean = easeLean(this.lean, leanTarget(this.vx), dt);
      this.cardEl.style.rotate = `${this.lean.toFixed(2)}deg`;
    }
    if (this.press) this.raf = requestAnimationFrame(this.frame);
  };
  /** The card shrinks into the drop point (a detach, a merge or a drop zone took the tab) or just goes. */
  private dropGhost(animate = true): void {
    const g = this.ghost;
    this.takeGhost();
    if (!g) return;
    if (!animate || !g.classList.contains('free') || g.classList.contains('offscreen') || reducedMotion()) {
      g.remove();
      return;
    }
    g.classList.add('gone');
    setTimeout(() => g.remove(), 300);
  }

  /** The drag was cancelled: the card flies back to the tab's place in the bar, shrinking into it. */
  private flyBack(to: Point): void {
    const g = this.ghost;
    this.takeGhost();
    if (!g) return;
    g.classList.add('fly');
    g.style.transform = `translate(${to.x}px, ${to.y}px)`;
    setTimeout(() => g.remove(), 340);
  }

  private takeGhost(): void {
    this.ghost = undefined;
    this.cardEl = undefined;
    this.card = undefined;
    this.free = false;
    this.vx = 0;
    this.lean = 0;
    this.lastMove = undefined;
  }
}
