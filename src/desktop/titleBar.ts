/**
 * The title bar of a shell window. Since 0.4.0 the window has no title bar of the operating
 * system's: the top row of the page is the title bar. It carries the app's icon, the menus,
 * the window's title (the part of the row that moves the window), the tools of the app
 * (update, about, settings) and the window's three buttons.
 *
 * - Windows and Linux: the window is frameless. The row moves it (CSS `--wails-draggable`),
 *   a double click on the row maximises it, the page's edges resize it (both done by the
 *   Wails runtime), and the three buttons are ours.
 * - macOS: the system's three buttons stay, set into the row on the left, so the row leaves
 *   room for them and has no buttons of its own.
 * - The system's frame (View > Window Frame: System, for a desktop where ours misbehaves):
 *   the row is the menu row it always was, with the tools at its right end.
 *
 * Who draws the frame and which system it is come with the page's URL (shellURL in
 * windows.go), so the row is right from the first paint.
 */

export type Frame = 'app' | 'system';
export type Os = 'windows' | 'darwin' | 'linux' | '';

export interface Chrome {
  frame: Frame;
  os: Os;
}

/** A page opened without the words in its URL (a test, a browser) has the system's frame. */
export function chromeFromUrl(search: string): Chrome {
  const frame: Frame = /[?&]frame=app(?:&|$)/.test(search) ? 'app' : 'system';
  const os = /[?&]os=(windows|darwin|linux)(?:&|$)/.exec(search)?.[1] as Os | undefined;
  return { frame, os: os ?? '' };
}

export interface TitleBarParts {
  /** The app's icon at the left end. */
  icon: boolean;
  /** The window's title in the middle. */
  title: boolean;
  /** Our minimise, maximise and close buttons at the right end. */
  controls: boolean;
  /** Room at the left end for the three buttons macOS draws itself. */
  lights: boolean;
}

export function titleBarParts(chrome: Chrome): TitleBarParts {
  if (chrome.frame !== 'app') return { icon: false, title: false, controls: false, lights: false };
  if (chrome.os === 'darwin') return { icon: false, title: true, controls: false, lights: true };
  return { icon: true, title: true, controls: true, lights: false };
}

/** A double click on the row maximises the window, unless it was on something that acts itself. */
export function maximisesOnDoubleClick(chrome: Chrome, onControl: boolean): boolean {
  // macOS: the runtime does it, by the system's own rule (it may be set to minimise instead).
  return chrome.frame === 'app' && chrome.os !== 'darwin' && !onControl;
}

/** What the row asks of the window. */
export interface WindowActions {
  minimise(): void;
  toggleMaximise(): void;
  close(): void;
  isMaximised(): Promise<boolean>;
}

export interface TitleTool {
  id: string;
  /** Inline SVG. */
  icon: string;
  title: string;
  /** A word beside the icon; shown only while the tool has something to say (CSS). */
  label?: string;
  run: () => void;
}

const CONTROL = 'button, a, input, select, .menu, #title-tools, #window-controls';

export class TitleBar {
  private readonly text: HTMLElement;
  private readonly tools: HTMLElement;
  private readonly controls: HTMLElement;

  constructor(
    private readonly bar: HTMLElement,
    private readonly chrome: Chrome,
    private readonly win: WindowActions,
  ) {
    const part = (id: string): HTMLElement => {
      const found = bar.querySelector<HTMLElement>('#' + id);
      if (!found) throw new Error(`title bar: #${id} is missing`);
      return found;
    };
    this.text = part('title-text');
    this.tools = part('title-tools');
    this.controls = part('window-controls');
  }

  /** Sets the row up for this window and adds the tools; returns their buttons by id. */
  build(tools: TitleTool[], afterRun: () => void = () => {}): Map<string, HTMLButtonElement> {
    const doc = this.bar.ownerDocument;
    const parts = titleBarParts(this.chrome);
    doc.documentElement.classList.add(`frame-${this.chrome.frame}`);
    if (this.chrome.os) doc.documentElement.classList.add(`os-${this.chrome.os}`);
    const icon = this.bar.querySelector<HTMLElement>('#title-icon');
    if (icon) icon.hidden = !parts.icon;
    this.text.hidden = !parts.title;
    this.controls.hidden = !parts.controls;
    this.bar.classList.toggle('with-lights', parts.lights);

    const buttons = new Map<string, HTMLButtonElement>();
    for (const tool of tools) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = `title-tool title-tool-${tool.id}`;
      b.title = tool.title;
      b.setAttribute('aria-label', tool.title);
      b.innerHTML = tool.icon;
      if (tool.label) {
        const label = doc.createElement('span');
        label.className = 'label';
        label.textContent = tool.label;
        b.append(label);
      }
      // The keyboard focus stays in the session: a press on the row must not take it.
      b.addEventListener('mousedown', (ev) => ev.preventDefault());
      b.addEventListener('click', () => {
        tool.run();
        afterRun();
      });
      this.tools.append(b);
      buttons.set(tool.id, b);
    }

    const bind = (id: string, act: () => void): void => {
      const b = this.controls.querySelector<HTMLButtonElement>('#' + id);
      if (!b) return;
      b.addEventListener('mousedown', (ev) => ev.preventDefault());
      b.addEventListener('click', act);
    };
    bind('win-min', () => this.win.minimise());
    bind('win-max', () => this.win.toggleMaximise());
    bind('win-close', () => this.win.close());

    this.bar.addEventListener('dblclick', (ev) => {
      const onControl = ev.target instanceof Element && ev.target.closest(CONTROL) !== null;
      if (maximisesOnDoubleClick(this.chrome, onControl)) this.win.toggleMaximise();
    });
    if (parts.controls) {
      // The maximise button shows what it would do: the window's state is asked after every
      // change of its size (a maximise by the keyboard or by a drag to the screen's edge too).
      let asked = false;
      const sync = (): void => {
        if (asked) return;
        asked = true;
        requestAnimationFrame(() => {
          asked = false;
          void this.syncMaximised();
        });
      };
      doc.defaultView?.addEventListener('resize', sync);
      sync();
    }
    return buttons;
  }

  setTitle(title: string): void {
    this.text.textContent = title;
  }

  async syncMaximised(): Promise<void> {
    let maximised = false;
    try {
      maximised = await this.win.isMaximised();
    } catch {
      // not inside the app (a test, a browser)
    }
    this.controls.classList.toggle('maximised', maximised);
    const b = this.controls.querySelector<HTMLButtonElement>('#win-max');
    if (b) {
      b.title = maximised ? 'Restore' : 'Maximize';
      b.setAttribute('aria-label', b.title);
    }
  }
}
