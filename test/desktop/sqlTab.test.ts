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
    SqlInfo: vi.fn(async () => ({ transport: 'database', release: 'V7R5M0', job: '726603/QUSER/QZDASOINIT', ccsid: 37, warnings: [] })),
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
const selectedPane = (tab: SqlTab): string => tab.frame.querySelector('.sql-tabs button[aria-selected="true"]')!.firstChild?.textContent ?? '';
const resultTabs = (tab: SqlTab): string[] => [...tab.frame.querySelectorAll('.sql-tabs button[role="tab"]')].map((b) => b.firstChild?.textContent ?? '').filter((t) => t.startsWith('Result'));
const gridRows = (tab: SqlTab): number => tab.frame.querySelectorAll('.sql-pane:not([hidden]) .sql-grid tbody tr').length;
const outputLines = (tab: SqlTab): string[] => [...tab.frame.querySelectorAll('.sql-output .sql-out-line')].map((e) => e.textContent ?? '');
const lastLine = (tab: SqlTab): string => outputLines(tab).at(-1) ?? '';

describe('Run SQL Scripts: one Output pane and numbered Result tabs', () => {
  let fake: ReturnType<typeof fakeHost>;
  beforeEach(() => {
    document.body.replaceChildren();
    fake = fakeHost();
  });
  afterEach(() => vi.useRealTimers());

  it('shows the server job in the foot after sign-on', async () => {
    const tab = await openTab();
    expect(job(tab)).toBe('726603/QUSER/QZDASOINIT · database server V7R5M0');
    expect(foot(tab)).toBe('Ready');
    expect(selectedPane(tab)).toBe('Output');
  });

  it('a SELECT opens Result 1 with the rows and reports it in Output', async () => {
    const tab = await openTab();
    tab.setScript('SELECT * FROM QSYS2.SYSTABLES;');
    await tab.runAll();
    expect(resultTabs(tab)).toEqual(['Result 1']);
    expect(selectedPane(tab)).toBe('Result 1');
    expect(gridRows(tab)).toBe(2);
    expect(status(tab)).toBe('Showing the first 2 rows in 12 ms. The result has more rows: Fetch more or Retrieve all.');
    expect(foot(tab)).toBe('1 of 1 statement ran');
    expect(last(tab)).toBe('✓ Showing the first 2 rows in 12 ms. The result has more rows: Fetch more or Retrieve all · SELECT * FROM QSYS2.SYSTABLES');
    expect(fake.app.SqlRun).toHaveBeenLastCalledWith('S1', 'SELECT * FROM QSYS2.SYSTABLES', 100);
    expect(lastLine(tab)).toBe('✓ Showing the first 2 rows in 12 ms. The result has more rows: Fetch more or Retrieve all. Result 1');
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
    expect(resultTabs(tab)).toEqual(['Result 1']);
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
    expect(resultTabs(tab)).toEqual(['Result 1', 'Result 2']);
    expect(selectedPane(tab)).toBe('Result 2');
    expect(tab.frame.querySelector('.sql-out-head')?.textContent).toMatch(/Run All… \(3 statements\)$/);
    expect(outputLines(tab)).toEqual(['✓ Showing the first 2 rows in 12 ms. The result has more rows: Fetch more or Retrieve all. Result 1', '✓ 3 rows affected in 24 ms.', '✓ Showing the first 2 rows in 12 ms. The result has more rows: Fetch more or Retrieve all. Result 2']);
    expect(foot(tab)).toBe('3 of 3 statements ran');
    // Closing the tab on show returns to Output; Clear empties everything.
    (tab.frame.querySelector('.sql-tabs button[aria-selected="true"] .close') as HTMLElement).click();
    expect(resultTabs(tab)).toEqual(['Result 1']);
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
    // A second SELECT: Result 1 keeps its rows, its fetch keys go off and the status says why.
    fake.app.SqlFetch.mockImplementation(async (): Promise<SqlResult> => ({ kind: 'rows', columns, rows: rows(1, 1), more: true, updateCount: 0, messages: [], elapsedMs: 1 }));
    tab.setScript(['SELECT * FROM QSYS2.SYSTABLES;', 'SELECT * FROM QSYS2.SYSCOLUMNS;'].join(String.fromCharCode(10)));
    await tab.runAll();
    expect(resultTabs(tab)).toEqual(['Result 1', 'Result 2', 'Result 3']);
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
    expect(job(tab)).toContain('database server');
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
    expect(job(tab)).toBe('disconnected');
    await tab.runAll();
    expect(fake.app.SqlConnect).toHaveBeenCalledTimes(2);
    expect(job(tab)).toContain('database server');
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
