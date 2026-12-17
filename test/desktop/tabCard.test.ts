// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LEAN_MAX, buildCard, cardFromJson, cardHead, easeLean, fitSize, leanTarget, screenPicture } from '../../src/desktop/tabCard';

describe('card geometry', () => {
  it('fits a picture inside the box, keeping its proportions and never enlarging it', () => {
    expect(fitSize(1000, 500, 460, 260)).toEqual({ width: 460, height: 230 });
    expect(fitSize(400, 400, 460, 260)).toEqual({ width: 260, height: 260 });
    expect(fitSize(200, 100, 460, 260)).toEqual({ width: 200, height: 100 });
    expect(fitSize(0, 100, 460, 260)).toBeUndefined();
    expect(fitSize(100, 100, 0, 260)).toBeUndefined();
  });

  it('leans with the pointer, bounded, level when still', () => {
    expect(leanTarget(0)).toBe(0);
    expect(leanTarget(0.5)).toBeGreaterThan(0);
    expect(leanTarget(-0.5)).toBeLessThan(0);
    expect(leanTarget(-0.5)).toBeCloseTo(-leanTarget(0.5));
    expect(Math.abs(leanTarget(100))).toBeLessThanOrEqual(LEAN_MAX);
    expect(leanTarget(Number.NaN)).toBe(0);
  });

  it('eases the lean toward its target without overshooting', () => {
    let a = 0;
    for (let i = 0; i < 10; i++) {
      const next = easeLean(a, 8, 16);
      expect(next).toBeGreaterThan(a);
      expect(next).toBeLessThanOrEqual(8);
      a = next;
    }
    expect(easeLean(5, 0, 1000)).toBeCloseTo(0, 2);
    expect(easeLean(5, 0, 0)).toBe(5);
  });
});

describe('the card element', () => {
  it('shows the letter with its state dot, the rest of the title and the picture', () => {
    const el = buildCard({ title: 'Production', letter: 'P', status: 'connected', picture: 'data:image/jpeg;base64,AAAA' });
    expect(el.className).toBe('tab-card');
    const letter = el.querySelector('.tab-card-title .letter');
    expect(letter?.textContent).toBe('P');
    expect(letter?.classList.contains('connected')).toBe(true);
    expect(el.querySelector('.tab-card-title')?.textContent).toBe('Production');
    expect(el.querySelector('.tab-card-pic img')?.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA');
  });

  it('is text only: a title is never markup, a status never a class of its own making', () => {
    const el = buildCard({ title: '<img src=x onerror=alert(1)>', letter: '<', status: 'x" onclick="y' });
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(el.querySelector('.letter')?.className).toBe('letter idle');
  });

  it('takes a picture only as an image data URL', () => {
    expect(buildCard({ title: 'a', picture: 'https://example.com/x.png' }).querySelector('img')).toBeNull();
    expect(buildCard({ title: 'a', picture: 'data:text/html,<b>' }).querySelector('img')).toBeNull();
  });

  it('shows the tab icon when there is no picture, and an empty frame when there is neither', () => {
    const icon = buildCard({ title: 'IFS', icon: '<svg viewBox="0 0 4 4"><path d="M0 0h4v4z"/></svg>' });
    expect(icon.querySelector('.tab-card-pic.icon svg path')).not.toBeNull();
    const empty = buildCard({ title: 'Settings' });
    expect(empty.querySelector('.tab-card-pic.empty')).not.toBeNull();
    expect(empty.querySelector('.letter')).toBeNull();
  });

  it('splits the title after the letter only when the letter starts it', () => {
    expect(cardHead({ title: 'Production', letter: 'P' })).toEqual({ letter: 'P', rest: 'roduction' });
    expect(cardHead({ title: 'Production', letter: 'X' })).toEqual({ letter: 'X', rest: 'Production' });
    expect(cardHead({ title: 'Settings' })).toEqual({ letter: '', rest: 'Settings' });
  });

  it('reads the card the ghost window gets as JSON, and nothing else', () => {
    expect(cardFromJson(JSON.stringify({ title: 'A', letter: 'A', status: 'idle', picture: 'data:image/png;base64,Zg==', extra: 1 }))).toEqual({
      title: 'A',
      letter: 'A',
      status: 'idle',
      picture: 'data:image/png;base64,Zg==',
    });
    expect(cardFromJson('')).toBeUndefined();
    expect(cardFromJson('not json')).toBeUndefined();
    expect(cardFromJson('{"letter":"A"}')).toBeUndefined();
    expect(cardFromJson('[1]')).toBeUndefined();
  });
});

describe('screenPicture', () => {
  afterEach(() => vi.restoreAllMocks());

  function frameWith(canvases: Array<[number, number]>): HTMLIFrameElement {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const doc = frame.contentDocument as Document;
    for (const [w, h] of canvases) {
      const c = doc.createElement('canvas');
      c.width = w;
      c.height = h;
      doc.body.append(c);
    }
    return frame;
  }

  it('gives undefined when the frame cannot be read, has no canvas or the canvas has no size', () => {
    const none = document.createElement('iframe');
    expect(screenPicture(none, 460, 260)).toBeUndefined();
    expect(screenPicture(frameWith([]), 460, 260)).toBeUndefined();
    expect(screenPicture(frameWith([[0, 0]]), 460, 260)).toBeUndefined();
    const cross = { get contentDocument(): Document | null { throw new Error('cross-origin'); } } as unknown as HTMLIFrameElement;
    expect(screenPicture(cross, 460, 260)).toBeUndefined();
  });

  it('draws the largest canvas into a small one and returns its data URL', () => {
    const drawn: Array<{ src: HTMLCanvasElement; w: number; h: number }> = [];
    const ctx = { imageSmoothingEnabled: false, imageSmoothingQuality: 'low', drawImage: (src: HTMLCanvasElement, _x: number, _y: number, w: number, h: number) => drawn.push({ src, w, h }) };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    const url = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (this: HTMLCanvasElement) {
      return `data:image/jpeg;base64,${this.width}x${this.height}`;
    });
    const frame = frameWith([[100, 50], [1600, 800], [300, 300]]);
    expect(screenPicture(frame, 460, 260)).toBe('data:image/jpeg;base64,460x230');
    expect(drawn).toHaveLength(1);
    expect(drawn[0]?.src.width).toBe(1600);
    expect(drawn[0]).toMatchObject({ w: 460, h: 230 });
    expect(url).toHaveBeenCalledWith('image/jpeg', expect.any(Number));
  });

  it('gives undefined when the canvas cannot be drawn or read', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(screenPicture(frameWith([[100, 100]]), 460, 260)).toBeUndefined();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => undefined } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => {
      throw new Error('tainted canvas');
    });
    expect(screenPicture(frameWith([[100, 100]]), 460, 260)).toBeUndefined();
  });
});
