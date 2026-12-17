import { describe, expect, it } from 'vitest';
import { canPin, isPinned, pin, pinAnywhere, pinned, placeOf, preset, single, swapIn, unpin, zoneAt, type Layout, type Rect } from '../../src/desktop/paneLayout';

type L = Layout<string>;

describe('pane layout: the model', () => {
  it('starts as the tabbed area alone', () => {
    expect(single<string>()).toEqual([['main']]);
    expect(pinned(single<string>())).toEqual([]);
  });

  it('gives a tab a column on the left or on the right', () => {
    expect(pin(single<string>(), 'a', 'main', 'right')).toEqual([['main'], ['a']]);
    expect(pin(single<string>(), 'a', 'main', 'left')).toEqual([['a'], ['main']]);
  });

  it('gives a tab the place above or below a cell of its column', () => {
    expect(pin(single<string>(), 'a', 'main', 'down')).toEqual([['main', 'a']]);
    expect(pin(single<string>(), 'a', 'main', 'up')).toEqual([['a', 'main']]);
    // The owner's case: the session on the left, two tools one above the other on the right.
    const two = pin(single<string>(), 'ifs', 'main', 'right');
    expect(pin(two, 'sql', 'ifs', 'down')).toEqual([['main'], ['ifs', 'sql']]);
  });

  it('holds four panes and no more', () => {
    let l: L = single();
    l = pin(l, 'a', 'main', 'right');
    l = pin(l, 'b', 'main', 'down');
    l = pin(l, 'c', 'a', 'down');
    expect(l).toEqual([['main', 'b'], ['a', 'c']]);
    expect(canPin(l, 'd', 'main', 'left')).toBe(false);
    expect(canPin(l, 'd', 'a', 'up')).toBe(false);
    expect(pin(l, 'd', 'main', 'right')).toBe(l);
    expect(pinned(l)).toEqual(['b', 'a', 'c']);
  });

  it('moves a tab that has a pane already instead of doubling it', () => {
    const l: L = [['main'], ['a']];
    expect(pin(l, 'a', 'main', 'left')).toEqual([['a'], ['main']]);
    expect(pin(l, 'a', 'main', 'down')).toEqual([['main', 'a']]);
    expect(canPin(l, 'a', 'a', 'down')).toBe(false);
  });

  it('closes a pane, and the column it leaves empty', () => {
    expect(unpin([['main'], ['a', 'b']], 'a')).toEqual([['main'], ['b']]);
    expect(unpin([['main'], ['a']], 'a')).toEqual([['main']]);
    expect(unpin([['a', 'main']], 'a')).toEqual([['main']]);
    expect(unpin([['main']], 'x')).toEqual([['main']]);
  });

  it('puts a tab in the place of another one', () => {
    expect(swapIn([['main'], ['a', 'b']], 'c', 'b')).toEqual([['main'], ['a', 'c']]);
    // A tab that has a pane takes the other's: its own closes.
    expect(swapIn([['main', 'c'], ['a', 'b']], 'c', 'a')).toEqual([['main'], ['c', 'b']]);
    const l: L = [['main'], ['a']];
    expect(swapIn(l, 'c', 'x')).toBe(l);
  });

  it('knows where a cell is and what has a pane', () => {
    const l: L = [['main', 'b'], ['a']];
    expect(placeOf(l, 'main')).toEqual({ column: 0, row: 0 });
    expect(placeOf(l, 'b')).toEqual({ column: 0, row: 1 });
    expect(placeOf(l, 'a')).toEqual({ column: 1, row: 0 });
    expect(placeOf(l, 'z')).toBeUndefined();
    expect(isPinned(l, 'a')).toBe(true);
    expect(isPinned(l, 'z')).toBe(false);
  });

  it('finds a place by itself: right, then under the pane beside, then under the tabs, then in place of the last', () => {
    let l: L = single();
    l = pinAnywhere(l, 'a');
    expect(l).toEqual([['main'], ['a']]);
    l = pinAnywhere(l, 'b');
    expect(l).toEqual([['main'], ['a', 'b']]);
    l = pinAnywhere(l, 'c');
    expect(l).toEqual([['main', 'c'], ['a', 'b']]);
    l = pinAnywhere(l, 'd');
    expect(l).toEqual([['main', 'c'], ['a', 'd']]);
  });

  it('builds the ready-made arrangements', () => {
    expect(preset('one', ['a', 'b'])).toEqual([['main']]);
    expect(preset('two-columns', ['a', 'b'])).toEqual([['main'], ['a']]);
    expect(preset('two-rows', ['a'])).toEqual([['main', 'a']]);
    expect(preset('main-and-stack', ['a', 'b'])).toEqual([['main'], ['a', 'b']]);
    expect(preset('stack-and-main', ['a', 'b'])).toEqual([['a', 'b'], ['main']]);
    expect(preset('grid', ['a', 'b', 'c'])).toEqual([['main', 'b'], ['a', 'c']]);
    // Fewer tabs than panes: the panes that have one.
    expect(preset('grid', ['a'])).toEqual([['main'], ['a']]);
    expect(preset('main-and-stack', [])).toEqual([['main']]);
  });
});

describe('pane layout: where a dragged tab lands', () => {
  const area: Rect = { left: 0, top: 100, width: 1000, height: 600 };

  it('one pane: the edges make a column, top and bottom a row, the middle nothing', () => {
    const l: L = single();
    const rects = [{ cell: 'main' as const, rect: area }];
    expect(zoneAt(l, rects, area, 'a', 50, 400)).toEqual({ kind: 'split', side: 'left', anchor: 'main', rect: { left: 0, top: 100, width: 500, height: 600 } });
    expect(zoneAt(l, rects, area, 'a', 950, 400)).toEqual({ kind: 'split', side: 'right', anchor: 'main', rect: { left: 500, top: 100, width: 500, height: 600 } });
    expect(zoneAt(l, rects, area, 'a', 500, 120)).toEqual({ kind: 'split', side: 'up', anchor: 'main', rect: { left: 0, top: 100, width: 1000, height: 300 } });
    expect(zoneAt(l, rects, area, 'a', 500, 690)).toEqual({ kind: 'split', side: 'down', anchor: 'main', rect: { left: 0, top: 400, width: 1000, height: 300 } });
    expect(zoneAt(l, rects, area, 'a', 500, 400)).toBeUndefined();
    expect(zoneAt(l, rects, area, 'a', 500, 50)).toBeUndefined(); // above the area
  });

  it('two columns: no third one; a pane takes a tab in its middle, above or below at its edges', () => {
    const l: L = [['main'], ['a']];
    const main: Rect = { left: 0, top: 100, width: 500, height: 600 };
    const pane: Rect = { left: 500, top: 100, width: 500, height: 600 };
    const rects = [
      { cell: 'main' as const, rect: main },
      { cell: 'a', rect: pane },
    ];
    expect(zoneAt(l, rects, area, 'b', 980, 400)).toEqual({ kind: 'into', anchor: 'a', rect: pane });
    expect(zoneAt(l, rects, area, 'b', 750, 650)).toEqual({ kind: 'split', side: 'down', anchor: 'a', rect: { left: 500, top: 400, width: 500, height: 300 } });
    expect(zoneAt(l, rects, area, 'b', 250, 120)).toEqual({ kind: 'split', side: 'up', anchor: 'main', rect: { left: 0, top: 100, width: 500, height: 300 } });
    expect(zoneAt(l, rects, area, 'b', 250, 400)).toBeUndefined();
  });

  it('a tab that has a pane: back among the tabs in the middle of the tabbed area, or over to the other side', () => {
    const l: L = [['main'], ['a']];
    const main: Rect = { left: 0, top: 100, width: 500, height: 600 };
    const pane: Rect = { left: 500, top: 100, width: 500, height: 600 };
    const rects = [
      { cell: 'main' as const, rect: main },
      { cell: 'a', rect: pane },
    ];
    expect(zoneAt(l, rects, area, 'a', 400, 400)).toEqual({ kind: 'back', rect: main });
    expect(zoneAt(l, rects, area, 'a', 40, 400)).toEqual({ kind: 'split', side: 'left', anchor: 'main', rect: { left: 0, top: 100, width: 500, height: 600 } });
    // Over the middle of its own pane, away from the area's edge: nothing changes.
    expect(zoneAt(l, rects, area, 'a', 600, 400)).toBeUndefined();
  });

  it('a full column has no room above or below', () => {
    const l: L = [['main'], ['a', 'b']];
    const rects = [
      { cell: 'main' as const, rect: { left: 0, top: 100, width: 500, height: 600 } },
      { cell: 'a', rect: { left: 500, top: 100, width: 500, height: 300 } },
      { cell: 'b', rect: { left: 500, top: 400, width: 500, height: 300 } },
    ];
    expect(zoneAt(l, rects, area, 'c', 750, 110)).toEqual({ kind: 'into', anchor: 'a', rect: { left: 500, top: 100, width: 500, height: 300 } });
    expect(zoneAt(l, rects, area, 'c', 250, 680)).toEqual({ kind: 'split', side: 'down', anchor: 'main', rect: { left: 0, top: 400, width: 500, height: 300 } });
  });
});
