// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { Store } from '../../src/desktop/store';
import {
  BASE_SEED,
  CUSTOM_ID,
  THEMES,
  THEME_VAR_NAMES,
  applyTheme,
  cleanSeed,
  contrast,
  deriveVars,
  effectiveBase,
  mix,
  parseHex,
  readableOn,
  resolveTheme,
  seedOf,
  themeVars,
  themesOf,
  toHex,
} from '../../src/desktop/themes';

describe('theme colours', () => {
  it('reads and writes hex colours', () => {
    expect(parseHex('#fff')).toEqual([255, 255, 255]);
    expect(parseHex('1e1E1e')).toEqual([30, 30, 30]);
    expect(parseHex('#12345')).toBeUndefined();
    expect(parseHex('red')).toBeUndefined();
    expect(toHex([0, 128, 255])).toBe('#0080ff');
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mix('#102030', '#ffffff', 0)).toBe('#102030');
  });

  it('knows which of black and white reads on a colour', () => {
    expect(readableOn('#ffd43b')).toBe('#000000');
    expect(readableOn('#1f5fa8')).toBe('#ffffff');
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
  });

  it('keeps only whole, well-formed sets of colours from a file', () => {
    expect(cleanSeed({ bg: '#FFF', fg: '#000000', accent: '#1f5fa8' })).toEqual({ bg: '#ffffff', fg: '#000000', accent: '#1f5fa8' });
    expect(cleanSeed({ bg: '#fff', fg: '#000' })).toBeUndefined();
    expect(cleanSeed({ bg: 'url(x)', fg: '#000', accent: '#111' })).toBeUndefined();
    expect(cleanSeed('nope')).toBeUndefined();
  });
});

describe('built-in themes', () => {
  it('has the two looks of the style sheets first, and several of each base', () => {
    expect(themesOf('dark')[0]?.id).toBe('dark');
    expect(themesOf('light')[0]?.id).toBe('light');
    expect(themesOf('dark').length).toBeGreaterThanOrEqual(6);
    expect(themesOf('light').length).toBeGreaterThanOrEqual(5);
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
    expect(themeVars(themesOf('dark')[0]!)).toEqual({});
  });

  it('every theme can be read: text on its backgrounds, the accent against the background', () => {
    for (const theme of THEMES) {
      const seed = seedOf(theme);
      const vars = deriveVars(seed, theme.base);
      const where = `${theme.name}`;
      expect(contrast(vars['--chrome-fg']!, vars['--chrome-bg']!), `${where}: chrome`).toBeGreaterThanOrEqual(7);
      expect(contrast(vars['--vscode-foreground']!, vars['--vscode-editor-background']!), `${where}: page`).toBeGreaterThanOrEqual(7);
      expect(contrast(vars['--vscode-input-foreground']!, vars['--vscode-input-background']!), `${where}: input`).toBeGreaterThanOrEqual(7);
      expect(contrast(vars['--vscode-button-foreground']!, vars['--vscode-button-background']!), `${where}: button`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(vars['--vscode-list-activeSelectionForeground']!, vars['--vscode-list-activeSelectionBackground']!), `${where}: selection`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(seed.accent, seed.bg), `${where}: accent`).toBeGreaterThanOrEqual(3);
      // Dark themes are dark and light ones light, whatever their colours.
      expect(contrast(seed.bg, '#ffffff') > contrast(seed.bg, '#000000'), `${where}: base`).toBe(theme.base === 'dark');
    }
  });

  it('sets every variable it names, each a colour', () => {
    const vars = deriveVars(BASE_SEED.dark, 'dark');
    expect(Object.keys(vars).sort()).toEqual([...THEME_VAR_NAMES].sort());
    for (const v of Object.values(vars)) expect(parseHex(v)).toBeDefined();
  });
});

describe('which theme shows', () => {
  it('follows the system, or the setting', () => {
    expect(effectiveBase('system', true)).toBe('dark');
    expect(effectiveBase('system', false)).toBe('light');
    expect(effectiveBase('light', true)).toBe('light');
    expect(resolveTheme({ mode: 'system', darkTheme: 'midnight', lightTheme: 'paper' }, true).id).toBe('midnight');
    expect(resolveTheme({ mode: 'system', darkTheme: 'midnight', lightTheme: 'paper' }, false).id).toBe('paper');
    expect(resolveTheme({ mode: 'dark', lightTheme: 'paper' }, false).id).toBe('dark');
  });

  it('falls back to the base look for a name that is not there, and for a theme of the other base', () => {
    expect(resolveTheme({ mode: 'dark', darkTheme: 'gone' }, false).id).toBe('dark');
    expect(resolveTheme({ mode: 'dark', darkTheme: 'paper' }, false).id).toBe('dark');
    expect(resolveTheme({ mode: 'light', lightTheme: CUSTOM_ID.light }, false).id).toBe('light');
  });

  it("offers the user's own colours as a theme of their base", () => {
    const custom = { dark: { bg: '#101010', fg: '#eeeeee', accent: '#ff8800' } };
    expect(themesOf('dark', custom).at(-1)).toMatchObject({ id: CUSTOM_ID.dark, name: 'Custom', accent: '#ff8800' });
    expect(themesOf('light', custom).some((t) => t.id === CUSTOM_ID.light)).toBe(false);
    expect(resolveTheme({ mode: 'dark', darkTheme: CUSTOM_ID.dark, custom }, false).accent).toBe('#ff8800');
  });

  it('puts a theme on a document and takes it off again', () => {
    const root = document.documentElement;
    applyTheme(document, THEMES.find((t) => t.id === 'midnight')!);
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(root.getAttribute('data-theme-id')).toBe('midnight');
    expect(root.style.getPropertyValue('--tab-accent')).toBe('#7aa2ff');
    expect(root.style.getPropertyValue('--vscode-editor-background')).toBe('#0d1220');
    applyTheme(document, THEMES.find((t) => t.id === 'light')!);
    expect(root.getAttribute('data-theme')).toBe('light');
    expect(root.style.getPropertyValue('--tab-accent')).toBe('');
    expect(root.style.getPropertyValue('--vscode-editor-background')).toBe('');
  });
});

describe('themes in the settings file', () => {
  let userText = '';
  let saves = 0;
  beforeEach(() => {
    userText = '';
    saves = 0;
    window.go = {
      main: {
        App: {
          SettingsLoad: async () => userText,
          SettingsSave: async (text: string) => {
            saves++;
            userText = text;
          },
          ManagedSettingsLoad: async () => '',
        } as never,
      },
    };
  });

  it('keeps the two themes and the own colours across a restart', async () => {
    const store = new Store();
    await store.load();
    expect(store.themeChoice).toEqual({ mode: 'system', lightTheme: undefined, darkTheme: undefined, custom: undefined });
    await store.setThemeFor('dark', 'midnight');
    await store.setThemeFor('light', 'paper');
    await store.setCustomTheme('dark', { bg: '#101010', fg: '#eeeeee', accent: '#ff8800' });
    await store.setAppTheme('dark');

    const again = new Store();
    await again.load();
    expect(again.themeChoice).toEqual({ mode: 'dark', lightTheme: 'paper', darkTheme: 'midnight', custom: { dark: { bg: '#101010', fg: '#eeeeee', accent: '#ff8800' } } });
  });

  it('a colour being dragged is not written; the last one is', async () => {
    const store = new Store();
    await store.load();
    await store.setCustomTheme('light', { bg: '#ffffff', fg: '#000000', accent: '#112233' }, false);
    await store.setCustomTheme('light', { bg: '#ffffff', fg: '#000000', accent: '#445566' }, false);
    expect(saves).toBe(0);
    expect(store.themeChoice.custom?.light?.accent).toBe('#445566');
    await store.setCustomTheme('light', store.themeChoice.custom?.light);
    expect(saves).toBe(1);
    expect(JSON.parse(userText).customThemes).toEqual({ light: { bg: '#ffffff', fg: '#000000', accent: '#445566' } });
    await store.setCustomTheme('light', undefined);
    expect(JSON.parse(userText).customThemes).toBeUndefined();
  });

  it('drops own colours a file holds malformed', async () => {
    userText = JSON.stringify({ version: 1, defaults: {}, sessions: [], customThemes: { dark: { bg: 'javascript:1', fg: '#fff', accent: '#000' }, light: { bg: '#fff', fg: '#000', accent: '#123456' } }, darkTheme: 7 });
    const store = new Store();
    await store.load();
    expect(store.themeChoice.custom).toEqual({ light: { bg: '#ffffff', fg: '#000000', accent: '#123456' } });
    expect(store.themeChoice.darkTheme).toBeUndefined();
  });
});
