import { errorText, goApp, type SqlConnInfo, type SqlConnectRequest, type SqlResult } from './bridge';
import { confirmDialog } from './dialogs';
import type { SqlScriptState } from './relay';
import { SqlEditor, documentText, highlightedCommand, highlightedSql, type EditorDocument, type EditorPosition } from './sqlEditor';
import { ResultView, type ResultHost } from './sqlResult';
import { sqlHistory, type SqlHistory } from './sqlHistory';
import { openHistoryPanel } from './sqlHistoryPanel';
import { actionButton, type ActionIconName, type ActionTone } from './icons';
import { asksForHelp, splitStatements, statementLabel, statementsIn, type Statement, type StatementMark } from './sqlScript';
import { isOutputLines, outcomeText } from './sqlText';
import { connectionLost, explainToolError } from './toolErrors';

export { outcomeText } from './sqlText';

/** Host, user and password for a tab, and who to tell whether the sign-on worked. */
export interface SqlSignon {
  request: SqlConnectRequest;
  onSignon: (error?: unknown) => void;
}

export interface SqlHost {
  notify(text: string): void;
  log(line: string): void;
  changed(tab: SqlTab): void;
  /** Connect: asks which host and user the tab should go to (undefined = cancelled). Without it the tab has no Connect button. */
  otherConnection?(): Promise<SqlSignon | undefined>;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);

/** Rows asked for per fetch: the first block is quick like Db2 for i's; Fetch more and Retrieve all bring the rest. */
const FETCH_ROWS = 100;
const NOTHING_YET = 'No statement has run yet.';

/** What /help shows: the three kinds of lines the editor runs, each with examples that run as they stand. */
const HELP: ReadonlyArray<{ kind: StatementMark; title: string; lines: string[]; note: string }> = [
  {
    kind: 'sql',
    title: 'SQL',
    lines: ['SELECT * FROM QSYS2.SYSTABLES FETCH FIRST 50 ROWS ONLY;', "CALL QSYS2.QCMDEXC('ADDLIBLE QGPL');"],
    note: 'Ends at its semicolon; may run over several lines.',
  },
  {
    kind: 'cl',
    title: 'CL',
    lines: ['DSPLIBL OUTPUT(*PRINT);', 'CL: WRKACTJOB OUTPUT(*PRINT);'],
    note: 'Recognised by the command name, or start the line with CL:. What it prints shows here in Output.',
  },
  {
    kind: 'qsh',
    title: 'QSH',
    lines: ['ls -l /home', 'QSH: system "DSPSYSVAL QCCSID"', 'git status'],
    note: 'One command a line, no semicolon. Start the line with QSH: to say so outright.',
  },
];

/**
 * One script of the tab, as ACS has "Untitled 1", "Untitled 2": its own text, file and undo
 * history. All the scripts of a tab run on the tab's one connection.
 */
interface Script {
  /** Its number, for the name of a script that has no file. */
  n: number;
  filePath: string;
  dirty: boolean;
  /** Its document while another script is in front (the one in front is in the editor). */
  doc?: EditorDocument;
  button: HTMLButtonElement;
  label: HTMLSpanElement;
}

function scriptName(s: { n: number; filePath: string }): string {
  return (s.filePath && s.filePath.split(/[\\/]/).pop()) || `Untitled ${s.n}`;
}

/** One statement's entry in the Output pane: its text, then what became of it. */
interface OutputEntry {
  box: HTMLDivElement;
  line: HTMLDivElement;
}

/**
 * An ACS-style Run SQL Scripts tab: the editor on top; below it one Output pane that
 * tells the whole story in order (each statement as run, its outcome, its messages,
 * the lines a CL command printed) and a numbered Result tab for every statement that
 * returned rows.
 */
export class SqlTab {
  readonly frame: HTMLDivElement;
  title: string;
  private connection = '';
  private busy = false;
  private stopRequested = false;
  /** A Retrieve all is running: see resultHost.fetchMore. */
  private retrievingAll = false;
  private readonly editor: SqlEditor;
  /** The scripts of the tab, in the order of their tabs; current is the one in the editor. */
  private scripts: Script[] = [];
  private current!: Script;
  private scriptSeq = 0;
  private readonly scriptTabs: HTMLDivElement;
  private readonly addScript: HTMLButtonElement;
  private readonly tabs: HTMLDivElement;
  private readonly outputButton: HTMLButtonElement;
  private readonly outputPane: HTMLDivElement;
  private readonly envButton: HTMLButtonElement;
  private readonly envPane: HTMLDivElement;
  /** The strip at the foot of the lower half: Output, Environment, Clear. */
  private readonly lowTabs: HTMLDivElement;
  private readonly output: HTMLDivElement;
  private readonly bottom: HTMLDivElement;
  private results: ResultView[] = [];
  private resultSeq = 0;
  private readonly statusEl: HTMLSpanElement;
  /** Next to the status: what the last statement did, so a run's outcome stays readable. */
  private readonly lastEl: HTMLSpanElement;
  /** Right side of the foot: the server job and the transport. */
  private readonly jobEl: HTMLSpanElement;
  private readonly connEl: HTMLSpanElement;
  /** The right end of the foot: lines of the script, line and column of the cursor. */
  private readonly posEl: HTMLSpanElement;
  /** What the host said about the connection; undefined until signed on. */
  private info: SqlConnInfo | undefined;
  private runStart = 0;
  private runLabel = '';
  private running: OutputEntry | undefined;
  private ticker: ReturnType<typeof setInterval> | undefined;
  /** SQL (schema.table) or system (library/file) naming: as the connection asks, SQL by default as in ACS. */
  private readonly naming: string;
  private readonly buttons: Record<string, HTMLButtonElement> = {};
  /** Shown while the session runs on the CL fallback instead of the database server. */
  private readonly notice: HTMLElement;

  constructor(
    private readonly host: SqlHost,
    /** Where the tab is signed on. Connect takes the tab to another host or user (connectOther). */
    public request: SqlConnectRequest,
    /** Told whether the first sign-on worked (error = why not). */
    private onSignon?: (error?: unknown) => void,
    /** A tab handed over by another window: its connection is open already. */
    private readonly resume?: { connection: string; script: string; filePath: string; dirty: boolean; scripts?: SqlScriptState[]; current?: number },
    /** Where the statements that ran are kept (the history of the window). */
    private readonly history: SqlHistory = sqlHistory,
  ) {
    this.title = `SQL - ${request.host}`;
    this.frame = el('div', 'terminal-frame sql');
    this.frame.tabIndex = -1;

    const top = el('div', 'sql-top icon-actions');
    const btn = (key: string, icon: ActionIconName, title: string, tone: ActionTone, run: () => void): HTMLButtonElement => {
      const b = actionButton(icon, title, tone);
      b.classList.add(key);
      b.addEventListener('click', run);
      this.buttons[key] = b;
      return b;
    };
    const run = el('div', 'group');
    run.append(
      btn('runSel', 'play', 'Run the selected statements in order, or the one at the cursor (Ctrl+R)', 'green', () => void this.runSelected()),
      btn('runAll', 'playAll', 'Run every statement (Ctrl+Shift+R)', 'green', () => void this.runAll()),
      btn('stop', 'stop', 'Cancel the current statement and stop', 'red', () => {
        this.stopRequested = true;
        if (this.running) void goApp().SqlCancel(this.connection);
        if (this.busy && this.running) this.tick();
      }),
    );
    const file = el('div', 'group');
    file.append(
      btn('open', 'folderOpen', 'Open a .sql file', 'blue', () => void this.open()),
      btn('save', 'save', 'Save the script (Ctrl+S)', 'blue', () => void this.save(false)),
      btn('saveAs', 'saveAs', 'Save the script under a new name', 'blue', () => void this.save(true)),
    );
    const hist = el('div', 'group');
    hist.append(btn('history', 'history', 'SQL history: the statements that ran, with time and outcome', 'blue', () => void this.showHistory()));
    this.naming = request.naming || 'sql';
    this.connEl = el('span', 'conn', this.headerText('not connected'));
    this.connEl.title = 'The host of this tab and its relational database';
    top.append(run, el('span', 'sep'), file, el('span', 'sep'), hist, this.connEl);
    if (host.otherConnection) {
      const connect = el('button', 'sql-connect', 'Connect…');
      connect.type = 'button';
      connect.title = 'Connect this tab to another host, or sign on as another user';
      connect.addEventListener('click', () => void this.connectOther());
      this.buttons.connect = connect;
      top.append(connect);
    }
    this.notice = el('div', 'sql-notice');
    this.notice.setAttribute('role', 'status');
    this.notice.hidden = true;

    this.editor = new SqlEditor({
      placeholder: '/help shows examples',
      onChange: () => {
        this.dirty = true;
        this.updateTitle();
      },
      onCursor: (at) => this.showPosition(at),
      keys: {
        run: () => void this.runSelected(),
        runAll: () => void this.runAll(),
        save: () => void this.save(false),
        newScript: () => this.newScript(),
        help: () => this.showHelp(),
      },
    });

    // The scripts of the tab, one tab each above the editor, and "+" for a new one.
    this.scriptTabs = el('div', 'sql-scripts');
    this.scriptTabs.setAttribute('role', 'tablist');
    this.addScript = el('button', 'sql-script-add', '+');
    this.addScript.type = 'button';
    this.addScript.title = `New script (${MAC ? '⌘N' : 'Ctrl+N'})`;
    this.addScript.setAttribute('aria-label', 'New script');
    this.addScript.addEventListener('click', () => this.newScript());
    this.scriptTabs.append(this.addScript);
    this.current = this.makeScript();
    this.markScripts();
    // Ctrl+N with the focus elsewhere in the tab (the rows of a run, Output); in the editor its key map has it.
    this.frame.addEventListener('keydown', (ev) => {
      const mod = MAC ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey && !ev.metaKey;
      if (ev.defaultPrevented || !mod || ev.altKey || ev.shiftKey || ev.key.toLowerCase() !== 'n') return;
      ev.preventDefault();
      this.newScript();
    });

    const split = el('div', 'sql-split');
    split.title = 'Drag to resize';
    split.addEventListener('mousedown', (e) => this.startResize(e));

    // The lower half. At its top: a tab for every statement that returned rows (Run 1, Run 2 ...).
    // At its foot, above the status line, as in ACS: Output (every statement as it ran) and
    // Environment (the connection). One pane is on show at a time.
    this.bottom = el('div', 'sql-bottom');
    this.tabs = el('div', 'sql-tabs');
    this.tabs.setAttribute('role', 'tablist');
    this.tabs.hidden = true;
    this.outputPane = el('div', 'sql-pane sql-output-pane');
    this.output = el('div', 'sql-output');
    this.output.append(el('div', 'sql-out-head', NOTHING_YET));
    this.outputPane.append(this.output);
    this.envPane = el('div', 'sql-pane sql-env-pane');
    this.lowTabs = el('div', 'sql-low-tabs');
    this.lowTabs.setAttribute('role', 'tablist');
    const lowTab = (label: string, title: string, show: () => void): HTMLButtonElement => {
      const b = el('button', undefined, label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.title = title;
      b.addEventListener('click', show);
      return b;
    };
    this.outputButton = lowTab('Output', 'Every statement as it ran, its outcome and its messages', () => this.showOutput());
    this.envButton = lowTab('Environment', 'The connection this tab runs on', () => this.showEnvironment());
    const clear = el('button', 'sql-tabs-clear', 'Clear');
    clear.type = 'button';
    clear.title = 'Empty the Output pane and close every Run tab';
    clear.addEventListener('click', () => this.clearAll());
    this.lowTabs.append(this.outputButton, this.envButton, clear);
    this.bottom.append(this.tabs, this.outputPane, this.envPane, this.lowTabs);
    this.renderEnvironment();
    this.showOutput();

    const foot = el('div', 'sql-foot');
    this.statusEl = el('span', undefined, 'Ready');
    this.lastEl = el('span', 'sql-last');
    this.lastEl.title = 'The last statement that ran and what became of it';
    const left = el('span', 'sql-foot-left');
    left.append(this.statusEl, this.lastEl);
    this.jobEl = el('span', 'sql-job');
    this.jobEl.title = 'The relational database, the host, the user and the server job of this tab';
    this.posEl = el('span', 'sql-pos');
    this.posEl.title = 'Lines in the script; the line and the column of the cursor';
    foot.append(left, this.jobEl, this.posEl);
    this.showPosition(this.editor.position());

    this.frame.append(top, this.notice, this.scriptTabs, this.editor.element, split, this.bottom, foot);
    this.updateButtons();
  }

  focus(): void {
    this.editor.focus();
  }

  /** Signs on; called when the tab opens so a bad password shows at once. */
  async start(): Promise<void> {
    if (this.resume?.connection) {
      this.connection = this.resume.connection;
      if (this.resume.scripts?.length) {
        this.restoreScripts(this.resume.scripts, this.resume.current ?? 0);
      } else {
        this.setScript(this.resume.script, this.resume.filePath);
        this.dirty = this.resume.dirty;
      }
      this.updateTitle();
      this.connEl.textContent = this.headerText();
      await this.showTransport();
      this.statusEl.textContent = 'Ready';
      return;
    }
    await this.connect();
  }

  /** Everything another window needs to carry this tab on (the results stay behind). */
  snapshot(): { connection: string; script: string; filePath: string; dirty: boolean; naming: string; scripts: SqlScriptState[]; current: number } {
    const scripts = this.scripts.map((s) => ({ n: s.n, script: s === this.current ? this.editor.value : s.doc ? documentText(s.doc) : '', filePath: s.filePath, dirty: s.dirty }));
    return { connection: this.connection, script: this.editor.value, filePath: this.filePath, dirty: this.dirty, naming: this.naming, scripts, current: this.scripts.indexOf(this.current) };
  }

  /** With keepSession the database connection stays open: another window takes the tab over. */
  dispose(opts: { keepSession?: boolean } = {}): void {
    if (this.connection && !opts.keepSession) void goApp().SqlClose(this.connection);
    this.endStatement();
    this.editor.destroy();
    this.frame.remove();
  }

  /** A script of the tab has changes that are not saved. */
  get isDirty(): boolean {
    return this.scripts.some((s) => s.dirty);
  }

  // ---- scripts -------------------------------------------------------------------

  /** File and saved state are those of the script in front. */
  private get filePath(): string {
    return this.current.filePath;
  }

  private set filePath(path: string) {
    this.current.filePath = path;
  }

  private get dirty(): boolean {
    return this.current.dirty;
  }

  private set dirty(on: boolean) {
    this.current.dirty = on;
  }

  /** A new, empty script with its tab (before the "+"); showScript brings it to the front. */
  private makeScript(n = this.scriptSeq + 1): Script {
    this.scriptSeq = Math.max(this.scriptSeq, n);
    const button = el('button');
    button.type = 'button';
    button.setAttribute('role', 'tab');
    const label = el('span');
    const close = el('span', 'close', '✕');
    close.title = 'Close this script';
    button.append(label, close);
    const script: Script = { n, filePath: '', dirty: false, button, label };
    button.addEventListener('click', (ev) => {
      if (ev.target === close) void this.closeScript(script);
      else this.showScript(script);
    });
    button.addEventListener('auxclick', (ev) => {
      if (ev.button === 1) void this.closeScript(script);
    });
    this.scripts.push(script);
    this.scriptTabs.insertBefore(button, this.addScript);
    return script;
  }

  /** Names, the unsaved mark and which one is in front, on the tabs of the scripts. */
  private markScripts(): void {
    for (const s of this.scripts) {
      s.label.textContent = `${scriptName(s)}${s.dirty ? ' *' : ''}`;
      s.button.title = s.filePath || scriptName(s);
      s.button.setAttribute('aria-selected', String(s === this.current));
    }
  }

  /** While a statement runs the script it came from stays in front: its text is tinted and its run is being told. */
  private held(what: string): boolean {
    if (!this.busy) return false;
    this.host.notify(`A statement is running: wait for it, or stop it, then ${what}`);
    return true;
  }

  /** Ctrl+N and "+": a new script beside the others, in front. */
  newScript(): void {
    if (this.held('open a new script')) return;
    this.showScript(this.makeScript());
  }

  private showScript(s: Script): void {
    if (s !== this.current) {
      if (this.held('change scripts')) return;
      this.current.doc = this.editor.document;
      this.current = s;
      this.editor.document = s.doc ?? this.editor.newDocument();
      s.doc = undefined;
      this.showPosition(this.editor.position());
    }
    this.markScripts();
    this.updateTitle();
    this.editor.focus();
  }

  /** Closes a script (asking first when it has unsaved changes). The tab always has one: closing the last leaves a new, empty one. */
  private async closeScript(s: Script): Promise<void> {
    if (this.held('close the script')) return;
    if (s.dirty && !(await confirmDialog('Close script', `${scriptName(s)} has unsaved changes. Close it anyway?`, 'Close'))) return;
    if (this.busy || !this.scripts.includes(s)) return;
    if (this.scripts.length === 1) this.makeScript();
    const i = this.scripts.indexOf(s);
    if (s === this.current) this.showScript((this.scripts[i + 1] ?? this.scripts[i - 1]) as Script);
    this.scripts.splice(i, 1);
    s.button.remove();
    this.markScripts();
  }

  /** The scripts of a tab that changed windows, in their order, the same one in front. */
  private restoreScripts(list: SqlScriptState[], current: number): void {
    list.forEach((state, i) => {
      if (i === 0) {
        this.current.n = state.n;
        this.scriptSeq = Math.max(this.scriptSeq, state.n);
        this.setScript(state.script, state.filePath);
        this.dirty = state.dirty;
        return;
      }
      const s = this.makeScript(state.n);
      s.doc = this.editor.newDocument(state.script);
      s.filePath = state.filePath;
      s.dirty = state.dirty;
    });
    this.showScript(this.scripts[current] ?? this.current);
  }

  /** Puts text into the editor (Open, or a statement handed over by another tool). */
  setScript(text: string, path = ''): void {
    this.editor.value = text;
    this.filePath = path;
    this.dirty = false;
    this.updateTitle();
  }

  // ---- connection --------------------------------------------------------------

  private async connect(): Promise<boolean> {
    if (this.connection) return true;
    this.setBusy(true, `Signing on to ${this.request.host}…`);
    try {
      this.connection = await goApp().SqlConnect({ ...this.request, naming: this.naming });
      this.connEl.textContent = this.headerText();
      this.host.log(`[SQL ${this.request.host}] signed on as ${this.request.user.toUpperCase()}`);
      await this.showTransport();
      this.statusEl.textContent = 'Ready';
      this.onSignon?.();
      return true;
    } catch (err) {
      const why = explainToolError('SQL', this.request.host, errorText(err));
      this.outputLine('error', `Could not connect: ${why.message}${why.hint ? ` ${why.hint}` : ''}`);
      this.showOutput();
      this.onSignon?.(err);
      return false;
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Connect: the tab goes to another host or user. Its scripts and what Output tells stay;
   * the session it had is ended (the rows of earlier runs stay, the rest of them cannot be
   * fetched any more).
   */
  private async connectOther(): Promise<void> {
    if (this.held('connect')) return;
    const next = await this.host.otherConnection?.();
    if (!next || this.busy) return;
    if (this.connection) void goApp().SqlClose(this.connection);
    this.connection = '';
    this.info = undefined;
    for (const v of this.results) v.cursorLost();
    this.request = next.request;
    this.onSignon = next.onSignon;
    this.notice.hidden = true;
    this.connEl.textContent = this.headerText('not connected');
    this.jobEl.textContent = '';
    this.renderEnvironment();
    this.updateTitle();
    await this.connect();
  }

  /** The session is gone: the tab says so and forgets the connection id (the Go side has dropped it). */
  private lostConnection(raw: string): void {
    this.connection = '';
    this.info = undefined;
    this.connEl.textContent = this.headerText('disconnected');
    this.jobEl.textContent = 'Disconnected';
    this.renderEnvironment();
    for (const v of this.results) v.cursorLost();
    this.outputLine('error', `The connection to ${this.request.host} was lost: ${raw.replace(/^connection lost:\s*/i, '')}`);
    this.showOutput();
    this.host.log(`[SQL ${this.request.host}] connection lost: ${raw}`);
  }

  /** Asks, then signs on again; true when the tab has a connection again. */
  private async offerReconnect(mayHaveRun = false): Promise<boolean> {
    const again = await confirmDialog(
      `Disconnected from ${this.request.host}`,
      mayHaveRun
        ? `The host-server connection was lost (the server job ended, or the network dropped). The statement may already have run on the host, so it will not be run again. Reconnect as ${this.request.user.toUpperCase()}?`
        : `The host-server connection was lost (the server job ended, or the network dropped). Reconnect as ${this.request.user.toUpperCase()} and run the statement again?`,
      'Reconnect',
    );
    if (!again) return false;
    if (!(await this.connect())) return false;
    this.setBusy(true);
    this.outputLine('info', `Reconnected to ${this.request.host}.`);
    return true;
  }

  /** Tells the user which path the session took: the database server, or the fallback and why. */
  private async showTransport(): Promise<void> {
    let info: SqlConnInfo;
    try {
      info = await goApp().SqlInfo(this.connection);
    } catch {
      return;
    }
    this.info = info;
    this.renderEnvironment();
    if (info.transport === 'database') {
      this.notice.hidden = true;
      this.notice.textContent = '';
      this.connEl.textContent = this.headerText();
      this.jobEl.textContent = this.connectedText();
      this.host.log(`[SQL ${this.request.host}] database host server${info.release ? ` ${info.release}` : ''}${info.job ? ` · job ${info.job}` : ''}`);
      for (const w of info.warnings ?? []) this.outputLine('info', `${w.id ? `${w.id}: ` : ''}${w.text}`);
      return;
    }
    const why = info.reason ? ` (${info.reason})` : '';
    this.notice.textContent = `The database host server could not be reached${why}. Running on the CL fallback: statements go through RUNSQL and CPYTOIMPF, so they are slower and column types are not available. Start it on the host with STRHOSTSVR SERVER(*DATABASE).`;
    this.notice.hidden = false;
    this.connEl.textContent = `${this.request.host} · CL fallback`;
    this.jobEl.textContent = this.connectedText();
    this.host.log(`[SQL ${this.request.host}] database host server unavailable${why}; using the CL fallback`);
    this.outputLine('error', `Database host server unavailable${why}. Using the CL fallback (slower, untyped columns).`);
  }

  /** The right end of the tool bar: the host and, once known, its relational database, as the title of ACS's window has them. */
  private headerText(state?: 'not connected' | 'disconnected'): string {
    if (state) return `${this.request.host} · ${state}`;
    return this.info?.database ? `${this.request.host} (${this.info.database})` : this.request.host;
  }

  /** The status line's account of the connection, in the words ACS uses. */
  private connectedText(): string {
    const who = this.request.user.toUpperCase();
    const info = this.info;
    if (!info) return '';
    if (info.transport !== 'database') return `Connected to ${this.request.host} as ${who} - CL fallback`;
    const where = info.database ? `relational database ${info.database} on ${this.request.host}` : this.request.host;
    return `Connected to ${where} as ${who}${info.job ? ` - ${info.job}` : ''}`;
  }

  private showPosition(at: EditorPosition): void {
    this.posEl.textContent = `Lines: ${at.lines}   Ln: ${at.line}   Col: ${at.col}`;
  }

  /** Environment: what this tab is connected to, one fact a row. */
  private renderEnvironment(): void {
    const info = this.info;
    const rows: Array<[string, string | undefined]> = [
      ['Host', this.request.host],
      ['Relational database', info?.database],
      ['User', this.request.user.toUpperCase()],
      ['Server job', info?.job],
      ['Release', info?.release],
      ['Job CCSID', info?.ccsid ? String(info.ccsid) : undefined],
      ['Naming', this.naming === 'sys' ? 'System (library/file)' : 'SQL (schema.table)'],
      ['Schema at sign-on', info?.schema],
      ['Path at sign-on', info?.path],
      ['Connection', !info ? 'Not connected' : info.transport === 'database' ? 'Database host server' : 'CL fallback (RUNSQL and CPYTOIMPF)'],
      ['TLS', this.request.tls ? 'Yes' : 'No'],
    ];
    const table = el('table', 'sql-env');
    for (const [name, value] of rows) {
      if (!value) continue;
      const tr = el('tr');
      tr.append(el('th', undefined, name), el('td', undefined, value));
      table.append(tr);
    }
    this.envPane.replaceChildren(table);
  }

  // ---- running -------------------------------------------------------------------

  private statements(): Statement[] {
    return splitStatements(this.editor.value);
  }

  /** The statement at the cursor, or every statement the selection touches, in order. */
  async runSelected(): Promise<void> {
    const { start, end } = this.editor.selection();
    await this.runList(statementsIn(this.statements(), start, end, this.editor.value), start === end ? 'Run' : 'Run Selected');
  }

  async runAll(): Promise<void> {
    await this.runList(this.statements(), 'Run All');
  }

  private async runList(list: Statement[], label: string): Promise<void> {
    if (this.busy) return;
    // /help is answered here: it shows the examples and is not sent to the host.
    if (list.some((s) => asksForHelp(s.text))) {
      this.showHelp();
      list = list.filter((s) => !asksForHelp(s.text));
      if (!list.length) return;
    }
    if (!list.length) {
      this.host.notify('Nothing to run: put the cursor in a statement or select some');
      return;
    }
    if (!(await this.connect())) return;
    this.stopRequested = false;
    this.setBusy(true);
    this.outputHead(`${label}…${list.length > 1 ? ` (${list.length} statements)` : ''}`);
    let ok = 0;
    let failed = false;
    let last: ResultView | undefined;
    try {
      for (const [i, s] of list.entries()) {
        if (this.stopRequested) {
          this.outputLine('info', `Stopped before statement ${i + 1} of ${list.length}.`);
          break;
        }
        const entry = this.beginStatement(i + 1, list.length, s);
        // The session holds one open cursor: an SQL statement takes it from the earlier results.
        if (s.kind === 'sql') for (const v of this.results) v.cursorLost();
        let r: SqlResult | undefined;
        let retried = false;
        let stop = false;
        while (r === undefined) {
          try {
            r =
              s.kind === 'cl'
                ? await goApp().CmdRun(this.connection, s.text)
                : s.kind === 'qsh'
                  ? await goApp().QshRun(this.connection, s.text)
                  : s.kind === 'pase'
                    ? await goApp().PaseRun(this.connection, s.text)
                    : await goApp().SqlRun(this.connection, s.text, FETCH_ROWS);
          } catch (err) {
            const raw = errorText(err);
            // The host-server session is gone (its job ended, the network dropped): offer
            // to sign on again instead of a dead tab. A "connection lost" statement may
            // already have run on the host, so it is not run again; a stale id ("the
            // connection is closed") means it never left, so that one is retried once.
            if (!retried && connectionLost(raw)) {
              retried = true;
              const mayHaveRun = /^connection lost\b/i.test(raw.trim());
              this.lostConnection(raw);
              if (await this.offerReconnect(mayHaveRun)) {
                if (!mayHaveRun) continue;
                this.outputLine('info', 'The statement was not run again: it may already have run on the host. Check, then run it again if needed.');
              }
            }
            const why = explainToolError(s.kind === 'cl' ? 'CL' : s.kind === 'qsh' || s.kind === 'pase' ? 'QSH' : 'SQL', this.request.host, raw);
            this.endStatement();
            this.setOutcome(entry, 'error', `Failed: ${why.message}${why.hint ? ` ${why.hint}` : ''}`);
            this.setLast('error', `Failed: ${why.message}`, s);
            this.remember(s, `Failed: ${why.message}`, true);
            failed = true;
            stop = !this.connection || (i < list.length - 1 && !(await confirmDialog('Statement failed', 'Continue with the next statement?', 'Continue')));
            break;
          }
        }
        if (r === undefined) {
          if (stop) break;
          continue;
        }
        this.endStatement();
        last = this.report(entry, s, r) ?? last;
        this.setLast(r.kind === 'error' ? 'error' : 'ok', outcomeText(r, 0), s);
        this.remember(s, outcomeText(r, 0), r.kind === 'error');
        if (r.kind === 'error') {
          failed = true;
          if (i < list.length - 1 && !(await confirmDialog('Statement failed', 'Continue with the next statement?', 'Continue'))) break;
          continue;
        }
        ok++;
      }
    } finally {
      this.endStatement();
      this.editor.clearRunning();
      this.setBusy(false);
      this.statusEl.textContent = `${ok} of ${list.length} statement${list.length === 1 ? '' : 's'} ran`;
      // ACS brings the newest result to the front; a failure anywhere keeps the story on show.
      if (!failed && last) this.showResult(last);
      else this.showOutput();
    }
  }

  /** A statement is on its way: selected and tinted in the editor, logged in Output, the foot counting the seconds. */
  private beginStatement(n: number, total: number, s: Statement): OutputEntry {
    this.editor.showRunning(s.start, s.end);
    const entry = this.outputEntry(s);
    this.running = entry;
    this.runLabel = `${n} of ${total}: ${statementLabel(s)}`;
    this.runStart = Date.now();
    this.tick();
    if (this.ticker === undefined) this.ticker = setInterval(() => this.tick(), 1000);
    return entry;
  }

  private tick(): void {
    const secs = Math.floor((Date.now() - this.runStart) / 1000);
    const t = secs >= 2 ? ` (${secs} s)` : '';
    this.statusEl.textContent = `${this.stopRequested ? 'Stopping after' : 'Running'} ${this.runLabel}${t}`;
    if (this.running) this.running.line.textContent = `Running…${t}`;
  }

  private endStatement(): void {
    if (this.ticker !== undefined) {
      clearInterval(this.ticker);
      this.ticker = undefined;
    }
    this.running = undefined;
  }

  /** Writes the outcome under the statement; rows become a Result tab, printed lines stay inline. */
  private report(entry: OutputEntry, s: Statement, r: SqlResult): ResultView | undefined {
    const extra = r.messages.filter((m) => m.text);
    const addMessages = (list: typeof extra): void => {
      for (const m of list) entry.box.append(el('div', 'sql-out-msg', `${m.id ? `${m.id}: ` : ''}${m.text}`));
    };
    if (r.kind === 'error') {
      this.setOutcome(entry, 'error', outcomeText(r, 0));
      addMessages(extra.slice(1));
      return undefined;
    }
    this.setOutcome(entry, 'ok', outcomeText(r, 0));
    if (r.kind === 'rows' && isOutputLines(r)) {
      addMessages(extra);
      entry.box.append(el('pre', 'sql-out-lines', (r.rows ?? []).map((row) => row[0] ?? '').join('\n')));
      return undefined;
    }
    if (r.kind === 'rows') {
      const view = this.addResult(statementLabel(s), r);
      const link = el('button', 'sql-out-link', `Run ${view.n}`);
      link.type = 'button';
      link.title = 'Show the rows';
      link.addEventListener('click', () => this.showResult(view));
      entry.line.append(' ', link);
      addMessages(extra);
      return view;
    }
    addMessages(extra);
    return undefined;
  }

  /** /help: the three kinds of lines with examples, written into Output. */
  private showHelp(): void {
    this.freshOutput();
    const box = el('div', 'sql-out-entry sql-help');
    box.append(el('div', 'sql-out-head', 'SQL, CL and QSH in one script'));
    for (const part of HELP) {
      box.append(el('div', `sql-help-title sq-kind-${part.kind}`, part.title), el('pre', 'sql-out-lines', part.lines.join('\n')), el('div', 'sql-out-msg', part.note));
    }
    box.append(el('div', 'sql-out-msg', `${MAC ? '⌘R' : 'Ctrl+R'} runs the statement at the cursor or the selection, ${MAC ? '⇧⌘R' : 'Ctrl+Shift+R'} the whole script. The first column of the editor shows how each line was read.`));
    this.output.append(box);
    box.scrollIntoView({ block: 'nearest' });
    this.showOutput();
  }

  // ---- Output pane -----------------------------------------------------------------

  private freshOutput(): void {
    if (this.output.childElementCount === 1 && this.output.firstElementChild?.textContent === NOTHING_YET) this.output.replaceChildren();
  }

  /** A run header carries the time and what was asked, as ACS's message pane does. */
  private outputHead(text: string): void {
    this.freshOutput();
    const head = el('div', 'sql-out-head', `[ ${new Date().toLocaleString()} ]  ${text}`);
    this.output.append(head);
    head.scrollIntoView({ block: 'nearest' });
  }

  private outputLine(kind: 'ok' | 'error' | 'info', text: string): void {
    this.freshOutput();
    const line = el('div', `sql-out-line ${kind}`, `${kind === 'error' ? '✗ ' : kind === 'ok' ? '✓ ' : ''}${text}`);
    this.output.append(line);
    line.scrollIntoView({ block: 'nearest' });
  }

  private outputEntry(s: Statement): OutputEntry {
    const box = el('div', 'sql-out-entry');
    const stmt = el('pre', 'sql-out-stmt');
    if (s.kind === 'sql') stmt.append(highlightedSql(s.text));
    else stmt.append(el('span', 'sq-cmd', s.kind === 'cl' ? 'CL: ' : 'QSH: '), highlightedCommand(s.text, s.kind));
    const line = el('div', 'sql-out-line running', 'Running…');
    box.append(stmt, line);
    this.output.append(box);
    box.scrollIntoView({ block: 'nearest' });
    return { box, line };
  }

  private setOutcome(entry: OutputEntry, kind: 'ok' | 'error', text: string): void {
    entry.line.className = `sql-out-line ${kind}`;
    entry.line.textContent = `${kind === 'ok' ? '✓' : '✗'} ${text}`;
    entry.box.scrollIntoView({ block: 'nearest' });
  }

  /** The foot keeps the last statement's outcome next to the status, so Ready still tells what just happened. */
  private setLast(kind: 'ok' | 'error', text: string, s: Statement): void {
    this.lastEl.className = `sql-last ${kind}`;
    this.lastEl.textContent = `${kind === 'ok' ? '✓' : '✗'} ${text.replace(/\.$/, '')} · ${statementLabel(s)}`;
  }

  // ---- history -----------------------------------------------------------------------

  private get connectionName(): string {
    return `${this.request.user}@${this.request.host}`.toUpperCase();
  }

  /** Notes a statement that ran: its text as typed, when, where and the outcome line (never the rows). */
  private remember(s: Statement, outcome: string, failed: boolean): void {
    void this.history.add(this.editor.value.slice(s.start, s.end), this.connectionName, outcome, failed);
  }

  private async showHistory(): Promise<void> {
    await openHistoryPanel({
      history: this.history,
      connection: this.connectionName,
      use: (text) => {
        this.appendStatement(text);
        this.editor.focus();
      },
      runAgain: (text) => void this.runAgain(text),
    });
  }

  /** Adds a statement at the end of the script, a blank line after what is there; returns where it starts. */
  private appendStatement(text: string): number {
    let body = this.editor.value.trimEnd();
    // A last SQL statement without its semicolon would swallow the new one.
    const last = this.statements().pop();
    if (last && last.kind === 'sql' && !body.endsWith(';')) body += ';';
    const next = text.trim();
    const kind = splitStatements(next)[0]?.kind;
    const closed = kind === 'sql' && !next.endsWith(';') ? `${next};` : next;
    const start = body ? body.length + 2 : 0;
    this.editor.value = `${body}${body ? '\n\n' : ''}${closed}\n`;
    return start;
  }

  /** Puts a statement from the history at the end of the script and runs it. */
  private async runAgain(text: string): Promise<void> {
    if (this.busy) {
      this.host.notify('A statement is running: wait for it, or stop it, then run this one');
      return;
    }
    const start = this.appendStatement(text);
    await this.runList(this.statements().filter((st) => st.start >= start), 'Run');
  }

  // ---- Result tabs -----------------------------------------------------------------

  private readonly resultHost: ResultHost = {
    fetchMore: async (cursor, max) => {
      // During Retrieve all the tab is busy from its first block to its last, so that Stop
      // stays live and a press between two blocks is not forgotten.
      const whole = this.retrievingAll;
      if (this.busy && !whole) return undefined;
      if (!whole) {
        this.stopRequested = false;
        this.setBusy(true, 'Fetching more rows…');
      }
      try {
        return await goApp().SqlFetch(this.connection, cursor, max);
      } catch (err) {
        this.outputLine('error', `Fetch failed: ${errorText(err)}`);
        return undefined;
      } finally {
        if (!whole) {
          this.setBusy(false);
          this.statusEl.textContent = 'Ready';
        }
      }
    },
    retrieving: (on) => {
      this.retrievingAll = on;
      if (on) this.stopRequested = false;
      this.setBusy(on, on ? 'Retrieving all rows…' : undefined);
      if (!on) this.statusEl.textContent = this.stopRequested ? 'Stopped' : 'Ready';
    },
    stopRequested: () => this.stopRequested,
    progress: (text) => {
      if (text) this.statusEl.textContent = text;
    },
    notify: (text) => this.host.notify(text),
    activate: (view) => this.showResult(view),
    close: (view) => this.closeResult(view),
  };

  private addResult(label: string, r: SqlResult): ResultView {
    const view = new ResultView(++this.resultSeq, label, r, this.resultHost, FETCH_ROWS);
    this.results.push(view);
    this.tabs.append(view.button);
    this.tabs.hidden = false;
    this.bottom.insertBefore(view.pane, this.lowTabs);
    return view;
  }

  private closeResult(view: ResultView): void {
    const shown = !view.pane.hidden;
    this.results = this.results.filter((v) => v !== view);
    view.button.remove();
    view.pane.remove();
    this.tabs.hidden = this.results.length === 0;
    if (shown) this.showOutput();
  }

  private clearAll(): void {
    for (const v of [...this.results]) this.closeResult(v);
    this.resultSeq = 0;
    this.output.replaceChildren(el('div', 'sql-out-head', NOTHING_YET));
    this.showOutput();
  }

  /** One pane on show: Output, Environment, or the rows of one run. */
  private showPane(pane: HTMLElement): void {
    this.outputPane.hidden = pane !== this.outputPane;
    this.outputButton.setAttribute('aria-selected', String(pane === this.outputPane));
    this.envPane.hidden = pane !== this.envPane;
    this.envButton.setAttribute('aria-selected', String(pane === this.envPane));
    for (const v of this.results) {
      v.pane.hidden = v.pane !== pane;
      v.button.setAttribute('aria-selected', String(v.pane === pane));
    }
  }

  private showOutput(): void {
    this.showPane(this.outputPane);
  }

  private showEnvironment(): void {
    this.showPane(this.envPane);
  }

  private showResult(view: ResultView): void {
    this.showPane(view.pane);
  }

  // ---- files ------------------------------------------------------------------------

  private async open(): Promise<void> {
    const path = await goApp().PickFile('Open SQL script', [{ name: 'SQL scripts', patterns: '*.sql' }, { name: 'All files', patterns: '*.*' }]);
    if (!path) return;
    let text: string;
    try {
      text = await goApp().ReadTextFile(path);
    } catch (err) {
      this.host.notify(`Could not open ${path}: ${errorText(err)}`);
      return;
    }
    if (this.busy) return;
    // A script that is empty and has no file takes the one opened; any other keeps what it has and the file opens beside it.
    if (this.editor.value.trim() || this.filePath) this.showScript(this.makeScript());
    this.setScript(text, path);
  }

  private async save(as: boolean): Promise<void> {
    const name = this.filePath ? scriptName(this.current) : 'script.sql';
    const saved = await goApp().SaveTextFile('Save SQL script', as ? name : this.filePath || name, this.editor.value, [{ name: 'SQL scripts', patterns: '*.sql' }]);
    if (saved) {
      this.dirty = false;
      this.updateTitle();
      this.host.notify('Script saved');
    }
  }

  // ---- misc ------------------------------------------------------------------------

  private startResize(e: MouseEvent): void {
    e.preventDefault();
    const startY = e.clientY;
    const startH = this.editor.element.getBoundingClientRect().height;
    const move = (ev: MouseEvent): void => {
      const h = Math.max(60, startH + ev.clientY - startY);
      this.editor.element.style.flex = `0 0 ${h}px`;
    };
    const up = (): void => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }

  private setBusy(b: boolean, status?: string): void {
    this.busy = b;
    this.frame.classList.toggle('busy', b);
    if (status) this.statusEl.textContent = status;
    this.updateButtons();
  }

  private updateButtons(): void {
    for (const key of ['runSel', 'runAll', 'open']) this.buttons[key]!.disabled = this.busy;
    this.buttons.stop!.disabled = !this.busy && !this.results.some((v) => v.fetching);
  }

  private updateTitle(): void {
    this.markScripts();
    const name = this.filePath ? scriptName(this.current) : '';
    const next = `SQL - ${name || this.request.host}${this.dirty ? ' *' : ''}`;
    if (next !== this.title) {
      this.title = next;
      this.host.changed(this);
    }
  }
}
