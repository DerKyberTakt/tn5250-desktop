// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  damping, decodeDisplacement, displacementAt, encodeDisplacement, farthestCorner, mapScale,
  ringShape, waterRipple, waveHeight, waveParams,
} from '../../src/desktop/ripple';

const P = waveParams(1000, 1700, 18);

describe('ripple maths', () => {
  it('encodes no displacement as 128 and round-trips within a byte step', () => {
    expect(encodeDisplacement(0, 18)).toBe(128);
    expect(encodeDisplacement(18, 18)).toBe(255);
    expect(encodeDisplacement(-18, 18)).toBe(1);
    expect(encodeDisplacement(99, 18)).toBe(255);
    for (const d of [-17, -5.5, 0.4, 9, 17.9]) expect(Math.abs(decodeDisplacement(encodeDisplacement(d, 18), 18) - d)).toBeLessThan(18 / 127);
    expect(mapScale(18)).toBeCloseTo(36.1, 1);
  });

  it('is still before the drop, at the drop point and after the duration', () => {
    expect(Math.abs(waveHeight(200, 0, P))).toBe(0);
    expect(Math.abs(waveHeight(200, P.duration, P))).toBe(0);
    expect(displacementAt(0, 0, 300, P)).toEqual({ x: 0, y: 0 });
  });

  it('never exceeds the strength and points along the radius', () => {
    let peak = 0;
    for (let t = 0; t < P.duration; t += 17) for (let r = 0; r < 1100; r += 7) peak = Math.max(peak, Math.abs(waveHeight(r, t, P)));
    expect(peak).toBeLessThanOrEqual(1);
    expect(peak).toBeGreaterThan(0.5);
    const d = displacementAt(30, 40, 400, P);
    expect(d.x * 40 - d.y * 30).toBeCloseTo(0, 6);
  });

  it('damps with time and keeps the first ring the strongest', () => {
    expect(damping(0, P)).toBe(1);
    expect(damping(P.duration, P)).toBe(0);
    expect(damping(500, P)).toBeGreaterThan(damping(1200, P));
    const t = 500;
    const front = P.speed * t;
    expect(ringShape(front, t, P)).toBeGreaterThan(ringShape(front - 2 * P.wavelength, t, P));
    expect(ringShape(front + 2 * P.wavelength, t, P)).toBeLessThan(0.01);
  });

  it('has a constant wavelength between crests', () => {
    const t = 800;
    const crests: number[] = [];
    for (let r = 1; r < 1000; r += 0.5) {
      const h = waveHeight(r, t, P);
      if (h > 0.01 && h > waveHeight(r - 0.5, t, P) && h >= waveHeight(r + 0.5, t, P)) crests.push(r);
    }
    expect(crests.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < crests.length; i++) expect(Math.abs((crests[i] ?? 0) - (crests[i - 1] ?? 0) - P.wavelength)).toBeLessThan(8);
  });

  it('reaches the farthest corner of any box whatever the drop point', () => {
    for (const [w, h, x, y] of [[1600, 900, 10, 10], [1600, 900, 1590, 20], [300, 2000, 150, 1000], [50, 50, 25, 25]] as const) {
      const far = farthestCorner(w, h, x, y);
      const p = waveParams(far, 1700, 18);
      let seen = 0;
      for (let t = 0; t < 1700; t += 10) seen = Math.max(seen, Math.abs(waveHeight(far, t, p)));
      expect(seen).toBeGreaterThan(0.1);
    }
  });
});

describe('waterRipple', () => {
  const win = window as unknown as Record<string, unknown>;
  let host: HTMLElement;
  let reduced = false;
  let frames: Array<() => void> = [];
  let now = 0;
  const fakeCtx = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }), putImageData: () => undefined };

  beforeEach(() => {
    reduced = false;
    frames = [];
    now = 0;
    win.matchMedia = () => ({ matches: reduced });
    win.SVGFEDisplacementMapElement = class {};
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => fakeCtx) as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AA==');
    host = document.createElement('section');
    host.style.filter = 'brightness(1.1)';
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 10, width: 800, height: 600, right: 810, bottom: 610, x: 10, y: 10, toJSON: () => ({}) });
    document.body.appendChild(host);
  });

  afterEach(() => {
    host.remove();
    delete win.matchMedia;
    delete win.SVGFEDisplacementMapElement;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function step(ms: number): void {
    now += ms;
    const f = frames.shift();
    f?.();
  }

  it('does nothing and resolves at once with reduced motion or without SVG filters', async () => {
    reduced = true;
    await waterRipple(host, { x: 100, y: 100 });
    expect(frames.length).toBe(0);
    expect(document.querySelector('svg')).toBeNull();
    reduced = false;
    delete win.SVGFEDisplacementMapElement;
    await waterRipple(host, { x: 100, y: 100 });
    expect(frames.length).toBe(0);
    expect(host.style.filter).toBe('brightness(1.1)');
  });

  it('filters the target while it runs, then leaves the DOM and the old filter as they were', async () => {
    const before = document.body.innerHTML;
    const done = waterRipple(host, { x: 200, y: 150 }, { duration: 400 });
    step(16);
    expect(host.style.filter).toMatch(/^url\(["']?#tn-ripple-\d+["']?\)$/);
    expect(document.querySelectorAll('svg filter').length).toBe(1);
    expect(document.querySelector('feDisplacementMap')?.getAttribute('xChannelSelector')).toBe('R');
    expect(document.querySelector('filter')?.getAttribute('color-interpolation-filters')).toBe('sRGB');
    expect(document.body.querySelectorAll(':scope > canvas').length).toBe(1);
    step(200);
    step(300);
    await done;
    expect(host.style.filter).toBe('brightness(1.1)');
    expect(document.body.innerHTML).toBe(before);
  });

  it('restarts cleanly on the same target and never stacks filters', async () => {
    const a = waterRipple(host, { x: 200, y: 150 }, { duration: 400 });
    step(16);
    const b = waterRipple(host, { x: 50, y: 50 }, { duration: 400 });
    await a;
    step(16);
    expect(document.querySelectorAll('filter').length).toBe(1);
    expect(document.body.querySelectorAll(':scope > canvas').length).toBe(1);
    now += 1000;
    step(0);
    await b;
    expect(host.style.filter).toBe('brightness(1.1)');
    expect(document.querySelector('svg')).toBeNull();
    expect(document.body.querySelector(':scope > canvas')).toBeNull();
  });

  it('cleans up when the target leaves the document', async () => {
    const done = waterRipple(host, { x: 200, y: 150 }, { duration: 1000 });
    step(16);
    host.remove();
    step(16);
    await done;
    expect(document.querySelector('svg')).toBeNull();
    expect(document.body.querySelector(':scope > canvas')).toBeNull();
    expect(host.style.filter).toBe('brightness(1.1)');
  });
});
