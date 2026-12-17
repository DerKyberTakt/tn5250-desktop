import { confirmDialog, escButton, keyButton, retire } from './dialogs';
import { actionButton } from './icons';
import { filterHistory, groupHistory, type HistoryEntry, type SqlHistory } from './sqlHistory';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export interface HistoryPanelOptions {
  history: SqlHistory;
  /** USER@host of the tab; "this connection" matches it. */
  connection: string;
  /** Puts the statement back into the editor (at the end). */
  use(text: string): void;
  /** Puts the statement into the editor and runs it. */
  runAgain(text: string): void;
  /** The clock, for the headings (tests). */
  now?: () => number;
}

const pad = (n: number): string => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "14:32" for today, "Nov 27 14:32" for another day of this year, "2025 Nov 27 14:32" before. */
export function whenText(at: number, now: number): string {
  const d = new Date(at);
  const n = new Date(now);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === n.toDateString()) return time;
  const day = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === n.getFullYear() ? `${day} ${time}` : `${d.getFullYear()} ${day} ${time}`;
}

/**
 * The history panel of Run SQL Scripts: statements grouped Today / Yesterday / weekday /
 * Last week / Earlier this month / Last month / Older, a filter field, this connection or
 * all connections. A click on a statement puts it back into the editor; the play icon runs
 * it again, the trash can deletes it, Clear all empties the history after a confirmation.
 * Resolves when the panel is closed.
 */
export function openHistoryPanel(o: HistoryPanelOptions): Promise<void> {
  return new Promise((resolve) => {
    const now = o.now ?? Date.now;
    const dialog = el('dialog', 'modal sql-history icon-actions');
    const form = el('form');
    form.method = 'dialog';
    // Enter in the filter field must not submit (and close) the form.
    form.onsubmit = (ev) => ev.preventDefault();

    const head = el('div', 'head');
    const corner = escButton(() => dialog.close(), 'Close (Esc)');
    corner.setAttribute('aria-label', 'Close');
    head.append(el('h2', undefined, 'SQL history'), corner);

    const filter = el('input', 'history-filter');
    filter.type = 'search';
    filter.placeholder = 'Filter statements';
    filter.setAttribute('aria-label', 'Filter statements');
    const scope = el('select', 'history-scope');
    scope.setAttribute('aria-label', 'Connections');
    for (const [v, t] of [
      ['this', `This connection (${o.connection})`],
      ['all', 'All connections'],
    ] as const) {
      const opt = el('option', undefined, t);
      opt.value = v;
      scope.append(opt);
    }
    const tools = el('div', 'history-tools');
    tools.append(filter, scope);

    const list = el('div', 'history-list');
    const empty = (text: string): HTMLParagraphElement => el('p', 'history-empty', text);

    const act = (entry: HistoryEntry, run: boolean): void => {
      dialog.close();
      if (run) o.runAgain(entry.text);
      else o.use(entry.text);
    };

    const render = (): void => {
      const all = o.history.entries;
      const inScope = scope.value === 'all' ? all : all.filter((e) => e.connection === o.connection);
      const shown = filterHistory(inScope, filter.value);
      list.replaceChildren();
      clearAll.disabled = all.length === 0;
      if (!shown.length) {
        list.append(empty(all.length === 0 ? 'No statement has run yet.' : 'No statement matches.'));
        return;
      }
      const t = now();
      for (const section of groupHistory(shown, t)) {
        const group = el('section', 'history-group');
        group.dataset.group = section.title;
        group.append(el('h3', undefined, section.title));
        for (const e of section.entries) {
          const row = el('div', `history-row${e.failed ? ' failed' : ''}`);
          row.dataset.id = e.id;
          const body = el('button', 'history-body');
          body.type = 'button';
          body.title = 'Put this statement back into the script';
          const text = el('pre', 'history-text', e.text);
          const meta = el('span', 'history-meta');
          meta.append(el('span', 'when', whenText(e.at, t)));
          if (scope.value === 'all') meta.append(el('span', 'conn', e.connection));
          meta.append(el('span', e.failed ? 'outcome error' : 'outcome ok', e.outcome));
          body.append(text, meta);
          body.addEventListener('click', () => act(e, false));
          const again = actionButton('play', 'Run this statement again', 'green');
          again.classList.add('history-again');
          again.addEventListener('click', () => act(e, true));
          const del = actionButton('trash', 'Delete this statement from the history', 'red');
          del.classList.add('history-delete');
          del.addEventListener('click', () => void o.history.remove(e.id));
          row.append(body, again, del);
          group.append(row);
        }
        list.append(group);
      }
    };

    const clearAll = keyButton('Clear all', 'red', () => {
      void (async () => {
        if (await confirmDialog('Clear the SQL history', 'Every statement in the history is deleted, for every connection. This cannot be undone.', 'Delete all')) await o.history.clear();
      })();
    });
    clearAll.classList.add('history-clear');
    // No Close key: the ESC key in the corner and the Esc key close the panel. A submit key
    // here could not: form.onsubmit above cancels every submit (so Enter in the filter field
    // does not close it), and with it the method=dialog submit a Close key relied on.
    const buttons = el('div', 'buttons');
    buttons.append(clearAll);

    filter.addEventListener('input', render);
    scope.addEventListener('change', render);
    const stop = o.history.onChange(render);
    form.append(head, tools, list, buttons);
    dialog.append(form);
    document.body.append(dialog);
    dialog.onclose = () => {
      stop();
      retire(dialog);
      resolve();
    };
    render();
    dialog.showModal();
    filter.focus();
    // Statements another window saved meanwhile show up when the file has been read.
    void o.history.load();
  });
}
