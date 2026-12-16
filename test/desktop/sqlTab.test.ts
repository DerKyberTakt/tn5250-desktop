// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SqlResult } from '../../src/desktop/bridge';
import { SqlTab, outcomeText } from '../../src/desktop/sqlTab';

/** A fake database host server behind window.go: answers by the first word of the statement. */
function fakeHost() {
  let pending: ((r: SqlResult) => void) | undefined;
  const rows = (n: number, from = 1): (string | null)[][] => Array.from({ length: n }, (_, i) => [String(from + i), i % 2 ? null : `name ${from + i}`]);
  const columns = [
    { name: 'ID', type: 'INTEGER', length: 10, scale: 0, nullable: false },
    { name: 'NAME', type: 'VARCHAR', length: 20, scale: 0, nullable: true },
  ];
  const answer = (stmt: string): SqlResult => {
    const word = stmt.trim().split(/\s+/)[0]!.toUpperCase();
    switch (word) {
      case 'SELECT':
        return { kind: 'rows', columns, rows: rows(2), more: true, cursor: 'db', updateCount: 0, messages: [], elapsedMs: 12 };
      case 'DELETE':
        return { kind: 'count', more: false, updateCount: 3, messages: [], elapsedMs: 24 };
      case 'CREATE':
        return { kind: 'none', more: false, updateCount: 0, messages: [], elapsedMs: 7 };
      default:
        return { kind: 'error', more: false, updateCount: 0, messages: [{ id: '42704', code: -204, severity: 0, text: 'NOPE in QGPL type *FILE not found.' }], elapsedMs: 5 };
    }
  };
  const app = {
    SqlConnect: vi.fn(async () => 'S1'),
    SqlClose: vi.fn(async () => undefined),
    SqlCancel: vi.fn(async () => undefined),
    SqlInfo: vi.fn(async () => ({ transport: 'database', release: 'V7R5M0', job: '726603/QUSER/QZDASOINIT', ccsid: 37, warnings: [], database: 'PUB400', schema: 'JSMITH', path: '"QSYS","QSYS2"' })),
    SqlRun: vi.fn((_id: string, stmt: string) => {
      if (stmt.startsWith('WAIT')) return new Promise<SqlResult>((resolve) => (pending = resolve));
      return Promise.resolve(answer(stmt));
    }),
    SqlFetch: vi.fn(async (): Promise<SqlResult> => ({ kind: 'rows', columns, rows: rows(3, 3), more: false, updateCount: 0, messages: [], elapsedMs: 8 })),
    CmdRun: vi.fn(async (): Promise<SqlResult> => ({ kind: 'rows', columns: [{ name: 'OUTPUT', type: 'VARCHAR', length: 378, scale: 0, nullable: false }], rows: [['QSYS'], ['QGPL']], more: false, updateCount: 0, messages: [{ id: '', code: 0, severity: 0, text: 'Output: spooled file QPDSPLIB, 2 lines.' }], elapsedMs: 30 })),
    QshRun: vi.fn(async (_id: string, _command: string): Promise<SqlResult> => ({ kind: 'rows', columns: [{ name: 'output', type: 'VARCHAR', length: 0, scale: 0, nullable: false }], rows: [['a.txt']], more: false, updateCount: 0, messages: [], elapsedMs: 9 })),
    PaseRun: vi.fn(async (_id: string, _command: string): Promise<SqlResult> => ({ kind: 'rows', columns: [{ name: 'output', type: 'VARCHAR', length: 0, scale: 0, nullable: false }], rows: [['On branch main']], more: false, updateCount: 0, messages: [], elapsedMs: 41 })),
    ClipboardSet: vi.fn(async () => undefined),
    SaveTextFile: vi.fn(async () => true),
    PickFile: vi.fn(async () => 'C:/scripts/month-end.sql'),
    ReadTextFile: vi.fn(async () => 'SELECT * FROM QSYS2.SYSTABLES;'),
  };
  window.go = { main: { App: app as never } };
  window.runtime = { EventsOn: () => () => undefined } as never;
  // jsdom has no layout: the Output pane scrolls its newest line into view, and
  // CodeMirror measures text ranges.
  Element.prototype.scrollIntoView = () => undefined;
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) };
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as never;
  Range.prototype.getBoundingClientRect = () => rect as never;
  return { app, finish: (r: SqlResult) => pending?.(r) };
}

const host = { notify: vi.fn(), log: vi.fn(), changed: vi.fn() };
const request = { host: 'pub400.com', tls: false, trustAnyCertificate: false, user: 'jsmith', password: 'x', timeoutMs: 1000, naming: 'sql', defaultSchema: '' };
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

async function openTab(): Promise<SqlTab> {
  const tab = new SqlTab(host, request);
  document.body.append(tab.frame);
  await tab.start();
  return tab;
}

/** The status line of the pane on show (a result tab). */
const status = (tab: SqlTab): string => tab.frame.querySelector('.sql-pane:not([hidden]) .sql-results-status')?.textContent ?? '';
const foot = (tab: SqlTab): string => tab.frame.querySelector('.sql-foot .sql-foot-left span')!.textContent ?? '';
const last = (tab: SqlTab): string => tab.frame.querySelector('.sql-foot .sql-last')!.textContent ?? '';
const job = (tab: SqlTab): string => tab.frame.querySelector('.sql-job')!.textContent ?? '';
const selectedPane = (tab: SqlTab): string => tab.frame.querySelector('.sql-tabs button[aria-selected="true"], .sql-low-tabs button[aria-selected="true"]')!.firstChild?.textContent ?? '';
const resultTabs = (tab: SqlTab): string[] => [...tab.frame.querySelectorAll('.sql-tabs button[role="tab"]')].map((b) => b.firstChild?.textContent ?? '').filter((t) => t.startsWith('Run'));
const gridRows = (tab: SqlTab): number => tab.frame.querySelectorAll('.sql-pane:not([hidden]) .sql-grid tbody tr').length;
const outputLines = (tab: SqlTab): string[] => [...tab.frame.querySelectorAll('.sql-output .sql-out-line')].map((e) => e.textContent ?? '');
const lastLine = (tab: SqlTab): string => outputLines(tab).at(-1) ?? '';

describe('Run SQL Scripts: one Output pane and numbered Run tabs', () => {
  let fake: ReturnType<typeof fakeHost>;
  beforeEach(() => {
    document.body.replaceChildren();
    fake = fakeHost();
  });
  afterEach(() => vi.useRealTimers());

  it('shows the server job in the foot after sign-on', async () => {
    const tab = await openTab();
    expect(job(tab)).toBe('Connected to relational database PUB400 on pub400.com as JSMITH - 726603/QUSER/QZDASOINIT');
    expect(tab.frame.querySelector('.sql-top .conn')?.textContent).toBe('pub400.com (PUB400)');
    expect(foot(tab)).toBe('Ready');
    expect(selectedPane(tab)).toBe('Output');
  });

  it('the tabs of the runs are out of sight until a statement returns rows, and again after Clear', async () => {
    const tab = await openTab();
    const strip = tab.frame.querySelector('.sql-tabs') as HTMLElement;
    expect(strip.hidden).toBe(true);
    tab.setScript('SELECT * FROM QSYS2.SYSTABLES;');
    await tab.runAll();
    expect(strip.hidden).toBe(false);
    (tab.frame.querySelector('.sql-tabs-clear') as HTMLButtonElement).click();
    expect(strip.hidden).toBe(true);
    expect(selectedPane(tab)).toBe('Output');
  });

  it('Output and Environment sit in the strip above the status line; Environment says what the tab is connected to', async () => {
    const tab = await openTab();
    const low = [...tab.frame.querySelectorAll<HTMLButtonElement>('.sql-low-tabs button[role="tab"]')];
    expect(low.map((b) => b.textContent)).toEqual(['Output', 'Environment']);
    // The strip is the last thing in the lower half, so it lies directly above the foot.
    expect(tab.frame.querySelector('.sql-bottom')?.lastElementChild?.className).toBe('sql-low-tabs');
    low[1]!.click();
    expect(selectedPane(tab)).toBe('Environment');
    const facts = Object.fromEntries([...tab.frame.querySelectorAll('.sql-env tr')].map((tr) => [tr.children[0]!.textContent, tr.children[1]!.textContent]));
    expect(facts).toMatchObject({
      Host: 'pub400.com',
      'Relational database': 'PUB400',
      User: 'JSMITH',
      'Server job': '726603/QUSER/QZDASOINIT',
      Release: 'V7R5M0',
      'Job CCSID': '37',
      Naming: 'SQL (schema.table)',
      'Schema at sign-on': 'JSMITH',
      Connection: 'Database host server',
    });
    low[0]!.click();
    expect(selectedPane(tab)).toBe('Output');
  });

  it('the foot counts the lines of the script and says where the cursor is', async () => {
    const tab = await openTab();
    const pos = (): string => (tab.frame.querySelector('.sql-pos')?.textContent ?? '').replace(/\s+/g, ' ');
    expect(pos()).toBe('Lines: 1 Ln: 1 Col: 1');
    tab.setScript('SELECT *\n  FROM QSYS2.SYSTABLES;\n');
    expect(pos()).toMatch(/^Lines: 3 Ln: \d+ Col: \d+$/);
  });

  it('/help writes the SQL, CL and QSH examples into Output and sends nothing to the host', async () => {
    const tab = await openTab();
    tab.setScript('/help');
    await tab.runAll();
    expect(fake.app.SqlRun).not.toHaveBeenCalled();
    expect(fake.app.QshRun).not.toHaveBeenCalled();
    expect(fake.app.PaseRun).not.toHaveBeenCalled();
    expect(fake.app.CmdRun).not.toHaveBeenCalled();
    expect([...tab.frame.querySelectorAll('.sql-help .sql-help-title')].map((e) => e.textContent)).toEqual(['SQL', 'CL', 'QSH']);
    expect(selectedPane(tab)).toBe('Output');
  });

  it('Enter on a line that says /help shows the examples and takes the line out again', async () => {
    const tab = await openTab();
    tab.setScript('SELECT 1 FROM A;\n/help');
    const content = tab.frame.querySelector('.cm-content') as HTMLElement;
    (tab as unknown as { editor: { setCursor(pos: number): void } }).editor.setCursor(22);
    content.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
    expect(tab.frame.querySelector('.sql-help')).not.toBeNull();
    expect(tab.snapshot().script).toBe('SELECT 1 FROM A;\n');
    expect(fake.app.SqlRun).not.toHaveBeenCalled();
  });

  it('/help beside other statements: the examples are shown and the rest runs', async () => {
    const tab = await openTab();
    tab.setScript('/help\nDELETE FROM B;');
    await tab.runAll();
    expect(tab.frame.querySelector('.sql-help')).not.toBeNull();
    expect(fake.app.SqlRun).toHaveBeenCalledTimes(1);
    expect(fake.app.SqlRun).toHaveBeenLastCalledWith('S1', 'DELETE FROM B', 100);
    expect(fake.app.QshRun).not.toHaveBeenCalled();
    expect(fake.app.PaseRun).not.toHaveBeenCalled();
  });

  it('a SELECT opens Run 1 with the rows and reports it in Output', async () => {
    const tab = await openTab();
    tab.setScript('SELECT * FROM QSYS2.SYSTABLES;');
    await tab.runAll();
    expect(resultTabs(tab)).toEqual(['Run 1']);
    expect(selectedPane(tab)).toBe('Run 1');
    expect(gridRows(tab)).toBe(2);
    expect(status(tab)).toBe('Showing the first 2 rows in 12 ms. The result has more rows: Fetch more or Retrieve all.');
    expect(foot(tab)).toBe('1 of 1 statement ran');
    expect(last(tab)).toBe('✓ Showing the first 2 rows in 12 ms. The result has more rows: Fetch more or Retrieve all · SELECT * FROM QSYS2.SYSTABLES');
    expect(fake.app.SqlRun).toHaveBeenLastCalledWith('S1', 'SELECT * FROM QSYS2.SYSTABLES', 100);
    expect(lastLine(tab)).toBe('✓ Showing the first 2 rows in 12 ms. The result has more rows: Fetch more or Retrieve all. Run 1');
    // The statement is echoed with its keywords coloured.
    expect(tab.frame.querySelector('.sql-out-stmt .sq-kw')?.textContent).toBe('SELECT');
    expect(tab.frame.querySelector('.sql-out-head')?.textContent).toMatch(/] {2}Run All…$/);
  });

  it('Fetch more adds the rows and the time, then says End of data', async () => {
    const tab = await openTab();
    tab.setScript('SELECT * FROM QSYS2.SYSTABLES;');
    await tab.runAll();
    const more = tab.frame.querySelector('.sql-pane:not([hidden]) .sql-result-bar button.more') as HTMLButtonElement;
    expect(more.disabled).toBe(false);
    more.click();
    await tick();
    await tick();
    expect(gridRows(tab)).toBe(5);
    expect(status(tab)).toBe('Loaded 5 rows in 12 ms + 8 ms. End of data.');
    expect(more.disabled).toBe(true);
    expect((tab.frame.querySelector('.sql-pane:not([hidden]) .sql-result-bar button.all') as HTMLButtonElement).disabled).toBe(true);
  });

  it('a DELETE stays in Output with the rows affected and opens no result', async () => {
    const tab = await openTab();
    tab.setScript('SELECT * FROM QSYS2.SYSTABLES;');
    await tab.runAll();
    tab.setScript('DELETE FROM MYLIB.T WHERE ID = 1;');
    await tab.runAll();
    expect(resultTabs(tab)).toEqual(['Run 1']);
    expect(selectedPane(tab)).toBe('Output');
    expect(lastLine(tab)).toBe('✓ 3 rows affected in 24 ms.');
  });

  it('a statement without rows or a count says it ran', async () => {
    const tab = await openTab();
    tab.setScript('CREATE TABLE QTEMP.T (A INT);');
    await tab.runAll();
    expect(lastLine(tab)).toBe('✓ Statement ran in 7 ms.');
  });

  it('an SQL error is reported in Output, which stays on show', async () => {
    const tab = await openTab();
    tab.setScript('SELECT * FROM QSYS2.SYSTABLES;');
    await tab.runAll();
    tab.setScript('DROP TABLE QGPL.NOPE;');
    await tab.runAll();
    expect(selectedPane(tab)).toBe('Output');
    expect(lastLine(tab)).toBe('✗ 42704 (SQLCODE -204): NOPE in QGPL type *FILE not found. · 5 ms');
    expect(foot(tab)).toBe('0 of 1 statement ran');
  });

  it('CL output lines stay inline in Output', async () => {
    const tab = await openTab();
    tab.setScript('CL: DSPLIBL;');
    await tab.runAll();
    expect(resultTabs(tab)).toEqual([]);
    expect(lastLine(tab)).toBe('✓ Output: 2 lines in 30 ms.');
    expect(tab.frame.querySelector('.sql-out-lines')?.textContent).toBe('QSYS\nQGPL');
    expect(tab.frame.querySelector('.sql-out-msg')?.textContent).toBe('Output: spooled file QPDSPLIB, 2 lines.');
    expect(tab.frame.querySelector('.sql-out-stmt .sq-cmd')?.textContent).toBe('CL: ');
    expect(tab.frame.querySelector('.sql-out-stmt .sq-kw')?.textContent).toBe('DSPLIBL'); // the CL mode colours the echo
    // The editor colours the CL line the same way.
    expect([...tab.frame.querySelectorAll('.cm-cl-line .sq-kw')].map((e) => e.textContent)).toEqual(['DSPLIBL']);
  });

  it('several statements run in order, each SELECT gets its own tab, the newest comes to the front', async () => {
    const tab = await openTab();
    tab.setScript('SELECT 1 FROM A;\nDELETE FROM B;\nSELECT 2 FROM C;');
    await tab.runAll();
    expect(resultTabs(tab)).toEqual(['Run 1', 'Run 2']);
    expect(selectedPane(tab)).toBe('Run 2');
    expect(tab.frame.querySelector('.sql-out-head')?.textContent).toMatch(/Run All… \(3 statements\)$/);
    expect(outputLines(tab)).toEqual(['✓ Showing the first 2 rows in 12 ms. The result has more rows: Fetch more or Retrieve all. Run 1', '✓ 3 rows affected in 24 ms.', '✓ Showing the first 2 rows in 12 ms. The result has more rows: Fetch more or Retrieve all. Run 2']);
    expect(foot(tab)).toBe('3 of 3 statements ran');
    // Closing the tab on show returns to Output; Clear empties everything.
    (tab.frame.querySelector('.sql-tabs button[aria-selected="true"] .close') as HTMLElement).click();
    expect(resultTabs(tab)).toEqual(['Run 1']);
    expect(selectedPane(tab)).toBe('Output');
    (tab.frame.querySelector('.sql-tabs-clear') as HTMLButtonElement).click();
    expect(resultTabs(tab)).toEqual([]);
    expect(tab.frame.querySelector('.sql-out-head')?.textContent).toBe('No statement has run yet.');
  });

  it('Run with the cursor in a statement runs just that one, selected in the editor', async () => {
    const tab = await openTab();
    tab.setScript('SELECT 1 FROM A;\nDELETE FROM B;');
    tab['editor'].setCursor(20);
    await tab.runSelected();
    expect(outputLines(tab)).toEqual(['✓ 3 rows affected in 24 ms.']);
    expect(tab.frame.querySelector('.sql-out-head')?.textContent).toMatch(/Run…$/);
    expect(tab['editor'].selection()).toEqual({ start: 17, end: 30 });
  });

  it('copies the rows as an aligned table, Markdown or TSV', async () => {
    const tab = await openTab();
    tab.setScript('SELECT * FROM QSYS2.SYSTABLES;');
    await tab.runAll();
    const by = (key: string): HTMLButtonElement => tab.frame.querySelector(`.sql-pane:not([hidden]) .sql-result-bar button.${key}`)!;
    // The bar sits above the grid, left-justified: copies, save, then fetch.
    expect([...tab.frame.querySelectorAll('.sql-pane:not([hidden]) .sql-result-bar button')].map((b) => b.className.split(' ')[1])).toEqual(['copy', 'markdown', 'tsv', 'csv', 'fetchMore', 'fetchAll']);
    expect(tab.frame.querySelector('.sql-pane:not([hidden])')!.firstElementChild!.className).toBe('sql-result-bar icon-actions');
    by('copy').click();
    await tick();
    expect(fake.app.ClipboardSet).toHaveBeenLastCalledWith('ID  NAME\r\n--  ------\r\n 1  name 1\r\n 2  -\r\n');
    by('markdown').click();
    await tick();
    expect(fake.app.ClipboardSet).toHaveBeenLastCalledWith('| ID | NAME |\r\n| ---: | --- |\r\n| 1 | name 1 |\r\n| 2 |  |\r\n');
    by('tsv').click();
    await tick();
    expect(fake.app.ClipboardSet).toHaveBeenLastCalledWith('ID\tNAME\r\n1\tname 1\r\n2\t\r\n');
    // A selected row narrows the copy.
    (tab.frame.querySelector('.sql-pane:not([hidden]) .sql-grid tbody tr') as HTMLElement).click();
    expect(status(tab)).toBe('Showing the first 2 rows in 12 ms. The result has more rows: Fetch more or Retrieve all. 1 row selected.');
    by('copy').click();
    await tick();
    expect(fake.app.ClipboardSet).toHaveBeenLastCalledWith('ID  NAME\r\n--  ------\r\n 1  name 1\r\n');
  });

  it('while a statement runs it is tinted in the editor, Output says so and the foot counts the seconds', async () => {
    vi.useFakeTimers();
    const tab = await openTab();
    tab.setScript('WAIT FOR A LOCK;');
    const run = tab.runAll();
    await Promise.resolve();
    await Promise.resolve();
    expect(tab.frame.querySelector('.cm-running')?.textContent).toBe('WAIT FOR A LOCK');
    expect(foot(tab)).toBe('Running 1 of 1: WAIT FOR A LOCK');
    expect(lastLine(tab)).toBe('Running…');
    vi.advanceTimersByTime(3000);
    expect(foot(tab)).toBe('Running 1 of 1: WAIT FOR A LOCK (3 s)');
    expect(lastLine(tab)).toBe('Running… (3 s)');
    (tab.frame.querySelector('.sql-top button[title^="Cancel"]') as HTMLButtonElement).click();
    expect(foot(tab)).toMatch(/^Stopping after 1 of 1/);
    fake.finish({ kind: 'error', more: false, updateCount: 0, messages: [{ id: '57014', code: -952, severity: 0, text: 'Processing of the SQL statement ended.' }], elapsedMs: 3000 });
    await run;
    expect(tab.frame.querySelector('.cm-running')).toBeNull();
    expect(lastLine(tab)).toMatch(/^✗ 57014 \(SQLCODE -952\)/);
    expect(fake.app.SqlCancel).toHaveBeenCalled();
  });
});

describe('outcomeText', () => {
  it('formats counts with separators and singulars', () => {
    expect(outcomeText({ kind: 'rows', columns: [{ name: 'A', type: 'CHAR', length: 1, scale: 0, nullable: false }], rows: [['x']], more: false, updateCount: 0, messages: [], elapsedMs: 1234 }, 0)).toBe('Loaded 1 row in 1,234 ms. End of data.');
    expect(outcomeText({ kind: 'count', more: false, updateCount: 1, messages: [], elapsedMs: 3 }, 0)).toBe('1 row affected in 3 ms.');
    expect(outcomeText({ kind: 'error', more: false, updateCount: 0, messages: [], elapsedMs: 3 }, 0)).toBe('Failed after 3 ms.');
  });
  it('the tool bar is icon buttons: run, run all, stop, open, save, save as, history; no Run From Cursor', async () => {
    fakeHost();
    const tab = await openTab();
    const icons = [...tab.frame.querySelectorAll<HTMLButtonElement>('.sql-top button.act')].map((b) => `${b.className.split(' ')[1]}:${b.className.split(' ')[2]}`);
    expect(icons).toEqual(['play:green', 'playAll:green', 'stop:red', 'folderOpen:blue', 'save:blue', 'saveAs:blue', 'history:blue']);
    expect(tab.frame.querySelector('.sql-top button.stop')?.getAttribute('title')).toMatch(/^Cancel/);
    expect((tab.frame.querySelector('.sql-top button.stop') as HTMLButtonElement).disabled).toBe(true);
  });

  it('Stop is live for the whole of Retrieve all and ends it', async () => {
    const fake = fakeHost();
    let blocks = 0;
    const columns = [{ name: 'ID', type: 'INTEGER', length: 10, scale: 0, nullable: false }];
    // A result that never ends by itself.
    fake.app.SqlFetch.mockImplementation(async (): Promise<SqlResult> => {
      blocks++;
      return { kind: 'rows', columns, rows: [[String(blocks)]], more: true, cursor: 'db', updateCount: 0, messages: [], elapsedMs: 1 };
    });
    const tab = await openTab();
    tab.setScript('SELECT * FROM QSYS2.SYSTABLES;');
    await tab.runAll();
    const stop = tab.frame.querySelector('.sql-top button.stop') as HTMLButtonElement;
    expect(stop.disabled).toBe(true);
    (tab.frame.querySelector('.sql-pane:not([hidden]) .sql-result-bar button.all') as HTMLButtonElement).click();
    // Between the blocks too, the key never goes off.
    for (let i = 0; i < 12; i++) {
      await tick();
      expect(stop.disabled).toBe(false);
    }
    const before = blocks;
    expect(before).toBeGreaterThan(2);
    stop.click();
    for (let i = 0; i < 6; i++) await tick();
    const after = blocks;
    expect(after - before).toBeLessThanOrEqual(1);
    for (let i = 0; i < 6; i++) await tick();
    expect(blocks).toBe(after);
    expect(stop.disabled).toBe(true);
  });

  it('Retrieve all keeps fetching until End of data; a later statement takes the cursor from older results', async () => {
    const fake = fakeHost();
    let blocks = 0;
    const rows = (n: number, from = 1): (string | null)[][] => Array.from({ length: n }, (_, i) => [String(from + i), i % 2 ? null : `name ${from + i}`]);
    const columns = [
      { name: 'ID', type: 'INTEGER', length: 10, scale: 0, nullable: false },
      { name: 'NAME', type: 'VARCHAR', length: 20, scale: 0, nullable: true },
    ];
    fake.app.SqlFetch.mockImplementation(async (): Promise<SqlResult> => {
      blocks++;
      return { kind: 'rows', columns, rows: rows(2, 10 + blocks), more: blocks < 3, cursor: 'db', updateCount: 0, messages: [], elapsedMs: 4 };
    });
    const tab = await openTab();
    tab.setScript('SELECT * FROM QSYS2.SYSTABLES;');
    await tab.runAll();
    (tab.frame.querySelector('.sql-pane:not([hidden]) .sql-result-bar button.all') as HTMLButtonElement).click();
    for (let i = 0; i < 20; i++) await tick();
    expect(blocks).toBe(3);
    expect(gridRows(tab)).toBe(8);
    expect(status(tab)).toBe('Loaded 8 rows in 12 ms + 12 ms. End of data.');
    // A second SELECT: Run 1 keeps its rows, its fetch keys go off and the status says why.
    fake.app.SqlFetch.mockImplementation(async (): Promise<SqlResult> => ({ kind: 'rows', columns, rows: rows(1, 1), more: true, updateCount: 0, messages: [], elapsedMs: 1 }));
    tab.setScript(['SELECT * FROM QSYS2.SYSTABLES;', 'SELECT * FROM QSYS2.SYSCOLUMNS;'].join(String.fromCharCode(10)));
    await tab.runAll();
    expect(resultTabs(tab)).toEqual(['Run 1', 'Run 2', 'Run 3']);
    const panes = [...tab.frame.querySelectorAll<HTMLElement>('.sql-pane.sql-results')];
    const more2 = panes[1]!.querySelector('button.more') as HTMLButtonElement;
    expect(more2.disabled).toBe(true);
    expect(panes[1]!.querySelector('.sql-results-status')?.textContent).toContain('another statement ran');
    expect((panes[2]!.querySelector('button.more') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('Run SQL Scripts: a lost connection offers a reconnect', () => {
  let fake: ReturnType<typeof fakeHost>;
  beforeEach(() => {
    document.body.replaceChildren();
    fake = fakeHost();
    // jsdom has no showModal(): the dialogs only need open/close and the close event.
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  });

  const dialog = (): HTMLDialogElement | null => document.querySelector('dialog.modal');

  it('a statement that may have run is not run again after Reconnect', async () => {
    const tab = await openTab();
    fake.app.SqlRun.mockImplementation(() =>
      Promise.reject(new Error('connection lost: the statement may already have run on the host (the database server connection failed after it was sent), check before running it again: database server: EOF')),
    );
    tab.setScript('INSERT INTO PAYMENTS VALUES (1, 100.00);');
    const run = tab.runAll();
    await tick();
    const d = dialog();
    expect(d).not.toBeNull();
    expect(d!.querySelector('p')!.textContent).toContain('will not be run again');
    d!.returnValue = 'ok';
    d!.close();
    await run;
    expect(fake.app.SqlConnect).toHaveBeenCalledTimes(2);
    expect(fake.app.SqlRun).toHaveBeenCalledTimes(1);
    expect(outputLines(tab).some((l) => l.includes('was not run again'))).toBe(true);
  });

  it('a stale connection id (the statement never left) signs on again and runs the statement once more', async () => {
    const tab = await openTab();
    let dead = true;
    fake.app.SqlRun.mockImplementation(() => {
      if (dead) {
        dead = false;
        return Promise.reject(new Error('the connection is closed; connect again'));
      }
      return Promise.resolve({ kind: 'count', more: false, updateCount: 1, messages: [], elapsedMs: 5 } as SqlResult);
    });
    tab.setScript('DELETE FROM QGPL.T1;');
    const run = tab.runAll();
    await tick();
    const d = dialog()!;
    expect(d.querySelector('p')!.textContent).toContain('run the statement again');
    d.returnValue = 'ok';
    d.close();
    await run;
    expect(fake.app.SqlRun).toHaveBeenCalledTimes(2);
  });

  it('Reconnect after "connection lost" signs on again but does not run the statement again', async () => {
    const tab = await openTab();
    expect(fake.app.SqlConnect).toHaveBeenCalledTimes(1);
    let dead = true;
    fake.app.SqlRun.mockImplementation(() => {
      if (dead) {
        dead = false;
        return Promise.reject(new Error('connection lost: database server: read tcp: wsarecv: An existing connection was forcibly closed by the remote host.'));
      }
      return Promise.resolve({ kind: 'count', more: false, updateCount: 3, messages: [], elapsedMs: 24 } as SqlResult);
    });
    tab.setScript('DELETE FROM QGPL.T1;');
    const run = tab.runAll();
    await tick();
    const d = dialog();
    expect(d).not.toBeNull();
    expect(d!.querySelector('h2')!.textContent).toBe('Disconnected from pub400.com');
    expect(d!.querySelector('button.primary')!.textContent).toBe('Reconnect');
    expect(outputLines(tab).some((l) => l.includes('The connection to pub400.com was lost'))).toBe(true);
    d!.returnValue = 'ok';
    d!.close();
    await run;
    expect(fake.app.SqlConnect).toHaveBeenCalledTimes(2);
    expect(fake.app.SqlRun).toHaveBeenCalledTimes(1);
    expect(outputLines(tab).some((l) => l === 'Reconnected to pub400.com.')).toBe(true);
    expect(outputLines(tab).some((l) => l === '✓ 3 rows affected in 24 ms.')).toBe(false);
    expect(job(tab)).toMatch(/^Connected to relational database PUB400 on pub400\.com as JSMITH/);
  });

  it('Cancel leaves the tab disconnected and the statement failed; the next Run signs on again', async () => {
    const tab = await openTab();
    fake.app.SqlRun.mockImplementationOnce(() => Promise.reject(new Error('the connection is closed; connect again')));
    tab.setScript('SELECT * FROM QSYS2.SYSTABLES;');
    const run = tab.runAll();
    await tick();
    const d = dialog();
    expect(d).not.toBeNull();
    (d!.querySelector('button.cancel') as HTMLButtonElement).click();
    await run;
    expect(fake.app.SqlConnect).toHaveBeenCalledTimes(1);
    expect(outputLines(tab).some((l) => /Failed:/.test(l))).toBe(true);
    expect(job(tab)).toBe('Disconnected');
    await tab.runAll();
    expect(fake.app.SqlConnect).toHaveBeenCalledTimes(2);
    expect(job(tab)).toMatch(/^Connected to relational database PUB400 on pub400\.com as JSMITH/);
  });
});

describe('Run SQL Scripts: PASE lines', () => {
  let fake: ReturnType<typeof fakeHost>;
  beforeEach(() => {
    document.body.replaceChildren();
    fake = fakeHost();
  });

  it('a git line and a PASE: line go to PaseRun; a plain ls stays on QshRun', async () => {
    const tab = await openTab();
    tab.setScript('git -C /home/jsmith/app status\nPASE: bash -c "echo hi"\nls -l /home');
    await tab.runAll();
    expect(fake.app.PaseRun).toHaveBeenCalledTimes(2);
    expect(fake.app.PaseRun.mock.calls.map((c) => c[1])).toEqual(['git -C /home/jsmith/app status', 'bash -c "echo hi"']);
    expect(fake.app.QshRun).toHaveBeenCalledTimes(1);
    expect([...tab.frame.querySelectorAll('.sql-out-lines')].map((e) => e.textContent)).toEqual(['On branch main', 'On branch main', 'a.txt']);
  });
});

describe('Run SQL Scripts: several scripts in one tab', () => {
  let fake: ReturnType<typeof fakeHost>;
  beforeEach(() => {
    document.body.replaceChildren();
    fake = fakeHost();
    host.notify.mockClear();
  });

  const scriptTabs = (tab: SqlTab): string[] => [...tab.frame.querySelectorAll('.sql-scripts button[role="tab"]')].map((b) => b.firstChild?.textContent ?? '');
  const front = (tab: SqlTab): string => tab.frame.querySelector('.sql-scripts button[aria-selected="true"]')?.firstChild?.textContent ?? '';
  const scriptTab = (tab: SqlTab, i: number): HTMLButtonElement => tab.frame.querySelectorAll<HTMLButtonElement>('.sql-scripts button[role="tab"]')[i]!;
  const add = (tab: SqlTab): void => (tab.frame.querySelector('.sql-script-add') as HTMLButtonElement).click();

  it('opens with Untitled 1; "+" adds Untitled 2 in front and each keeps its own text', async () => {
    const tab = await openTab();
    expect(scriptTabs(tab)).toEqual(['Untitled 1']);
    tab.setScript('SELECT 1 FROM A;');
    add(tab);
    expect(scriptTabs(tab)).toEqual(['Untitled 1', 'Untitled 2']);
    expect(front(tab)).toBe('Untitled 2');
    expect(tab.snapshot().script).toBe('');
    scriptTab(tab, 0).click();
    expect(front(tab)).toBe('Untitled 1');
    expect(tab.snapshot().script).toBe('SELECT 1 FROM A;');
    // The "+" stays the last thing in the row.
    expect(tab.frame.querySelector('.sql-scripts')?.lastElementChild?.className).toBe('sql-script-add');
  });

  it('Ctrl+N anywhere in the tab opens a new script', async () => {
    const tab = await openTab();
    tab.frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true, cancelable: true }));
    expect(scriptTabs(tab)).toEqual(['Untitled 1', 'Untitled 2']);
    expect(front(tab)).toBe('Untitled 2');
    // Not with Shift or Alt: those are other keys.
    tab.frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'N', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    expect(scriptTabs(tab)).toHaveLength(2);
  });

  it('the statements that run are those of the script in front', async () => {
    const tab = await openTab();
    tab.setScript('DELETE FROM B;');
    add(tab);
    tab.setScript('SELECT * FROM QSYS2.SYSTABLES;');
    await tab.runAll();
    expect(fake.app.SqlRun).toHaveBeenCalledTimes(1);
    expect(fake.app.SqlRun).toHaveBeenLastCalledWith('S1', 'SELECT * FROM QSYS2.SYSTABLES', 100);
  });

  it('a changed script carries the mark on its own tab, and the tab as a whole counts as unsaved', async () => {
    const tab = await openTab();
    add(tab);
    expect(tab.isDirty).toBe(false);
    const editor = (tab as unknown as { editor: { value: string } }).editor;
    editor.value = 'SELECT 2 FROM C;';
    expect(scriptTabs(tab)).toEqual(['Untitled 1', 'Untitled 2 *']);
    scriptTab(tab, 0).click();
    expect(tab.isDirty).toBe(true);
    expect(tab.title).toBe('SQL - pub400.com');
  });

  it('closing a script takes it out of the row; closing the last one leaves a new empty script', async () => {
    const tab = await openTab();
    tab.setScript('SELECT 1 FROM A;');
    add(tab);
    (scriptTab(tab, 1).querySelector('.close') as HTMLElement).click();
    await tick();
    expect(scriptTabs(tab)).toEqual(['Untitled 1']);
    expect(tab.snapshot().script).toBe('SELECT 1 FROM A;');
    (scriptTab(tab, 0).querySelector('.close') as HTMLElement).click();
    await tick();
    expect(scriptTabs(tab)).toEqual(['Untitled 3']);
    expect(tab.snapshot().script).toBe('');
  });

  it('Open puts a file into an empty script, and beside a script that has text', async () => {
    const tab = await openTab();
    (tab.frame.querySelector('.sql-top button.open') as HTMLButtonElement).click();
    for (let i = 0; i < 5; i++) await tick();
    expect(scriptTabs(tab)).toEqual(['month-end.sql']);
    expect(tab.title).toBe('SQL - month-end.sql');
    (tab.frame.querySelector('.sql-top button.open') as HTMLButtonElement).click();
    for (let i = 0; i < 5; i++) await tick();
    expect(scriptTabs(tab)).toEqual(['month-end.sql', 'month-end.sql']);
    expect(tab.snapshot().current).toBe(1);
  });

  it('a tab that changes windows takes all its scripts along, the same one in front', async () => {
    const tab = await openTab();
    tab.setScript('SELECT 1 FROM A;');
    add(tab);
    const editor = (tab as unknown as { editor: { value: string } }).editor;
    editor.value = 'DELETE FROM B;';
    add(tab);
    scriptTab(tab, 1).click();
    const s = tab.snapshot();
    expect(s.scripts).toEqual([
      { n: 1, script: 'SELECT 1 FROM A;', filePath: '', dirty: false },
      { n: 2, script: 'DELETE FROM B;', filePath: '', dirty: true },
      { n: 3, script: '', filePath: '', dirty: false },
    ]);
    expect(s.current).toBe(1);
    const moved = new SqlTab(host, request, undefined, { connection: s.connection, script: s.script, filePath: s.filePath, dirty: s.dirty, scripts: s.scripts, current: s.current });
    document.body.append(moved.frame);
    await moved.start();
    expect(scriptTabs(moved)).toEqual(['Untitled 1', 'Untitled 2 *', 'Untitled 3']);
    expect(front(moved)).toBe('Untitled 2 *');
    expect(moved.snapshot().scripts).toEqual(s.scripts);
    // It did not sign on again: the session came with it.
    expect(fake.app.SqlConnect).toHaveBeenCalledTimes(1);
  });

  it('while a statement runs the script in front stays there', async () => {
    const tab = await openTab();
    tab.setScript('WAIT FOR IT;');
    const running = tab.runAll();
    await tick();
    add(tab);
    expect(scriptTabs(tab)).toEqual(['Untitled 1']);
    expect(host.notify).toHaveBeenCalledWith(expect.stringContaining('A statement is running'));
    fake.finish({ kind: 'count', more: false, updateCount: 1, messages: [], elapsedMs: 5 });
    await running;
    add(tab);
    expect(scriptTabs(tab)).toEqual(['Untitled 1', 'Untitled 2']);
  });
});

describe('Run SQL Scripts: Connect takes the tab to another host', () => {
  let fake: ReturnType<typeof fakeHost>;
  beforeEach(() => {
    document.body.replaceChildren();
    fake = fakeHost();
  });

  it('has no Connect button where the window cannot offer another host', async () => {
    const tab = await openTab();
    expect(tab.frame.querySelector('.sql-connect')).toBeNull();
  });

  it('ends the session it had, signs on to the host picked and keeps the scripts', async () => {
    const onSignon = vi.fn();
    const other = { ...request, host: 'dev.example.com', user: 'mjones' };
    const tab = new SqlTab({ ...host, otherConnection: async () => ({ request: other, onSignon }) }, request);
    document.body.append(tab.frame);
    await tab.start();
    tab.setScript('SELECT 1 FROM A;');
    fake.app.SqlConnect.mockResolvedValueOnce('S2');
    fake.app.SqlInfo.mockResolvedValueOnce({ transport: 'database', release: 'V7R4M0', job: '100200/QUSER/QZDASOINIT', ccsid: 37, warnings: [], database: 'DEVDB', schema: 'MJONES', path: '' });
    (tab.frame.querySelector('.sql-connect') as HTMLButtonElement).click();
    for (let i = 0; i < 8; i++) await tick();
    expect(fake.app.SqlClose).toHaveBeenCalledWith('S1');
    expect(fake.app.SqlConnect).toHaveBeenLastCalledWith(expect.objectContaining({ host: 'dev.example.com', user: 'mjones' }));
    expect(onSignon).toHaveBeenCalledWith();
    expect(tab.frame.querySelector('.sql-top .conn')?.textContent).toBe('dev.example.com (DEVDB)');
    expect(job(tab)).toBe('Connected to relational database DEVDB on dev.example.com as MJONES - 100200/QUSER/QZDASOINIT');
    expect(tab.title).toBe('SQL - dev.example.com');
    expect(tab.snapshot().script).toBe('SELECT 1 FROM A;');
    // The next statement runs on the new session.
    await tab.runAll();
    expect(fake.app.SqlRun).toHaveBeenLastCalledWith('S2', 'SELECT 1 FROM A', 100);
  });

  it('Cancel in the picker leaves the tab where it is', async () => {
    const tab = new SqlTab({ ...host, otherConnection: async () => undefined }, request);
    document.body.append(tab.frame);
    await tab.start();
    (tab.frame.querySelector('.sql-connect') as HTMLButtonElement).click();
    for (let i = 0; i < 4; i++) await tick();
    expect(fake.app.SqlClose).not.toHaveBeenCalled();
    expect(fake.app.SqlConnect).toHaveBeenCalledTimes(1);
    expect(tab.frame.querySelector('.sql-top .conn')?.textContent).toBe('pub400.com (PUB400)');
  });
});
