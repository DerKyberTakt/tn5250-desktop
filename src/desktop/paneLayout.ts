/**
 * The panes of a window: the tabbed area (it shows the tab in front) and up to three tabs that
 * stand in a pane of their own beside, above or below it, so four panes at most (two columns of
 * two). Pure: the shell builds the elements from it, and asks it where a dragged tab would land.
 */

/** What stands in a cell: the tabbed area, or one tab taken out of the tabs. */
export type Cell<T> = 'main' | T;

/** Columns from left to right, each one or two cells from top to bottom. */
export type Layout<T> = Array<Array<Cell<T>>>;

export type Side = 'left' | 'right' | 'up' | 'down';

export const MAX_COLUMNS = 2;
export const MAX_ROWS = 2;

/** Part of a pane's width or height, at its edge, that means "beside it" and not "into it". */
export const EDGE_BAND = 0.28;

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Place {
  column: number;
  row: number;
}

export function single<T>(): Layout<T> {
  return [['main']];
}

/** The tabs that stand in a pane of their own, by column and row. */
export function pinned<T>(layout: Layout<T>): T[] {
  const out: T[] = [];
  for (const column of layout) for (const cell of column) if (cell !== 'main') out.push(cell);
  return out;
}

export function isPinned<T>(layout: Layout<T>, item: T): boolean {
  return layout.some((column) => column.includes(item));
}

export function placeOf<T>(layout: Layout<T>, cell: Cell<T>): Place | undefined {
  for (let c = 0; c < layout.length; c++) {
    const r = (layout[c] ?? []).indexOf(cell);
    if (r >= 0) return { column: c, row: r };
  }
  return undefined;
}

/** The layout without a tab: its pane closes, a column left empty goes. The tabbed area always stays. */
export function unpin<T>(layout: Layout<T>, item: T): Layout<T> {
  const out = layout.map((column) => column.filter((cell) => cell === 'main' || cell !== item)).filter((column) => column.length > 0);
  return out.length ? out : single();
}

/**
 * Whether a tab can get a pane on that side of a cell. Left and right make a new column at that
 * edge of the window (so only while there is one column); up and down share the cell's column
 * (so only while that column holds one cell).
 */
export function canPin<T>(layout: Layout<T>, item: T, anchor: Cell<T>, side: Side): boolean {
  if (anchor === item) return false;
  const rest = unpin(layout, item);
  if (side === 'left' || side === 'right') return rest.length < MAX_COLUMNS;
  const at = placeOf(rest, anchor);
  return !!at && (rest[at.column] ?? []).length < MAX_ROWS;
}

/** The layout with the tab in a pane on that side of the cell (see canPin); unchanged when it cannot be. */
export function pin<T>(layout: Layout<T>, item: T, anchor: Cell<T>, side: Side): Layout<T> {
  if (!canPin(layout, item, anchor, side)) return layout;
  const rest = unpin(layout, item);
  if (side === 'left') return [[item], ...rest];
  if (side === 'right') return [...rest, [item]];
  const at = placeOf(rest, anchor) as Place;
  return rest.map((column, c) => (c !== at.column ? column : side === 'up' ? [item, ...column] : [...column, item]));
}

/** The tab takes the pane of another one, which goes back among the tabs. */
export function swapIn<T>(layout: Layout<T>, item: T, into: T): Layout<T> {
  if (item === into || !isPinned(layout, into)) return layout;
  const rest = unpin(layout, item);
  return rest.map((column) => column.map((cell) => (cell === into ? item : cell)));
}

/**
 * Where a tab gets a pane when only "split" is asked for: a column on the right; with two columns,
 * under the single cell of the column beside the tabbed area, else under the tabbed area; with all
 * four panes taken, in place of the last one.
 */
export function pinAnywhere<T>(layout: Layout<T>, item: T): Layout<T> {
  const rest = unpin(layout, item);
  if (canPin(rest, item, 'main', 'right')) return pin(rest, item, 'main', 'right');
  const main = placeOf(rest, 'main');
  for (let c = 0; c < rest.length; c++) {
    const column = rest[c] ?? [];
    const first = column[0];
    if (c !== main?.column && column.length < MAX_ROWS && first !== undefined) return pin(rest, item, first, 'down');
  }
  if (canPin(rest, item, 'main', 'down')) return pin(rest, item, 'main', 'down');
  const last = pinned(rest).pop();
  return last === undefined ? rest : swapIn(rest, item, last);
}

/** A ready-made arrangement: how many panes beside the tabbed area and where. */
export type Preset = 'one' | 'two-columns' | 'two-rows' | 'main-and-stack' | 'stack-and-main' | 'grid';

export const PRESET_PANES: Record<Preset, number> = { one: 0, 'two-columns': 1, 'two-rows': 1, 'main-and-stack': 2, 'stack-and-main': 2, grid: 3 };

/** The layout of a preset, filled with the given tabs (fewer tabs than panes: the panes that have one). */
export function preset<T>(name: Preset, items: T[]): Layout<T> {
  const [a, b, c] = items;
  let layout: Layout<T> = single();
  if (name === 'one' || a === undefined) return layout;
  if (name === 'two-rows') return pin(layout, a, 'main', 'down');
  if (name === 'stack-and-main') {
    layout = pin(layout, a, 'main', 'left');
    return b === undefined ? layout : pin(layout, b, a, 'down');
  }
  layout = pin(layout, a, 'main', 'right');
  if (name === 'two-columns' || b === undefined) return layout;
  if (name === 'main-and-stack') return pin(layout, b, a, 'down');
  // grid: the tabbed area top left, then top right, bottom left, bottom right.
  layout = pin(layout, b, 'main', 'down');
  return c === undefined ? layout : pin(layout, c, a, 'down');
}

export type Zone<T> =
  | { kind: 'split'; side: Side; anchor: Cell<T>; rect: Rect }
  | { kind: 'into'; anchor: T; rect: Rect }
  | { kind: 'back'; rect: Rect };

const inside = (r: Rect, x: number, y: number): boolean => x >= r.left && x < r.left + r.width && y >= r.top && y < r.top + r.height;

function half(r: Rect, side: Side): Rect {
  if (side === 'left') return { left: r.left, top: r.top, width: r.width / 2, height: r.height };
  if (side === 'right') return { left: r.left + r.width / 2, top: r.top, width: r.width / 2, height: r.height };
  if (side === 'up') return { left: r.left, top: r.top, width: r.width, height: r.height / 2 };
  return { left: r.left, top: r.top + r.height / 2, width: r.width, height: r.height / 2 };
}

/**
 * Where a dragged tab would land at a point. `area` is the whole work area, `rects` the cells as
 * they are drawn now. Near the left or right edge of the area: a new column there (while there is
 * one). Near the top or bottom of a cell: above or below it (while its column has one cell). In
 * the middle of another tab's pane: in its place. In the middle of the tabbed area: a tab that has
 * a pane goes back among the tabs; any other tab has nowhere to go there.
 */
export function zoneAt<T>(layout: Layout<T>, rects: Array<{ cell: Cell<T>; rect: Rect }>, area: Rect, item: T, x: number, y: number): Zone<T> | undefined {
  if (!inside(area, x, y)) return undefined;
  const rest = unpin(layout, item);
  if (rest.length < MAX_COLUMNS) {
    if (x < area.left + area.width * EDGE_BAND && canPin(layout, item, 'main', 'left')) return { kind: 'split', side: 'left', anchor: 'main', rect: half(area, 'left') };
    if (x >= area.left + area.width * (1 - EDGE_BAND) && canPin(layout, item, 'main', 'right')) return { kind: 'split', side: 'right', anchor: 'main', rect: half(area, 'right') };
  }
  const under = rects.find((c) => inside(c.rect, x, y));
  if (!under) return undefined;
  const { cell, rect } = under;
  if (cell !== item) {
    if (y < rect.top + rect.height * EDGE_BAND && canPin(layout, item, cell, 'up')) return { kind: 'split', side: 'up', anchor: cell, rect: half(rect, 'up') };
    if (y >= rect.top + rect.height * (1 - EDGE_BAND) && canPin(layout, item, cell, 'down')) return { kind: 'split', side: 'down', anchor: cell, rect: half(rect, 'down') };
  }
  if (cell === 'main') return isPinned(layout, item) ? { kind: 'back', rect } : undefined;
  if (cell === item) return undefined;
  return { kind: 'into', anchor: cell, rect };
}
