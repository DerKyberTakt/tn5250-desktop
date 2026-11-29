import { goApp } from './bridge';

/**
 * The statements Run SQL Scripts ran: text, time, connection and outcome line, newest
 * first, at most HISTORY_KEEP of them. They live in sql-history.json in the app's own
 * settings folder (Go: SqlHistoryLoad / SqlHistorySave). Result rows are never stored.
 */
export interface HistoryEntry {
  id: string;
  text: string;
  /** Milliseconds since 1970. */
  at: number;
  /** USER@host of the tab that ran it. */
  connection: string;
  /** "Loaded 25 rows in 41 ms.", or the host's message. */
  outcome: string;
  failed: boolean;
}

export const HISTORY_KEEP = 1000;

interface HistoryFile {
  version: 1;
  entries: HistoryEntry[];
}

/** One heading of the panel; `order` puts the headings in order. */
export interface HistorySection {
  order: number;
  title: string;
  entries: HistoryEntry[];
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const startOfDay = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/**
 * Where a time falls, seen from `now`: Today, Yesterday, a day of this week by its name,
 * Last week, Earlier this month, Last month, Older. A week starts on `weekStart` (0 = Sunday,
 * 1 = Monday, the default).
 */
export function placeHistory(at: number, now: number, weekStart = 1): { order: number; title: string } {
  const today = startOfDay(new Date(now));
  const day = startOfDay(new Date(at));
  if (day.getTime() >= today.getTime()) return { order: 0, title: 'Today' };
  const days = Math.round((today.getTime() - day.getTime()) / 86_400_000);
  if (days === 1) return { order: 1, title: 'Yesterday' };
  const back = (today.getDay() - weekStart + 7) % 7;
  const week = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back);
  if (day.getTime() >= week.getTime()) return { order: 1 + days, title: WEEKDAYS[day.getDay()]! };
  const lastWeek = new Date(week.getFullYear(), week.getMonth(), week.getDate() - 7);
  if (day.getTime() >= lastWeek.getTime()) return { order: 10, title: 'Last week' };
  const month = new Date(today.getFullYear(), today.getMonth(), 1);
  if (day.getTime() >= month.getTime()) return { order: 11, title: 'Earlier this month' };
  const lastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  if (day.getTime() >= lastMonth.getTime()) return { order: 12, title: 'Last month' };
  return { order: 13, title: 'Older' };
}

/** Entries (newest first) under their headings, in order. */
export function groupHistory(entries: readonly HistoryEntry[], now: number, weekStart = 1): HistorySection[] {
  const out: HistorySection[] = [];
  for (const e of entries) {
    const { order, title } = placeHistory(e.at, now, weekStart);
    const last = out[out.length - 1];
    if (last && last.order === order) last.entries.push(e);
    else out.push({ order, title, entries: [e] });
  }
  return out;
}

/** The entries that contain every word of `query` (in the statement, the connection or the outcome). */
export function filterHistory(entries: readonly HistoryEntry[], query: string): HistoryEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...entries];
  return entries.filter((e) => {
    const hay = `${e.text}\n${e.connection}\n${e.outcome}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

const isEntry = (e: unknown): e is HistoryEntry => {
  const o = e as Partial<HistoryEntry> | null;
  return (
    !!o &&
    typeof o.id === 'string' &&
    typeof o.text === 'string' &&
    typeof o.at === 'number' &&
    Number.isFinite(o.at) &&
    typeof o.connection === 'string' &&
    typeof o.outcome === 'string' &&
    typeof o.failed === 'boolean'
  );
};

type Listener = () => void;
type Host = Partial<Pick<ReturnType<typeof goApp>, 'SqlHistoryLoad' | 'SqlHistorySave'>>;

export class SqlHistory {
  private list: HistoryEntry[] = [];
  private readonly listeners = new Set<Listener>();
  private writing: Promise<void> = Promise.resolve();
  private seq = 0;

  constructor(
    private readonly keep = HISTORY_KEEP,
    private readonly clock: () => number = Date.now,
  ) {}

  /** Newest first. */
  get entries(): readonly HistoryEntry[] {
    return this.list;
  }

  onChange(l: Listener): () => void {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }

  /**
   * Reads the file again (another window may have added statements). On a host without the
   * method, or when the file cannot be read, the history in memory stays as it is.
   */
  async load(): Promise<void> {
    const saved = await this.readFile();
    if (saved) {
      this.list = saved.sort((a, b) => b.at - a.at).slice(0, this.keep);
      this.changed();
    }
  }

  /** Notes a statement that ran. Blank text is ignored. Never throws: a history that cannot be saved must not stop a run. */
  async add(text: string, connection: string, outcome: string, failed: boolean): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    const at = this.clock();
    const entry: HistoryEntry = { id: `${at}-${++this.seq}-${Math.random().toString(36).slice(2, 8)}`, text: trimmed, at, connection, outcome, failed };
    this.list = [entry, ...this.list].slice(0, this.keep);
    this.changed();
    await this.write(async () => {
      // Entries another window saved meanwhile are merged in by time before the file is written.
      const known = new Set(this.list.map((e) => e.id));
      const others = ((await this.readFile()) ?? []).filter((e) => !known.has(e.id));
      if (others.length) {
        this.list = [...this.list, ...others].sort((a, b) => b.at - a.at).slice(0, this.keep);
        this.changed();
      }
    });
  }

  async remove(id: string): Promise<void> {
    this.list = this.list.filter((e) => e.id !== id);
    this.changed();
    await this.write();
  }

  async clear(): Promise<void> {
    this.list = [];
    this.changed();
    await this.write();
  }

  private async readFile(): Promise<HistoryEntry[] | undefined> {
    const app = goApp() as Host;
    if (typeof app.SqlHistoryLoad !== 'function') return undefined;
    try {
      const text = (await app.SqlHistoryLoad()).replace(/^\uFEFF/, '');
      if (!text.trim()) return undefined;
      const parsed = JSON.parse(text) as Partial<HistoryFile>;
      return Array.isArray(parsed.entries) ? parsed.entries.filter(isEntry) : undefined;
    } catch {
      return undefined; // a damaged file is replaced by the next save
    }
  }

  /** Writes in order, one at a time; `before` may merge first. Failures are swallowed. */
  private write(before?: () => Promise<void>): Promise<void> {
    this.writing = this.writing.then(async () => {
      try {
        const app = goApp() as Host;
        if (typeof app.SqlHistorySave !== 'function') return;
        await before?.();
        const file: HistoryFile = { version: 1, entries: this.list };
        await app.SqlHistorySave(JSON.stringify(file));
      } catch {
        // Best effort: the history in memory stays.
      }
    });
    return this.writing;
  }

  private changed(): void {
    for (const l of this.listeners) l();
  }
}

/** The history of this window; every Run SQL Scripts tab shares it. */
export const sqlHistory = new SqlHistory();
