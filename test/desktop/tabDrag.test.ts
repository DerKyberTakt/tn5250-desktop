import { describe, expect, it } from 'vitest';
import { DRAG_THRESHOLD, NECK_MAX, NECK_MIN, RISE_PULL, SNAP_PULL, afterSnap, blobCentre, blobRadius, clampShift, hasSnapped, liquidShape, neckPoints, neckWidth, pullDistance, detachOrigin, dragStarted, edgePoint, heading, nearBar, passIndex, reorder, windowAt, reorderWithin } from '../../src/desktop/tabDrag';

describe('tab drag helpers', () => {
  it('a press becomes a drag after the threshold', () => {
    expect(dragStarted({ x: 10, y: 10 }, { x: 12, y: 13 })).toBe(false);
    expect(dragStarted({ x: 10, y: 10 }, { x: 10 + DRAG_THRESHOLD, y: 10 })).toBe(true);
  });

  it('a tab at rest keeps its place whichever way the drag is heading', () => {
    // b sits between a and c.
    const others = [
      { left: 0, right: 100 },
      { left: 200, right: 300 },
    ];
    const b = { left: 100, right: 200 };
    expect(passIndex(others, b, 1)).toBe(1);
    expect(passIndex(others, b, -1)).toBe(1);
    expect(passIndex([], b, 1)).toBe(0);
  });

  it('passes a neighbour once its leading edge is a third into it, not when the pointer is past its middle', () => {
    const others = [
      { left: 0, right: 100 },
      { left: 200, right: 300 },
    ];
    // Travelling right: 29 px into c is not enough, 31 px is.
    expect(passIndex(others, { left: 129, right: 229 }, 1)).toBe(1);
    expect(passIndex(others, { left: 131, right: 231 }, 1)).toBe(2);
    // Travelling left: the same for a.
    expect(passIndex(others, { left: 71, right: 171 }, -1)).toBe(1);
    expect(passIndex(others, { left: 69, right: 169 }, -1)).toBe(0);
    // Far past both ends.
    expect(passIndex(others, { left: 400, right: 500 }, 1)).toBe(2);
    expect(passIndex(others, { left: -200, right: -100 }, -1)).toBe(0);
  });

  it('a wide neighbour needs a longer reach than a narrow one', () => {
    expect(passIndex([{ left: 100, right: 300 }], { left: 0, right: 150 }, 1)).toBe(0);
    expect(passIndex([{ left: 100, right: 300 }], { left: 0, right: 161 }, 1)).toBe(1);
    expect(passIndex([{ left: 100, right: 140 }], { left: 0, right: 113 }, 1)).toBe(1);
  });

  it('the heading turns only after some travel the other way', () => {
    let way = heading({ direction: 1, far: 100 }, 140);
    expect(way).toEqual({ direction: 1, far: 140 });
    way = heading(way, 136); // a small step back: still heading right
    expect(way).toEqual({ direction: 1, far: 140 });
    way = heading(way, 133);
    expect(way).toEqual({ direction: -1, far: 133 });
    way = heading(way, 120);
    expect(way).toEqual({ direction: -1, far: 120 });
    way = heading(way, 125);
    expect(way.direction).toBe(-1);
    way = heading(way, 127);
    expect(way).toEqual({ direction: 1, far: 127 });
  });

  it('reorders by moving one item to an index among the others', () => {
    expect(reorder(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(reorder(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(reorder(['a', 'b', 'c', 'd'], 1, 1)).toEqual(['a', 'b', 'c', 'd']);
    expect(reorder(['a', 'b'], 0, 9)).toEqual(['b', 'a']);
    expect(reorder(['a'], 5, 0)).toEqual(['a']);
  });

  it('finds the other window under a screen point', () => {
    const windows = [
      { name: 'main', x: 0, y: 0, width: 800, height: 600 },
      { name: 'win-2', x: 700, y: 100, width: 400, height: 300 },
    ];
    expect(windowAt(windows, 750, 150, 'main')?.name).toBe('win-2');
    expect(windowAt(windows, 750, 150, 'win-2')?.name).toBe('main');
    expect(windowAt(windows, 10, 10, 'main')).toBeUndefined();
    expect(windowAt(windows, 1100, 400, 'main')).toBeUndefined();
    expect(windowAt(windows, 1099, 399, 'main')?.name).toBe('win-2');
  });

  it('places a detached window so the pointer lands on its tab, never off screen', () => {
    expect(detachOrigin(500, 300)).toEqual({ x: 440, y: 236 });
    expect(detachOrigin(10, 10)).toEqual({ x: 0, y: 0 });
  });

  it('a dragged tab is shifted no further than the bar', () => {
    const tab = { left: 100, right: 200 };
    const bar = { left: 0, right: 500 };
    expect(clampShift(50, tab, bar)).toBe(50);
    expect(clampShift(-150, tab, bar)).toBe(-100);
    expect(clampShift(400, tab, bar)).toBe(300);
  });

  it('the edge point is the pointer clipped to the window', () => {
    expect(edgePoint({ x: -30, y: 50 }, 800, 600)).toEqual({ x: 0, y: 50 });
    expect(edgePoint({ x: 900, y: 700 }, 800, 600)).toEqual({ x: 799, y: 599 });
    expect(edgePoint({ x: 10, y: 20 }, 800, 600)).toEqual({ x: 10, y: 20 });
  });

  it('the tab bar keeps a dragged tab within reach above and below', () => {
    const bar = { top: 40, bottom: 70 };
    expect(nearBar(bar, 55)).toBe(true);
    expect(nearBar(bar, 5)).toBe(true);
    expect(nearBar(bar, 109)).toBe(true);
    expect(nearBar(bar, 111)).toBe(false);
  });
});

describe('reorderWithin', () => {
  it('moves an item among the members of its own group and leaves the rest where they are', () => {
    const tools = (t: string): boolean => t.startsWith('t');
    // sessions s1 s2 and tools t1 t2 t3 interleaved: moving t3 first among the tools keeps the sessions' places.
    expect(reorderWithin(['s1', 't1', 's2', 't2', 't3'], tools, 't3', 0)).toEqual(['s1', 't3', 's2', 't1', 't2']);
    expect(reorderWithin(['s1', 't1', 's2', 't2', 't3'], tools, 't1', 2)).toEqual(['s1', 't2', 's2', 't3', 't1']);
    expect(reorderWithin(['s1', 't1'], tools, 'zz', 0)).toEqual(['s1', 't1']);
  });
});

describe('liquid pull', () => {
  const bar = { left: 100, right: 500, top: 40, bottom: 70 };

  it('the pull is 0 while the tab clings to the bar and grows beyond its reach', () => {
    expect(pullDistance(bar, { x: 300, y: 55 })).toBe(0);
    expect(pullDistance(bar, { x: 300, y: 70 + 40 })).toBe(0);
    expect(pullDistance(bar, { x: 300, y: 70 + 40 + 25 })).toBe(25);
    expect(pullDistance(bar, { x: 300, y: 40 - 40 - 12 })).toBe(12);
    expect(pullDistance(bar, { x: 500 + 40 + 3, y: 70 + 40 + 4 })).toBe(5);
  });

  it('the neck gets thinner the further it is pulled and is gone at the snap', () => {
    expect(neckWidth(0)).toBe(NECK_MAX);
    let was = neckWidth(0);
    for (let pull = 5; pull < SNAP_PULL; pull += 5) {
      const w = neckWidth(pull);
      expect(w).toBeLessThan(was);
      expect(w).toBeGreaterThanOrEqual(NECK_MIN);
      was = w;
    }
    expect(neckWidth(SNAP_PULL - 0.01)).toBeCloseTo(NECK_MIN, 0);
    expect(neckWidth(SNAP_PULL)).toBe(0);
    expect(neckWidth(SNAP_PULL + 50)).toBe(0);
  });

  it('snaps at SNAP_PULL, within the first 30 to 90 px', () => {
    expect(SNAP_PULL).toBeGreaterThanOrEqual(30);
    expect(SNAP_PULL).toBeLessThanOrEqual(90);
    expect(hasSnapped(SNAP_PULL - 1)).toBe(false);
    expect(hasSnapped(SNAP_PULL)).toBe(true);
  });

  it('the blob rises out of the slot to the pointer and swells as the neck thins', () => {
    const slot = { x: 200, y: 55 };
    const pointer = { x: 260, y: 160 };
    expect(blobCentre(slot, pointer, 0)).toEqual(slot);
    expect(blobCentre(slot, pointer, RISE_PULL)).toEqual(pointer);
    const mid = blobCentre(slot, pointer, RISE_PULL / 2);
    expect(mid.y).toBeGreaterThan(slot.y);
    expect(mid.y).toBeLessThan(pointer.y);
    expect(blobRadius(SNAP_PULL)).toBeGreaterThan(blobRadius(0));
  });

  it('the shapes join the slot and the blob and relax to the slot when the pull is 0', () => {
    const slot = { left: 150, right: 250, top: 43, bottom: 67 };
    const far = liquidShape(slot, 0, { x: 230, y: 180 }, 50);
    expect(far.blob).toEqual({ x: 230, y: 180 });
    expect(far.neck).toBe(neckWidth(50));
    expect(far.from.y).toBeGreaterThan(55);
    expect(far.slot.top).toBeGreaterThan(slot.top);
    const rest = liquidShape(slot, 0, { x: 230, y: 110 }, 0);
    expect(rest.slot).toEqual(slot);
    expect(rest.from).toEqual({ x: 200, y: 55 });
    expect(rest.blob).toEqual(rest.from);
    // A slot still shifted sideways (where the tab was let go of) is drawn there.
    expect(liquidShape(slot, 30, { x: 230, y: 110 }, 0).slot.left).toBe(180);
  });

  it('the neck outline is a spindle: thinnest in the middle, flaring toward both ends, empty when there is no neck', () => {
    const pts = neckPoints({ x: 100, y: 50 }, { x: 100, y: 150 }, 6, 0.5);
    expect(pts).toHaveLength(6);
    // Vertical axis: the middle points are 3 px off the axis, the end ones further.
    expect(Math.abs((pts[1]?.x ?? 0) - 100)).toBeCloseTo(3);
    expect(Math.abs((pts[0]?.x ?? 0) - 100)).toBeGreaterThan(3);
    expect(pts[1]?.y).toBe(100);
    expect(neckPoints({ x: 0, y: 0 }, { x: 0, y: 50 }, 0, 0.5)).toEqual([]);
    expect(neckPoints({ x: 5, y: 5 }, { x: 5, y: 5 }, 6, 0.5)).toEqual([]);
  });

  it('the burst after the snap retracts, wobbles once and fades out', () => {
    expect(afterSnap(0)).toEqual({ retract: 0, wobble: 1, fade: 1 });
    const end = afterSnap(300);
    expect(end.retract).toBe(1);
    expect(end.fade).toBe(0);
    expect(Math.abs(end.wobble - 1)).toBeLessThan(0.05);
    expect(afterSnap(60).wobble).toBeGreaterThan(1);
  });
});
