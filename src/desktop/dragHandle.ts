/**
 * A drag that starts on a handle (the divider between two panes) and follows the pointer.
 *
 * The handle captures the pointer, so the moves and the release reach it wherever the pointer is: over
 * a session (an iframe, a document of its own that keeps its mouse events to itself) or outside the
 * window. Listening on the document lost the release over a session, and the divider then followed
 * every later move of a pointer whose button was up.
 */

/** What a drag does while it runs. */
export interface HandleDrag {
  /** The pointer moved; dx and dy count from where the drag started. */
  move(dx: number, dy: number): void;
  /** The drag is over: the button came up, or the pointer was taken away. */
  end?(): void;
}

/** On the root element while a handle is dragged: sessions let the pointer through, nothing is selected. */
export const DRAGGING_CLASS = 'dragging-handle';

/**
 * Makes `handle` start a drag on a press of the main button. `start` reads what it needs (the size at
 * the start) and answers what a move does; no answer, no drag.
 */
export function dragHandle(handle: HTMLElement, start: (ev: PointerEvent) => HandleDrag | undefined): void {
  handle.addEventListener('pointerdown', (down) => {
    if (down.button !== 0) return;
    const drag = start(down);
    if (!drag) return;
    down.preventDefault();
    const root = handle.ownerDocument.documentElement;
    const view = handle.ownerDocument.defaultView;
    let over = false;
    const finish = (): void => {
      if (over) return;
      over = true;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', finish);
      handle.removeEventListener('pointercancel', finish);
      handle.removeEventListener('lostpointercapture', finish);
      view?.removeEventListener('blur', finish);
      root.classList.remove(DRAGGING_CLASS);
      handle.classList.remove('dragging');
      try {
        handle.releasePointerCapture(down.pointerId);
      } catch {
        // not captured, or gone already
      }
      drag.end?.();
    };
    const move = (ev: PointerEvent): void => {
      // The button came up where no release was seen: the drag is over, this move is not part of it.
      if ((ev.buttons & 1) === 0) {
        finish();
        return;
      }
      drag.move(ev.clientX - down.clientX, ev.clientY - down.clientY);
    };
    try {
      handle.setPointerCapture(down.pointerId);
    } catch {
      // capture is best effort; the class below keeps sessions out of the way as well
    }
    root.classList.add(DRAGGING_CLASS);
    handle.classList.add('dragging');
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    handle.addEventListener('lostpointercapture', finish);
    view?.addEventListener('blur', finish);
  });
}
