// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_LABEL,
  EXIT_TOTAL,
  LOOK,
  counterText,
  cubicBezier,
  dotLevel,
  glyphRows,
  progressAt,
  startPreloader,
} from '../../src/desktop/preloader';

describe('progressAt', () => {
  it('starts at 0 and ends at 1', () => {
    expect(progressAt(0, 2.2)).toBe(0);
    expect(progressAt(2.2, 2.2)).toBeCloseTo(1, 6);
    expect(progressAt(99, 2.2)).toBeCloseTo(1, 6);
    expect(progressAt(-1, 2.2)).toBe(0);
  });

  it('never goes down', () => {
    let last = -1;
    for (let i = 0; i <= 200; i++) {
      const p = progressAt((i / 200) * 2.2, 2.2);
      expect(p).toBeGreaterThanOrEqual(last);
      last = p;
    }
  });

  it('is somewhere in the middle half way through', () => {
    const mid = progressAt(1.1, 2.2);
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.9);
  });

  it('is done at once for a zero duration', () => {
    expect(progressAt(0, 0)).toBe(1);
  });
});

describe('cubicBezier', () => {
  it('hits both ends and is the identity for a straight curve', () => {
    const lin = cubicBezier(0, 0, 1, 1);
    expect(lin(0)).toBe(0);
    expect(lin(1)).toBe(1);
    expect(lin(0.3)).toBeCloseTo(0.3, 4);
  });
});

describe('dotLevel', () => {
  const maxR = 600;
  const front = 300;

  it('has the crest brighter than the tail, and the tail brighter than rest', () => {
    const crest = dotLevel(front, front, maxR);
    const tail = dotLevel(front - 0.12 * maxR, front, maxR);
    const rest = dotLevel(front - LOOK.tailLength * maxR * 2, front, maxR);
    expect(crest).toBe(1);
    expect(tail).toBeGreaterThan(0);
    expect(tail).toBeLessThan(crest);
    expect(rest).toBe(0);
    expect(tail).toBeGreaterThan(rest);
  });

  it('leaves dots well ahead of the front at rest', () => {
    expect(dotLevel(front + 0.2 * maxR, front, maxR)).toBe(0);
  });

  it('stays inside 0..1', () => {
    for (let d = 0; d <= maxR; d += 7) {
      const v = dotLevel(d, front, maxR);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('fades smoothly behind the crest', () => {
    let last = 2;
    for (let x = 0; x <= LOOK.tailLength * maxR + LOOK.crestWidth * maxR; x += 3) {
      const v = dotLevel(front - x, front, maxR);
      expect(v).toBeLessThanOrEqual(last + 1e-9);
      last = v;
    }
  });
});

describe('counterText', () => {
  it('pads to three digits', () => {
    expect(counterText(0)).toBe('000%');
    expect(counterText(0.05)).toBe('005%');
    expect(counterText(0.5)).toBe('050%');
    expect(counterText(1)).toBe('100%');
    expect(counterText(2)).toBe('100%');
    expect(counterText(0.999)).toBe('099%');
  });
});

describe('glyphRows', () => {
  it('has a glyph of seven rows by five columns for every label character and digit', () => {
    for (const ch of new Set([...DEFAULT_LABEL, ...'0123456789%'])) {
      const rows = glyphRows(ch);
      expect(rows, `glyph for "${ch}"`).toBeDefined();
      expect(rows).toHaveLength(7);
      for (const r of rows ?? []) expect(r).toMatch(/^[X.]{5}$/);
    }
  });

  it('has something lit for every non-space glyph and nothing for a space', () => {
    expect(glyphRows('5')?.join('')).toContain('X');
    expect(glyphRows(' ')?.join('')).not.toContain('X');
  });

  it('covers the whole alphabet, ignoring case, and returns nothing for unknown characters', () => {
    for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') expect(glyphRows(ch)).toBeDefined();
    expect(glyphRows('n')).toEqual(glyphRows('N'));
    expect(glyphRows('~')).toBeUndefined();
  });
});

describe('startPreloader', () => {
  let rafCallbacks: Array<(ts: number) => void> = [];
  let now = 0;

  /** Run one animation frame at the current fake time. */
  const frame = (): void => {
    const cbs = rafCallbacks;
    rafCallbacks = [];
    for (const cb of cbs) cb(now);
  };
  /** Move the fake clock forward in 50 ms steps, one frame per step. */
  const run = (seconds: number): void => {
    const steps = Math.round(seconds * 20);
    for (let i = 0; i < steps; i++) {
      now += 50;
      vi.advanceTimersByTime(50);
      frame();
    }
  };

  const ctxStub = (): CanvasRenderingContext2D => {
    const store: Record<string, unknown> = {};
    return new Proxy(store, {
      get: (target, prop: string) => {
        if (prop === 'createRadialGradient') return () => ({ addColorStop: () => undefined });
        if (prop in target) return target[prop];
        return () => undefined;
      },
      set: (target, prop: string, value: unknown) => {
        target[prop] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
  };

  const mockMatchMedia = (reduce: boolean): void => {
    vi.stubGlobal(
      'matchMedia',
      (query: string) => ({ matches: reduce && query.includes('reduce'), media: query, addEventListener: () => undefined }),
    );
    window.matchMedia = globalThis.matchMedia;
  };

  beforeEach(() => {
    document.body.replaceChildren();
    rafCallbacks = [];
    now = 1000;
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (cb: (ts: number) => void) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {
      rafCallbacks = [];
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((id: string) =>
      id === '2d' ? ctxStub() : null) as unknown as HTMLCanvasElement['getContext']);
    mockMatchMedia(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('adds one overlay with a canvas', () => {
    const p = startPreloader({ duration: 1 });
    const el = document.getElementById('preloader');
    expect(el).not.toBeNull();
    expect(el?.querySelector('canvas')).not.toBeNull();
    expect(document.querySelectorAll('#preloader')).toHaveLength(1);
    p.finish();
    run(5);
  });

  it('uses the given parent', () => {
    const host = document.createElement('div');
    document.body.append(host);
    startPreloader({ parent: host, duration: 1 });
    expect(host.querySelector('#preloader')).not.toBeNull();
    run(6);
  });

  it('waits at 100 until finish() is called, then exits and resolves', async () => {
    const p = startPreloader({ duration: 1 });
    let resolved = false;
    void p.done.then(() => {
      resolved = true;
    });
    run(3); // well past the count, never finished
    await Promise.resolve();
    expect(document.getElementById('preloader')).not.toBeNull();
    expect(resolved).toBe(false);

    p.finish();
    run(EXIT_TOTAL / 2);
    expect(document.getElementById('preloader')).not.toBeNull();
    run(EXIT_TOTAL);
    await p.done;
    expect(resolved).toBe(true);
    expect(document.getElementById('preloader')).toBeNull();
  });

  it('exits as soon as the count reaches 100 when finish() came early', async () => {
    const p = startPreloader({ duration: 1 });
    p.finish();
    run(0.5);
    expect(document.getElementById('preloader')).not.toBeNull();
    expect(document.getElementById('preloader')?.style.opacity).toBe('');
    run(0.6 + EXIT_TOTAL + 0.1);
    await p.done;
    expect(document.getElementById('preloader')).toBeNull();
  });

  it('fades and zooms during the exit', () => {
    const p = startPreloader({ duration: 1 });
    p.finish();
    run(1.05 + LOOK.exitFadeDelay + LOOK.exitFade / 2);
    const el = document.getElementById('preloader');
    expect(Number(el?.style.opacity)).toBeLessThan(1);
    expect(Number(el?.style.opacity)).toBeGreaterThan(0);
    expect(el?.style.transform).toMatch(/^scale\(1\.0/);
    run(2);
  });

  it('adds nothing and resolves at once with reduced motion', async () => {
    mockMatchMedia(true);
    const p = startPreloader();
    expect(document.getElementById('preloader')).toBeNull();
    await p.done;
    p.finish();
    expect(rafCallbacks).toHaveLength(0);
  });

  it('adds nothing and resolves at once without a 2d canvas', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => null) as unknown as HTMLCanvasElement['getContext']);
    const p = startPreloader();
    expect(document.getElementById('preloader')).toBeNull();
    await p.done;
  });

  it('stops by itself after the duration plus four seconds', async () => {
    const p = startPreloader({ duration: 2 });
    vi.advanceTimersByTime(5900);
    expect(document.getElementById('preloader')).not.toBeNull();
    vi.advanceTimersByTime(200);
    await p.done;
    expect(document.getElementById('preloader')).toBeNull();
    expect(rafCallbacks.length).toBeLessThanOrEqual(1);
    frame(); // a late frame after the stop does nothing and does not throw
    expect(rafCallbacks).toHaveLength(0);
  });

  it('removes its resize listener when done', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const p = startPreloader({ duration: 1 });
    expect(add.mock.calls.some((c) => c[0] === 'resize')).toBe(true);
    p.finish();
    run(1 + EXIT_TOTAL + 0.2);
    await p.done;
    expect(remove.mock.calls.some((c) => c[0] === 'resize')).toBe(true);
  });

  it('survives a resize while running', () => {
    const p = startPreloader({ duration: 1 });
    run(0.3);
    window.dispatchEvent(new Event('resize'));
    run(0.3);
    p.finish();
    run(3);
    expect(document.getElementById('preloader')).toBeNull();
  });
});
