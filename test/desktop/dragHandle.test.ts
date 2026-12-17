// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { DRAGGING_CLASS, dragHandle } from '../../src/desktop/dragHandle';

function pointer(type: string, x: number, y: number, buttons: number, button = 0): MouseEvent {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, buttons, button });
  Object.defineProperty(ev, 'pointerId', { value: 1 });
  return ev;
}

describe('dragHandle', () => {
  let handle: HTMLElement;
  let moves: Array<[number, number]>;
  let ended: number;

  beforeEach(() => {
    // A drag an earlier test left running ends here, before the counters start again.
    window.dispatchEvent(new Event('blur'));
    document.body.innerHTML = '';
    document.documentElement.className = '';
    handle = document.createElement('div');
    document.body.append(handle);
    moves = [];
    ended = 0;
    dragHandle(handle, () => ({ move: (dx, dy) => moves.push([dx, dy]), end: () => ended++ }));
  });

  it('follows the pointer from where the press was, while the button is down', () => {
    handle.dispatchEvent(pointer('pointerdown', 500, 300, 1));
    handle.dispatchEvent(pointer('pointermove', 460, 310, 1));
    handle.dispatchEvent(pointer('pointermove', 300, 290, 1));
    expect(moves).toEqual([[-40, 10], [-200, -10]]);
    expect(document.documentElement.classList.contains(DRAGGING_CLASS)).toBe(true);
    expect(handle.classList.contains('dragging')).toBe(true);
  });

  it('ends on the release, and later moves do nothing', () => {
    handle.dispatchEvent(pointer('pointerdown', 500, 300, 1));
    handle.dispatchEvent(pointer('pointermove', 480, 300, 1));
    handle.dispatchEvent(pointer('pointerup', 480, 300, 0));
    handle.dispatchEvent(pointer('pointermove', 200, 300, 1));
    expect(moves).toEqual([[-20, 0]]);
    expect(ended).toBe(1);
    expect(document.documentElement.classList.contains(DRAGGING_CLASS)).toBe(false);
    expect(handle.classList.contains('dragging')).toBe(false);
  });

  it('a move with the button up ends the drag: the release was lost over a session', () => {
    handle.dispatchEvent(pointer('pointerdown', 500, 300, 1));
    handle.dispatchEvent(pointer('pointermove', 480, 300, 1));
    // No pointerup was seen. The pointer comes back with no button held.
    handle.dispatchEvent(pointer('pointermove', 200, 300, 0));
    handle.dispatchEvent(pointer('pointermove', 100, 300, 0));
    expect(moves).toEqual([[-20, 0]]);
    expect(ended).toBe(1);
    expect(document.documentElement.classList.contains(DRAGGING_CLASS)).toBe(false);
  });

  it('ends when the capture is lost or the press is cancelled', () => {
    handle.dispatchEvent(pointer('pointerdown', 500, 300, 1));
    handle.dispatchEvent(pointer('lostpointercapture', 0, 0, 0));
    handle.dispatchEvent(pointer('pointermove', 200, 300, 1));
    expect(moves).toEqual([]);
    expect(ended).toBe(1);

    handle.dispatchEvent(pointer('pointerdown', 500, 300, 1));
    handle.dispatchEvent(pointer('pointercancel', 0, 0, 0));
    handle.dispatchEvent(pointer('pointermove', 200, 300, 1));
    expect(moves).toEqual([]);
    expect(ended).toBe(2);
  });

  it('ends when the window loses the focus in the middle of a drag', () => {
    handle.dispatchEvent(pointer('pointerdown', 500, 300, 1));
    window.dispatchEvent(new Event('blur'));
    handle.dispatchEvent(pointer('pointermove', 200, 300, 1));
    expect(moves).toEqual([]);
    expect(ended).toBe(1);
  });

  it('takes the main button only', () => {
    handle.dispatchEvent(pointer('pointerdown', 500, 300, 2, 2));
    handle.dispatchEvent(pointer('pointermove', 200, 300, 2));
    expect(moves).toEqual([]);
    expect(document.documentElement.classList.contains(DRAGGING_CLASS)).toBe(false);
  });

  it('starts nothing when the start answers nothing', () => {
    const other = document.createElement('div');
    document.body.append(other);
    dragHandle(other, () => undefined);
    const down = pointer('pointerdown', 10, 10, 1);
    other.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(false);
    expect(document.documentElement.classList.contains(DRAGGING_CLASS)).toBe(false);
  });
});
