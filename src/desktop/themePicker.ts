/**
 * View > Themes: which look the app wears. One theme for light and one for dark, a choice of which of
 * the two shows (the system's, light, dark), and for each a set of the user's own three colours.
 * Every change shows at once in the window behind the dialog.
 */
import { dialogHead, keyButton, retire } from './dialogs';
import { BASE_SEED, CUSTOM_ID, deriveVars, resolveTheme, seedOf, themesOf, type AppMode, type Theme, type ThemeBase, type ThemeChoice, type ThemeSeed } from './themes';

export interface ThemePickerHost {
  choice(): ThemeChoice;
  systemDark(): boolean;
  /** Resolves once the mode has been set (a change of what shows may come in with a motion). */
  setMode(mode: AppMode): void | Promise<void>;
  setTheme(base: ThemeBase, id: string): void;
  /** The user's own colours for a base; undefined takes them away. */
  setCustom(base: ThemeBase, seed: ThemeSeed | undefined): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

const MODES: Array<[AppMode, string]> = [
  ['system', 'System'],
  ['light', 'Light'],
  ['dark', 'Dark'],
];

const SEED_FIELDS: Array<[keyof ThemeSeed, string]> = [
  ['bg', 'Background'],
  ['fg', 'Text'],
  ['accent', 'Accent'],
];

/** A small picture of a theme: a window with a top row, a lit tab and two lines of text. */
function preview(theme: Theme): HTMLElement {
  const seed = seedOf(theme);
  const vars = deriveVars(seed, theme.base);
  const box = el('span', 'theme-preview');
  box.style.setProperty('--p-bg', seed.bg);
  box.style.setProperty('--p-fg', seed.fg);
  box.style.setProperty('--p-accent', seed.accent);
  box.style.setProperty('--p-chrome', vars['--chrome-bg'] ?? seed.bg);
  box.style.setProperty('--p-border', vars['--chrome-border'] ?? seed.fg);
  const top = el('span', 'p-top');
  top.append(el('span', 'p-tab on'), el('span', 'p-tab'), el('span', 'p-tab'));
  const body = el('span', 'p-body');
  body.append(el('span', 'p-line'), el('span', 'p-line short'), el('span', 'p-key'));
  box.append(top, body);
  return box;
}

export function themeDialog(host: ThemePickerHost): Promise<void> {
  return new Promise((resolve) => {
    const dialog = el('dialog', 'modal themes');
    const form = el('form');
    form.method = 'dialog';
    form.append(dialogHead('Themes', dialog, 'Close (Esc)'));

    // Which of the two shows.
    const modeRow = el('div', 'theme-mode glass-radio');
    modeRow.setAttribute('role', 'radiogroup');
    modeRow.setAttribute('aria-label', 'Appearance');
    const modeButtons = new Map<AppMode, HTMLButtonElement>();
    for (const [mode, label] of MODES) {
      const b = el('button', 'seg', label);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.addEventListener('click', () => {
        // The change may come in with a motion; the dialog is drawn again once it has been made.
        void Promise.resolve(host.setMode(mode)).then(render);
      });
      modeButtons.set(mode, b);
      modeRow.append(b);
    }
    const modeNote = el('p', 'note');
    form.append(modeRow, modeNote);

    const sections = new Map<ThemeBase, { grid: HTMLDivElement; custom: HTMLDivElement }>();
    for (const base of ['light', 'dark'] as const) {
      const section = el('section', `theme-section theme-${base}`);
      section.append(el('h3', undefined, base === 'light' ? 'When light' : 'When dark'));
      const grid = el('div', 'theme-grid');
      grid.setAttribute('role', 'radiogroup');
      grid.setAttribute('aria-label', base === 'light' ? 'Theme when light' : 'Theme when dark');
      const custom = el('div', 'theme-custom');
      section.append(grid, custom);
      form.append(section);
      sections.set(base, { grid, custom });
    }

    const buttons = el('div', 'buttons');
    const done = keyButton('Done', 'green', () => undefined, 'primary');
    done.type = 'submit';
    buttons.append(done);
    form.append(buttons);
    dialog.append(form);

    const card = (theme: Theme, chosen: boolean, showing: boolean, pick: () => void): HTMLButtonElement => {
      const b = el('button', `theme-card${chosen ? ' chosen' : ''}${showing ? ' showing' : ''}`);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(chosen));
      b.dataset.theme = theme.id;
      b.append(preview(theme), el('span', 'theme-name', theme.name));
      b.addEventListener('click', pick);
      return b;
    };

    const render = (): void => {
      const choice = host.choice();
      const shown = resolveTheme(choice, host.systemDark());
      for (const [mode, b] of modeButtons) {
        const on = choice.mode === mode;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', String(on));
      }
      modeRow.style.setProperty('--seg', String(MODES.findIndex(([m]) => m === choice.mode)));
      modeNote.textContent =
        choice.mode === 'system'
          ? `Follows the system, which is ${host.systemDark() ? 'dark' : 'light'} now.`
          : `Always ${choice.mode}. The switch in the top row changes between light and dark.`;
      for (const base of ['light', 'dark'] as const) {
        const { grid, custom } = sections.get(base)!;
        const list = themesOf(base, choice.custom);
        const wanted = base === 'dark' ? choice.darkTheme : choice.lightTheme;
        const chosen = list.find((t) => t.id === wanted) ?? list[0];
        if (!chosen) continue;
        const cards = list.map((t) =>
          card(t, t === chosen, t.id === shown.id && shown.base === base, () => {
            host.setTheme(base, t.id);
            render();
          }),
        );
        if (!choice.custom?.[base]) {
          // No colours of the user's own yet: a card that starts them from the theme chosen now.
          const start: Theme = { id: CUSTOM_ID[base], name: 'Custom…', base, ...seedOf(chosen) };
          cards.push(
            card(start, false, false, () => {
              host.setCustom(base, seedOf(chosen));
              host.setTheme(base, CUSTOM_ID[base]);
              render();
            }),
          );
        }
        grid.replaceChildren(...cards);

        // The three colours of the user's own theme, while it is the one chosen.
        custom.replaceChildren();
        const own = choice.custom?.[base];
        if (own && chosen.id === CUSTOM_ID[base]) {
          for (const [key, label] of SEED_FIELDS) {
            const field = el('label', 'theme-colour');
            const input = el('input');
            input.type = 'color';
            input.value = own[key];
            input.addEventListener('input', () => {
              const now = host.choice().custom?.[base] ?? own;
              host.setCustom(base, { ...now, [key]: input.value });
              // The card's picture follows; the fields stay as they are (the picker is open on one).
              const mine = grid.querySelector<HTMLElement>(`.theme-card[data-theme="${CUSTOM_ID[base]}"]`);
              const seed = host.choice().custom?.[base];
              if (mine && seed) mine.replaceChild(preview({ id: CUSTOM_ID[base], name: 'Custom', base, ...seed }), mine.firstElementChild as Node);
            });
            field.append(input, el('span', undefined, label));
            custom.append(field);
          }
          const reset = el('button', 'link', 'Start again from ' + (base === 'light' ? 'Light' : 'Dark'));
          reset.type = 'button';
          reset.addEventListener('click', () => {
            host.setCustom(base, { ...BASE_SEED[base] });
            render();
          });
          const remove = el('button', 'link', 'Remove');
          remove.type = 'button';
          remove.addEventListener('click', () => {
            host.setCustom(base, undefined);
            render();
          });
          custom.append(reset, remove);
        }
      }
    };

    document.body.append(dialog);
    dialog.onclose = () => {
      retire(dialog);
      resolve();
    };
    render();
    dialog.showModal();
    done.focus();
  });
}
