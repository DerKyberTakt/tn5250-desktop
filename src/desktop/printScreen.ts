/**
 * Print Screen: the text of the 5250 screen on paper. The page that is printed is the shell's
 * `#print-area` (everything else is hidden by the print style sheet); this module says what
 * stands in it and how the paper is set up (File > Print Screen Setup).
 */

export interface PrintSetup {
  /** Size of the letters in points. A screen that would not fit the paper's width is printed smaller. */
  fontSize: number;
  /** Margin on every side of the paper, in millimetres. */
  margin: number;
  /** Paper on its side. A screen wider than 80 columns is printed that way whatever this says. */
  landscape: boolean;
  /** A first line with the session's name, the date and the time. */
  header: boolean;
}

export const PRINT_DEFAULTS: PrintSetup = { fontSize: 10, margin: 12, landscape: false, header: true };

const clamp = (value: unknown, low: number, high: number, otherwise: number): number => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value.replace(',', '.')) : NaN;
  return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : otherwise;
};

/** A setup as it was saved or typed, made whole and kept within what a printer can do. */
export function normalisePrintSetup(value: unknown): PrintSetup {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return {
    fontSize: clamp(v.fontSize, 5, 24, PRINT_DEFAULTS.fontSize),
    margin: clamp(v.margin, 0, 50, PRINT_DEFAULTS.margin),
    landscape: typeof v.landscape === 'boolean' ? v.landscape : PRINT_DEFAULTS.landscape,
    header: typeof v.header === 'boolean' ? v.header : PRINT_DEFAULTS.header,
  };
}

/** The narrower of A4 and Letter in each direction, in points: a screen that fits it fits both. */
const PAPER_WIDTH = { upright: 595, onItsSide: 792 };
/** A letter of the fonts the screen is printed in is about this wide, in parts of its size. */
const LETTER_WIDTH = 0.61;

/** How the screen goes on the paper: which way up, and the size of the letters that makes `cols` columns fit. */
export function printLayout(setup: PrintSetup, cols: number): { landscape: boolean; fontSize: number } {
  const landscape = setup.landscape || cols > 80;
  const usable = (landscape ? PAPER_WIDTH.onItsSide : PAPER_WIDTH.upright) - 2 * ((setup.margin * 72) / 25.4);
  const fits = Math.floor((usable / (Math.max(cols, 1) * LETTER_WIDTH)) * 10) / 10;
  return { landscape, fontSize: Math.max(4, Math.min(setup.fontSize, fits)) };
}

/** The style rules of one print: the paper and the letters. */
export function printCss(setup: PrintSetup, cols: number): string {
  const layout = printLayout(setup, cols);
  return `@page { size: ${layout.landscape ? 'landscape' : 'portrait'}; margin: ${setup.margin}mm; }\n@media print { #print-area { font-size: ${layout.fontSize}pt; } }`;
}

const two = (n: number): string => String(n).padStart(2, '0');

/** "A - PUB400    2026-12-16 02:14": what was printed, and when (local time). */
export function printHeader(title: string, when: Date): string {
  const date = `${when.getFullYear()}-${two(when.getMonth() + 1)}-${two(when.getDate())} ${two(when.getHours())}:${two(when.getMinutes())}`;
  return `${title}    ${date}`;
}

/** The text that goes on the paper: the header line and an empty line, when wanted, then the screen. */
export function printDocument(screen: string, title: string, setup: PrintSetup, when: Date): string {
  return setup.header ? `${printHeader(title, when)}\n\n${screen}` : screen;
}

/** The widest row of the screen, at least 80: what has to fit across the paper. */
export function printColumns(screen: string): number {
  return screen.split('\n').reduce((widest, row) => Math.max(widest, row.length), 80);
}
