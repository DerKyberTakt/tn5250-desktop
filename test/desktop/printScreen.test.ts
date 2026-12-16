import { describe, expect, it } from 'vitest';
import { PRINT_DEFAULTS, normalisePrintSetup, printColumns, printCss, printDocument, printHeader, printLayout } from '../../src/desktop/printScreen';

describe('print screen setup', () => {
  it('nothing saved: the defaults', () => {
    expect(normalisePrintSetup(undefined)).toEqual(PRINT_DEFAULTS);
    expect(normalisePrintSetup('x')).toEqual(PRINT_DEFAULTS);
    expect(normalisePrintSetup({})).toEqual(PRINT_DEFAULTS);
  });

  it('keeps what is sensible, as numbers or as typed text', () => {
    expect(normalisePrintSetup({ fontSize: 8, margin: 5, landscape: true, header: false })).toEqual({ fontSize: 8, margin: 5, landscape: true, header: false });
    expect(normalisePrintSetup({ fontSize: '9.5', margin: ' 10 ' })).toMatchObject({ fontSize: 9.5, margin: 10 });
    expect(normalisePrintSetup({ fontSize: '9,5' }).fontSize).toBe(9.5);
  });

  it('holds sizes within what prints, and takes the default for what is no number', () => {
    expect(normalisePrintSetup({ fontSize: 2, margin: -4 })).toMatchObject({ fontSize: 5, margin: 0 });
    expect(normalisePrintSetup({ fontSize: 400, margin: 900 })).toMatchObject({ fontSize: 24, margin: 50 });
    expect(normalisePrintSetup({ fontSize: 'big', margin: '' })).toMatchObject({ fontSize: 10, margin: 12 });
    expect(normalisePrintSetup({ landscape: 'yes', header: 0 })).toMatchObject({ landscape: false, header: true });
  });
});

describe('the screen on the paper', () => {
  it('80 columns at 10 points fit an upright page', () => {
    expect(printLayout(PRINT_DEFAULTS, 80)).toEqual({ landscape: false, fontSize: 10 });
  });

  it('132 columns go on a page on its side, in letters small enough to fit', () => {
    const layout = printLayout(PRINT_DEFAULTS, 132);
    expect(layout.landscape).toBe(true);
    expect(layout.fontSize).toBeLessThan(10);
    // 132 letters of that size are no wider than the page between its margins.
    const usable = 792 - 2 * ((12 * 72) / 25.4);
    expect(132 * 0.61 * layout.fontSize).toBeLessThanOrEqual(usable);
    expect(layout.fontSize).toBeGreaterThan(8);
  });

  it('a larger size than fits is brought down, a smaller one is kept', () => {
    expect(printLayout({ ...PRINT_DEFAULTS, fontSize: 24 }, 80).fontSize).toBeLessThan(11);
    expect(printLayout({ ...PRINT_DEFAULTS, fontSize: 7 }, 80).fontSize).toBe(7);
  });

  it('landscape by choice for an 80-column screen', () => {
    expect(printLayout({ ...PRINT_DEFAULTS, landscape: true }, 80)).toEqual({ landscape: true, fontSize: 10 });
  });

  it('the style rules name the paper, the margin and the size', () => {
    expect(printCss(PRINT_DEFAULTS, 80)).toBe('@page { size: portrait; margin: 12mm; }\n@media print { #print-area { font-size: 10pt; } }');
    expect(printCss({ ...PRINT_DEFAULTS, margin: 6 }, 132)).toContain('@page { size: landscape; margin: 6mm; }');
  });

  it('the header says which session and when, in local time', () => {
    expect(printHeader('A - PUB400', new Date(2026, 11, 16, 2, 4))).toBe('A - PUB400    2026-12-16 02:04');
  });

  it('the document is the header, an empty line and the screen; or the screen alone', () => {
    const when = new Date(2026, 0, 5, 14, 30);
    expect(printDocument('row 1\nrow 2', 'B - Demo', PRINT_DEFAULTS, when)).toBe('B - Demo    2026-01-05 14:30\n\nrow 1\nrow 2');
    expect(printDocument('row 1\nrow 2', 'B - Demo', { ...PRINT_DEFAULTS, header: false }, when)).toBe('row 1\nrow 2');
  });

  it('the columns to fit are the widest row, and never fewer than 80', () => {
    expect(printColumns('short\nrows')).toBe(80);
    expect(printColumns('x'.repeat(132) + '\nshort')).toBe(132);
  });
});
