// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { themeDialog, type ThemePickerHost } from '../../src/desktop/themePicker';
import { CUSTOM_ID, type AppMode, type ThemeChoice } from '../../src/desktop/themes';
import { foldLevels } from '../../src/desktop/ifsTree';

/** A host that keeps the choice in memory, as the store does. */
function host(start: ThemeChoice, systemDark = true): ThemePickerHost & { now: ThemeChoice } {
  const h = {
    now: { ...start },
    choice: () => h.now,
    systemDark: () => systemDark,
    setMode: (mode: AppMode) => {
      h.now = { ...h.now, mode };
    },
    setTheme: (base: 'light' | 'dark', id: string) => {
      h.now = { ...h.now, [base === 'dark' ? 'darkTheme' : 'lightTheme']: id };
    },
    setCustom: (base: 'light' | 'dark', seed: { bg: string; fg: string; accent: string } | undefined) => {
      const custom = { ...h.now.custom };
      if (seed) custom[base] = seed;
      else delete custom[base];
      h.now = { ...h.now, custom };
    },
  };
  return h;
}

const dialog = (): HTMLDialogElement => document.querySelector('dialog.themes') as HTMLDialogElement;
const cards = (base: 'light' | 'dark'): HTMLButtonElement[] => [...dialog().querySelectorAll<HTMLButtonElement>(`.theme-${base} .theme-card`)];
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('View > Themes', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    // jsdom has no modal dialogs.
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  });

  it('shows the themes of each base, the chosen one marked, the one on screen dotted', () => {
    void themeDialog(host({ mode: 'system', darkTheme: 'midnight' }, true));
    expect(cards('dark').map((c) => c.dataset.theme)).toContain('green-screen');
    expect(cards('light')[0]?.dataset.theme).toBe('light');
    const chosen = cards('dark').filter((c) => c.classList.contains('chosen'));
    expect(chosen.map((c) => c.dataset.theme)).toEqual(['midnight']);
    expect(chosen[0]?.classList.contains('showing')).toBe(true);
    // Light is chosen too, but the system is dark: it is not what shows.
    expect(cards('light')[0]?.classList.contains('chosen')).toBe(true);
    expect(cards('light')[0]?.classList.contains('showing')).toBe(false);
    expect(dialog().querySelector('.theme-mode .seg.on')?.textContent).toBe('System');
    expect(dialog().querySelector('.note')?.textContent).toContain('dark now');
  });

  it('a card sets the theme of its base; the mode keys set which base shows', async () => {
    const h = host({ mode: 'system' }, false);
    void themeDialog(h);
    cards('light').find((c) => c.dataset.theme === 'paper')?.click();
    expect(h.now.lightTheme).toBe('paper');
    expect(cards('light').find((c) => c.dataset.theme === 'paper')?.classList.contains('showing')).toBe(true);
    [...dialog().querySelectorAll<HTMLButtonElement>('.theme-mode .seg')].find((b) => b.textContent === 'Dark')?.click();
    await tick();
    expect(h.now.mode).toBe('dark');
    expect(dialog().querySelector('.theme-mode .seg.on')?.textContent).toBe('Dark');
    expect((dialog().querySelector('.theme-mode') as HTMLElement).style.getPropertyValue('--seg')).toBe('2');
  });

  it("starts the user's own colours from the chosen theme, edits them and takes them away", () => {
    const h = host({ mode: 'dark', darkTheme: 'amber' });
    void themeDialog(h);
    expect(dialog().querySelector('.theme-dark .theme-custom')?.childElementCount).toBe(0);
    cards('dark').find((c) => c.dataset.theme === CUSTOM_ID.dark)?.click();
    expect(h.now.darkTheme).toBe(CUSTOM_ID.dark);
    expect(h.now.custom?.dark).toEqual({ bg: '#140e06', fg: '#f6e3c4', accent: '#ffb224' });

    const inputs = [...dialog().querySelectorAll<HTMLInputElement>('.theme-dark .theme-custom input[type="color"]')];
    expect(inputs.map((i) => i.value)).toEqual(['#140e06', '#f6e3c4', '#ffb224']);
    inputs[2]!.value = '#00ff88';
    inputs[2]!.dispatchEvent(new Event('input'));
    expect(h.now.custom?.dark?.accent).toBe('#00ff88');
    // The fields stay in place while a colour is picked.
    expect(dialog().querySelector('.theme-dark .theme-custom input[type="color"]')).toBe(inputs[0]);

    [...dialog().querySelectorAll<HTMLButtonElement>('.theme-dark .theme-custom button')].find((b) => b.textContent === 'Remove')?.click();
    expect(h.now.custom?.dark).toBeUndefined();
    expect(cards('dark').filter((c) => c.classList.contains('chosen')).map((c) => c.dataset.theme)).toEqual(['dark']);
  });

  it('closes with Done', async () => {
    const done = themeDialog(host({ mode: 'light' }));
    dialog().close();
    await expect(done).resolves.toBeUndefined();
  });
});

describe('the path bar folds long paths', () => {
  it('shows every level of a short path', () => {
    expect(foldLevels(1, 4)).toEqual({ shown: [0], folded: [] });
    expect(foldLevels(4, 4)).toEqual({ shown: [0, 1, 2, 3], folded: [] });
  });

  it('keeps the root and the last levels of a long path, and gives one back per step', () => {
    expect(foldLevels(7, 4)).toEqual({ shown: [0, 4, 5, 6], folded: [1, 2, 3] });
    expect(foldLevels(7, 5)).toEqual({ shown: [0, 3, 4, 5, 6], folded: [1, 2] });
    expect(foldLevels(7, 7)).toEqual({ shown: [0, 1, 2, 3, 4, 5, 6], folded: [] });
  });
});
