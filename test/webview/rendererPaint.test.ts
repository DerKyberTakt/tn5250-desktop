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
