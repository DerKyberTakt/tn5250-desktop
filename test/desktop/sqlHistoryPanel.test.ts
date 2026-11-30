// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SqlResult } from '../../src/desktop/bridge';
import { SqlHistory, type HistoryEntry } from '../../src/desktop/sqlHistory';
import { openHistoryPanel, whenText } from '../../src/desktop/sqlHistoryPanel';
import { SqlTab } from '../../src/desktop/sqlTab';

const NOW = new Date(2026, 10, 26, 12, 0).getTime();
const when = (d: number, h = 9): number => new Date(2026, 10, d, h, 30).getTime();
const entry = (id: string, t: number, over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id,
  text: `SELECT ${id} FROM T`,
  at: t,
  connection: 'JSMITH@PUB400.COM',
  outcome: 'Loaded 1 row in 3 ms. End of data.',
  failed: false,
  ...over,
});

beforeEach(() => {
  document.body.replaceChildren();
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
  window.go = { main: { App: {} as never } };
});

const panel = (): HTMLDialogElement | null => document.querySelector('dialog.sql-history');
const headings = (): string[] => [...document.querySelectorAll('.sql-history .history-group h3')].map((h) => h.textContent ?? '');
const rows = (): string[] => [...document.querySelectorAll('.sql-history .history-text')].map((p) => p.textContent ?? '');
const filterBox = (): HTMLInputElement => document.querySelector('.sql-history .history-filter')!;
const scopeBox = (): HTMLSelectElement => document.querySelector('.sql-history .history-scope')!;
const type = (box: HTMLInputElement, text: string): void => {
  box.value = text;
  box.dispatchEvent(new Event('input'));
};

async function seeded(list: HistoryEntry[]): Promise<SqlHistory> {
  const h = new SqlHistory(1000, () => NOW);
  window.go = { main: { App: { SqlHistoryLoad: async () => JSON.stringify({ version: 1, entries: list }), SqlHistorySave: async () => undefined } as never } };
  await h.load();
  return h;
}

describe('the history panel', () => {
  const noop = { use: () => undefined, runAgain: () => undefined };

  it('groups the statements under their headings, newest first, with time and outcome', async () => {
    const history = await seeded([
      entry('a', when(26, 11)),
      entry('b', when(25), { outcome: 'SQL0204: B in S type *FILE not found.', failed: true }),
      entry('c', when(24)),
      entry('d', new Date(2025, 0, 2, 8, 0).getTime()),
    ]);
    void openHistoryPanel({ history, connection: 'JSMITH@PUB400.COM', now: () => NOW, ...noop });
    expect(panel()?.hasAttribute('open')).toBe(true);
    expect(headings()).toEqual(['Today', 'Yesterday', 'Tuesday', 'Older']);
    expect(rows()).toEqual(['SELECT a FROM T', 'SELECT b FROM T', 'SELECT c FROM T', 'SELECT d FROM T']);
    const second = document.querySelectorAll('.sql-history .history-row')[1]!;
    expect(second.classList.contains('failed')).toBe(true);
    expect(second.querySelector('.outcome.error')?.textContent).toBe('SQL0204: B in S type *FILE not found.');
    expect(document.querySelector('.sql-history .history-row .when')?.textContent).toBe('11:30');
  });

  it('formats the time of a statement: clock today, date before, year when not this year', () => {
    expect(whenText(when(26, 8), NOW)).toBe('08:30');
    expect(whenText(when(25, 16), NOW)).toBe('Nov 25 16:30');
    expect(whenText(new Date(2025, 11, 31, 23, 5).getTime(), NOW)).toBe('2025 Dec 31 23:05');
  });

  it('filters while typing and says when nothing matches', async () => {
    const history = await seeded([entry('a', when(26), { text: 'select * from ORDERS' }), entry('b', when(26), { text: 'update CUSTOMERS set x = 1' })]);
    void openHistoryPanel({ history, connection: 'JSMITH@PUB400.COM', now: () => NOW, ...noop });
    type(filterBox(), 'customers');
    expect(rows()).toEqual(['update CUSTOMERS set x = 1']);
    type(filterBox(), 'zzz');
    expect(rows()).toEqual([]);
    expect(document.querySelector('.sql-history .history-empty')?.textContent).toBe('No statement matches.');
    type(filterBox(), '');
    expect(rows()).toHaveLength(2);
  });

  it('shows this connection first and every connection on request', async () => {
    const history = await seeded([entry('mine', when(26, 10)), entry('theirs', when(26, 9), { connection: 'OTHER@HOST2' })]);
    void openHistoryPanel({ history, connection: 'JSMITH@PUB400.COM', now: () => NOW, ...noop });
    expect(scopeBox().value).toBe('this');
    expect(rows()).toEqual(['SELECT mine FROM T']);
    scopeBox().value = 'all';
    scopeBox().dispatchEvent(new Event('change'));
    expect(rows()).toEqual(['SELECT mine FROM T', 'SELECT theirs FROM T']);
    expect([...document.querySelectorAll('.sql-history .history-meta .conn')].map((c) => c.textContent)).toEqual(['JSMITH@PUB400.COM', 'OTHER@HOST2']);
  });

  it('a click on a statement hands it back and closes; the play icon asks to run it again', async () => {
    const history = await seeded([entry('a', when(26, 11)), entry('b', when(26, 10))]);
    const use = vi.fn();
    const runAgain = vi.fn();
    const closed = openHistoryPanel({ history, connection: 'JSMITH@PUB400.COM', now: () => NOW, use, runAgain });
    (document.querySelectorAll('.sql-history .history-body')[1] as HTMLButtonElement).click();
    await closed;
    expect(use).toHaveBeenCalledWith('SELECT b FROM T');
    expect(runAgain).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
    const again = openHistoryPanel({ history, connection: 'JSMITH@PUB400.COM', now: () => NOW, use, runAgain });
    (document.querySelector('.sql-history .history-again') as HTMLButtonElement).click();
    await again;
    expect(runAgain).toHaveBeenCalledWith('SELECT a FROM T');
  });

  it('deletes one statement from the list at once', async () => {
    const history = await seeded([entry('a', when(26, 11)), entry('b', when(26, 10))]);
    void openHistoryPanel({ history, connection: 'JSMITH@PUB400.COM', now: () => NOW, ...noop });
    (document.querySelector('.sql-history .history-delete') as HTMLButtonElement).click();
    expect(rows()).toEqual(['SELECT b FROM T']);
    expect(history.entries.map((e) => e.id)).toEqual(['b']);
  });

  it('Clear all asks first: Cancel keeps everything, the confirmation empties the history', async () => {
    const history = await seeded([entry('a', when(26)), entry('b', when(25))]);
    void openHistoryPanel({ history, connection: 'JSMITH@PUB400.COM', now: () => NOW, ...noop });
    const clear = document.querySelector('.sql-history .history-clear') as HTMLButtonElement;
    clear.click();
    const confirm = (): HTMLDialogElement => document.querySelector('dialog.modal:not(.sql-history)') as HTMLDialogElement;
    expect(confirm()).not.toBeNull();
    (confirm().querySelector('button.esc') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    expect(history.entries).toHaveLength(2);
    clear.click();
    // jsdom does not submit a method=dialog form by itself: do what the browser does.
    confirm().querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    confirm().close();
    await new Promise((r) => setTimeout(r, 0));
    expect(history.entries).toEqual([]);
    expect(rows()).toEqual([]);
    expect(document.querySelector('.sql-history .history-empty')?.textContent).toBe('No statement has run yet.');
    expect(clear.disabled).toBe(true);
  });
});

describe('closing the panel', () => {
  const noop = { use: () => undefined, runAgain: () => undefined };
  // jsdom does not carry out a method=dialog submit: do what the browser does (a submit nobody
  // cancelled closes the dialog), so a handler that cancels the submit has the same effect here.
  const browserSubmit = (ev: Event): void => {
    const form = ev.target as HTMLFormElement;
    queueMicrotask(() => {
      if (!ev.defaultPrevented && form.method === 'dialog') form.closest('dialog')?.close();
    });
  };
  beforeEach(() => document.addEventListener('submit', browserSubmit));
  afterEach(() => document.removeEventListener('submit', browserSubmit));
  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
  const confirm = (): HTMLDialogElement => document.querySelector('dialog.modal:not(.sql-history)') as HTMLDialogElement;
  const esc = (): HTMLButtonElement => document.querySelector('.sql-history .head button.esc') as HTMLButtonElement;
  const pressEscKey = (d: HTMLDialogElement): void => {
    // The browser answers Esc on a modal dialog with a cancel event, then close.
    if (d.dispatchEvent(new Event('cancel', { cancelable: true }))) d.close();
  };

  it('has no Close button; the corner key closes it with the mouse', async () => {
    const history = await seeded([entry('a', when(26))]);
    const closed = openHistoryPanel({ history, connection: 'JSMITH@PUB400.COM', now: () => NOW, ...noop });
    expect([...document.querySelectorAll('.sql-history .buttons button')].map((b) => b.textContent)).toEqual(['Clear all']);
    expect(document.querySelector('.sql-history button[type="submit"]')).toBeNull();
    expect(esc().getAttribute('aria-label')).toBe('Close');
    esc().click();
    await closed;
    expect(panel()).toBeNull();
  });

  it('after Clear all is confirmed, the corner key and Esc still close it', async () => {
    for (const how of ['corner', 'esc'] as const) {
      const history = await seeded([entry('a', when(26)), entry('b', when(25))]);
      const closed = openHistoryPanel({ history, connection: 'JSMITH@PUB400.COM', now: () => NOW, ...noop });
      (document.querySelector('.sql-history .history-clear') as HTMLButtonElement).click();
      // The confirmation's own button submits its form; the browser then closes it.
      (confirm().querySelector('button[type="submit"]') as HTMLButtonElement).click();
      await tick();
      expect(history.entries).toEqual([]);
      expect(confirm()).toBeNull();
      expect(panel()?.hasAttribute('open')).toBe(true);
      if (how === 'corner') esc().click();
      else pressEscKey(panel()!);
      await closed;
      expect(panel()).toBeNull();
    }
  });

  it('Enter in the filter field does not close the panel', async () => {
    const history = await seeded([entry('a', when(26))]);
    void openHistoryPanel({ history, connection: 'JSMITH@PUB400.COM', now: () => NOW, ...noop });
    const form = document.querySelector('.sql-history form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await tick();
    expect(panel()?.hasAttribute('open')).toBe(true);
  });
});

/** A database host server that answers every statement: SELECT with a row, anything else with an error. */
function fakeHost() {
  const ok = (): SqlResult => ({ kind: 'count', more: false, updateCount: 1, messages: [], elapsedMs: 4 });
  const bad = (): SqlResult => ({ kind: 'error', more: false, updateCount: 0, messages: [{ id: 'SQL0104', code: -104, severity: 0, text: 'Token BOOM was not valid.' }], elapsedMs: 2 });
  const app = {
    SqlConnect: vi.fn(async () => 'S1'),
    SqlClose: vi.fn(async () => undefined),
    SqlCancel: vi.fn(async () => undefined),
    SqlInfo: vi.fn(async () => ({ transport: 'database', release: 'V7R5M0', job: '1/U/J', ccsid: 37, warnings: [] })),
    SqlRun: vi.fn(async (_id: string, stmt: string) => (/boom/i.test(stmt) ? bad() : ok())),
    SqlHistoryLoad: vi.fn(async () => ''),
    SqlHistorySave: vi.fn(async () => undefined),
  };
  window.go = { main: { App: app as never } };
  window.runtime = { EventsOn: () => () => undefined } as never;
  Element.prototype.scrollIntoView = () => undefined;
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) };
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as never;
  Range.prototype.getBoundingClientRect = () => rect as never;
  return app;
}

describe('the History key of the SQL tool bar', () => {
  const host = { notify: vi.fn(), log: vi.fn(), changed: vi.fn() };
  const request = { host: 'pub400.com', tls: false, trustAnyCertificate: false, user: 'jsmith', password: 'x', timeoutMs: 1000, naming: 'sql', defaultSchema: '' };
  let app: ReturnType<typeof fakeHost>;
  let history: SqlHistory;
  beforeEach(() => {
    app = fakeHost();
    history = new SqlHistory();
  });
  afterEach(() => vi.useRealTimers());

  async function openTab(): Promise<SqlTab> {
    const tab = new SqlTab(host, request, undefined, undefined, history);
    document.body.append(tab.frame);
    await tab.start();
    return tab;
  }
  const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
  const key = (tab: SqlTab): HTMLButtonElement => tab.frame.querySelector('.sql-top button.history')!;

  it('has the key, and a run is kept with its time, connection and outcome line (never the rows)', async () => {
    const tab = await openTab();
    expect(key(tab).title).toMatch(/history/i);
    tab.setScript('UPDATE T SET A = 1;\nSELECT BOOM FROM T;');
    await tab.runAll();
    await flush();
    const got = history.entries.map((e) => [e.text, e.connection, e.outcome, e.failed]);
    expect(got).toEqual([
      ['SELECT BOOM FROM T', 'JSMITH@PUB400.COM', 'SQL0104 (SQLCODE -104): Token BOOM was not valid. · 2 ms', true],
      ['UPDATE T SET A = 1', 'JSMITH@PUB400.COM', '1 row affected in 4 ms.', false],
    ]);
    expect(history.entries[0]!.at).toBeGreaterThan(0);
    expect(app.SqlHistorySave).toHaveBeenCalled();
    expect(Object.keys(history.entries[0]!).sort()).toEqual(['at', 'connection', 'failed', 'id', 'outcome', 'text']);
  });

  it('opens the panel; a click on a statement puts it at the end of the script', async () => {
    await history.add('SELECT NAME FROM CUSTOMERS', 'JSMITH@PUB400.COM', 'Loaded 2 rows in 9 ms. End of data.', false);
    const tab = await openTab();
    tab.setScript('SELECT 1 FROM SYSIBM.SYSDUMMY1');
    key(tab).click();
    expect(panel()?.hasAttribute('open')).toBe(true);
    expect(rows()).toEqual(['SELECT NAME FROM CUSTOMERS']);
    (document.querySelector('.sql-history .history-body') as HTMLButtonElement).click();
    await flush();
    // The unfinished statement above is closed with a semicolon so the two stay apart.
    expect(tab.snapshot().script).toBe('SELECT 1 FROM SYSIBM.SYSDUMMY1;\n\nSELECT NAME FROM CUSTOMERS;\n');
    expect(app.SqlRun).not.toHaveBeenCalled();
  });

  it('Run again puts the statement at the end and runs only that one', async () => {
    await history.add('UPDATE T SET B = 2', 'JSMITH@PUB400.COM', '1 row affected in 4 ms.', false);
    const tab = await openTab();
    tab.setScript('SELECT 1 FROM SYSIBM.SYSDUMMY1;');
    key(tab).click();
    (document.querySelector('.sql-history .history-again') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(app.SqlRun).toHaveBeenCalledTimes(1);
    expect(app.SqlRun).toHaveBeenCalledWith('S1', 'UPDATE T SET B = 2', 100);
    expect(tab.snapshot().script).toBe('SELECT 1 FROM SYSIBM.SYSDUMMY1;\n\nUPDATE T SET B = 2;\n');
    // The run it caused is in the history too, now on top.
    expect(history.entries[0]!.text).toBe('UPDATE T SET B = 2');
  });

  it('a shell line is appended as it is, without a semicolon', async () => {
    await history.add('ls -l /home', 'JSMITH@PUB400.COM', 'Output: 1 line in 9 ms.', false);
    const tab = await openTab();
    key(tab).click();
    (document.querySelector('.sql-history .history-body') as HTMLButtonElement).click();
    await flush();
    expect(tab.snapshot().script).toBe('ls -l /home\n');
  });
});
