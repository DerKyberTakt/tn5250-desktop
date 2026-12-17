// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AT_COLLAPSE,
  AT_TURN,
  COLLAPSE_MS,
  GOPHER_CREDIT,
  LEAN_MS,
  MIN_AFTER_HOVER,
  PEEK_BLINK_AT,
  PEEK_DUCK_AT,
  PEEK_FRACTION,
  PEEK_TOTAL,
  PUSH_MS,
  TURN_MS,
  WALK_MS,
  showToast,
} from '../../src/desktop/toast';

const toastEls = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#toasts .toast')];
const textOf = (el: HTMLElement): string => el.querySelector('[role="status"]')?.textContent ?? '';

function stubReducedMotion(reduce: boolean): void {
  window.matchMedia = ((query: string) => ({ matches: reduce, media: query }) as MediaQueryList) as typeof window.matchMedia;
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  stubReducedMotion(false);
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(window, 'matchMedia');
});

describe('toast', () => {
  it('shows the text in a status element inside one container', () => {
    showToast('Script saved');
    showToast('Second');
    const containers = document.querySelectorAll('#toasts');
    expect(containers.length).toBe(1);
    expect(containers[0]?.getAttribute('aria-live')).toBe('polite');
    const els = toastEls();
    expect(els.map(textOf)).toEqual(['Script saved', 'Second']);
    expect(els[0]?.querySelector('[role="status"]')).not.toBeNull();
  });

  it('keeps at most three toasts and drops the oldest at once', () => {
    for (const t of ['a', 'b', 'c', 'd']) showToast(t, { stay: 5000 });
    expect(toastEls().map(textOf)).toEqual(['b', 'c', 'd']);
  });

  it('restarts the timer for the same text instead of adding a toast', () => {
    showToast('Same', { stay: 1000 });
    vi.advanceTimersByTime(800);
    showToast('Same', { stay: 1000 });
    expect(toastEls().length).toBe(1);
    vi.advanceTimersByTime(800);
    expect(toastEls()[0]?.classList.contains('toast--walk')).toBe(false);
    vi.advanceTimersByTime(200);
    expect(toastEls()[0]?.classList.contains('toast--walk')).toBe(true);
  });

  it('peeks early, blinks and ducks back without moving the card', () => {
    const stay = 5000;
    showToast('Peek', { stay });
    const el = toastEls()[0] as HTMLElement;
    const has = (c: string): boolean => el.classList.contains(`toast--${c}`);
    const peekAt = Math.round(stay * PEEK_FRACTION);
    expect(el.querySelector('.toast-gopher')).not.toBeNull();
    vi.advanceTimersByTime(peekAt - 1);
    expect(has('peek')).toBe(false);
    vi.advanceTimersByTime(1);
    expect([has('peek'), has('blink'), has('walk')]).toEqual([true, false, false]);
    vi.advanceTimersByTime(PEEK_BLINK_AT);
    expect([has('peek'), has('blink')]).toEqual([true, true]);
    vi.advanceTimersByTime(PEEK_DUCK_AT - PEEK_BLINK_AT);
    expect([has('peek'), has('blink')]).toEqual([false, false]);
    expect(el.isConnected).toBe(true);
    expect(has('walk')).toBe(false);
  });

  it('skips the peek when the stay is too short for it', () => {
    showToast('Short', { stay: 1000 });
    const el = toastEls()[0] as HTMLElement;
    vi.advanceTimersByTime(999);
    expect(el.classList.contains('toast--peek')).toBe(false);
  });

  it('plays walk, turn, lean and push in order and removes the element at the end', () => {
    showToast('Bye', { stay: 1000 });
    const el = toastEls()[0] as HTMLElement;
    const phases = (): boolean[] => ['walk', 'turn', 'lean', 'push'].map((c) => el.classList.contains(`toast--${c}`));
    vi.advanceTimersByTime(999);
    expect(phases()).toEqual([false, false, false, false]);
    vi.advanceTimersByTime(1);
    expect(phases()).toEqual([true, false, false, false]);
    expect(el.querySelector<HTMLElement>('.toast-rig')?.style.getPropertyValue('--gx-out')).toMatch(/px$/);
    vi.advanceTimersByTime(AT_TURN);
    expect(phases()).toEqual([true, true, false, false]);
    vi.advanceTimersByTime(TURN_MS);
    expect(phases()).toEqual([true, true, true, false]);
    vi.advanceTimersByTime(LEAN_MS);
    expect(phases()).toEqual([true, true, true, true]);
    vi.advanceTimersByTime(PUSH_MS);
    expect(el.classList.contains('toast--collapsing')).toBe(true);
    expect(el.isConnected).toBe(true);
    vi.advanceTimersByTime(COLLAPSE_MS + 1);
    expect(el.isConnected).toBe(false);
    expect(toastEls().length).toBe(0);
  });

  it('keeps the walk and the push inside the planned time', () => {
    expect(WALK_MS).toBeGreaterThanOrEqual(900);
    expect(WALK_MS).toBeLessThanOrEqual(1200);
    expect(PUSH_MS).toBeGreaterThanOrEqual(600);
    expect(PUSH_MS).toBeLessThanOrEqual(800);
    expect(PEEK_FRACTION).toBeGreaterThanOrEqual(0.35);
    expect(PEEK_FRACTION).toBeLessThanOrEqual(0.45);
  });

  it('holds while hovered: no walk, a started peek finishes, then waits again after the pointer leaves', () => {
    const stay = 5000;
    showToast('Hover', { stay });
    const el = toastEls()[0] as HTMLElement;
    const has = (c: string): boolean => el.classList.contains(`toast--${c}`);
    const entered = Math.round(stay * PEEK_FRACTION) + 100;
    vi.advanceTimersByTime(entered);
    expect(has('peek')).toBe(true);
    el.dispatchEvent(new MouseEvent('mouseenter'));
    // The peek in progress finishes and ducks back.
    vi.advanceTimersByTime(PEEK_TOTAL);
    expect(has('peek')).toBe(false);
    vi.advanceTimersByTime(60000);
    expect(has('walk')).toBe(false);
    expect(el.isConnected).toBe(true);
    el.dispatchEvent(new MouseEvent('mouseleave'));
    const left = Math.max(stay - entered, MIN_AFTER_HOVER);
    vi.advanceTimersByTime(left - 1);
    expect(has('walk')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(has('walk')).toBe(true);
  });

  it('does not start a peek while the pointer is on the toast', () => {
    const stay = 5000;
    showToast('Held', { stay });
    const el = toastEls()[0] as HTMLElement;
    el.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(stay);
    expect(el.classList.contains('toast--peek')).toBe(false);
    expect(el.classList.contains('toast--walk')).toBe(false);
  });

  it('starts the walk at once on click and leaves nothing behind', () => {
    showToast('Click me', { stay: 60000 });
    const el = toastEls()[0] as HTMLElement;
    el.click();
    expect(el.classList.contains('toast--walk')).toBe(true);
    vi.advanceTimersByTime(AT_COLLAPSE + COLLAPSE_MS + 1);
    expect(el.isConnected).toBe(false);
  });

  it('lets a peek in progress finish before the walk of a click', () => {
    const stay = 5000;
    showToast('Click in peek', { stay });
    const el = toastEls()[0] as HTMLElement;
    vi.advanceTimersByTime(Math.round(stay * PEEK_FRACTION) + 100);
    expect(el.classList.contains('toast--peek')).toBe(true);
    el.click();
    expect(el.classList.contains('toast--walk')).toBe(false);
    vi.advanceTimersByTime(PEEK_TOTAL);
    expect(el.classList.contains('toast--walk')).toBe(true);
    expect(el.classList.contains('toast--peek')).toBe(false);
  });

  it('gives every stacked toast its own gopher and closes the stack up', () => {
    showToast('One', { stay: 1000 });
    showToast('Two', { stay: 9000 });
    const [one, two] = toastEls() as [HTMLElement, HTMLElement];
    expect(one.querySelector('.toast-gopher')).not.toBeNull();
    expect(two.querySelector('.toast-gopher')).not.toBeNull();
    expect(one.querySelector('.toast-gopher')).not.toBe(two.querySelector('.toast-gopher'));
    vi.advanceTimersByTime(1000 + AT_COLLAPSE + COLLAPSE_MS + 1);
    expect(one.isConnected).toBe(false);
    expect(two.isConnected).toBe(true);
    expect(two.classList.contains('toast--walk')).toBe(false);
  });

  it('marks an error toast', () => {
    showToast('Failed', { kind: 'error' });
    showToast('Fine');
    const [bad, ok] = toastEls();
    expect(bad?.classList.contains('toast--error')).toBe(true);
    expect(bad?.dataset['kind']).toBe('error');
    expect(ok?.classList.contains('toast--error')).toBe(false);
  });

  it('only fades with reduced motion and has no gopher', () => {
    stubReducedMotion(true);
    showToast('Calm', { stay: 500 });
    const el = toastEls()[0] as HTMLElement;
    expect(el.querySelector('.toast-gopher')).toBeNull();
    vi.advanceTimersByTime(500);
    expect(el.classList.contains('toast--fadeout')).toBe(true);
    expect(el.classList.contains('toast--walk')).toBe(false);
    vi.advanceTimersByTime(200);
    expect(el.isConnected).toBe(false);
  });

  it('exports the credit line', () => {
    expect(GOPHER_CREDIT).toContain('Renée French');
  });
});
