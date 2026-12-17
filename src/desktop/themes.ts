/**
 * App themes: colourways for the window's chrome, the dialogs and the tool pages. The 5250 screen
 * keeps the colours of its connection.
 *
 * A theme is three colours (background, text, accent) on a light or a dark base; every variable the
 * style sheets read is worked out from them, so a theme is small enough to pick by eye and to save in
 * the settings file. The app keeps one theme for light and one for dark, as an editor does, and
 * View > Appearance (or the rocker in the top row) says which of the two shows: the system's, light
 * or dark.
 */

export type ThemeBase = 'light' | 'dark';

/** The three colours a theme is made of, as #rrggbb. */
export interface ThemeSeed {
  bg: string;
  fg: string;
  accent: string;
}

export interface Theme extends Partial<ThemeSeed> {
  id: string;
  name: string;
  base: ThemeBase;
}

/** The user's own colours, one set for light and one for dark. */
export interface CustomThemes {
  light?: ThemeSeed;
  dark?: ThemeSeed;
}

export const CUSTOM_ID: Record<ThemeBase, string> = { light: 'custom-light', dark: 'custom-dark' };

/** What the style sheets draw without a theme: the looks named Light and Dark. */
export const BASE_SEED: Record<ThemeBase, ThemeSeed> = {
  light: { bg: '#f3f3f3', fg: '#1f1f1f', accent: '#1f5fa8' },
  dark: { bg: '#1e1e1e', fg: '#d4d4d4', accent: '#4d8fd8' },
};

/** Shipped with the app. The first of each base is the style sheets' own look and sets nothing. */
export const THEMES: Theme[] = [
  { id: 'dark', name: 'Dark', base: 'dark' },
  { id: 'midnight', name: 'Midnight', base: 'dark', bg: '#0d1220', fg: '#dfe6f5', accent: '#7aa2ff' },
  { id: 'graphite', name: 'Graphite', base: 'dark', bg: '#1a1c20', fg: '#e3e6ea', accent: '#8fb4d9' },
  { id: 'green-screen', name: 'Green Screen', base: 'dark', bg: '#07110b', fg: '#c9f2d5', accent: '#35d07f' },
  { id: 'amber', name: 'Amber', base: 'dark', bg: '#140e06', fg: '#f6e3c4', accent: '#ffb224' },
  { id: 'plum', name: 'Plum', base: 'dark', bg: '#1a1422', fg: '#ece3f5', accent: '#c38cf0' },
  { id: 'deep-sea', name: 'Deep Sea', base: 'dark', bg: '#08191f', fg: '#d9f0f2', accent: '#2ec4c0' },
  { id: 'ember', name: 'Ember', base: 'dark', bg: '#1b1110', fg: '#f5e2dd', accent: '#ff7a59' },
  { id: 'light', name: 'Light', base: 'light' },
  { id: 'paper', name: 'Paper', base: 'light', bg: '#f5efe3', fg: '#2a2620', accent: '#b0552a' },
  { id: 'mist', name: 'Mist', base: 'light', bg: '#edf1f6', fg: '#1c2530', accent: '#2c6cc0' },
  { id: 'mint', name: 'Mint', base: 'light', bg: '#ecf5ef', fg: '#17261d', accent: '#1c8757' },
  { id: 'rose', name: 'Rose', base: 'light', bg: '#f8eef0', fg: '#2b1c20', accent: '#b93660' },
  { id: 'lavender', name: 'Lavender', base: 'light', bg: '#f1eefb', fg: '#201b33', accent: '#6547d6' },
];

// ---- colour arithmetic ---------------------------------------------------------------

export type Rgb = [number, number, number];

/** "#rgb" or "#rrggbb" as three numbers 0..255; undefined for anything else. */
export function parseHex(text: string): Rgb | undefined {
  const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())?.[1];
  if (!digits) return undefined;
  const h = digits.length === 3 ? [...digits].map((c) => c + c).join('') : digits;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function toHex(c: Rgb): string {
  return '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

/** `a` with `amount` (0..1) of `b` mixed in. */
export function mix(a: string, b: string, amount: number): string {
  const x = parseHex(a) ?? [0, 0, 0];
  const y = parseHex(b) ?? [0, 0, 0];
  return toHex([x[0] + (y[0] - x[0]) * amount, x[1] + (y[1] - x[1]) * amount, x[2] + (y[2] - x[2]) * amount]);
}

/** Relative luminance 0..1, as the contrast rules define it. */
export function luminance(hex: string): number {
  const c = parseHex(hex) ?? [0, 0, 0];
  const lin = (v: number): number => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}

/** Contrast ratio 1..21 of two colours. */
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Black or white, whichever reads better on `bg`. */
export function readableOn(bg: string): string {
  return contrast(bg, '#ffffff') >= contrast(bg, '#000000') ? '#ffffff' : '#000000';
}

/** A valid seed out of anything read from a file; undefined when a colour is missing or malformed. */
export function cleanSeed(value: unknown): ThemeSeed | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const pick = (k: string): string | undefined => {
    const c = typeof v[k] === 'string' ? parseHex(v[k]) : undefined;
    return c ? toHex(c) : undefined;
  };
  const bg = pick('bg');
  const fg = pick('fg');
  const accent = pick('accent');
  return bg && fg && accent ? { bg, fg, accent } : undefined;
}

// ---- from three colours to every variable ---------------------------------------------

/**
 * Every colour variable of the style sheets for a seed. Borders, hovers and panels are the background
 * with a measure of the text colour in it, so they keep their order of lightness whatever the colours.
 */
export function deriveVars(seed: ThemeSeed, base: ThemeBase): Record<string, string> {
  const { bg, fg, accent } = seed;
  const dark = base === 'dark';
  const toward = (amount: number): string => mix(bg, fg, amount);
  const lift = (amount: number): string => (dark ? toward(amount) : mix(bg, '#ffffff', amount * 8 > 1 ? 1 : amount * 8));
  const onAccent = readableOn(accent);
  const selection = mix(bg, accent, dark ? 0.42 : 0.26);
  return {
    '--chrome-bg': toward(dark ? 0.07 : 0.05),
    '--chrome-fg': fg,
    '--chrome-border': toward(dark ? 0.17 : 0.2),
    '--chrome-hover': toward(dark ? 0.14 : 0.11),
    '--menu-bg': lift(0.04),
    '--menu-hover': selection,
    '--tab-bg': toward(dark ? 0.1 : 0.09),
    '--tab-active-bg': dark ? bg : mix(bg, '#ffffff', 0.75),
    '--tab-accent': accent,
    '--side-bg': toward(dark ? 0.03 : 0.02),
    '--status-bg': toward(dark ? 0.05 : 0.07),
    '--vscode-foreground': fg,
    '--vscode-editor-background': bg,
    '--vscode-panel-border': toward(dark ? 0.16 : 0.2),
    '--vscode-input-background': lift(0.07),
    '--vscode-input-foreground': fg,
    '--vscode-input-border': toward(dark ? 0.26 : 0.3),
    '--vscode-dropdown-background': lift(0.07),
    '--vscode-dropdown-foreground': fg,
    '--vscode-button-background': accent,
    '--vscode-button-foreground': onAccent,
    '--vscode-button-secondaryBackground': toward(dark ? 0.17 : 0.12),
    '--vscode-button-secondaryForeground': fg,
    '--vscode-textLink-foreground': dark ? mix(accent, '#ffffff', 0.22) : mix(accent, '#000000', 0.12),
    '--vscode-list-hoverBackground': toward(dark ? 0.08 : 0.06),
    '--vscode-list-activeSelectionBackground': selection,
    '--vscode-list-activeSelectionForeground': dark ? '#ffffff' : '#000000',
    '--vscode-badge-background': accent,
    '--vscode-badge-foreground': onAccent,
    '--vscode-editorHoverWidget-background': lift(0.05),
    '--vscode-editorHoverWidget-foreground': fg,
    '--vscode-editorHoverWidget-border': toward(dark ? 0.24 : 0.3),
    '--vscode-notifications-background': lift(0.06),
    '--vscode-notifications-foreground': fg,
    '--vscode-notifications-border': toward(dark ? 0.24 : 0.24),
  };
}

/** The names of the variables a theme sets (to take them off again). */
export const THEME_VAR_NAMES: readonly string[] = Object.keys(deriveVars(BASE_SEED.dark, 'dark'));

// ---- which theme shows -----------------------------------------------------------------

export type AppMode = 'system' | 'light' | 'dark';

export interface ThemeChoice {
  mode: AppMode;
  lightTheme?: string;
  darkTheme?: string;
  custom?: CustomThemes;
}

/** Every theme of a base: the built-in ones, then the user's own when there is one. */
export function themesOf(base: ThemeBase, custom?: CustomThemes): Theme[] {
  const list = THEMES.filter((t) => t.base === base);
  const own = custom?.[base];
  if (own) list.push({ id: CUSTOM_ID[base], name: 'Custom', base, ...own });
  return list;
}

/** Light or dark, from the setting and from what the system shows. */
export function effectiveBase(mode: AppMode, systemDark: boolean): ThemeBase {
  if (mode === 'system') return systemDark ? 'dark' : 'light';
  return mode;
}

/** The theme to show; a name that is not there (an old file, a custom theme taken away) gives the base's first. */
export function resolveTheme(choice: ThemeChoice, systemDark: boolean): Theme {
  const base = effectiveBase(choice.mode, systemDark);
  const list = themesOf(base, choice.custom);
  const wanted = base === 'dark' ? choice.darkTheme : choice.lightTheme;
  return list.find((t) => t.id === wanted) ?? list[0] ?? { id: base, name: base === 'dark' ? 'Dark' : 'Light', base };
}

/** The three colours a theme shows with (the base's own for the style sheets' look). */
export function seedOf(theme: Theme): ThemeSeed {
  const b = BASE_SEED[theme.base];
  return { bg: theme.bg ?? b.bg, fg: theme.fg ?? b.fg, accent: theme.accent ?? b.accent };
}

/** The variables a theme sets; none for the style sheets' own look. */
export function themeVars(theme: Theme): Record<string, string> {
  if (!theme.bg || !theme.fg || !theme.accent) return {};
  return deriveVars({ bg: theme.bg, fg: theme.fg, accent: theme.accent }, theme.base);
}

/**
 * Shows a theme in a document: data-theme says light or dark to the style sheets (it beats the
 * system's scheme), the theme's variables go on the root element.
 */
export function applyTheme(doc: Document, theme: Theme): void {
  const root = doc.documentElement;
  root.setAttribute('data-theme', theme.base);
  root.setAttribute('data-theme-id', theme.id);
  const vars = themeVars(theme);
  for (const name of THEME_VAR_NAMES) {
    const value = vars[name];
    if (value) root.style.setProperty(name, value);
    else root.style.removeProperty(name);
  }
}
