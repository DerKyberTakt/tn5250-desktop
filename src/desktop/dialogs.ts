/**
 * Small modal dialogs drawn by the shell (the OS dialogs only cover files). Every dialog has
 * the same frame: the title with an ESC keycap on its right, the body, and a row of keycaps
 * (grey = cancel or secondary, green = the primary action, red = a destructive one).
 */

import { actionButton, type ActionIconName, type ActionTone } from './icons';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

interface Field {
  label: string;
  value?: string;
  password?: boolean;
  placeholder?: string;
  /** A checkbox; its value comes back as 'true' or ''. `value: 'true'` starts it ticked. */
  checkbox?: boolean;
}

/** The face colour of a keycap button; the letters light up in the matching colour. */
export type KeyTone = 'esc' | 'grey' | 'green' | 'blue' | 'red';

/**
 * A keycap button: a raised key that drops onto its shadow on hover while its letters
 * light up one at a time (the whole word within about 300 ms, letters at most 100 ms apart).
 */
export function keyButton(label: string, tone: KeyTone, onClick: () => void, className = ''): HTMLButtonElement {
  const b = el('button', `keycap ${tone}${className ? ` ${className}` : ''}`);
  b.type = 'button';
  const chars = [...label];
  const step = chars.length > 1 ? Math.min(100, 300 / (chars.length - 1)) : 0;
  chars.forEach((ch, i) => {
    const s = el('span', undefined, ch);
    if (i) s.style.transitionDelay = `${Math.round(i * step)}ms`;
    b.append(s);
  });
  b.onclick = onClick;
  return b;
}

/** The ESC key of the dialogs, top right: closes without saving. */
export function escButton(onClick: () => void, title = 'Close without saving (Esc)'): HTMLButtonElement {
  const b = keyButton('ESC', 'esc', onClick, 'esc');
  b.title = title;
  b.setAttribute('aria-label', 'Cancel');
  return b;
}

/** Labels that destroy something get the red key: Delete, Discard, Drop changes, Overwrite, Replace, Remove. */
const DESTRUCTIVE = /^(delete|discard|drop|overwrite|replace|remove|disconnect)\b/i;

/** The tone of the primary key for its label: red when it destroys, green otherwise. */
export function primaryTone(label: string): KeyTone {
  return DESTRUCTIVE.test(label) ? 'red' : 'green';
}

/** The primary key of a form: a submit keycap (Enter in a field presses it). */
function submitKey(label: string, className = 'primary'): HTMLButtonElement {
  const b = keyButton(label, primaryTone(label), () => undefined, className);
  b.type = 'submit';
  return b;
}

/**
 * Takes a closed dialog out of the page. The style sheet lets it fade and sink for a moment after it
 * closed; it is removed when that is over (at once where nothing moves).
 */
export function retire(dialog: HTMLDialogElement): void {
  const still = typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still) dialog.remove();
  else setTimeout(() => dialog.remove(), 220);
}

/** The title row of a dialog, for the dialogs other files build. */
export function dialogHead(title: string, dialog: HTMLDialogElement, escTitle = 'Cancel (Esc)'): HTMLDivElement {
  return head(title, dialog, escTitle);
}

/** The title row: the heading on the left, the ESC key on the right. */
function head(title: string, dialog: HTMLDialogElement, escTitle = 'Cancel (Esc)'): HTMLDivElement {
  const h = el('div', 'head');
  h.append(el('h2', undefined, title), escButton(() => dialog.close(), escTitle));
  return h;
}

/** Shows a form; resolves with the field values, or undefined when cancelled. */
export function formDialog(title: string, fields: Field[], okLabel = 'OK', note?: string): Promise<string[] | undefined> {
  return new Promise((resolve) => {
    const dialog = el('dialog', 'modal');
    const form = el('form');
    form.method = 'dialog';
    form.append(head(title, dialog));
    if (note) form.append(el('p', 'note', note));
    const inputs = fields.map((f) => {
      if (f.checkbox) {
        const label = el('label', 'check');
        const box = el('input');
        box.type = 'checkbox';
        box.checked = f.value === 'true';
        label.append(box, document.createTextNode(` ${f.label}`));
        form.append(label);
        return box;
      }
      const label = el('label', undefined, f.label);
      const input = el('input');
      input.type = f.password ? 'password' : 'text';
      input.value = f.value ?? '';
      input.placeholder = f.placeholder ?? '';
      input.autocomplete = 'off';
      input.spellcheck = false;
      label.append(input);
      form.append(label);
      return input;
    });
    const buttons = el('div', 'buttons');
    buttons.append(keyButton('Cancel', 'grey', () => dialog.close(), 'cancel'), submitKey(okLabel));
    form.append(buttons);
    dialog.append(form);
    document.body.append(dialog);

    let result: string[] | undefined;
    form.onsubmit = () => {
      result = inputs.map((i) => (i.type === 'checkbox' ? (i.checked ? 'true' : '') : i.value));
    };
    dialog.onclose = () => {
      retire(dialog);
      resolve(result);
    };
    dialog.showModal();
    // Start in the first empty text field (the password when host and user are known).
    (inputs.find((i) => i.type !== 'checkbox' && !i.value) ?? inputs[0])?.focus();
  });
}

export async function promptDialog(title: string, label: string, options: { password?: boolean; value?: string; note?: string } = {}): Promise<string | undefined> {
  const r = await formDialog(title, [{ label, value: options.value, password: options.password }], 'OK', options.note);
  return r?.[0];
}

export interface ConfirmOptions {
  /** Shown under the message in a bounded, scrollable monospace area (the full text of what is being approved). */
  detail?: string;
  /** Focus Cancel, not the primary key: for approvals where one stray Enter must not do the risky thing. */
  cancelDefault?: boolean;
}

export function confirmDialog(title: string, message: string, okLabel = 'OK', options: ConfirmOptions = {}): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = el('dialog', 'modal');
    const form = el('form');
    form.method = 'dialog';
    form.append(head(title, dialog), el('p', undefined, message));
    if (options.detail !== undefined) {
      const box = el('pre', 'detail', options.detail);
      box.tabIndex = 0;
      form.append(box);
    }
    const buttons = el('div', 'buttons');
    let ok = false;
    const okKey = submitKey(okLabel);
    okKey.value = 'ok';
    const cancelKey = keyButton('Cancel', 'grey', () => dialog.close(), 'cancel');
    buttons.append(cancelKey, okKey);
    form.append(buttons);
    form.onsubmit = () => {
      ok = true;
    };
    dialog.append(form);
    document.body.append(dialog);
    dialog.onclose = () => {
      retire(dialog);
      resolve(ok || dialog.returnValue === 'ok');
    };
    dialog.showModal();
    (options.cancelDefault ? cancelKey : okKey).focus();
  });
}

/** What the update dialog shows: the versions, the notes between them, the page and the note under the keys. */
export interface UpdateDialogOptions {
  current: string;
  latest: string;
  /** CHANGELOG.md sections between current and latest, newest first; empty = point at the page. */
  notes: { version: string; date?: string; items: string[] }[];
  /** The release page; clicked, it goes to onLink. */
  page: string;
  /** What pressing the primary key does (download, verify, restart; sessions that drop), or why it cannot. */
  note: string;
  /** The primary key's label: "Update now", or "Open release page" when this copy cannot update itself. */
  okLabel: string;
  onLink: (url: string) => void;
}

/** Inline `code` spans of a changelog line become <code>; everything else is text. */
function noteLine(text: string): HTMLLIElement {
  const li = el('li');
  const parts = text.split('`');
  parts.forEach((part, i) => {
    if (!part) return;
    li.append(i % 2 ? el('code', undefined, part) : document.createTextNode(part));
  });
  return li;
}

/**
 * The "new version" dialog: a table of Version (current → latest), Change log (the
 * releases between them, each with its date and bullets, in a scrolling box), Link (the
 * release page) and Note. Resolves true when the primary key is pressed.
 */
export function updateDialog(title: string, o: UpdateDialogOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = el('dialog', 'modal update');
    const form = el('form');
    form.method = 'dialog';
    form.append(head(title, dialog));
    const grid = el('div', 'update-grid');
    const row = (label: string, body: HTMLElement): void => {
      grid.append(el('div', 'update-label', label), body);
    };
    const versions = el('div', 'update-versions');
    versions.append(el('span', 'update-current', o.current), el('span', 'update-arrow', '→'), el('span', 'update-latest', o.latest));
    row('Version', versions);
    const notes = el('div', 'update-notes');
    if (o.notes.length) {
      for (const r of o.notes) {
        notes.append(el('h3', undefined, r.date ? `${r.version} · ${r.date}` : r.version));
        const ul = el('ul');
        for (const item of r.items) ul.append(noteLine(item));
        notes.append(ul);
      }
    } else {
      notes.append(el('p', 'note', 'The change log could not be read; the release page has it.'));
    }
    row('Change log', notes);
    const link = el('a', 'update-link', o.page);
    link.href = o.page;
    link.title = 'Open the release page in your browser';
    link.onclick = (ev) => {
      ev.preventDefault();
      o.onLink(o.page);
    };
    const linkBox = el('div');
    linkBox.append(link);
    row('Link', linkBox);
    row('Note', el('div', 'update-note', o.note));
    form.append(grid);
    const buttons = el('div', 'buttons');
    let ok = false;
    const okKey = submitKey(o.okLabel);
    okKey.value = 'ok';
    buttons.append(keyButton('Cancel', 'grey', () => dialog.close(), 'cancel'), okKey);
    form.append(buttons);
    form.onsubmit = () => {
      ok = true;
    };
    dialog.append(form);
    document.body.append(dialog);
    dialog.onclose = () => {
      retire(dialog);
      resolve(ok || dialog.returnValue === 'ok');
    };
    dialog.showModal();
    okKey.focus();
  });
}

export function messageDialog(title: string, lines: string[]): Promise<void> {
  return new Promise((resolve) => {
    const dialog = el('dialog', 'modal');
    const form = el('form');
    form.method = 'dialog';
    form.append(head(title, dialog, 'Close (Esc)'));
    for (const l of lines) form.append(el('p', undefined, l));
    const buttons = el('div', 'buttons');
    const ok = keyButton('OK', 'green', () => undefined, 'primary');
    ok.type = 'submit';
    buttons.append(ok);
    form.append(buttons);
    dialog.append(form);
    document.body.append(dialog);
    dialog.onclose = () => {
      retire(dialog);
      resolve();
    };
    dialog.showModal();
    ok.focus();
  });
}

/** A button of the icon list dialog: `id` comes back as the action, the icon decides the look. */
export interface IconAction {
  id: string;
  /** Tooltip and accessible name. */
  label: string;
  icon: ActionIconName;
  /** Colour on hover: play is green, edit yellow, delete red. */
  tone?: ActionTone;
}

function iconButton(a: IconAction): HTMLButtonElement {
  const b = actionButton(a.icon, a.label, a.tone);
  b.dataset.action = a.id;
  return b;
}

/**
 * A list with icon buttons on each row, a row of icon buttons under the title (what the
 * bottom buttons of listDialog do) and an ESC key in the corner. Resolves with the row
 * index and the action id ({ row: -1 } for a top button), or undefined for Esc.
 */
export function iconListDialog(
  title: string,
  rows: string[],
  rowActions: IconAction[],
  topActions: IconAction[],
  empty = 'Nothing here yet.',
): Promise<{ row: number; action: string } | undefined> {
  return new Promise((resolve) => {
    const dialog = el('dialog', 'modal list-dialog icon-list icon-actions');
    const form = el('form');
    form.method = 'dialog';
    let result: { row: number; action: string } | undefined;
    const pick = (row: number, action: string) => (): void => {
      result = { row, action };
      dialog.close();
    };
    const tools = el('div', 'top-actions');
    for (const a of topActions) {
      const b = iconButton(a);
      b.onclick = pick(-1, a.id);
      tools.append(b);
    }
    const list = el('ul', 'list-rows');
    if (!rows.length) list.append(el('li', 'empty', empty));
    rows.forEach((text, i) => {
      const li = el('li');
      li.append(el('span', 'text', text));
      for (const a of rowActions) {
        const b = iconButton(a);
        b.onclick = pick(i, a.id);
        li.append(b);
      }
      list.append(li);
    });
    form.append(head(title, dialog, 'Close (Esc)'), tools, list);
    // Enter must not submit (and close) the form; the buttons do everything.
    form.onsubmit = (ev) => ev.preventDefault();
    // Focus starts on the form, not on a button: a button focused by script counts as
    // keyboard focus and would open with its hover ring lit. Tab reaches the buttons.
    form.tabIndex = -1;
    dialog.append(form);
    document.body.append(dialog);
    dialog.onclose = () => {
      retire(dialog);
      resolve(result);
    };
    dialog.showModal();
    form.focus();
  });
}

/**
 * A list with buttons on each row and along the bottom. Resolves with the row index
 * and the action label ({ row: -1 } for a bottom button), or undefined for Close.
 */
export function listDialog(
  title: string,
  note: string,
  rows: string[],
  rowActions: string[],
  bottomActions: string[],
  empty = 'Nothing here yet.',
): Promise<{ row: number; action: string } | undefined> {
  return new Promise((resolve) => {
    const dialog = el('dialog', 'modal list-dialog');
    const form = el('form');
    form.method = 'dialog';
    form.append(head(title, dialog, 'Close (Esc)'));
    if (note) form.append(el('p', 'note', note));
    let result: { row: number; action: string } | undefined;
    const pick = (row: number, action: string) => (): void => {
      result = { row, action };
      dialog.close();
    };
    const list = el('ul', 'list-rows');
    if (!rows.length) list.append(el('li', 'empty', empty));
    rows.forEach((text, i) => {
      const li = el('li');
      li.append(el('span', 'text', text));
      for (const a of rowActions) li.append(keyButton(a, primaryTone(a) === 'red' ? 'red' : 'grey', pick(i, a), 'small'));
      list.append(li);
    });
    form.append(list);
    const buttons = el('div', 'buttons');
    for (const a of bottomActions) buttons.append(keyButton(a, 'grey', pick(-1, a)));
    const close = keyButton('Close', 'green', () => undefined, 'primary');
    close.type = 'submit';
    buttons.append(close);
    form.append(buttons);
    dialog.append(form);
    document.body.append(dialog);
    dialog.onclose = () => {
      retire(dialog);
      resolve(result);
    };
    dialog.showModal();
    close.focus();
  });
}

export interface CheckRow {
  label: string;
  detail?: string;
  /** A short mark after the label ("replaces the saved one"). */
  tag?: string;
  /** Starts ticked unless false. */
  checked?: boolean;
}

/** A list of check boxes with All / None; resolves with the indexes ticked, or undefined when cancelled. */
export function checkListDialog(title: string, note: string, rows: CheckRow[], okLabel = 'OK'): Promise<number[] | undefined> {
  return new Promise((resolve) => {
    const dialog = el('dialog', 'modal list-dialog');
    const form = el('form');
    form.method = 'dialog';
    form.append(head(title, dialog));
    if (note) form.append(el('p', 'note', note));
    const list = el('ul', 'list-rows check-rows');
    const boxes: HTMLInputElement[] = [];
    for (const row of rows) {
      const li = el('li');
      const label = el('label', 'check');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = row.checked !== false;
      boxes.push(box);
      const text = el('span', 'text');
      text.append(el('span', 'label', row.label));
      if (row.tag) text.append(el('span', 'tag', row.tag));
      if (row.detail) text.append(el('span', 'detail', row.detail));
      label.append(box, text);
      li.append(label);
      list.append(li);
    }
    form.append(list);
    const buttons = el('div', 'buttons');
    const setAll = (on: boolean) => (): void => boxes.forEach((b) => (b.checked = on));
    for (const [name, on] of [['All', true], ['None', false]] as const) buttons.append(keyButton(name, 'blue', setAll(on), 'small'));
    const ok = submitKey(okLabel);
    buttons.append(keyButton('Cancel', 'grey', () => dialog.close(), 'cancel'), ok);
    form.append(buttons);
    let result: number[] | undefined;
    form.onsubmit = () => {
      result = boxes.map((b, i) => (b.checked ? i : -1)).filter((i) => i >= 0);
    };
    dialog.append(form);
    document.body.append(dialog);
    dialog.onclose = () => {
      retire(dialog);
      resolve(result);
    };
    dialog.showModal();
    ok.focus();
  });
}

/**
 * A message with a row of keys; resolves with the label pressed, or undefined when the
 * dialog is dismissed (Esc, or the Cancel key it always has). The last button is the
 * primary one.
 */
export function choiceDialog(title: string, lines: string[], buttons: string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    const dialog = el('dialog', 'modal');
    const form = el('form');
    form.method = 'dialog';
    form.append(head(title, dialog));
    for (const l of lines) form.append(el('p', undefined, l));
    const row = el('div', 'buttons');
    let result: string | undefined;
    row.append(keyButton('Cancel', 'grey', () => dialog.close(), 'cancel'));
    buttons.forEach((label, i) => {
      const last = i === buttons.length - 1;
      const tone: KeyTone = last ? primaryTone(label) : primaryTone(label) === 'red' ? 'red' : 'blue';
      const b = keyButton(
        label,
        tone,
        () => {
          result = label;
          dialog.close();
        },
        last ? 'primary' : '',
      );
      row.append(b);
    });
    form.append(row);
    form.onsubmit = (ev) => ev.preventDefault();
    dialog.append(form);
    document.body.append(dialog);
    dialog.onclose = () => {
      retire(dialog);
      resolve(result);
    };
    dialog.showModal();
    (row.lastElementChild as HTMLButtonElement | null)?.focus();
  });
}

/** Where a download goes ('downloads', 'desktop', or a folder that was picked) and whether text is saved as UTF-8. */
export interface DownloadChoice {
  dest: string;
  utf8: boolean;
}

/**
 * Download... as ACS has it: the Downloads folder, the Desktop, or a location to specify
 * (Browse asks the system for a folder), and "Save to UTF-8 text file". Resolves with the
 * choice, or undefined when cancelled. `last` is what was chosen the time before.
 */
export function downloadDialog(what: string, pickFolder: () => Promise<string>, last?: DownloadChoice): Promise<DownloadChoice | undefined> {
  return new Promise((resolve) => {
    const dialog = el('dialog', 'modal download');
    const form = el('form');
    form.method = 'dialog';
    form.append(head('Download', dialog), el('p', 'note', what));
    const group = el('fieldset', 'radios');
    group.append(el('legend', undefined, 'Save to'));
    let folder = last && last.dest !== 'downloads' && last.dest !== 'desktop' ? last.dest : '';
    const radio = (value: string, text: string): HTMLInputElement => {
      const label = el('label', 'check');
      const input = el('input');
      input.type = 'radio';
      input.name = 'download-dest';
      input.value = value;
      label.append(input, document.createTextNode(` ${text}`));
      group.append(label);
      return input;
    };
    const downloads = radio('downloads', 'Downloads folder');
    const desktop = radio('desktop', 'Desktop');
    const other = radio('other', 'Specify a location');
    const row = el('div', 'browse');
    const where = el('input');
    where.type = 'text';
    where.readOnly = true;
    where.value = folder;
    where.placeholder = 'No folder picked';
    where.setAttribute('aria-label', 'Folder');
    const browse = keyButton(
      'Browse…',
      'blue',
      () => {
        void pickFolder().then((dir) => {
          if (!dir) return;
          folder = dir;
          where.value = dir;
          other.checked = true;
        });
      },
      'small',
    );
    row.append(where, browse);
    group.append(row);
    (last?.dest === 'desktop' ? desktop : folder ? other : downloads).checked = true;
    const utf8Label = el('label', 'check');
    const utf8 = el('input');
    utf8.type = 'checkbox';
    utf8.checked = !!last?.utf8;
    utf8Label.append(utf8, document.createTextNode(' Save to UTF-8 text file'));
    utf8Label.title = 'Reads each file in its code page (EBCDIC included) and writes it as UTF-8 text. Folders and files that are not text are copied as they are.';
    const buttons = el('div', 'buttons');
    buttons.append(keyButton('Cancel', 'grey', () => dialog.close(), 'cancel'), submitKey('Download'));
    form.append(group, utf8Label, buttons);
    dialog.append(form);
    document.body.append(dialog);
    let result: DownloadChoice | undefined;
    form.onsubmit = (ev) => {
      if (other.checked && !folder) {
        // Nothing picked yet: Browse first, the dialog stays.
        ev.preventDefault();
        browse.click();
        return;
      }
      result = { dest: desktop.checked ? 'desktop' : other.checked ? folder : 'downloads', utf8: utf8.checked };
    };
    dialog.onclose = () => {
      retire(dialog);
      resolve(result);
    };
    dialog.showModal();
    (buttons.lastElementChild as HTMLButtonElement | null)?.focus();
  });
}
