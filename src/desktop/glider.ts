/**
 * The lit shape behind the chosen item of a bar (the tab in front, the tool tab in front). It is the
 * bar's own ::before, placed by four custom properties this file sets, so the bar's children stay what
 * they were: the tabs and nothing else.
 *
 * Two ways of travelling, chosen in the style sheet by the bar's class:
 *  - liquid: the edge on the side of the journey leaves first, the other one follows and settles, so
 *    the shape stretches toward the new item, thins and lands (the tabs of the sessions);
 *  - glass: the whole shape slides and overshoots a little as it lands (the tool tabs).
 */

export interface GliderBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Where the shape goes for an item, in the bar's own coordinates (they scroll with the bar's content). */
export function gliderBox(bar: { clientWidth: number; clientHeight: number }, item: { offsetLeft: number; offsetTop: number; offsetWidth: number; offsetHeight: number }): GliderBox {
  return {
    left: item.offsetLeft,
    right: bar.clientWidth - (item.offsetLeft + item.offsetWidth),
    top: item.offsetTop,
    bottom: bar.clientHeight - (item.offsetTop + item.offsetHeight),
  };
}

/** Which way the shape travels from one box to the next. */
export function travel(from: GliderBox | undefined, to: GliderBox): 'right' | 'left' | 'none' {
  if (!from) return 'none';
  if (to.left > from.left) return 'right';
  if (to.left < from.left) return 'left';
  return 'none';
}

export class Glider {
  private last: GliderBox | undefined;
  private lastItem: HTMLElement | undefined;
  private queued = false;
  private readonly observer: MutationObserver | undefined;
  private readonly sizes: ResizeObserver | undefined;

  /**
   * @param bar  the bar that draws the shape (position: relative; class "has-glider" is added)
   * @param pick the item the shape stands behind now, if any
   */
  constructor(
    private readonly bar: HTMLElement,
    private readonly pick: () => HTMLElement | null | undefined,
  ) {
    bar.classList.add('has-glider');
    // The tabs change by themselves (a new one, another in front, a longer title): look again then.
    if (typeof MutationObserver === 'function') {
      this.observer = new MutationObserver(() => this.queue());
      this.observer.observe(bar, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'], characterData: true });
    }
    if (typeof ResizeObserver === 'function') {
      // The bar changed its size: the shape is put in place again, without a journey.
      this.sizes = new ResizeObserver(() => this.sync(false));
      this.sizes.observe(bar);
    }
    this.sync(false);
  }

  private queue(): void {
    if (this.queued) return;
    this.queued = true;
    const run = (): void => {
      this.queued = false;
      this.sync(true);
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 0);
  }

  /** Puts the shape behind the chosen item; `travel` false places it at once. */
  sync(travels = true): void {
    const bar = this.bar;
    const item = this.pick() ?? undefined;
    // A tab that is being dragged carries its own light; the shape waits until it is dropped.
    if (!item || item.classList.contains('dragging') || bar.hidden) {
      bar.classList.remove('glider-on');
      if (!item) {
        this.last = undefined;
        this.lastItem = undefined;
      }
      return;
    }
    const box = gliderBox(bar, item);
    const same = this.last && this.lastItem === item;
    const moved = !this.last || box.left !== this.last.left || box.right !== this.last.right || box.top !== this.last.top || box.bottom !== this.last.bottom;
    if (moved) {
      // The same item in a new place (the bar scrolled its tabs along, a title grew): no journey.
      const way = travels && !same ? travel(this.last, box) : 'none';
      bar.classList.toggle('glider-still', way === 'none');
      bar.classList.toggle('glider-right', way === 'right');
      bar.classList.toggle('glider-left', way === 'left');
      if (way !== 'none') {
        // The thinning on the way plays once per journey: taking the class off and on starts it again.
        bar.classList.remove('glider-travel');
        void bar.offsetWidth;
        bar.classList.add('glider-travel');
      }
      bar.style.setProperty('--g-l', `${box.left}px`);
      bar.style.setProperty('--g-r', `${box.right}px`);
      bar.style.setProperty('--g-t', `${box.top}px`);
      bar.style.setProperty('--g-b', `${box.bottom}px`);
    }
    // A connection's own colour lights its tab (Tab Setup); without one the theme's accent does.
    const own = item.classList.contains('coloured') ? item.style.getPropertyValue('--tab-color').trim() : '';
    if (own) bar.style.setProperty('--g-color', own);
    else bar.style.removeProperty('--g-color');
    bar.classList.add('glider-on');
    this.last = box;
    this.lastItem = item;
  }

  dispose(): void {
    this.observer?.disconnect();
    this.sizes?.disconnect();
  }
}
