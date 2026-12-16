// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TitleBar, chromeFromUrl, maximisesOnDoubleClick, titleBarParts, type Chrome, type WindowActions } from '../../src/desktop/titleBar';

describe('who draws the frame, from the page URL', () => {
  it('reads the frame and the system', () => {
    expect(chromeFromUrl('?frame=app&os=windows')).toEqual({ frame: 'app', os: 'windows' });
    expect(chromeFromUrl('?frame=system&os=linux&window=win-2')).toEqual({ frame: 'system', os: 'linux' });
    expect(chromeFromUrl('?window=win-2&os=darwin&frame=app')).toEqual({ frame: 'app', os: 'darwin' });
  });

  it('a page without the words has the frame of the system', () => {
    expect(chromeFromUrl('')).toEqual({ frame: 'system', os: '' });
    expect(chromeFromUrl('?window=win-2')).toEqual({ frame: 'system', os: '' });
    expect(chromeFromUrl('?frame=apple&os=beos')).toEqual({ frame: 'system', os: '' });
  });
});

describe('the parts of the title bar', () => {
  it('Windows and Linux without a frame: icon, title and the three buttons', () => {
    for (const os of ['windows', 'linux'] as const) {
      expect(titleBarParts({ frame: 'app', os })).toEqual({ icon: true, title: true, controls: true, lights: false });
    }
  });

  it('macOS keeps its own buttons: room for them, none of ours', () => {
    expect(titleBarParts({ frame: 'app', os: 'darwin' })).toEqual({ icon: false, title: true, controls: false, lights: true });
  });

  it('the frame of the system: the row is only the menus and the tools', () => {
    expect(titleBarParts({ frame: 'system', os: 'windows' })).toEqual({ icon: false, title: false, controls: false, lights: false });
  });

  it('a double click maximises on the bare row only, and macOS does it by itself', () => {
    expect(maximisesOnDoubleClick({ frame: 'app', os: 'windows' }, false)).toBe(true);
    expect(maximisesOnDoubleClick({ frame: 'app', os: 'windows' }, true)).toBe(false);
    expect(maximisesOnDoubleClick({ frame: 'app', os: 'darwin' }, false)).toBe(false);
    expect(maximisesOnDoubleClick({ frame: 'system', os: 'windows' }, false)).toBe(false);
  });
});

describe('the title bar in the page', () => {
  const html = `<header id="titlebar"><img id="title-icon"><nav id="menubar"><div class="menu"><button id="file">File</button></div></nav>
    <div id="title-text"></div><div id="title-tools"></div>
    <div id="window-controls"><button id="win-min"></button><button id="win-max"></button><button id="win-close"></button></div></header>`;
  let win: { [K in keyof WindowActions]: ReturnType<typeof vi.fn> };

  const make = (chrome: Chrome): { bar: TitleBar; el: HTMLElement } => {
    document.documentElement.className = '';
    document.body.innerHTML = html;
    const el = document.getElementById('titlebar') as HTMLElement;
    return { bar: new TitleBar(el, chrome, win as unknown as WindowActions), el };
  };

  beforeEach(() => {
    win = { minimise: vi.fn(), toggleMaximise: vi.fn(), close: vi.fn(), isMaximised: vi.fn(async () => false) };
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });
  });

  it('the three buttons act on the window', () => {
    const { bar } = make({ frame: 'app', os: 'windows' });
    bar.build([]);
    document.getElementById('win-min')?.click();
    document.getElementById('win-max')?.click();
    document.getElementById('win-close')?.click();
    expect(win.minimise).toHaveBeenCalledTimes(1);
    expect(win.toggleMaximise).toHaveBeenCalledTimes(1);
    expect(win.close).toHaveBeenCalledTimes(1);
  });

  it('marks the page and hides what the frame of the system already has', () => {
    const { bar } = make({ frame: 'system', os: 'linux' });
    bar.build([]);
    expect(document.documentElement.classList.contains('frame-system')).toBe(true);
    expect(document.documentElement.classList.contains('os-linux')).toBe(true);
    expect((document.getElementById('window-controls') as HTMLElement).hidden).toBe(true);
    expect((document.getElementById('title-text') as HTMLElement).hidden).toBe(true);
    expect((document.getElementById('title-icon') as HTMLElement).hidden).toBe(true);
  });

  it('macOS: no buttons of ours, room for the three of the system', () => {
    const { bar, el } = make({ frame: 'app', os: 'darwin' });
    bar.build([]);
    expect((document.getElementById('window-controls') as HTMLElement).hidden).toBe(true);
    expect((document.getElementById('title-text') as HTMLElement).hidden).toBe(false);
    expect(el.classList.contains('with-lights')).toBe(true);
  });

  it('tools: a button each, run on a click, the caller told afterwards, a label where one is given', () => {
    const { bar } = make({ frame: 'app', os: 'windows' });
    const run = vi.fn();
    const after = vi.fn();
    const buttons = bar.build(
      [
        { id: 'update', icon: '<svg></svg>', title: 'Check for updates', label: 'Update', run },
        { id: 'settings', icon: '<svg></svg>', title: 'Settings', run: () => {} },
      ],
      after,
    );
    const update = buttons.get('update') as HTMLButtonElement;
    expect(update.title).toBe('Check for updates');
    expect(update.querySelector('.label')?.textContent).toBe('Update');
    expect(buttons.get('settings')?.querySelector('.label')).toBeNull();
    update.click();
    expect(run).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
    expect(document.getElementById('title-tools')?.children.length).toBe(2);
  });

  it('a press on a tool or a window button does not take the keyboard focus', () => {
    const { bar } = make({ frame: 'app', os: 'windows' });
    const buttons = bar.build([{ id: 'help', icon: '', title: 'About', run: () => {} }]);
    for (const b of [buttons.get('help') as HTMLElement, document.getElementById('win-min') as HTMLElement]) {
      const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      b.dispatchEvent(press);
      expect(press.defaultPrevented).toBe(true);
    }
  });

  it('a double click on the row maximises; on a menu or a button it does not', () => {
    const { bar, el } = make({ frame: 'app', os: 'windows' });
    bar.build([]);
    document.getElementById('title-text')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(win.toggleMaximise).toHaveBeenCalledTimes(1);
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(win.toggleMaximise).toHaveBeenCalledTimes(2);
    document.getElementById('file')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    document.getElementById('win-min')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(win.toggleMaximise).toHaveBeenCalledTimes(2);
  });

  it('the maximise button says Restore while the window is maximised', async () => {
    const { bar } = make({ frame: 'app', os: 'windows' });
    bar.build([]);
    win.isMaximised.mockResolvedValue(true);
    await bar.syncMaximised();
    expect(document.getElementById('window-controls')?.classList.contains('maximised')).toBe(true);
    expect(document.getElementById('win-max')?.title).toBe('Restore');
    win.isMaximised.mockResolvedValue(false);
    await bar.syncMaximised();
    expect(document.getElementById('window-controls')?.classList.contains('maximised')).toBe(false);
    expect(document.getElementById('win-max')?.title).toBe('Maximize');
  });

  it('outside the app the state of the window cannot be asked: the button stays Maximize', async () => {
    const { bar } = make({ frame: 'app', os: 'windows' });
    bar.build([]);
    win.isMaximised.mockRejectedValue(new Error('Wails runtime not available'));
    await bar.syncMaximised();
    expect(document.getElementById('win-max')?.title).toBe('Maximize');
  });

  it('shows the title of the window', () => {
    const { bar } = make({ frame: 'app', os: 'windows' });
    bar.build([]);
    bar.setTitle('A - PUB400 - TN5250 Terminal');
    expect(document.getElementById('title-text')?.textContent).toBe('A - PUB400 - TN5250 Terminal');
  });
});
