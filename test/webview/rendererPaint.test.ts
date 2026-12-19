// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAINT_NOW_EVENT, Renderer } from '../../src/webview/renderer';

/** A canvas whose 2D context takes every call and does nothing (jsdom has no canvas). */
function fakeCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const ctx = new Proxy({}, { get: () => () => undefined, set: () => true });
  (canvas as unknown as { getContext: () => unknown }).getContext = () => ctx;
  document.body.append(canvas);
  return canvas;
}

/** The renderer with its paint counted (paint itself needs a screen and a real canvas). */
function counted(): { renderer: Renderer; paints: () => number; canvas: HTMLCanvasElement } {
  const canvas = fakeCanvas();
  const renderer = new Renderer(canvas);
  const spy = vi.spyOn(renderer as unknown as { paint: () => void }, 'paint').mockImplementation(() => undefined);
  return { renderer, paints: () => spy.mock.calls.length, canvas };
}

describe('the renderer paints once for each animation frame', () => {
  let frames: Array<() => void>;

  beforeEach(() => {
    vi.useFakeTimers();
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run));
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frames[id - 1] = () => undefined;
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('draw() asked several times before the frame makes one paint', () => {
    const { renderer, paints } = counted();
    renderer.draw();
    renderer.draw();
    renderer.draw();
    expect(paints()).toBe(0);
    frames.forEach((run) => run());
    expect(paints()).toBe(1);
    // The fallback timer of the same request does not paint again.
    vi.advanceTimersByTime(150);
    expect(paints()).toBe(1);
    renderer.dispose();
  });

  it('a page that gets no animation frames paints from the timer', () => {
    const { renderer, paints } = counted();
    renderer.draw();
    vi.advanceTimersByTime(150);
    expect(paints()).toBe(1);
    renderer.dispose();
  });

  it('paintNow() paints in the same turn and takes the queued paint with it', () => {
    const { renderer, paints } = counted();
    renderer.draw();
    renderer.paintNow();
    expect(paints()).toBe(1);
    frames.forEach((run) => run());
    vi.advanceTimersByTime(150);
    expect(paints()).toBe(1);
    renderer.dispose();
  });

  it('whoever reads the pixels asks the canvas first: a queued paint runs at once', () => {
    const { renderer, paints, canvas } = counted();
    renderer.draw();
    canvas.dispatchEvent(new Event(PAINT_NOW_EVENT));
    expect(paints()).toBe(1);
    // Nothing queued: the canvas is as it should be, no paint.
    canvas.dispatchEvent(new Event(PAINT_NOW_EVENT));
    expect(paints()).toBe(1);
    renderer.dispose();
  });

  it('dispose() drops the queued paint, the blink timer and the listener', () => {
    const { renderer, paints, canvas } = counted();
    renderer.draw();
    renderer.dispose();
    frames.forEach((run) => run());
    vi.advanceTimersByTime(5000);
    canvas.dispatchEvent(new Event(PAINT_NOW_EVENT));
    expect(paints()).toBe(0);
  });
});

describe('a change in a few rows paints those rows only', () => {
  let frames: Array<() => void>;
  const frame = (): void => {
    const run = frames;
    frames = [];
    run.forEach((f) => f());
  };

  /** The renderer with each paint's rows kept (undefined = the whole screen). */
  function banded(): { renderer: Renderer; bands: () => unknown[] } {
    const canvas = fakeCanvas();
    const renderer = new Renderer(canvas);
    const spy = vi.spyOn(renderer as unknown as { paint: (band?: unknown) => void }, 'paint').mockImplementation(() => undefined);
    return { renderer, bands: () => spy.mock.calls.map((c) => c[0]) };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('a press with nothing selected paints nothing', () => {
    const { renderer, bands } = banded();
    renderer.startSelection(5, 10);
    frame();
    vi.advanceTimersByTime(150);
    expect(bands()).toEqual([]);
    renderer.dispose();
  });

  it('a selection being dragged paints the rows it had and the rows it has', () => {
    const { renderer, bands } = banded();
    renderer.startSelection(5, 10);
    renderer.extendSelection(6, 20);
    frame();
    expect(bands()).toEqual([{ row1: 5, row2: 6 }]);
    renderer.extendSelection(9, 20);
    frame();
    expect(bands()).toEqual([{ row1: 5, row2: 6 }, { row1: 5, row2: 9 }]);
    // Back up: the rows it leaves are painted too.
    renderer.extendSelection(5, 12);
    frame();
    expect(bands()[2]).toEqual({ row1: 5, row2: 9 });
    renderer.dispose();
  });

  it('several moves before the frame paint once, all their rows', () => {
    const { renderer, bands } = banded();
    renderer.startSelection(10, 4);
    renderer.extendSelection(11, 8);
    renderer.extendSelection(14, 9);
    renderer.extendSelection(12, 9);
    frame();
    expect(bands()).toEqual([{ row1: 10, row2: 14 }]);
    renderer.dispose();
  });

  it('a move that leaves the selection as it is paints nothing', () => {
    const { renderer, bands } = banded();
    renderer.startSelection(3, 3);
    renderer.extendSelection(4, 8);
    frame();
    renderer.extendSelection(4, 8);
    frame();
    vi.advanceTimersByTime(150);
    expect(bands()).toHaveLength(1);
    renderer.dispose();
  });

  it('taking the selection away paints its rows', () => {
    const { renderer, bands } = banded();
    renderer.selectRange(7, 2, 9);
    frame();
    renderer.clearSelection();
    frame();
    expect(bands()).toEqual([{ row1: 7, row2: 7 }, { row1: 7, row2: 7 }]);
    renderer.dispose();
  });

  it('anything else asked in the same frame paints the whole screen', () => {
    const { renderer, bands } = banded();
    renderer.startSelection(5, 10);
    renderer.extendSelection(6, 20);
    renderer.draw();
    renderer.extendSelection(7, 20);
    frame();
    expect(bands()).toEqual([undefined]);
    // And the next change is rows again.
    renderer.extendSelection(8, 20);
    frame();
    expect(bands()[1]).toEqual({ row1: 5, row2: 8 });
    renderer.dispose();
  });

  it('paintNow() paints the whole screen', () => {
    const { renderer, bands } = banded();
    renderer.startSelection(5, 10);
    renderer.extendSelection(6, 20);
    renderer.paintNow();
    expect(bands()).toEqual([undefined]);
    renderer.dispose();
  });

  it('whoever reads the pixels gets the queued rows painted, no more', () => {
    const canvas = fakeCanvas();
    const renderer = new Renderer(canvas);
    const spy = vi.spyOn(renderer as unknown as { paint: (band?: unknown) => void }, 'paint').mockImplementation(() => undefined);
    renderer.startSelection(5, 10);
    renderer.extendSelection(6, 20);
    canvas.dispatchEvent(new Event(PAINT_NOW_EVENT));
    expect(spy.mock.calls.map((c) => c[0])).toEqual([{ row1: 5, row2: 6 }]);
    renderer.dispose();
  });

  it('a blinking cursor paints its own row; blinking text paints the screen', () => {
    const { renderer, bands } = banded();
    const inner = renderer as unknown as { screen: unknown; hasBlinkText: boolean; options: { cursorBlink: boolean; blinkText: string } };
    inner.screen = { rows: 24, cols: 80, cursor: { row: 7, col: 3 }, cursorHidden: false };
    inner.options.cursorBlink = true;
    vi.advanceTimersByTime(500);
    frame();
    expect(bands()).toEqual([{ row1: 7, row2: 7 }]);
    inner.hasBlinkText = true;
    inner.options.blinkText = 'blink';
    vi.advanceTimersByTime(500);
    frame();
    expect(bands()[1]).toBeUndefined();
    renderer.dispose();
  });
});
