// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GOPHER_CREDIT, showToast } from '../../src/desktop/toast';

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
    expect(toastEls()[0]?.classList.contains('toast--peek')).toBe(false);
    vi.advanceTimersByTime(200);
    expect(toastEls()[0]?.classList.contains('toast--peek')).toBe(true);
  });

  it('plays the phases in order and removes the element at the end', () => {
    showToast('Bye', { stay: 1000 });
    const el = toastEls()[0] as HTMLElement;
    const has = (c: string): boolean => el.classList.contains(`toast--${c}`);
    expect(el.querySelector('.toast-gopher')).not.toBeNull();
    expect(el.querySelectorAll('.toast-arm').length).toBe(2);

    vi.advanceTimersByTime(999);
    expect(has('peek')).toBe(false);
    vi.advanceTimersByTime(1);
    expect([has('peek'), has('blink'), has('reach'), has('pull')]).toEqual([true, false, false, false]);
    vi.advanceTimersByTime(400);
    expect([has('peek'), has('blink'), has('reach'), has('pull')]).toEqual([true, true, false, false]);
    vi.advanceTimersByTime(450);
    expect([has('peek'), has('blink'), has('reach'), has('pull')]).toEqual([true, true, true, false]);
    expect(el.querySelector<HTMLElement>('.toast-rig')?.style.getPropertyValue('--arm-len')).toMatch(/px$/);
    vi.advanceTimersByTime(400);
    expect([has('peek'), has('blink'), has('reach'), has('pull')]).toEqual([true, true, true, true]);
    vi.advanceTimersByTime(450);
    expect(has('collapsing')).toBe(true);
    expect(el.isConnected).toBe(true);
    vi.advanceTimersByTime(300);
    expect(el.isConnected).toBe(false);
    expect(toastEls().length).toBe(0);
  });

  it('pauses while hovered and sends a peeking gopher back into hiding', () => {
    showToast('Hover', { stay: 1000 });
    const el = toastEls()[0] as HTMLElement;
    vi.advanceTimersByTime(500);
    el.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(5000);
    expect(el.classList.contains('toast--peek')).toBe(false);
    el.dispatchEvent(new MouseEvent('mouseleave'));
    vi.advanceTimersByTime(1199);
    expect(el.classList.contains('toast--peek')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(el.classList.contains('toast--peek')).toBe(true);
    // Hovering during the peek puts the gopher back.
    el.dispatchEvent(new MouseEvent('mouseenter'));
    expect(el.classList.contains('toast--peek')).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(el.isConnected).toBe(true);
  });

  it('lets the gopher fetch the toast at once on click', () => {
    showToast('Click me', { stay: 60000 });
    const el = toastEls()[0] as HTMLElement;
    el.click();
    expect(el.classList.contains('toast--peek')).toBe(true);
    vi.advanceTimersByTime(2200);
    expect(el.isConnected).toBe(false);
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
    expect(el.querySelector('.toast-arm')).toBeNull();
    vi.advanceTimersByTime(500);
    expect(el.classList.contains('toast--fadeout')).toBe(true);
    expect(el.classList.contains('toast--peek')).toBe(false);
    vi.advanceTimersByTime(200);
    expect(el.isConnected).toBe(false);
  });

  it('exports the credit line', () => {
    expect(GOPHER_CREDIT).toContain('Renée French');
  });
});
