/**
 * A rocker switch: a plate with two halves that tips toward the half that is pressed, and that half
 * lights up. Light or dark in the top row, connected or not in the tool row.
 *
 * The pictures on the halves are dot patterns, as on a small matrix display.
 */

export interface RockerSide {
  /** Rows of the dot picture: '#' is a dot, anything else a gap. */
  dots: string[];
  /** What this half stands for, for the tooltip. */
  label: string;
}

export interface RockerOptions {
  /** The name a screen reader says, e.g. "Dark mode". */
  name: string;
  /** Added to the button's classes, e.g. "rocker-theme". */
  className?: string;
  off: RockerSide;
  on: RockerSide;
  /** The switch was pressed; `next` is the state it asks for. The owner sets the state. */
  onToggle(next: boolean): void;
}

export interface Rocker {
  readonly element: HTMLButtonElement;
  /** Shows a state; `title` replaces the tooltip. */
  set(on: boolean, title?: string): void;
  readonly on: boolean;
}

const SVG = 'http://www.w3.org/2000/svg';

/** The dot picture as an SVG element, one circle per '#'. */
export function dotPicture(doc: Document, rows: string[]): SVGSVGElement {
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('aria-hidden', 'true');
  rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch !== '#') return;
      const c = doc.createElementNS(SVG, 'circle');
      c.setAttribute('cx', String(x + 0.5));
      c.setAttribute('cy', String(y + 0.5));
      c.setAttribute('r', '0.36');
      svg.append(c);
    });
  });
  return svg;
}

export const SUN_DOTS = ['....#....', '.#.....#.', '...###...', '..#####..', '#.#####.#', '..#####..', '...###...', '.#.....#.', '....#....'];
export const MOON_DOTS = ['...###...', '..###....', '.###.....', '.###.....', '.###.....', '.###.....', '.####...#', '..######.', '...####..'];
/** O and I, as on a power switch. */
export const OFF_DOTS = ['..###..', '.#...#.', '#.....#', '#.....#', '#.....#', '.#...#.', '..###..'];
export const ON_DOTS = ['...#...', '...#...', '...#...', '...#...', '...#...', '...#...', '...#...'];

export function makeRocker(doc: Document, o: RockerOptions): Rocker {
  const b = doc.createElement('button');
  b.type = 'button';
  b.className = `rocker${o.className ? ' ' + o.className : ''}`;
  b.setAttribute('role', 'switch');
  b.setAttribute('aria-label', o.name);
  const plate = doc.createElement('span');
  plate.className = 'rocker-plate';
  for (const [side, cls] of [
    [o.off, 'off'],
    [o.on, 'on'],
  ] as const) {
    const half = doc.createElement('span');
    half.className = `rocker-half ${cls}`;
    half.append(dotPicture(doc, side.dots));
    plate.append(half);
  }
  b.append(plate);
  let state = false;
  const show = (on: boolean, title?: string): void => {
    state = on;
    b.setAttribute('aria-checked', String(on));
    b.title = title ?? `${o.name}: ${on ? o.on.label : o.off.label}`;
  };
  show(false);
  // The keyboard focus stays where it was (a session): a press on the switch must not take it.
  b.addEventListener('mousedown', (ev) => ev.preventDefault());
  b.addEventListener('click', () => o.onToggle(!state));
  return {
    element: b,
    set: show,
    get on() {
      return state;
    },
  };
}
