// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Glider, gliderBox, travel } from '../../src/desktop/glider';
import { MOON_DOTS, SPARKS, SPARK_EVERY_MS, SPARK_FOR_MS, SUN_DOTS, dotPicture, makeRocker } from '../../src/desktop/rocker';

/** A bar of 300 px with three items of 100 px; jsdom lays nothing out, so the sizes are given. */
function bar(): { bar: HTMLElement; items: HTMLElement[] } {
  const b = document.createElement('div');
  Object.defineProperty(b, 'clientWidth', { value: 300 });
  Object.defineProperty(b, 'clientHeight', { value: 30 });
  const items = [0, 1, 2].map((i) => {
    const t = document.createElement('div');
    t.className = 'tab';
    Object.defineProperty(t, 'offsetLeft', { value: i * 100, configurable: true });
    Object.defineProperty(t, 'offsetTop', { value: 3 });
    Object.defineProperty(t, 'offsetWidth', { value: 100, configurable: true });
    Object.defineProperty(t, 'offsetHeight', { value: 24 });
    b.append(t);
    return t;
  });
  document.body.append(b);
  return { bar: b, items };
}

describe('glider', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('measures the place of an item from all four sides of the bar', () => {
    expect(gliderBox({ clientWidth: 300, clientHeight: 30 }, { offsetLeft: 100, offsetTop: 3, offsetWidth: 100, offsetHeight: 24 })).toEqual({ left: 100, right: 100, top: 3, bottom: 3 });
  });

  it('knows the way of a journey', () => {
    const at = (left: number) => ({ left, right: 0, top: 0, bottom: 0 });
    expect(travel(undefined, at(10))).toBe('none');
    expect(travel(at(0), at(100))).toBe('right');
    expect(travel(at(100), at(0))).toBe('left');
    expect(travel(at(100), at(100))).toBe('none');
  });

  it('stands behind the chosen item, at once the first time and with a journey afterwards', () => {
    const { bar: b, items } = bar();
    items[0]!.classList.add('active');
    const g = new Glider(b, () => b.querySelector<HTMLElement>('.tab.active'));
    expect(b.classList.contains('has-glider')).toBe(true);
    expect(b.classList.contains('glider-on')).toBe(true);
    expect(b.classList.contains('glider-still')).toBe(true);
    expect(b.style.getPropertyValue('--g-l')).toBe('0px');
    expect(b.style.getPropertyValue('--g-r')).toBe('200px');

    items[0]!.classList.remove('active');
    items[2]!.classList.add('active');
    g.sync();
    expect(b.style.getPropertyValue('--g-l')).toBe('200px');
    expect(b.style.getPropertyValue('--g-r')).toBe('0px');
    expect(b.classList.contains('glider-right')).toBe(true);
    expect(b.classList.contains('glider-travel')).toBe(true);
    expect(b.classList.contains('glider-still')).toBe(false);

    items[2]!.classList.remove('active');
    items[1]!.classList.add('active');
    g.sync();
    expect(b.classList.contains('glider-left')).toBe(true);
    expect(b.classList.contains('glider-right')).toBe(false);
    g.dispose();
  });

  it('does not travel when the same item only changed its place or size', () => {
    const { bar: b, items } = bar();
    items[1]!.classList.add('active');
    const g = new Glider(b, () => b.querySelector<HTMLElement>('.tab.active'));
    Object.defineProperty(items[1]!, 'offsetWidth', { value: 140, configurable: true });
    g.sync();
    expect(b.style.getPropertyValue('--g-r')).toBe('60px');
    expect(b.classList.contains('glider-still')).toBe(true);
    expect(b.classList.contains('glider-travel')).toBe(false);
    g.dispose();
  });

  it('hides without a chosen item and while the chosen one is dragged', () => {
    const { bar: b, items } = bar();
    const g = new Glider(b, () => b.querySelector<HTMLElement>('.tab.active'));
    expect(b.classList.contains('glider-on')).toBe(false);
    items[0]!.classList.add('active');
    g.sync();
    expect(b.classList.contains('glider-on')).toBe(true);
    items[0]!.classList.add('dragging');
    g.sync();
    expect(b.classList.contains('glider-on')).toBe(false);
    g.dispose();
  });

  it("takes the light of a connection's own colour", () => {
    const { bar: b, items } = bar();
    items[0]!.classList.add('active', 'coloured');
    items[0]!.style.setProperty('--tab-color', '#ff8800');
    const g = new Glider(b, () => b.querySelector<HTMLElement>('.tab.active'));
    expect(b.style.getPropertyValue('--g-color')).toBe('#ff8800');
    items[0]!.classList.remove('active');
    items[1]!.classList.add('active');
    g.sync();
    expect(b.style.getPropertyValue('--g-color')).toBe('');
    g.dispose();
  });
});

describe('rocker', () => {
  it('draws a picture of dots', () => {
    const svg = dotPicture(document, ['#.', '.#']);
    expect(svg.getAttribute('viewBox')).toBe('0 0 2 2');
    expect(svg.querySelectorAll('circle')).toHaveLength(2);
    expect(dotPicture(document, SUN_DOTS).querySelectorAll('circle').length).toBeGreaterThan(20);
    expect(dotPicture(document, MOON_DOTS).querySelectorAll('circle').length).toBeGreaterThan(20);
  });

  it('is a switch that asks for the other state and shows the one it is given', () => {
    const asked = vi.fn<(next: boolean) => void>();
    const r = makeRocker(document, { name: 'Dark mode', className: 'rocker-theme', off: { dots: SUN_DOTS, label: 'light' }, on: { dots: MOON_DOTS, label: 'dark' }, onToggle: asked });
    expect(r.element.getAttribute('role')).toBe('switch');
    expect(r.element.getAttribute('aria-label')).toBe('Dark mode');
    expect(r.element.getAttribute('aria-checked')).toBe('false');
    expect(r.element.title).toBe('Dark mode: light');
    r.element.click();
    // The owner decides: the press alone changes nothing.
    expect(asked).toHaveBeenCalledWith(true);
    expect(r.on).toBe(false);
    r.set(true, 'Dark. Press for light.');
    expect(r.on).toBe(true);
    expect(r.element.getAttribute('aria-checked')).toBe('true');
    expect(r.element.title).toBe('Dark. Press for light.');
    r.element.click();
    expect(asked).toHaveBeenLastCalledWith(false);
  });

  describe('idle pixels', () => {
    const sides = { off: { dots: ['#'], label: 'off' }, on: { dots: ['#'], label: 'on' } };
    const motion = (reduce: boolean): void => {
      window.matchMedia = ((query: string) => ({ matches: reduce && query.includes('reduce'), media: query })) as unknown as typeof window.matchMedia;
    };

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
      delete (window as { matchMedia?: unknown }).matchMedia;
    });

    it('has a set of pixels over each half', () => {
      const r = makeRocker(document, { name: 'Connection', ...sides, onToggle: () => undefined });
      expect(r.element.querySelectorAll('.rocker-plate > .rocker-sparks')).toHaveLength(2);
      expect(r.element.querySelectorAll('.rocker-sparks.off i')).toHaveLength(SPARKS);
      expect(r.element.querySelectorAll('.rocker-half .rocker-sparks')).toHaveLength(0);
    });

    it('sends them off for a moment, again and again, with a rest in between', () => {
      motion(false);
      const r = makeRocker(document, { name: 'Connection', ...sides, onToggle: () => undefined, sparkAfter: 1000 });
      document.body.append(r.element);
      vi.advanceTimersByTime(900);
      expect(r.element.classList.contains('sparking')).toBe(false);
      vi.advanceTimersByTime(200);
      expect(r.element.classList.contains('sparking')).toBe(true);
      vi.advanceTimersByTime(SPARK_FOR_MS);
      expect(r.element.classList.contains('sparking')).toBe(false);
      vi.advanceTimersByTime(SPARK_EVERY_MS - SPARK_FOR_MS);
      expect(r.element.classList.contains('sparking')).toBe(true);
      r.element.remove();
    });

    it('stays still with reduced motion, without matchMedia, when disabled and when out of the page', () => {
      motion(true);
      const reduced = makeRocker(document, { name: 'A', ...sides, onToggle: () => undefined, sparkAfter: 10 });
      document.body.append(reduced.element);
      delete (window as { matchMedia?: unknown }).matchMedia;
      const none = makeRocker(document, { name: 'B', ...sides, onToggle: () => undefined, sparkAfter: 10 });
      document.body.append(none.element);
      motion(false);
      const disabled = makeRocker(document, { name: 'C', ...sides, onToggle: () => undefined, sparkAfter: 10 });
      disabled.element.disabled = true;
      document.body.append(disabled.element);
      const loose = makeRocker(document, { name: 'D', ...sides, onToggle: () => undefined, sparkAfter: 10 });
      vi.advanceTimersByTime(SPARK_EVERY_MS + 100);
      for (const r of [reduced, none, disabled, loose]) expect(r.element.classList.contains('sparking')).toBe(false);
      reduced.element.remove();
      none.element.remove();
      disabled.element.remove();
    });
  });

  it('does not take the keyboard focus from the session on a press', () => {
    const r = makeRocker(document, { name: 'Connection', off: { dots: ['#'], label: 'off' }, on: { dots: ['#'], label: 'on' }, onToggle: () => undefined });
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    r.element.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });
});
