// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BULGE_END, FLIGHT_END, NECK_MAX, SNAP_AT, dropFrame, easeInOut, flightProgress, flightSpeed, flyDrop,
  neckOutline, neckWidthAt, pathPoint, squashAt, stretchFor,
} from '../../src/desktop/flyDrop';

const ROW = { left: 10, top: 100, width: 180, height: 34 };
const TO = { x: 700, y: 300 };
const GEO = { from: ROW, to: TO, duration: 650 };

describe('flyDrop maths', () => {
  it('eases in and out', () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(0.5)).toBeCloseTo(0.5, 6);
    expect(easeInOut(0.1)).toBeLessThan(0.1);
    expect(easeInOut(0.9)).toBeGreaterThan(0.9);
    expect(flightProgress(BULGE_END)).toBe(0);
    expect(flightProgress(FLIGHT_END)).toBe(1);
    expect(flightProgress(0.1)).toBe(0);
  });

  it('runs the path from start to end on an arc that leaves the straight line', () => {
    const a = { x: 0, y: 0 };
    const b = { x: 400, y: 200 };
    expect(pathPoint(a, b, 0)).toEqual(a);
    const end = pathPoint(a, b, 1);
    expect(end.x).toBeCloseTo(400, 6);
    expect(end.y).toBeCloseTo(200, 6);
    const mid = pathPoint(a, b, 0.5);
    // The straight line's middle is (200, 100); the arc bows up (smaller y) by up to 50 px.
    expect(mid.y).toBeLessThan(100 - 10);
    expect(Math.hypot(mid.x - 200, mid.y - 100)).toBeLessThanOrEqual(50.001);
    expect(pathPoint(a, a, 0.5)).toEqual(a);
  });

  it('stretches with speed and keeps the area', () => {
    expect(stretchFor(0)).toEqual({ along: 1, across: 1 });
    const s = stretchFor(1);
    expect(s.along).toBeGreaterThan(1.3);
    expect(s.along * s.across * s.across).toBeCloseTo(1, 6);
    expect(stretchFor(100).along).toBeLessThanOrEqual(2.1 + 1e-9);
    const a = { x: 0, y: 0 };
    const b = { x: 500, y: 0 };
    const mid = (BULGE_END + FLIGHT_END) / 2;
    expect(flightSpeed(a, b, mid, 650)).toBeGreaterThan(flightSpeed(a, b, BULGE_END + 0.02, 650));
    expect(flightSpeed(a, b, 0.1, 650)).toBe(0);
  });

  it('keeps a neck at the start and when it lets go, and snaps it', () => {
    expect(neckWidthAt(0)).toBe(0);
    expect(neckWidthAt(0.08)).toBeCloseTo(NECK_MAX, 6);
    expect(neckWidthAt(0.02)).toBeGreaterThan(5);
    expect(neckWidthAt(BULGE_END)).toBeGreaterThan(3);
    expect(neckWidthAt(BULGE_END)).toBeLessThan(neckWidthAt(0.08));
    expect(neckWidthAt(SNAP_AT - 0.01)).toBeLessThan(neckWidthAt(BULGE_END));
    expect(neckWidthAt(SNAP_AT)).toBe(0);
    expect(neckWidthAt(0.8)).toBe(0);
    expect(neckOutline({ x: 0, y: 0 }, { x: 40, y: 0 }, 0.1)).toEqual([]);
    const o = neckOutline({ x: 0, y: 0 }, { x: 40, y: 0 }, 6);
    expect(o).toHaveLength(6);
    expect(Math.abs((o[1]?.y ?? 0) - (o[4]?.y ?? 0))).toBeCloseTo(6, 6);
    expect((o[0]?.y ?? 0) - (o[5]?.y ?? 0)).toBeGreaterThan(6);
  });

  it('squashes flat at the landing and is gone at the end', () => {
    expect(squashAt(0.5)).toEqual({ sx: 1, sy: 1, alpha: 1 });
    expect(squashAt(FLIGHT_END)).toEqual({ sx: 1, sy: 1, alpha: 1 });
    const half = squashAt((FLIGHT_END + 1) / 2);
    expect(half.sx).toBeGreaterThan(1.5);
    expect(half.sy).toBeLessThan(0.5);
    const end = squashAt(1);
    expect(end.sx).toBeCloseTo(2.4, 6);
    expect(end.sy).toBeCloseTo(0.12, 6);
    expect(end.alpha).toBe(0);
  });

  it('puts the frames together', () => {
    const edge = { x: 190, y: 117 };
    const f0 = dropFrame(0, GEO);
    expect(f0.blob.rx).toBe(0);
    expect(f0.neck.width).toBe(0);
    const bulge = dropFrame(0.12, GEO);
    expect(bulge.blob.x).toBeGreaterThan(edge.x);
    expect(bulge.neck.width).toBeGreaterThan(5);
    expect(bulge.neck.from.x).toBeLessThan(edge.x);
    expect(bulge.droplets).toHaveLength(0);
    const letGo = dropFrame(BULGE_END, GEO);
    expect(letGo.neck.width).toBeGreaterThan(3);
    expect(letGo.blob.x).toBeCloseTo(edge.x + 28, 6);
    const fly = dropFrame(0.55, GEO);
    expect(fly.neck.width).toBe(0);
    expect(fly.blob.rx).toBeGreaterThan(fly.blob.ry * 1.5);
    expect(fly.droplets).toHaveLength(3);
    expect(fly.droplets.every((d) => d.alpha > 0 && d.r > 0)).toBe(true);
    const down = dropFrame(FLIGHT_END, GEO);
    expect(down.blob.x).toBeCloseTo(TO.x, 6);
    expect(down.blob.y).toBeCloseTo(TO.y, 6);
    const flat = dropFrame(0.96, GEO);
    expect(flat.blob.rx).toBeGreaterThan(flat.blob.ry * 3);
    expect(dropFrame(1, GEO).blob.alpha).toBe(0);
    expect(dropFrame(1, GEO).anchor.r).toBeCloseTo(0, 6);
  });
});

function stubMedia(reduce: boolean): void {
  vi.stubGlobal('matchMedia', () => ({ matches: reduce }));
}

describe('flyDrop in the page', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('draws nothing and resolves at once with reduced motion', async () => {
    stubMedia(true);
    vi.stubGlobal('requestAnimationFrame', () => 1);
    await flyDrop(ROW, TO);
    expect(document.body.children).toHaveLength(0);
  });

  it('draws nothing without matchMedia or requestAnimationFrame', async () => {
    vi.stubGlobal('matchMedia', undefined);
    await flyDrop(ROW, TO);
    stubMedia(false);
    vi.stubGlobal('requestAnimationFrame', undefined);
    await flyDrop(ROW, TO);
    expect(document.body.children).toHaveLength(0);
  });

  it('flies, resolves at the landing and leaves the page as it was', async () => {
    stubMedia(false);
    const queue: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => queue.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const before = document.body.innerHTML;
    let landed = false;
    const p = flyDrop(ROW, TO, { duration: 600, label: 'A' }).then(() => {
      landed = true;
    });
    const overlays = (): HTMLElement[] => Array.from(document.body.children) as HTMLElement[];
    expect(overlays()).toHaveLength(1);
    const o = overlays()[0] as HTMLElement;
    expect(o.style.position).toBe('fixed');
    expect(o.style.pointerEvents).toBe('none');
    expect(Number(o.style.zIndex)).toBeGreaterThan(1000);
    expect(o.getAttribute('style')).not.toContain('<style');
    expect(o.textContent).toBe('A');
    expect(o.querySelector('style')).toBeNull();
    let ts = 1000;
    const step = (ms: number): void => {
      ts += ms;
      const cb = queue.shift();
      cb?.(ts);
    };
    step(0);
    step(150);
    step(300);
    expect(landed).toBe(false);
    expect(overlays()).toHaveLength(1);
    expect(o.querySelectorAll('ellipse').length).toBe(2);
    step(149);
    await Promise.resolve();
    expect(landed).toBe(false);
    step(1);
    await p;
    expect(landed).toBe(true);
    expect(document.body.innerHTML).toBe(before);
    expect(queue).toHaveLength(0);
  });

  it('gives each flight its own overlay', async () => {
    stubMedia(false);
    const queue: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => queue.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const a = flyDrop(ROW, TO, { duration: 300 });
    const b = flyDrop(ROW, { x: 300, y: 50 }, { duration: 300 });
    expect(document.body.children).toHaveLength(2);
    const ids = Array.from(document.querySelectorAll('filter')).map((f) => f.id);
    expect(new Set(ids).size).toBe(2);
    // Drive both: the first callback of each sets its start time, the next ones are past the end.
    const first = queue.splice(0);
    first.forEach((cb) => cb(0));
    const next = queue.splice(0);
    next.forEach((cb) => cb(400));
    await Promise.all([a, b]);
    expect(document.body.children).toHaveLength(0);
  });

  it('does not wait for a page that gets no frames', async () => {
    stubMedia(false);
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const p = flyDrop(ROW, TO, { duration: 500 });
    expect(document.body.children).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2100);
    await p;
    vi.useRealTimers();
    expect(document.body.children).toHaveLength(0);
  });
});
