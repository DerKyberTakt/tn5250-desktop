// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HISTORY_KEEP, SqlHistory, filterHistory, groupHistory, placeHistory, type HistoryEntry } from '../../src/desktop/sqlHistory';

// Thursday 26 November 2026, noon. A week starts on Monday: Monday is the 23rd.
const NOW = new Date(2026, 10, 26, 12, 0).getTime();
const at = (y: number, m: number, d: number, h = 9): number => new Date(y, m - 1, d, h, 30).getTime();

describe('placeHistory: the heading a time falls under', () => {
  const title = (t: number, now = NOW, weekStart?: number): string => placeHistory(t, now, weekStart).title;

  it('today, yesterday, then the days of this week by name', () => {
    expect(title(at(2026, 11, 26, 0))).toBe('Today');
    expect(title(at(2026, 11, 26, 23))).toBe('Today');
    expect(title(at(2026, 11, 25))).toBe('Yesterday');
    expect(title(at(2026, 11, 24))).toBe('Tuesday');
    expect(title(at(2026, 11, 23))).toBe('Monday');
  });

  it('last week, earlier this month, last month, older', () => {
    expect(title(at(2026, 11, 22))).toBe('Last week'); // the Sunday before this Monday
    expect(title(at(2026, 11, 16))).toBe('Last week');
    expect(title(at(2026, 11, 15))).toBe('Earlier this month');
    expect(title(at(2026, 11, 1, 0))).toBe('Earlier this month');
    expect(title(at(2026, 10, 31, 23))).toBe('Last month');
    expect(title(at(2026, 10, 1, 0))).toBe('Last month');
    expect(title(at(2026, 9, 30))).toBe('Older');
    expect(title(at(2024, 1, 5))).toBe('Older');
  });

  it('a week that starts on Sunday names the Sunday', () => {
    expect(title(at(2026, 11, 22), NOW, 0)).toBe('Sunday');
    expect(title(at(2026, 11, 21), NOW, 0)).toBe('Last week');
  });

  it('on a Monday, the days before it are yesterday and last week', () => {
    const monday = new Date(2026, 10, 23, 8, 0).getTime();
    expect(title(at(2026, 11, 22), monday)).toBe('Yesterday');
    expect(title(at(2026, 11, 20), monday)).toBe('Last week');
  });

  it('early in a month, last week can reach into last month', () => {
    const wednesday = new Date(2026, 11, 2, 8, 0).getTime(); // 2 December; its week began on 30 November
    expect(title(at(2026, 11, 30), wednesday)).toBe('Monday');
    expect(title(at(2026, 11, 25), wednesday)).toBe('Last week');
    expect(title(at(2026, 11, 10), wednesday)).toBe('Last month');
  });

  it('a time in the future counts as today', () => {
    expect(title(at(2026, 12, 3), NOW)).toBe('Today');
  });
});

const entry = (id: string, t: number, over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id,
  text: `SELECT ${id}`,
  at: t,
  connection: 'U@H',
  outcome: 'Loaded 1 row in 3 ms. End of data.',
  failed: false,
  ...over,
});

describe('groupHistory and filterHistory', () => {
  it('keeps the order (newest first) and opens a section when the heading changes', () => {
    const list = [
      entry('a', at(2026, 11, 26, 11)),
      entry('b', at(2026, 11, 26, 8)),
      entry('c', at(2026, 11, 25)),
      entry('d', at(2026, 11, 24)),
      entry('e', at(2026, 10, 2)),
      entry('f', at(2025, 1, 1)),
    ];
    const groups = groupHistory(list, NOW);
    expect(groups.map((g) => [g.title, g.entries.map((e) => e.id)])).toEqual([
      ['Today', ['a', 'b']],
      ['Yesterday', ['c']],
      ['Tuesday', ['d']],
      ['Last month', ['e']],
      ['Older', ['f']],
    ]);
    expect(groupHistory([], NOW)).toEqual([]);
  });

  it('filters by every word, in the statement, the connection or the outcome, ignoring case', () => {
    const list = [
      entry('a', 1, { text: 'select * from QSYS2.SYSTABLES' }),
      entry('b', 2, { text: 'delete from t', connection: 'BOB@PUB400.COM' }),
      entry('c', 3, { text: 'x', outcome: 'SQL0204: ORDRES not found', failed: true }),
    ];
    expect(filterHistory(list, 'systables').map((e) => e.id)).toEqual(['a']);
    expect(filterHistory(list, 'FROM select').map((e) => e.id)).toEqual(['a']);
    expect(filterHistory(list, 'pub400').map((e) => e.id)).toEqual(['b']);
    expect(filterHistory(list, 'not found').map((e) => e.id)).toEqual(['c']);
    expect(filterHistory(list, '  ').map((e) => e.id)).toEqual(['a', 'b', 'c']);
    expect(filterHistory(list, 'nothing')).toEqual([]);
  });
});

/** A host whose history file is a string, as the Go side keeps it. */
function fileHost(initial = '') {
  const file = { text: initial, saves: 0 };
  const app = {
    SqlHistoryLoad: vi.fn(async () => file.text),
    SqlHistorySave: vi.fn(async (t: string) => {
      file.text = t;
      file.saves++;
    }),
  };
  window.go = { main: { App: app as never } };
  return { file, app, entries: (): HistoryEntry[] => (JSON.parse(file.text) as { entries: HistoryEntry[] }).entries };
}

describe('SqlHistory: the store', () => {
  let clockNow = 1_000;
  const clock = (): number => (clockNow += 1_000);
  beforeEach(() => {
    clockNow = 1_000;
  });

  it('adds newest first and saves statement text, time, connection and outcome only', async () => {
    const host = fileHost();
    const h = new SqlHistory(HISTORY_KEEP, clock);
    await h.add('  SELECT 1 FROM SYSIBM.SYSDUMMY1;  ', 'BOB@PUB400.COM', 'Loaded 1 row in 3 ms. End of data.', false);
    await h.add('SELCT 2', 'BOB@PUB400.COM', 'SQL0104: Token SELCT was not valid', true);
    expect(h.entries.map((e) => e.text)).toEqual(['SELCT 2', 'SELECT 1 FROM SYSIBM.SYSDUMMY1;']);
    expect(h.entries[0]).toMatchObject({ at: 3_000, connection: 'BOB@PUB400.COM', failed: true });
    const saved = host.entries();
    expect(saved).toHaveLength(2);
    expect(Object.keys(saved[0]!).sort()).toEqual(['at', 'connection', 'failed', 'id', 'outcome', 'text']);
    expect((JSON.parse(host.file.text) as { version: number }).version).toBe(1);
  });

  it('ignores blank text', async () => {
    const host = fileHost();
    const h = new SqlHistory();
    await h.add('   \n ', 'U@H', 'x', false);
    expect(h.entries).toEqual([]);
    expect(host.file.saves).toBe(0);
  });

  it('keeps at most `keep` entries, dropping the oldest', async () => {
    const host = fileHost();
    const h = new SqlHistory(3, clock);
    for (const n of [1, 2, 3, 4, 5]) await h.add(`SELECT ${n}`, 'U@H', 'ok', false);
    expect(h.entries.map((e) => e.text)).toEqual(['SELECT 5', 'SELECT 4', 'SELECT 3']);
    expect(host.entries().map((e) => e.text)).toEqual(['SELECT 5', 'SELECT 4', 'SELECT 3']);
    expect(HISTORY_KEEP).toBe(1000);
  });

  it('loads a saved file, newest first, ignoring damaged rows and a damaged file', async () => {
    fileHost(JSON.stringify({ version: 1, entries: [entry('old', 1_000), { id: 'bad' }, entry('new', 9_000)] }));
    const h = new SqlHistory();
    await h.load();
    expect(h.entries.map((e) => e.id)).toEqual(['new', 'old']);
    fileHost('{ not json');
    const broken = new SqlHistory();
    await broken.load();
    expect(broken.entries).toEqual([]);
    await broken.add('SELECT 1', 'U@H', 'ok', false); // the next save replaces the damaged file
    expect(broken.entries).toHaveLength(1);
  });

  it('deletes one entry and clears all, in memory and in the file', async () => {
    const host = fileHost();
    const h = new SqlHistory(HISTORY_KEEP, clock);
    await h.add('SELECT 1', 'U@H', 'ok', false);
    await h.add('SELECT 2', 'U@H', 'ok', false);
    await h.add('SELECT 3', 'U@H', 'ok', false);
    await h.remove(h.entries[1]!.id);
    expect(h.entries.map((e) => e.text)).toEqual(['SELECT 3', 'SELECT 1']);
    expect(host.entries().map((e) => e.text)).toEqual(['SELECT 3', 'SELECT 1']);
    await h.clear();
    expect(h.entries).toEqual([]);
    expect(host.entries()).toEqual([]);
  });

  it('merges what another window saved meanwhile when it adds', async () => {
    const host = fileHost();
    const h = new SqlHistory(HISTORY_KEEP, clock);
    await h.add('SELECT 1', 'U@H', 'ok', false);
    const other = entry('other-window', 50_000, { text: 'SELECT 99' });
    host.file.text = JSON.stringify({ version: 1, entries: [other, ...host.entries()] });
    await h.add('SELECT 2', 'U@H', 'ok', false);
    expect(host.entries().map((e) => e.text)).toEqual(['SELECT 99', 'SELECT 2', 'SELECT 1']);
    expect(h.entries.map((e) => e.text)).toEqual(['SELECT 99', 'SELECT 2', 'SELECT 1']);
  });

  it('tells its listeners and survives a host without the history methods or one that fails', async () => {
    window.go = { main: { App: {} as never } };
    const h = new SqlHistory();
    const seen = vi.fn();
    h.onChange(seen);
    await h.load();
    await h.add('SELECT 1', 'U@H', 'ok', false);
    expect(seen).toHaveBeenCalled();
    expect(h.entries).toHaveLength(1);
    window.go = { main: { App: { SqlHistoryLoad: async () => Promise.reject(new Error('disk')), SqlHistorySave: async () => Promise.reject(new Error('disk')) } as never } };
    await expect(h.add('SELECT 2', 'U@H', 'ok', false)).resolves.toBeUndefined();
    expect(h.entries).toHaveLength(2);
  });
});
