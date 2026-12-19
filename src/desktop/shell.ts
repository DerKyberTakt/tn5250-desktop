import type { KeyAction } from '../shared/keymap';
import type { WebviewToHost } from '../shared/protocol';
import { resolveSettings, type TerminalSettings } from '../shared/settings';
import { findLaunchSession, parseLaunchArgs } from './launchArgs';
import { TitleBar, chromeFromUrl } from './titleBar';
import { normalisePrintSetup, printColumns, printCss, printDocument } from './printScreen';
import { EDITOR_STYLE_NONCE } from './sqlEditor';
import type { SettingsToHost } from '../shared/settingsProtocol';
import { settingsTarget } from '../shared/settingsTarget';
import { brokerIsReady, errorText, goApp, onLaunchArgs, onRelay, relay, relayNow, wailsRuntime, type SqlConnectRequest, type SystemInfo, type UpdateInfo } from './bridge';
import { Credentials } from './credentials';
import { buildDiagnosticReport, PRIVACY_SENTENCE, reportFileName } from './diagnosticReport';
import { checkListDialog, choiceDialog, confirmDialog, formDialog, iconListDialog, keyButton, listDialog, messageDialog, promptDialog, updateDialog } from './dialogs';
import { ICONS, type IconName } from './icons';
import { placeAround, play, reducedMotion, snapshot } from './flip';
import { IfsTab, type IfsHost } from './ifsTab';
import { IfsViewTab, type IfsViewHost } from './ifsViewTab';
import { SettingsTab } from './settingsTab';
import { SqlTab, type SqlHost } from './sqlTab';
import { Store } from './store';
import { MAIN_WINDOW, windowNameFromUrl, type RegistryEntry, type ToWindow, type ToolState } from './relay';
import { TerminalTab, type TabHost } from './remoteTab';
import { buildTree, tabsBadge } from './sessionTree';
import { TabDrag, reorderWithin, type DragHost, type Point, type DropZone } from './tabDrag';
import { screenPicture, type TabCard } from './tabCard';
import { backTarget } from './backBar';
import { ACS_EMULATOR_DIR, HOD_FILTERS, credentialsToDrop, importMessage, importRows, mergeImported, nothingImported, readProfiles, unreadableNote, type FoundSession } from './importConnections';
import { watchRecording, MacroRecorder, describeStep, macrosFromJson, macrosToJson, mergeMacros, newMacroId, runMacro, type Macro, type MacroTarget } from '../shared/macros';
import { macroEditorDialog } from './macroEditor';
import { cleanName, macroImportPreview } from './macroImport';
import { dragHandle, type HandleDrag } from './dragHandle';
import { PRESET_PANES, isPinned, pin, pinAnywhere, pinned, placeOf, preset, single, swapIn, unpin, zoneAt, type Cell, type Layout, type Preset, type Rect, type Side } from './paneLayout';
import { waterRipple } from './ripple';
import { flyDrop } from './flyDrop';
import { Glider } from './glider';
import { startPreloader } from './preloader';
import { MOON_DOTS, OFF_DOTS, ON_DOTS, SUN_DOTS, makeRocker, type Rocker } from './rocker';
import { themeDialog } from './themePicker';
import { applyTheme as showTheme, resolveTheme, type AppMode, type Theme } from './themes';
import { GOPHER_CREDIT, showToast } from './toast';

const APP_NAME = 'iOn';
const PROJECT_URL = 'https://github.com/DerKyberTakt/tn5250-desktop';
/** Where the coffee cup in the top row leads: the project's GitHub Sponsors page. */
const DONATE_URL = 'https://github.com/sponsors/DerKyberTakt';
const LOG_LIMIT = 1000;
/** While the app stays open, look for a new release once a day. */
const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

type Entry =
  | { kind: 'terminal'; tab: TerminalTab; button: HTMLElement }
  | { kind: 'settings'; tab: SettingsTab; button: HTMLElement }
  | { kind: 'ifs'; tab: IfsTab; button: HTMLElement }
  | { kind: 'ifsview'; tab: IfsViewTab; button: HTMLElement }
  | { kind: 'sql'; tab: SqlTab; button: HTMLElement };

function byId<T extends HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** "host", "host:port" or "[v6]:port". */
export function parseHostInput(input: string, defaultPort: number): { host: string; port: number } | undefined {
  const text = input.trim();
  if (!text) return undefined;
  const m = /^(\[[^\]]+\]|[^:\s]+)(?::(\d{1,5}))?$/.exec(text);
  if (!m) return undefined;
  const host = (m[1] as string).replace(/^\[|\]$/g, '');
  const port = m[2] ? Number(m[2]) : defaultPort;
  if (port < 1 || port > 65535) return undefined;
  return { host, port };
}

class Shell implements TabHost, IfsHost, IfsViewHost, SqlHost {
  readonly store = new Store();
  readonly credentials = new Credentials(this.store);
  system: SystemInfo = { computerName: '', userName: '', platform: '' };
  /** This window's name; the broker addresses it by that (main, or win-N). */
  readonly windowName = windowNameFromUrl(location.search);
  /** Every session in every window, as the broker reports it. */
  private registry: RegistryEntry[] = [];

  private entries: Entry[] = [];
  private active: Entry | undefined;
  /** The session that was in front last: where the bar over a tool page leads back to. */
  private lastSession: Entry | undefined;
  /** The session the back bar shows now. */
  private backEntry: Entry | undefined;
  /** Session tabs live in the tab bar; the tools (IFS, SQL, viewers, Settings) in the strip right of the tool bar. */
  private readonly drag = new TabDrag<Entry>(this.dragHost(byId<HTMLDivElement>('tabbar'), (e) => e.kind === 'terminal' && !this.pinnedIn(e)));
  /** The panes: the tabbed area and the tabs that stand in a pane of their own beside, above or below it (paneLayout.ts). */
  private layout: Layout<Entry> = single();
  private readonly toolDrag = new TabDrag<Entry>(this.dragHost(byId<HTMLDivElement>('toolstrip'), (e) => e.kind !== 'terminal' && !this.pinnedIn(e)));

  private dragHost(bar: HTMLDivElement, inBar: (e: Entry) => boolean): DragHost<Entry> {
    return {
    bar,
    buttonOf: (e) => e.button,
    items: () => this.entries.filter(inBar),
    detachable: (e) => !(e.kind === 'terminal' && e.tab.isDemo),
    windows: () => goApp().WindowList().then((w) => w ?? []),
    windowName: windowNameFromUrl(location.search),
    onLiveReorder: (e, to) => this.liveReorder(e, to),
    onReorder: (e, to) => this.reorderTab(e, to),
    onDetach: (e, origin) => void this.detachTab(e, origin),
    onMerge: (e, window, at) => void this.mergeTab(e, window, at),
    dropZone: (e, at) => this.dropZone(e, at),
    splash: (p, kind) => this.splash(p, kind),
    card: (e) => this.dragCard(e),
    ghost: {
      prepare: () => this.ghostCall(() => goApp().GhostPrepare()),
      card: (json) => this.ghostCall(() => goApp().GhostCard(json)),
      show: (label, x, y) => this.ghostCall(() => goApp().GhostShow(label, this.store.appTheme, Math.round(x), Math.round(y))),
      // At most one move per frame: the binding call is cheap but not free.
      move: (x, y) => {
        this.ghostAt = { x, y };
        if (this.ghostFrame) return;
        this.ghostFrame = requestAnimationFrame(() => {
          this.ghostFrame = undefined;
          const at = this.ghostAt;
          if (at) this.ghostCall(() => goApp().GhostMove(Math.round(at.x), Math.round(at.y)));
        });
      },
      hide: () => {
        this.ghostAt = undefined;
        if (this.ghostFrame) cancelAnimationFrame(this.ghostFrame);
        this.ghostFrame = undefined;
        this.ghostCall(() => goApp().GhostHide());
        // And once more when everything has settled: a card left on the screen stays on top of every window.
        setTimeout(() => this.ghostCall(() => goApp().GhostHide()), 700);
      },
    },
    log: (line) => this.log(line),
    };
  }

  /** What the card of a dragged tab shows: its title and, for a session, a small picture of its screen as it is now. */
  private dragCard(e: Entry): TabCard {
    if (e.kind === 'terminal') {
      const letter = Array.from(e.tab.title)[0] ?? '';
      return { title: e.tab.title, letter, status: e.tab.status, picture: screenPicture(e.tab.frame, 460, 260) };
    }
    return { title: e.tab.title, icon: this.iconOf(e) };
  }

  private ghostAt: Point | undefined;
  private ghostFrame: number | undefined;
  private ghostCalls: Promise<unknown> = Promise.resolve();

  /**
   * The calls to the window that carries the card outside this one go to Go one after the other. Sent
   * side by side they are worked on side by side, and a "show" could overtake the "hide" that came
   * after it: the card then stayed on the screen, on top of everything, after the tab had left.
   */
  private ghostCall(call: () => Promise<unknown>): void {
    this.ghostCalls = this.ghostCalls.then(call).catch((err: unknown) => this.log(`ghost: ${errorText(err)}`));
  }
  private selectedSession = -1;
  /** The administrator's session selected in the panel (by name), when no own session is. */
  private selectedManaged = '';
  private readonly logLines: string[] = [];
  private statusTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly tabbar = byId<HTMLDivElement>('tabbar');
  private readonly toolstrip = byId<HTMLDivElement>('toolstrip');
  private readonly backbar = byId<HTMLDivElement>('backbar');
  private readonly backLabel = byId<HTMLSpanElement>('backbar-label');
  private readonly frames = byId<HTMLElement>('frames');
  /** The work area: the column of the tabbed area and, beside it, a column of panes when there is one. */
  private readonly work = byId<HTMLElement>('work');
  private readonly colMain = byId<HTMLElement>('col-main');
  private colSide: HTMLElement | undefined;
  private colSplit: HTMLElement | undefined;
  /** The panes' elements, by the tab that stands in each. */
  private readonly panes = new Map<Entry, HTMLElement>();
  /** The tab the keyboard is in: a pane's own tab, or the one in front. */
  private keyboardEntry: Entry | undefined;
  /** The slim rail at the left edge, and the column of keys in it. */
  private rail: HTMLElement | undefined;
  private railList: HTMLElement | undefined;
  private readonly tabrow = byId<HTMLDivElement>('tabrow');
  private readonly empty = byId<HTMLDivElement>('empty');
  private readonly sidebar = byId<HTMLElement>('sidebar');
  private toolbarItems: Array<{ button: HTMLButtonElement; enabled?: () => boolean; pressed?: () => boolean }> = [];
  private updateButton?: HTMLButtonElement;
  private titleBar?: TitleBar;
  /** Light or dark, in the top row. */
  private themeRocker?: Rocker;
  /** Connected or not, in the tool row. */
  private powerRocker?: Rocker;
  /** The user's own theme colours are written a moment after the last change of a colour. */
  private customWrite: ReturnType<typeof setTimeout> | undefined;
  /** Who draws the window's frame and on which system (from the page's URL). */
  private readonly chrome = chromeFromUrl(location.search);
  /** The paper and the letters of the print that is going out (Print Screen). */
  private printStyle?: HTMLStyleElement;
  private updateInfo?: UpdateInfo;
  private updating = false;
  private readonly sessionList = byId<HTMLUListElement>('sessions');
  private readonly logEl = byId<HTMLPreElement>('log');
  private readonly logPane = byId<HTMLElement>('logpane');
  private readonly statusBar = byId<HTMLElement>('statusbar');
  private readonly statusText = byId<HTMLButtonElement>('status-text');
  private readonly statusRight = byId<HTMLSpanElement>('status-right');
  private readonly statusRec = byId<HTMLSpanElement>('status-rec');
  /** The tab a macro is being recorded in. */
  private recordingTab: TerminalTab | undefined;
  /** Stops the forgotten-recording guard (reminder every 5 min, end after 5 idle min). */
  private recordingWatch: (() => void) | undefined;
  /** Record from here: the macro being edited and where the recorded steps go. */
  private recordInto: { macro: Macro; insertAt: number } | undefined;
  /** The macro playing right now, and how to stop it. */
  private macroRun: { macro: Macro; tab: TerminalTab; stop: AbortController; byKey: boolean } | undefined;

  async start(): Promise<void> {
    // The first window of a start shows the loading picture while the rest is set up.
    const loading = this.windowName === MAIN_WINDOW && startAnimationOn() ? startPreloader() : undefined;
    try {
      await this.store.load();
    } catch (err) {
      this.log(`settings file not readable, starting with defaults: ${errorText(err)}`);
    }
    if (this.store.managedError) this.log(`company settings file ${this.store.managedError} (Help > Settings File Location)`);
    loading?.progress(0.3);
    try {
      this.system = await goApp().SystemInfo();
    } catch (err) {
      this.log(`system info: ${errorText(err)}`);
    }
    loading?.progress(0.45);
    this.applyTheme();
    try {
      // "System" follows the system while the app runs, not only at its start.
      matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.applyTheme());
    } catch {
      // no matchMedia (tests)
    }
    this.store.onChange(() => this.storeChanged(true));
    this.buildMenus();
    this.buildTitleBar();
    this.buildToolbar();
    this.buildGliders();
    this.bindSidebar();
    loading?.progress(0.7);
    this.statusText.addEventListener('click', () => this.toggleLog());
    this.watchKeyboard();
    byId<HTMLButtonElement>('log-close').addEventListener('click', () => this.toggleLog(false));
    this.renderSessions();
    window.addEventListener('message', (ev) => this.onFrameMessage(ev));
    try {
      onRelay((msg) => this.onRelay(msg as ToWindow));
      void relayNow('broker', { type: 'window:hello', window: this.windowName }).catch(() => undefined);
    } catch {
      // not running inside the app
    }
    try {
      // Files dropped on the window go to the IFS browser tab that is showing.
      wailsRuntime().OnFileDrop((_x, _y, paths) => {
        if (this.active?.kind === 'ifs') void this.active.tab.upload(paths);
        else this.notify('Open Tools > Integrated File System to upload files by dropping them');
      }, false);
    } catch {
      // not running inside the app
    }
    document.addEventListener('keydown', (ev) => this.onShellKey(ev));
    this.refresh();
    loading?.progress(0.85);
    await this.openFromCommandLine();
    loading?.finish();
    void this.quietUpdateCheck();
    setInterval(() => void this.quietUpdateCheck(), UPDATE_CHECK_INTERVAL_MS);
  }

  // --- updates (app_update.go: GitHub Releases, verified against SHA256SUMS) ---

  /** Startup / daily check: only lights up the toolbar button, never interrupts. */
  private async quietUpdateCheck(): Promise<void> {
    if (!this.store.checkForUpdates || this.updating) return;
    try {
      this.updateInfo = await goApp().UpdateCheck();
      this.updateToolbar();
    } catch (err) {
      this.log(`update check: ${errorText(err)}`);
    }
  }

  private async checkForUpdates(): Promise<void> {
    if (this.updating) return;
    const title = 'Check for Updates';
    let info: UpdateInfo;
    try {
      this.notify('Checking for updates…');
      info = await goApp().UpdateCheck();
    } catch (err) {
      await messageDialog(title, [`Could not check for updates: ${errorText(err)}`, `${PROJECT_URL}/releases`]);
      return;
    }
    this.updateInfo = info;
    this.updateToolbar();
    this.refresh();
    if (!info.latest) {
      await messageDialog(title, [`No release has been published yet. You have version ${info.current}.`]);
      return;
    }
    if (!info.available) {
      await messageDialog(title, [`You have the latest version (${info.current}).`]);
      return;
    }
    const latest = versionOf(info.latest);
    const onLink = (url: string): void => void goApp().OpenURL(url);
    if (info.mode === 'manual') {
      const open = await updateDialog(`Version ${latest} is available`, {
        current: info.current,
        latest,
        notes: info.notes ?? [],
        page: info.page,
        note: info.reason ?? 'Download the update from the release page.',
        okLabel: 'Open release page',
        onLink,
      });
      if (open) onLink(info.page);
      return;
    }
    const sessions = this.entries.filter((e) => e.kind === 'terminal' && e.tab.connected).length;
    const warning = sessions ? ` ${sessions} open session${sessions > 1 ? 's' : ''} will be disconnected.` : '';
    const ok = await updateDialog(`Version ${latest} is available`, {
      current: info.current,
      latest,
      notes: info.notes ?? [],
      page: info.page,
      note: `${APP_NAME} downloads the update from GitHub, checks it against the release's SHA256SUMS and restarts.${warning}`,
      okLabel: 'Update now',
      onLink,
    });
    if (!ok) return;
    this.updating = true;
    let off: (() => void) | undefined;
    try {
      off = wailsRuntime().EventsOn('update:progress', (p) => {
        const { done, total } = p as { done: number; total: number };
        const d = Number(done);
        const t = Number(total);
        this.notify(t > 0 ? `Downloading ${latest}… ${Math.floor((d * 100) / t)}%` : `Downloading ${latest}… ${(d / 1048576).toFixed(1)} MB`, false);
      });
      this.notify(`Downloading ${latest}…`);
      await goApp().UpdateInstall(info.latest);
      this.notify(`Restarting with ${latest}…`);
    } catch (err) {
      this.updating = false;
      await messageDialog('Update failed', [errorText(err), `You can download ${latest} from ${info.page}`]);
    } finally {
      off?.();
    }
  }

  /** `tn5250-terminal [--tls] host[:port]` opens an ad-hoc session (port 992 implies TLS); `--demo` opens the demo screen. */
  private async openFromCommandLine(): Promise<void> {
    let args: string[];
    try {
      args = await goApp().LaunchArgs();
      // A second launch of the exe hands its command line to this window.
      onLaunchArgs((more) => this.openFromArgs(more));
    } catch {
      return;
    }
    this.openFromArgs(args);
  }

  /**
   * The command line (see launchArgs.ts): a saved connection by its name or host, or a host
   * to connect to with the defaults. A session of it that is open comes to the front.
   */
  private openFromArgs(args: string[]): void {
    const request = parseLaunchArgs(args);
    if (request.demo) this.openDemo();
    if (!request.target) return;
    const saved = this.store.resolvedSessions();
    const profile = saved[findLaunchSession(request.target, saved)];
    if (profile) {
      this.openOrShow(profile, request.fresh, (p) => p.name === profile.name && p.host === profile.host);
      return;
    }
    const target = parseHostInput(request.target, request.tls ? 992 : this.store.readDefaults().port);
    if (!target) {
      this.notify(`No saved connection and not a host name: ${request.target}`);
      return;
    }
    const adHoc = this.store.adHocSettings(target.host, target.port, request.tls || target.port === 992);
    this.openOrShow(adHoc, request.fresh, (p) => p.host.toLowerCase() === target.host.toLowerCase() && p.port === target.port);
  }

  /** Brings the open session that `same` picks to the front, or opens `profile` (always with `fresh`). */
  private openOrShow(profile: TerminalSettings, fresh: boolean, same: (open: TerminalSettings) => boolean): void {
    const open = fresh ? undefined : this.entries.find((e) => e.kind === 'terminal' && !e.tab.isDemo && e.tab.profile !== undefined && same(e.tab.profile));
    if (open) this.activate(open);
    else this.openSession(profile);
  }

  // --- TabHost ---

  log(line: string): void {
    const stamp = new Date().toLocaleTimeString();
    this.logLines.push(`${stamp}  ${line}`);
    if (this.logLines.length > LOG_LIMIT) this.logLines.splice(0, this.logLines.length - LOG_LIMIT);
    if (this.logOpen) {
      this.logEl.textContent = this.logLines.join('\n');
      this.logEl.scrollTop = this.logEl.scrollHeight;
    }
  }

  private get logOpen(): boolean {
    return this.logPane.classList.contains('open');
  }

  changed(tab: TerminalTab | IfsTab | IfsViewTab | SqlTab): void {
    const entry = this.entries.find((e) => e.tab === tab);
    if (entry) this.renderTabButton(entry);
    if (this.active?.tab === tab) this.refresh();
    else this.syncSettingsTabs();
  }

  /** Settings pages show which open tabs a save would reload; tell them about every tab change. */
  private syncSettingsTabs(): void {
    for (const e of this.entries) if (e.kind === 'settings') e.tab.sendOpenTabs();
  }

  notify(text: string, toast = true): void {
    this.log(text);
    if (toast) showToast(text, { kind: /could not|cannot|failed|not readable|stopped at step/i.test(text) ? 'error' : 'info' });
    this.statusText.textContent = text;
    if (this.statusTimer) clearTimeout(this.statusTimer);
    // refresh() leaves the text alone while a notice is showing; clear the timer first or
    // the notice stays forever (the "Opened https://..." that never went away).
    this.statusTimer = setTimeout(() => {
      this.statusTimer = undefined;
      this.refresh();
    }, 5000);
  }

  /**
   * Print Screen: the text of the screen through the system's print window, on the paper
   * File > Print Screen Setup describes. A 132-column screen goes on a page on its side,
   * in letters small enough to fit.
   */
  printScreen(tab: TerminalTab): void {
    const text = tab.screenText();
    if (text === undefined) return;
    const setup = this.store.printSetup;
    byId<HTMLPreElement>('print-area').textContent = printDocument(text, tab.title, setup, new Date());
    if (!this.printStyle) {
      this.printStyle = document.createElement('style');
      this.printStyle.nonce = EDITOR_STYLE_NONCE;
      document.head.append(this.printStyle);
    }
    this.printStyle.textContent = printCss(setup, printColumns(text));
    try {
      // The system's own call: on macOS the web view's print() does nothing.
      wailsRuntime().WindowPrint();
    } catch {
      window.print();
    }
  }

  /** File > Print Screen Setup: the paper of Print Screen, kept in the settings file. */
  private async printSetupDialog(): Promise<void> {
    const now = this.store.printSetup;
    const values = await formDialog(
      'Print Screen Setup',
      [
        { label: 'Size of the letters, in points', value: String(now.fontSize) },
        { label: 'Margin on every side, in millimetres', value: String(now.margin) },
        { label: 'Paper on its side (landscape)', checkbox: true, value: now.landscape ? 'true' : '' },
        { label: 'First line with the session, the date and the time', checkbox: true, value: now.header ? 'true' : '' },
      ],
      'Save',
      'A screen of 132 columns is always printed on its side, and a screen that would not fit the width of the paper is printed in smaller letters.',
    );
    if (!values) return;
    await this.store.setPrintSetup(normalisePrintSetup({ fontSize: values[0], margin: values[1], landscape: values[2] === 'true', header: values[3] === 'true' }));
    this.notify('Print Screen setup saved');
  }

  // --- sessions ---

  openSession(profile: TerminalSettings): void {
    const tab = new TerminalTab(this, profile);
    this.sidebar.hidden = true;
    this.addEntry({ kind: 'terminal', tab, button: el('div') }, profile.switchToNewTab || !this.active);
    // Only saved sessions count for "Connect to Previous"; quick connects and command-line hosts do not.
    const saved = this.store.resolvedSessions().some((s) => s.name === profile.name && s.host === profile.host);
    if (saved && profile.name) void this.store.setLastSession(profile.name).catch(() => undefined);
  }

  /** Tools > Integrated File System: signs on to the file server of the active (or selected) session's host. */
  /**
   * Opens an IFS browser. The password comes from the credential store when one is
   * saved (Remember password, or the session's bypass sign-on password); otherwise
   * a sign-on dialog asks. A refused sign-on never retries a stored password: the
   * remembered one is forgotten and the dialog shows why (the host may disable the
   * profile after the next failed attempt).
   */
  private async openIfs(retry?: { host: string; user: string; reason: string }): Promise<void> {
    const t = this.activeTerminal();
    const defaults = this.store.readDefaults();
    const base = t?.profile ?? this.pickedSession() ?? this.store.resolvedSessions()[0] ?? defaults;
    const last = this.store.ifsLast;
    let host = retry?.host ?? (base.host || last?.host || '');
    let user = retry?.user ?? (base.signonUser.trim() || (last?.host === host ? last.user : '') || '');
    let password = '';
    let fromStore = false;
    let remember = true;
    if (!retry && host && user) {
      password = await this.credentials.find(user, host, sameName(base, host));
      fromStore = !!password;
    }
    if (!host || !user || !password) {
      const values = await formDialog(
        'Integrated File System',
        [
          { label: 'Host', value: host, placeholder: 'myibmi.example.com' },
          { label: 'User profile', value: user },
          { label: 'Password', password: true },
          { label: 'Remember password (Windows Credential Manager)', checkbox: true, value: 'true' },
        ],
        'Connect',
        retry
          ? `${retry.reason}. Enter the password again.`
          : 'Signs on to the IBM i file server, as ACS does. A remembered password is kept in the operating system credential store, never in the settings file.',
      );
      if (!values) return;
      [host = '', user = '', password = ''] = values.slice(0, 3).map((v) => v.trim());
      remember = values[3] === 'true';
      fromStore = false;
      if (!host || !user || !password) {
        this.notify('Host, user profile and password are all needed');
        return;
      }
    }
    const sameHost = host === base.host;
    const typed = !fromStore;
    const tab = new IfsTab(
      this,
      {
        host,
        tls: sameHost ? base.tls : false,
        trustAnyCertificate: sameHost ? !base.verifyCertificate : false,
        user,
        password,
        timeoutMs: base.connectTimeoutSeconds * 1000,
      },
      (error) => {
        if (!error) {
          void this.store.setIfsLast(host, user);
          if (typed && remember) void this.credentials.save(user, host, password).catch(() => this.notify('Could not save the password'));
          return;
        }
        const reason = errorText(error);
        if (!/sign-on refused/i.test(reason)) return; // network problems: the tab offers Retry
        // Refused: never retry the same password. Forget a remembered one and ask again.
        if (fromStore) void this.credentials.remove(user, host, sameName(base, host));
        void this.close(entry);
        const why = fromStore
          ? `The saved password was refused and has been removed (${reason})`
          : `Sign-on refused (${reason.replace(/^sign-on refused:\s*/i, '')})`;
        void this.openIfs({ host, user, reason: why });
      },
    );
    // The sign-on callback runs after start(), so it can refer to this entry.
    const entry: Entry = { kind: 'ifs', tab, button: el('div') };
    this.addEntry(entry, true);
    void tab.start();
  }

  /** A file of an IFS browser, in its own tab (the same file twice just activates the tab). */
  openViewer(from: IfsTab, path: string, info: { size: number; modified: string }): void {
    this.openPath(from.sessionId, path, info);
  }

  /** A viewer tab for a file of an IFS session (one tab per path; an open one is brought to the front). */
  openPath(sessionId: string, path: string, info: { size: number; modified: string }, draft?: string): Entry {
    const open = this.entries.find((e) => e.kind === 'ifsview' && e.tab.path === path && e.tab.sessionId === sessionId);
    if (open) {
      this.activate(open);
      return open;
    }
    const tab = new IfsViewTab(this, sessionId, path, info, draft);
    const entry: Entry = { kind: 'ifsview', tab, button: el('div') };
    this.addEntry(entry, true);
    void tab.load();
    return entry;
  }

  /** A tool tab handed over by another window: the same tab again, on the same host-server session. */
  private openToolState(state: ToolState): Entry {
    switch (state.kind) {
      case 'ifs': {
        const tab = new IfsTab(this, state.request, undefined, { session: state.session, cwd: state.cwd, history: state.history });
        const entry: Entry = { kind: 'ifs', tab, button: el('div') };
        this.addEntry(entry, true);
        void tab.start();
        return entry;
      }
      case 'sql': {
        const tab = new SqlTab(this, state.request, undefined, { connection: state.connection, script: state.script, filePath: state.filePath, dirty: state.dirty, scripts: state.scripts, current: state.current });
        const entry: Entry = { kind: 'sql', tab, button: el('div') };
        this.addEntry(entry, true);
        void tab.start();
        return entry;
      }
      case 'ifsview':
        return this.openPath(state.sessionId, state.path, state.info, state.draft);
      default: {
        this.openSettings(state.select);
        return this.entries.find((e) => e.kind === 'settings') as Entry;
      }
    }
  }

  /** What a tool tab is made of, for the window that takes it over. */
  private toolState(entry: Entry): ToolState | undefined {
    switch (entry.kind) {
      case 'ifs': {
        const s = entry.tab.snapshot();
        return s.session ? { kind: 'ifs', request: entry.tab.request, ...s } : undefined;
      }
      case 'sql': {
        const s = entry.tab.snapshot();
        return s.connection ? { kind: 'sql', request: { ...entry.tab.request, naming: s.naming }, connection: s.connection, script: s.script, filePath: s.filePath, dirty: s.dirty, scripts: s.scripts, current: s.current } : undefined;
      }
      case 'ifsview':
        return { kind: 'ifsview', ...entry.tab.snapshot() };
      case 'settings':
        return { kind: 'settings', select: -1 };
      default:
        return undefined;
    }
  }

  /** Tools > Saved Passwords: the USER@host passwords in the credential store. */
  private async managePasswords(): Promise<void> {
    for (;;) {
      const list = this.credentials.list();
      const choice = await listDialog(
        'Saved Passwords',
        'One password per user profile and host, kept in the operating system credential store (never in the settings file). Used by bypass sign-on, the IFS browser and the other tools.',
        list.map((c) => `${c.user}@${c.host}`),
        ['Change…', 'Remove'],
        ['Add…'],
        'No passwords saved yet.',
      );
      if (!choice) return;
      const c = choice.row >= 0 ? list[choice.row] : undefined;
      if (choice.action === 'Remove' && c) {
        if (await confirmDialog('Remove password', `Remove the saved password for ${c.user}@${c.host}?`, 'Remove')) await this.credentials.remove(c.user, c.host);
        continue;
      }
      const values = await formDialog(
        c ? `Change password for ${c.user}@${c.host}` : 'Add a password',
        [
          { label: 'Host', value: c?.host ?? '' },
          { label: 'User profile', value: c?.user ?? '' },
          { label: 'Password', password: true },
        ],
        'Save',
      );
      if (!values) continue;
      const [host = '', user = '', password = ''] = values.map((v) => v.trim());
      if (!host || !user || !password) {
        this.notify('Host, user profile and password are all needed');
        continue;
      }
      await this.credentials.save(user, host, password);
      if (c && (c.host !== host.toLowerCase() || c.user !== user.toUpperCase())) await this.credentials.remove(c.user, c.host);
    }
  }

  /**
   * Opens a Run SQL Scripts tab for the active session's host (or the selected / first
   * saved one), signing on with the saved password or asking once; a working typed
   * password is remembered when the box is ticked.
   */
  private async openSql(): Promise<void> {
    // In a session the tool opens for that session's host, without asking which: the tab says
    // where it is, and its Connect button takes it elsewhere. Anywhere else it asks.
    const here = this.activeTerminal()?.profile;
    const s = await this.signonFor('Run SQL Scripts', 'Signs on to the IBM i database server, as ACS does.', here?.host ? here : undefined);
    if (!s) return;
    const tab = new SqlTab(this, s.request, s.onSignon);
    this.addEntry({ kind: 'sql', tab, button: el('div') }, true);
    void tab.start();
  }

  /** Connect in a Run SQL Scripts tab: which host and user it should go to. */
  otherConnection(): Promise<{ request: SqlConnectRequest; onSignon: (error?: unknown) => void } | undefined> {
    return this.signonFor('Connect', 'Signs this tab on to the database server of another host, or as another user.');
  }

  /**
   * Host, user and password for a host-server tool: the active session's (or the
   * selected / first saved one's) with the saved password, else a sign-on dialog. The
   * returned callback remembers a working typed password and forgets a refused saved one.
   */
  private async signonFor(title: string, note: string, direct?: TerminalSettings): Promise<{ request: SqlConnectRequest; onSignon: (error?: unknown) => void } | undefined> {
    const defaults = this.store.readDefaults();
    const picked = direct ?? (await this.pickSignon(title, note));
    if (picked === undefined) return undefined;
    const base = picked === 'other' ? { ...defaults, host: '', signonUser: '' } : picked;
    let host = base.host || this.store.ifsLast?.host || '';
    let user = base.signonUser.trim() || (this.store.ifsLast?.host === host ? this.store.ifsLast.user : '');
    let password = host && user ? await this.credentials.find(user, host, sameName(base, host)) : '';
    let remember = true;
    const typed = !password;
    if (!host || !user || !password) {
      const values = await formDialog(
        title,
        [
          { label: 'Host', value: host, placeholder: 'myibmi.example.com' },
          { label: 'User profile', value: user },
          { label: 'Password', password: true },
          { label: 'Remember password (Windows Credential Manager)', checkbox: true, value: 'true' },
        ],
        'Connect',
        `${note} A remembered password is kept in the operating system credential store, never in the settings file.`,
      );
      if (!values) return undefined;
      [host = '', user = '', password = ''] = values.slice(0, 3).map((v) => v.trim());
      remember = values[3] === 'true';
      if (!host || !user || !password) {
        this.notify('Host, user profile and password are all needed');
        return undefined;
      }
    }
    const sameHost = host === base.host;
    const request: SqlConnectRequest = {
      host,
      tls: sameHost ? base.tls : false,
      trustAnyCertificate: sameHost ? !base.verifyCertificate : false,
      user,
      password,
      timeoutMs: base.connectTimeoutSeconds * 1000,
      naming: 'sql',
      defaultSchema: '',
    };
    const onSignon = (error?: unknown): void => {
      if (!error) {
        void this.store.setIfsLast(host, user);
        if (typed && remember) void this.credentials.save(user, host, password).catch(() => this.notify('Could not save the password'));
        return;
      }
      if (!typed && /sign-on refused/i.test(errorText(error))) void this.credentials.remove(user, host, sameName(base, host));
    };
    return { request, onSignon };
  }

  /**
   * Which sign-on a host-server tool uses: the active tab's session first, then the other
   * connected tabs, the session picked in the panel and the saved ones, or Other host for
   * a host and user typed by hand. The tool used to take the active tab's sign-on without
   * saying so, which was hard to tell from the tab itself.
   */
  private async pickSignon(title: string, note: string): Promise<TerminalSettings | 'other' | undefined> {
    const choices: Array<{ label: string; profile: TerminalSettings }> = [];
    const seen = new Set<string>();
    const add = (profile: TerminalSettings | undefined, tag: string): void => {
      if (!profile?.host) return;
      const key = `${profile.host}|${profile.signonUser.trim()}`.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const user = profile.signonUser.trim().toUpperCase() || 'user asked';
      choices.push({ label: `${profile.name || profile.host} · ${user}@${profile.host}${tag ? ` (${tag})` : ''}`, profile });
    };
    const active = this.activeTerminal();
    add(active?.profile, active?.connected ? 'this tab' : 'this tab, disconnected');
    for (const t of this.terminals()) if (t.connected) add(t.profile, 'connected');
    add(this.pickedSession(), 'selected');
    for (const s of this.store.resolvedSessions()) add(s, '');
    if (!choices.length) return 'other';
    const r = await listDialog(title, `${note} Sign on with:`, choices.map((c) => c.label), ['Use'], ['Other host…'], '');
    if (!r) return undefined;
    if (r.row < 0) return 'other';
    return choices[r.row]?.profile ?? 'other';
  }

  private openDemo(): void {
    this.addEntry({ kind: 'terminal', tab: new TerminalTab(this, undefined), button: el('div') }, true);
  }

  openSettings(select = -1): void {
    const existing = this.entries.find((e) => e.kind === 'settings');
    if (existing && existing.kind === 'settings') {
      existing.tab.show(select);
      this.activate(existing);
      return;
    }
    this.addEntry({ kind: 'settings', tab: new SettingsTab(this, select), button: el('div') }, true);
  }

  /**
   * Settings from the toolbar and the menu: on the connection of the tab being looked at,
   * Defaults without one. A Settings tab that is open already stays on what it shows when
   * that is the same connection or no session is in front, unsaved changes included.
   */
  private openSettingsHere(): void {
    const existing = this.entries.find((e) => e.kind === 'settings');
    const shown = existing?.kind === 'settings' ? existing.tab.shown : undefined;
    const target = settingsTarget(this.store.resolvedSessions(), this.activeTerminal()?.profile, shown, -1);
    if (target !== 'keep') this.openSettings(target.select);
    else if (existing) this.activate(existing);
  }

  private addEntry(entry: Entry, activate: boolean): void {
    this.entries.push(entry);
    this.syncSettingsTabs();
    entry.button.className = 'tab';
    entry.button.setAttribute('role', 'tab');
    entry.button.addEventListener('mousedown', (ev) => {
      if (ev.button === 1) {
        ev.preventDefault();
        void this.close(entry);
      } else if (ev.button === 0) {
        ev.preventDefault(); // keep keyboard focus in the terminal frame
        this.activate(entry);
      }
    });
    this.barOf(entry).append(entry.button);
    if (entry.tab.frame instanceof HTMLIFrameElement) entry.tab.frame.addEventListener('load', () => this.applyThemeTo(entry.tab.frame));
    this.frames.append(entry.tab.frame);
    this.renderTabButton(entry);
    (entry.kind === 'terminal' ? this.drag : this.toolDrag).attach(entry);
    if (entry.kind === 'ifs' || entry.kind === 'sql') this.renderSessions();
    if (activate) this.activate(entry);
    else this.refresh();
  }

  /**
   * A tab dragged past another one: the order changes right away and the other tabs slide
   * into their new places (FLIP); the dragged one stays under the pointer.
   */
  private liveReorder(entry: Entry, to: number): void {
    if (!this.entries.includes(entry) || this.pinnedIn(entry)) return;
    const inBar = this.sameBar(entry);
    const others = this.entries.filter((e) => e !== entry && inBar(e)).map((e) => [e, e.button] as const);
    const before = snapshot(others);
    this.entries = reorderWithin(this.entries, inBar, entry, to);
    // The dragged button holds the pointer capture: the others move around it, it stays put.
    placeAround(this.barOf(entry), entry.button, this.entries.filter(inBar).map((e) => e.button));
    play(others, before, entry);
  }

  /** A tab dropped within the bar: the order is already as shown; the rest of the app learns about it. */
  private reorderTab(entry: Entry, to: number): void {
    if (this.entries.filter(this.sameBar(entry)).indexOf(entry) !== to) this.liveReorder(entry, to);
    this.syncSettingsTabs();
  }

  /** Which bar an entry's button lives in: sessions in the tab bar, tools in the strip. */
  private barOf(entry: Entry): HTMLDivElement {
    return entry.kind === 'terminal' ? this.tabbar : this.toolstrip;
  }

  private sameBar(entry: Entry): (e: Entry) => boolean {
    const terminal = entry.kind === 'terminal';
    return (e) => (e.kind === 'terminal') === terminal && !this.pinnedIn(e);
  }

  // --- panes: the tabbed area and up to three tabs in panes of their own (paneLayout.ts) ---

  private pinnedIn(entry: Entry | undefined): boolean {
    return !!entry && isPinned(this.layout, entry);
  }

  /**
   * A tab that can stand in a pane of its own: a session, the IFS, Run SQL Scripts, a viewer. Another
   * tab must be left for the tabbed area, which never stands empty.
   */
  private canSplit(entry: Entry | undefined): entry is Entry {
    return !!entry && entry.kind !== 'settings' && this.entries.some((e) => e !== entry && !this.pinnedIn(e));
  }

  /**
   * Where a dragged tab would land in this window and what happens there: a pane at an edge of the
   * work area or of a pane, the place of another pane's tab, or back among the tabs.
   */
  private dropZone(entry: Entry, at: Point): DropZone | undefined {
    if (!this.canSplit(entry)) return undefined;
    const box = (r: DOMRect): Rect => ({ left: r.left, top: r.top, width: r.width, height: r.height });
    const rects: Array<{ cell: Cell<Entry>; rect: Rect }> = [{ cell: 'main', rect: box(this.frames.getBoundingClientRect()) }];
    for (const [e, pane] of this.panes) rects.push({ cell: e, rect: box(pane.getBoundingClientRect()) });
    const zone = zoneAt(this.layout, rects, box(this.work.getBoundingClientRect()), entry, at.x, at.y);
    if (!zone) return undefined;
    if (zone.kind === 'back') return { ...zone.rect, label: 'Back among the tabs', drop: () => this.unpinTab(entry) };
    if (zone.kind === 'into') {
      const other = zone.anchor;
      return { ...zone.rect, label: `In place of ${other.tab.title}`, drop: () => this.setLayout(swapIn(this.layout, entry, other), entry, at) };
    }
    const words: Record<Side, string> = { left: 'Split left', right: 'Split right', up: 'Split up', down: 'Split down' };
    const { anchor, side } = zone;
    return { ...zone.rect, label: words[side], drop: () => this.setLayout(pin(this.layout, entry, anchor, side), entry, at) };
  }

  /** Gives a tab a pane of its own: on that side of the tabbed area, or wherever there is room. */
  private pinTab(entry: Entry, side?: Side): void {
    if (!this.canSplit(entry)) return;
    let next = side ? pin(this.layout, entry, 'main', side) : this.layout;
    if (next === this.layout) next = pinAnywhere(this.layout, entry);
    this.setLayout(next, entry);
  }

  /** A pane's tab goes back among the tabs (and to the front, unless told otherwise). */
  private unpinTab(entry: Entry, bringToFront = true): void {
    if (!this.pinnedIn(entry)) return;
    this.setLayout(unpin(this.layout, entry));
    if (bringToFront && this.entries.includes(entry)) this.activate(entry);
  }

  /**
   * A ready-made arrangement: the tab in front keeps the tabbed area; the panes go to the tabs that
   * have one already, then to the other tabs in their order.
   */
  private arrange(name: Preset): void {
    const front = this.active;
    const others = [...pinned(this.layout), ...this.entries.filter((e) => e !== front && e.kind !== 'settings' && !this.pinnedIn(e))];
    const wanted = PRESET_PANES[name];
    if (wanted && !others.length) {
      this.notify('Open a second tab first: there is nothing to put beside this one');
      return;
    }
    this.setLayout(preset(name, others.slice(0, wanted)));
    if (others.length < wanted) this.notify(`${others.length + 1} of ${wanted + 1} panes filled: open more tabs for the rest`);
  }

  /**
   * Shows a layout. Panes are made for the tabs that got one and taken from those that lost theirs.
   * A session's frame is a document of its own and loads again whenever it is moved in the page, so
   * nothing is moved that can stay: the tabbed area never moves (its column is placed by `order`),
   * and a pane only when it changes columns.
   */
  private setLayout(next: Layout<Entry>, focus?: Entry, at?: Point): void {
    if (next === this.layout) return;
    const before = pinned(this.layout);
    const now = pinned(next);
    this.layout = next;
    for (const e of before) {
      if (now.includes(e)) continue;
      const pane = this.panes.get(e);
      this.panes.delete(e);
      e.button.classList.remove('in-pane');
      this.frames.append(e.tab.frame);
      e.tab.frame.classList.toggle('active', e === this.active);
      pane?.remove();
    }
    for (const e of now) {
      if (this.panes.has(e)) continue;
      // The tab stays in its bar (in the group at the far left); the pane has a slim head of its own,
      // which gives the pane the keyboard on a press and drags as the tab does.
      const pane = el('section', 'pane');
      const head = el('div', 'pane-head');
      const frames = el('div', 'pane-frames');
      pane.append(head, frames);
      frames.append(e.tab.frame);
      e.button.classList.add('in-pane');
      e.tab.frame.classList.add('active');
      this.panes.set(e, pane);
      head.addEventListener('mousedown', (ev) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        e.tab.focus();
      });
      (e.kind === 'terminal' ? this.drag : this.toolDrag).attach(e, head);
    }
    this.orderBars();
    // The tab in front got a pane: another session takes the tabbed area, else whatever has no pane.
    if (this.active && now.includes(this.active)) {
      const free = (e: Entry): boolean => !now.includes(e);
      const other = this.entries.find((e) => free(e) && e.kind === 'terminal') ?? this.entries.find(free);
      this.active = undefined;
      if (other) this.activate(other);
    }
    const main = placeOf(next, 'main') ?? { column: 0, row: 0 };
    const sideIndex = next.length > 1 ? 1 - main.column : -1;
    const sideCells = sideIndex >= 0 ? (next[sideIndex] ?? []) : [];
    if (sideCells.length && !this.colSide) {
      const side = el('div', 'pane-col sized');
      side.style.width = '50%';
      const handle = el('div', 'col-split');
      handle.title = 'Drag to resize';
      dragHandle(handle, () => this.columnResize());
      this.work.append(side, handle);
      this.colSide = side;
      this.colSplit = handle;
    }
    this.fillColumn(this.colMain, next[main.column] ?? ['main']);
    if (this.colSide && this.colSplit) {
      if (sideCells.length) {
        const left = sideIndex === 0;
        this.colSide.style.order = left ? '0' : '4';
        this.colSplit.style.order = left ? '1' : '3';
        this.fillColumn(this.colSide, sideCells);
      } else {
        this.colSide.remove();
        this.colSplit.remove();
        this.colSide = undefined;
        this.colSplit = undefined;
      }
    }
    for (const e of new Set([...before, ...now])) if (this.entries.includes(e)) this.renderTabButton(e);
    this.refresh();
    (focus && this.entries.includes(focus) ? focus : this.active)?.tab.focus();
    // A tab that got a pane lands like a drop on water: waves from where it was dropped, or from the middle of its pane.
    const landed = now.find((e) => !before.includes(e));
    const pane = landed && this.panes.get(landed);
    if (pane) {
      const r = pane.getBoundingClientRect();
      const area = this.work.getBoundingClientRect();
      const p = at ?? { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      void waterRipple(this.work, { x: Math.max(area.left, Math.min(p.x, area.right)), y: Math.max(area.top, Math.min(p.y, area.bottom)) });
    }
  }

  /**
   * The bars: first the tabs that stand in panes, as one group at the far left (a bracket round
   * them, look.css), then the others in their order.
   */
  private orderBars(): void {
    const grouped = pinned(this.layout);
    for (const bar of [this.tabbar, this.toolstrip]) {
      const mine = (e: Entry): boolean => this.barOf(e) === bar;
      const group = grouped.filter(mine);
      const rest = this.entries.filter((e) => mine(e) && !grouped.includes(e));
      for (const e of [...group, ...rest]) bar.append(e.button);
      group.forEach((e, i) => {
        e.button.classList.toggle('group-first', i === 0);
        e.button.classList.toggle('group-last', i === group.length - 1);
      });
      for (const e of rest) e.button.classList.remove('group-first', 'group-last', 'has-keyboard');
    }
  }

  private iconOf(entry: Entry): string {
    return ICONS[entry.kind === 'ifs' ? 'ifs' : entry.kind === 'sql' ? 'sql' : entry.kind === 'settings' ? 'settings' : 'viewer'];
  }

  /** The slim head of a pane: what stands in it, and the two ways out (back among the tabs, close). */
  private renderPaneHead(entry: Entry): void {
    const head = this.panes.get(entry)?.querySelector<HTMLElement>(':scope > .pane-head');
    if (!head) return;
    const name = el('span', 'pane-name');
    if (entry.kind === 'terminal') {
      const first = Array.from(entry.tab.title)[0] ?? '';
      name.append(el('span', `letter ${entry.tab.status}`, first), entry.tab.title.slice(first.length));
    } else {
      const icon = el('span', 'tool-icon');
      icon.innerHTML = this.iconOf(entry);
      name.append(icon, entry.tab.title);
    }
    head.title = `${entry.tab.title}: drag it as you would its tab`;
    const key = (cls: string, title: string, run: () => void): HTMLButtonElement => {
      const b = el('button', `pane-key ${cls}`);
      b.type = 'button';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.addEventListener('mousedown', (ev) => ev.stopPropagation());
      b.addEventListener('click', run);
      return b;
    };
    const back = key('back', 'Back among the tabs (unsplit)', () => this.unpinTab(entry));
    back.innerHTML = ICONS.unsplit;
    const close = key('shut', 'Close', () => void this.close(entry));
    close.textContent = '×';
    head.replaceChildren(name, back, close);
  }

  /**
   * Puts a column's cells in their places (by `order`, so what is there already is not moved) and
   * the divider between two. Of two cells one has a height of its own: the pane beside the tabbed
   * area, or the lower of two panes.
   */
  private fillColumn(column: HTMLElement, cells: Array<Cell<Entry>>): void {
    const els = cells.map((cell) => (cell === 'main' ? this.frames : this.panes.get(cell)));
    els.forEach((e, row) => {
      if (!e) return;
      if (e.parentElement !== column) column.append(e);
      e.style.order = String(row * 2);
    });
    const sized = els.length === 2 ? (els.find((e) => e !== this.frames && cells.includes('main')) ?? els[1]) : undefined;
    for (const e of els) {
      if (!e || e === this.frames) continue;
      const on = e === sized;
      if (!on) e.style.height = '';
      else if (!e.classList.contains('sized')) e.style.height = '50%';
      e.classList.toggle('sized', on);
    }
    let handle = column.querySelector<HTMLElement>(':scope > .row-split');
    if (els.length === 2) {
      if (!handle) {
        handle = el('div', 'row-split');
        handle.title = 'Drag to resize';
        dragHandle(handle, () => this.rowResize(column));
        column.append(handle);
      }
      handle.style.order = '1';
    } else handle?.remove();
  }

  /** The divider between the columns, dragged: the column beside the tabbed one grows toward it and shrinks away from it. */
  private columnResize(): HandleDrag | undefined {
    const side = this.colSide;
    if (!side) return undefined;
    const startW = side.getBoundingClientRect().width;
    const left = side.style.order === '0';
    return {
      move: (dx) => {
        side.style.width = `${Math.max(240, left ? startW + dx : startW - dx)}px`;
      },
    };
  }

  /** The divider between two cells of a column, dragged. */
  private rowResize(column: HTMLElement): HandleDrag | undefined {
    const sized = column.querySelector<HTMLElement>(':scope > .pane.sized');
    if (!sized) return undefined;
    const startH = sized.getBoundingClientRect().height;
    const below = Number(sized.style.order) > 1;
    return {
      move: (_dx, dy) => {
        sized.style.height = `${Math.max(120, below ? startH - dy : startH + dy)}px`;
      },
    };
  }

  /** The arrangements as small pictures under the layout key of the top row: a press, and the tabs take those places. */
  private layoutPicker(): void {
    const open = document.querySelector('.layout-pop');
    if (open) {
      open.dispatchEvent(new Event('close'));
      return;
    }
    const anchor = document.querySelector<HTMLElement>('.title-tool-layout');
    if (!anchor) return;
    const pop = el('div', 'layout-pop');
    pop.setAttribute('role', 'menu');
    pop.setAttribute('aria-label', 'Arrange the panes');
    // The cells of each picture in reading order; "m" is the tabbed area.
    const choices: Array<[Preset, string, string[]]> = [
      ['one', 'One pane', ['m']],
      ['two-columns', 'Two, side by side', ['m', '']],
      ['two-rows', 'Two, one above the other', ['m', '']],
      ['main-and-stack', 'One on the left, two stacked on the right', ['m tall', '', '']],
      ['stack-and-main', 'Two stacked on the left, one on the right', ['', 'm tall', '']],
      ['grid', 'Four', ['m', '', '', '']],
    ];
    const close = (): void => {
      pop.remove();
      document.removeEventListener('mousedown', away, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', close);
    };
    const away = (ev: MouseEvent): void => {
      if (ev.target instanceof Node && (pop.contains(ev.target) || anchor.contains(ev.target))) return;
      close();
    };
    const key = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') close();
    };
    for (const [name, label, cells] of choices) {
      const b = el('button', `layout-choice layout-${name}`);
      b.type = 'button';
      b.title = label;
      b.setAttribute('aria-label', label);
      b.setAttribute('role', 'menuitem');
      for (const cell of cells) b.append(el('i', cell));
      b.addEventListener('mousedown', (ev) => ev.preventDefault());
      b.addEventListener('click', () => {
        close();
        this.arrange(name);
      });
      pop.append(b);
    }
    const r = anchor.getBoundingClientRect();
    pop.style.top = `${Math.round(r.bottom + 6)}px`;
    pop.style.right = `${Math.max(6, Math.round(window.innerWidth - r.right - 40))}px`;
    document.body.append(pop);
    pop.addEventListener('close', close);
    document.addEventListener('mousedown', away, true);
    document.addEventListener('keydown', key, true);
    // A press inside a session (a document of its own) shows here only as the window losing the focus.
    window.addEventListener('blur', close);
  }

  /**
   * Keeps track of the tab the keyboard is in, so the tools act on a pane's session while one types
   * there, and the pane shows that it has the keyboard.
   */
  private watchKeyboard(): void {
    const look = (): void => {
      const a = document.activeElement;
      const e = a ? this.entries.find((x) => x.tab.frame === a || x.tab.frame.contains(a)) : undefined;
      if (!e || e === this.keyboardEntry) return;
      this.keyboardEntry = e;
      for (const [entry, pane] of this.panes) {
        pane.classList.toggle('has-keyboard', entry === e);
        entry.button.classList.toggle('has-keyboard', entry === e);
      }
      this.refresh();
    };
    document.addEventListener('focusin', look);
    // Focus that goes into a session (a document of its own) shows here only as the window losing it.
    window.addEventListener('blur', () => setTimeout(look, 0));
  }

  /** Water-drop rings at a client point: the pointer crossing the window's edge with a tab. */
  private splash(p: Point, kind: 'leave' | 'enter'): void {
    if (reducedMotion()) return;
    const s = el('div', `splash ${kind}`);
    s.style.left = `${p.x}px`;
    s.style.top = `${p.y}px`;
    s.append(el('span'), el('span'), el('span'));
    document.body.append(s);
    setTimeout(() => s.remove(), 1000);
  }

  /** A screen point in this window's client coordinates (the frame's size is estimated). */
  private clientFromScreen(p: Point): Point {
    const frameX = (window.outerWidth - window.innerWidth) / 2;
    const frameY = window.outerHeight - window.innerHeight - frameX;
    return { x: p.x - window.screenX - frameX, y: p.y - window.screenY - frameY };
  }

  /** A tab dropped outside every window: a new window opens there and takes the session. */
  private async detachTab(entry: Entry, origin: Point): Promise<void> {
    const name = `win-${Date.now().toString(36)}`;
    try {
      await goApp().WindowOpen(name, APP_NAME, origin.x, origin.y, window.outerWidth, window.outerHeight);
    } catch (err) {
      this.notify(`Could not open a window: ${errorText(err)}`);
      return;
    }
    await this.moveTab(entry, name);
  }

  /** A tab dropped on another window of the app: that window takes the session and splashes where it landed. */
  private async mergeTab(entry: Entry, window: string, at?: Point): Promise<void> {
    await this.moveTab(entry, window, at);
    void goApp().WindowFocus(window).catch(() => undefined);
  }

  /**
   * A tab another window handed over has landed. The tab relaxes into the bar like a drop, and the
   * work area takes it as water would: waves run out from the drop point over everything on show.
   * Without a drop point (a menu moved the tab) they start in the middle.
   */
  private landed(entry: Entry, at?: Point): void {
    this.dropIn(entry);
    const area = this.work.getBoundingClientRect();
    const p = at ? this.clientFromScreen(at) : { x: area.left + area.width / 2, y: area.top + area.height / 2 };
    void waterRipple(this.work, { x: Math.max(area.left, Math.min(p.x, area.right)), y: Math.max(area.top, Math.min(p.y, area.bottom)) });
  }

  /** The tab a window just adopted lands like a drop: the blob relaxes into a tab, the bar ripples. */
  private dropIn(entry: Entry): void {
    entry.button.classList.add('drop-in');
    const ripple = el('span', 'ripple');
    entry.button.append(ripple);
    setTimeout(() => {
      entry.button.classList.remove('drop-in');
      ripple.remove();
    }, 700);
  }

  private renderTabButton(entry: Entry): void {
    const b = entry.button;
    b.replaceChildren();
    if (entry.kind === 'terminal') {
      // Tab Setup: a colour stripe and a short mark per connection, to tell production from test.
      const p = entry.tab.profile;
      const color = p?.tabColor && /^#[0-9a-fA-F]{6}$/.test(p.tabColor) ? p.tabColor : '';
      b.style.setProperty('--tab-color', color);
      b.classList.toggle('coloured', !!color);
      const mark = p?.tabIcon?.trim().slice(0, 3) ?? '';
      if (mark) b.append(el('span', 'mark', mark));
    } else {
      b.classList.add('tooltab');
      const icon = el('span', 'tool-icon');
      icon.innerHTML = this.iconOf(entry);
      b.append(icon);
    }
    const label = el('span', 'label');
    if (entry.kind === 'terminal') {
      // The session's state is a small dot under its letter (the title's first character), out of the way of the name.
      const first = Array.from(entry.tab.title)[0] ?? '';
      label.append(el('span', `letter ${entry.tab.status}`, first), entry.tab.title.slice(first.length));
      // The host code page is named too: a screen with the wrong letters is told from the tab.
      const page = entry.tab.profile ? `, host code page ${entry.tab.profile.dbcs ? entry.tab.profile.dbcsCodePage : entry.tab.profile.codePage}` : '';
      b.title = `${entry.tab.title} (${entry.tab.statusDetail || entry.tab.status}${page})`;
    } else {
      label.textContent = entry.tab.title;
      b.title = entry.tab.title;
    }
    const close = el('button', 'close', '×');
    close.title = 'Close';
    close.addEventListener('mousedown', (ev) => ev.stopPropagation());
    close.addEventListener('click', () => void this.close(entry));
    b.append(label);
    if (entry.kind !== 'settings') {
      const inPane = this.pinnedIn(entry);
      const split = el('button', 'split');
      split.type = 'button';
      split.title = inPane ? 'Back among the tabs (unsplit)' : 'Show in a pane of its own (split); or drag the tab to an edge of the window or of a pane';
      split.innerHTML = ICONS[inPane ? 'unsplit' : 'split'];
      split.addEventListener('mousedown', (ev) => ev.stopPropagation());
      split.addEventListener('click', () => (inPane ? this.unpinTab(entry) : this.pinTab(entry)));
      b.append(split);
    }
    b.append(close);
    // Lit is the tab in front; the tabs of the panes are marked as their group.
    b.classList.toggle('active', entry === this.active);
    b.setAttribute('aria-selected', String(entry === this.active || this.pinnedIn(entry)));
    this.renderPaneHead(entry);
  }

  private activate(entry: Entry): void {
    if (this.pinnedIn(entry)) {
      // A pane's tab is always on show; a click on it only gives it the keyboard.
      entry.tab.focus();
      return;
    }
    const previous = this.active;
    this.active = entry;
    if (entry.kind === 'terminal') this.lastSession = entry;
    for (const e of this.entries) {
      const shown = e === entry || this.pinnedIn(e);
      e.tab.frame.classList.toggle('active', shown);
      e.button.classList.toggle('active', e === entry);
      e.button.setAttribute('aria-selected', String(shown));
    }
    if (previous !== entry) entry.button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.refresh();
    entry.tab.focus();
  }

  private async close(entry: Entry): Promise<void> {
    if (entry.kind === 'terminal' && entry.tab.connected) {
      const ok = await confirmDialog('Close session', `Disconnect and close "${entry.tab.title}"?`, 'Close');
      if (!ok) return;
    }
    if (entry.kind === 'sql' && entry.tab.isDirty) {
      const ok = await confirmDialog('Close scripts', 'This tab has unsaved changes in a script. Close anyway?', 'Close');
      if (!ok) return;
    }
    if (entry.kind === 'ifsview' && entry.tab.isDirty) {
      const ok = await confirmDialog('Close file', `${entry.tab.title.replace(/^● /, '')} has changes that are not saved to the host. Close anyway?`, 'Close');
      if (!ok) return;
    }
    this.removeEntry(entry);
  }

  /** Takes a tab out of this window (closed, or handed to another window, which keeps its session). */
  private removeEntry(entry: Entry, handedOver = false): void {
    const i = this.entries.indexOf(entry);
    if (i < 0) return;
    if (this.pinnedIn(entry)) this.setLayout(unpin(this.layout, entry));
    this.entries.splice(i, 1);
    if (handedOver && (entry.kind === 'ifs' || entry.kind === 'sql')) entry.tab.dispose({ keepSession: true });
    else entry.tab.dispose();
    entry.button.remove();
    this.drag.detach(entry);
    this.toolDrag.detach(entry);
    if (this.active === entry) {
      this.active = undefined;
      // What comes to the front: the next tab that has no pane of its own, else the one before.
      const free = (e: Entry): boolean => !this.pinnedIn(e);
      const next = this.entries.slice(i).find(free) ?? this.entries.slice(0, i).reverse().find(free);
      if (next) this.activate(next);
    }
    // The tabbed area must not stand empty beside a pane: the first pane's tab comes back into it.
    const lone = pinned(this.layout)[0];
    if (lone && !this.entries.some((e) => !this.pinnedIn(e))) this.unpinTab(lone);
    if (this.keyboardEntry === entry) this.keyboardEntry = undefined;
    if (entry.kind === 'ifs' || entry.kind === 'sql') this.renderSessions();
    if (!this.entries.length) this.sidebar.hidden = false;
    this.refresh();
    this.focusActive();
  }

  /** The theme that shows now: the one chosen for light or the one for dark, by the setting and the system. */
  private shownTheme(): Theme {
    return resolveTheme(this.store.themeChoice, systemDark());
  }

  /** View > Themes and Appearance: the theme on the shell page and on every frame (they share theme.css). */
  private applyTheme(): void {
    const theme = this.shownTheme();
    showTheme(document, theme);
    for (const e of this.entries) this.applyThemeTo(e.tab.frame);
    const follows = this.store.appTheme === 'system';
    this.themeRocker?.set(theme.base === 'dark', `${theme.base === 'dark' ? 'Dark' : 'Light'}: ${theme.name}${follows ? ' (follows the system)' : ''}. Press for ${theme.base === 'dark' ? 'light' : 'dark'}.`);
  }

  private applyThemeTo(frame: HTMLElement): void {
    if (!(frame instanceof HTMLIFrameElement)) return;
    try {
      const doc = frame.contentDocument;
      if (doc) showTheme(doc, this.shownTheme());
    } catch {
      // a frame of another origin (none today)
    }
  }

  /**
   * Light, dark or the system's. A change of what shows comes in as a circle that grows from the
   * switch in the top row, so the whole window, its border included, turns over in one motion.
   */
  private setMode(mode: AppMode): Promise<void> {
    const before = this.shownTheme().id;
    const change = (): void => {
      void this.store.setAppTheme(mode);
      this.applyTheme();
    };
    const start = (document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void>; updateCallbackDone: Promise<void> } }).startViewTransition;
    const after = resolveTheme({ ...this.store.themeChoice, mode }, systemDark()).id;
    if (typeof start !== 'function' || reducedMotion() || before === after) {
      change();
      return Promise.resolve();
    }
    // The whole window shifts from the one look to the other (look.css: .theme-turning), as a room's lights come up or go down.
    const rootEl = document.documentElement;
    rootEl.classList.add('theme-turning');
    const done = (): void => rootEl.classList.remove('theme-turning');
    try {
      const turn = start.call(document, change);
      void turn.finished.then(done, done);
      return turn.updateCallbackDone.catch(() => undefined);
    } catch {
      done();
      change();
      return Promise.resolve();
    }
  }

  /** The switch in the top row: the other of light and dark. It ends "follows the system", and says so. */
  private toggleMode(dark: boolean): void {
    const followed = this.store.appTheme === 'system';
    void this.setMode(dark ? 'dark' : 'light');
    if (followed) this.notify(`Appearance is ${dark ? 'dark' : 'light'} now and no longer follows the system (View > Themes brings that back)`);
  }

  /** View > Themes: a theme for light, one for dark, and the user's own colours. */
  private async themesDialog(): Promise<void> {
    await themeDialog({
      choice: () => this.store.themeChoice,
      systemDark,
      setMode: (mode) => this.setMode(mode),
      setTheme: (base, id) => {
        void this.store.setThemeFor(base, id);
        this.applyTheme();
      },
      setCustom: (base, seed) => {
        // A colour dragged in the picker changes many times a second: show each, write the last.
        void this.store.setCustomTheme(base, seed, false);
        this.applyTheme();
        if (this.customWrite) clearTimeout(this.customWrite);
        this.customWrite = setTimeout(() => {
          this.customWrite = undefined;
          void this.store.setCustomTheme(base, this.store.themeChoice.custom?.[base]);
        }, 400);
      },
    });
    this.focusActive();
  }

  /** The lit shape behind the session tab in front (it flows from tab to tab) and the one behind the tool tab in front. */
  private buildGliders(): void {
    new Glider(this.tabbar, () => this.tabbar.querySelector<HTMLElement>(':scope > .tab.active'));
    new Glider(this.toolstrip, () => this.toolstrip.querySelector<HTMLElement>(':scope > .tab.active'));
  }

  /** Keyboard focus back to the active tab (after menus, dialogs, closing tabs, hiding the panel). */
  private focusActive(): void {
    this.active?.tab.focus();
  }

  /** The session the tools act on: a pane's session while the keyboard is in it, else the session in front. */
  private activeTerminal(): TerminalTab | undefined {
    const k = this.keyboardEntry;
    if (k?.kind === 'terminal' && this.pinnedIn(k) && this.entries.includes(k)) return k.tab;
    return this.active?.kind === 'terminal' ? this.active.tab : undefined;
  }

  private terminals(): TerminalTab[] {
    return this.entries.flatMap((e) => (e.kind === 'terminal' ? [e.tab] : []));
  }

  /** SettingsHost: the open terminal tabs with a session, for Save & Reload. */
  openTerminals(): Array<{ tab: TerminalTab; profile: TerminalSettings; deviceTemplate: string }> {
    return this.terminals().flatMap((tab) => (tab.profile ? [{ tab, profile: tab.profile, deviceTemplate: tab.deviceTemplate }] : []));
  }

  private refresh(): void {
    this.empty.hidden = this.entries.length > 0;
    // One tab needs no tab bar (the window title names it); it appears with the second tab,
    // or as soon as there is another window to drag the tab to.
    const windows = new Set(this.registry.map((t) => t.window)).add(this.windowName);
    const sessions = this.entries.filter((e) => e.kind === 'terminal').length;
    this.tabbar.hidden = sessions === 0 || (sessions < 2 && windows.size < 2 && !pinned(this.layout).length);
    this.tabrow.hidden = this.tabbar.hidden;
    this.toolstrip.classList.toggle('has-tools', this.entries.some((e) => e.kind !== 'terminal'));
    // One session has no tab: a tool page in front of it gets a bar that leads back.
    this.backEntry = backTarget({
      tabBarHidden: this.tabbar.hidden,
      sessionInFront: !this.active || this.active.kind === 'terminal',
      sessions: this.entries.filter((e) => e.kind === 'terminal' && !this.pinnedIn(e)),
      last: this.lastSession,
    });
    this.backbar.hidden = !this.backEntry;
    if (this.backEntry) this.backLabel.textContent = `Back to ${this.backEntry.tab.title}`;
    const t = this.activeTerminal();
    // A copy started with a profile says so, so it is not taken for the one in daily use.
    const app = this.system.profile ? `${APP_NAME} [${this.system.profile}]` : APP_NAME;
    const title = this.active ? `${this.active.tab.title} - ${app}` : app;
    document.title = title;
    this.titleBar?.setTitle(title);
    try {
      wailsRuntime().WindowSetTitle(title);
    } catch {
      // not running inside the app (tests)
    }
    if (!this.statusTimer) {
      this.statusText.textContent = t ? (t.isDemo ? 'Demo screen' : `${t.status}${t.statusDetail ? ': ' + t.statusDetail : ''}`) : 'Ready';
    }
    this.updateToolbar();
    const n = this.terminals().filter((x) => x.connected).length;
    this.statusRight.textContent = n ? `${n} connected` : '';
    this.syncSettingsTabs();
  }

  /** The session selected in the Connections panel, the user's own or the administrator's. */
  private pickedSession(): TerminalSettings | undefined {
    if (this.selectedSession >= 0) {
      const s = this.store.readSessions()[this.selectedSession];
      return s ? resolveSettings(this.store.readDefaults(), s) : undefined;
    }
    return this.selectedManaged ? this.store.managedSessions().find((s) => s.name === this.selectedManaged) : undefined;
  }

  private savedProfile(tab: TerminalTab): TerminalSettings | undefined {
    const p = tab.profile;
    if (!p) return undefined;
    return this.store.resolvedSessions().find((s) => s.name === p.name && s.host === p.host);
  }

  private duplicate(): void {
    const t = this.activeTerminal();
    if (!t?.profile) return;
    // A saved session re-expands its workstation template; an ad-hoc one reuses its values.
    this.openSession(this.savedProfile(t) ?? { ...t.profile, deviceName: '' });
  }

  private connectPrevious(): void {
    const last = this.store.lastSession;
    const profile = last ? this.store.resolvedSessions().find((s) => s.name === last) : undefined;
    if (profile) this.openSession(profile);
    else this.notify('No previous session yet');
  }

  // --- macros ---

  macroKeys(): string[] {
    return this.store.macros.map((m) => m.key).filter(Boolean);
  }

  macroForKey(key: string): Macro | undefined {
    return this.store.macros.find((m) => m.key === key);
  }

  runMacro(macro: Macro, tab: TerminalTab, fromKey = false): void {
    if (this.macroRun) {
      if (fromKey && this.macroRun.tab === tab) {
        // The shortcut pressed again while a macro runs in this session: stop it, unlock the
        // keyboard (Reset) and wipe what it typed (Erase Input).
        const running = this.macroRun;
        running.byKey = true;
        running.stop.abort();
        tab.press('reset');
        tab.press('eraseInput');
        this.notify(`Macro "${running.macro.name}" stopped by its key; input fields cleared`);
        return;
      }
      this.notify(`Macro "${this.macroRun.macro.name}" is still running (Actions > Stop Macro)`);
      return;
    }
    if (this.recordingTab === tab) {
      this.notify('Stop the recording before running a macro in this session');
      return;
    }
    const stop = new AbortController();
    const run = { macro, tab, stop, byKey: false };
    this.macroRun = run;
    this.notify(`Running macro "${macro.name}"…`);
    this.updateToolbar();
    const target: MacroTarget = {
      type: (text) => tab.type(text),
      press: (action) => tab.press(action),
      inputAllowed: () => tab.inputAllowed(),
      screenText: () => tab.screenText() ?? '',
      prompt: (label, secret) => promptDialog(`Macro "${macro.name}"`, label || 'Value', { password: secret }),
    };
    void runMacro(macro, target, { signal: stop.signal })
      .then((r) => {
        if (r.ok) this.notify(`Macro "${macro.name}" done`);
        else if (r.reason === 'stopped' && run.byKey) {
          // Already said so when the key stopped it.
        } else {
          const step = macro.steps[r.step];
          this.notify(`Macro "${macro.name}" stopped at step ${r.step + 1}${step ? ` (${describeStep(step)})` : ''}: ${r.reason}`);
        }
      })
      .catch((err: unknown) => this.notify(`Macro "${macro.name}" failed: ${errorText(err)}`))
      .finally(() => {
        this.macroRun = undefined;
        this.updateToolbar();
        tab.focus();
      });
  }

  private stopMacro(): void {
    this.macroRun?.stop.abort();
  }

  private startRecording(): void {
    const tab = this.activeTerminal();
    if (!tab || tab.isDemo || this.recordingTab) return;
    tab.recorder = new MacroRecorder();
    this.recordingTab = tab;
    this.recordingWatch = watchRecording(tab.recorder, {
      onIdle: () => {
        this.notify('Recording stopped: nothing typed for 5 minutes');
        void this.stopRecording();
      },
      onReminder: (minutes) => this.notify(`Still recording a macro (${minutes} min). Actions > Stop Recording when done.`),
    });
    this.statusRec.hidden = false;
    this.notify('Recording: what you type and press goes into the macro. Actions > Stop Recording (or the record button) when done.');
    this.updateToolbar();
    tab.focus();
  }

  private async stopRecording(): Promise<void> {
    const tab = this.recordingTab;
    if (!tab) return;
    const steps = tab.recorder?.finish() ?? [];
    tab.recorder = undefined;
    this.recordingTab = undefined;
    this.recordingWatch?.();
    this.recordingWatch = undefined;
    this.statusRec.hidden = true;
    this.updateToolbar();
    const into = this.recordInto;
    this.recordInto = undefined;
    if (into) {
      // Record from here: back into the editor with the new steps at the chosen place.
      if (!steps.length) this.notify('Nothing recorded');
      const at = Math.min(into.insertAt, into.macro.steps.length);
      await this.editMacro({ ...into.macro, steps: [...into.macro.steps.slice(0, at), ...steps, ...into.macro.steps.slice(at)] });
      return;
    }
    if (!steps.length) {
      this.notify('Nothing recorded');
      return;
    }
    await this.editMacro({ id: newMacroId(), name: '', key: '', steps });
  }

  /** Opens the editor; saves the result, and runs it when asked. */
  private async editMacro(macro: Macro): Promise<void> {
    const active = this.activeTerminal();
    const canRun = !!active && !active.isDemo;
    const result = await macroEditorDialog(macro, this.store.macros, { canRun, canRecord: canRun && !this.recordingTab });
    if (!result) return;
    if (result.action === 'record') {
      this.recordInto = { macro: result.macro, insertAt: result.insertAt ?? result.macro.steps.length };
      this.startRecording();
      return;
    }
    await this.store.saveMacro(result.macro);
    this.notify(`Macro "${result.macro.name}" saved${result.macro.key ? ` (${result.macro.key})` : ''}`);
    const tab = this.activeTerminal();
    if (result.action === 'run' && tab && !tab.isDemo) this.runMacro(result.macro, tab);
  }

  private macroRow(m: Macro): string {
    const company = this.store.isManagedMacro(m.id) ? '   (company)' : '';
    return `${m.name}${m.key ? `   [${m.key}]` : ''}   ${m.steps.length} step${m.steps.length === 1 ? '' : 's'}${company}`;
  }

  /** Actions > Macros: the list with play / pencil / trash on each row, New, Record, Import and Export on top. */
  private async macrosDialog(): Promise<void> {
    for (;;) {
      const macros = this.store.macros;
      const pick = await iconListDialog(
        'Macros',
        macros.map((m) => this.macroRow(m)),
        [
          { id: 'run', label: 'Run in the active session', icon: 'play', tone: 'green' },
          { id: 'edit', label: 'Edit', icon: 'pencil', tone: 'yellow' },
          { id: 'delete', label: 'Delete', icon: 'trash', tone: 'red' },
        ],
        [
          { id: 'new', label: 'New macro', icon: 'newPage', tone: 'blue' },
          { id: 'record', label: 'Record a macro in the active session', icon: 'record', tone: 'red' },
          { id: 'import', label: 'Import macros from a file…', icon: 'importFile', tone: 'blue' },
          { id: 'export', label: 'Export all macros to a file…', icon: 'exportFile', tone: 'blue' },
        ],
        'No macros yet. Record one, or build it step by step with New.',
      );
      if (!pick) return;
      if (pick.row < 0) {
        if (pick.action === 'new') await this.editMacro({ id: newMacroId(), name: '', key: '', steps: [] });
        else if (pick.action === 'import') await this.importMacros();
        else if (pick.action === 'export') await this.exportMacros(macros);
        else {
          this.startRecording();
          return;
        }
        continue;
      }
      const m = macros[pick.row];
      if (!m) continue;
      if (pick.action === 'run') {
        const tab = this.activeTerminal();
        if (tab && !tab.isDemo) this.runMacro(m, tab);
        else this.notify('Open a session first');
        return;
      }
      if (this.store.isManagedMacro(m.id)) {
        // Company macros come from the administrator's file: run them, or take a copy to change.
        const choice = await choiceDialog(
          `Company macro: ${m.name}`,
          ['Your administrator maintains this macro in the machine-wide settings file; it cannot be changed or deleted here.', 'A copy of your own can be changed; it needs a key of its own.'],
          ['Copy to my macros', 'Close'],
        );
        if (choice === 'Copy to my macros') await this.editMacro({ ...m, id: newMacroId(), name: `${m.name} (copy)`, key: '', steps: m.steps.map((s) => ({ ...s })) });
        continue;
      }
      if (pick.action === 'edit') await this.editMacro(m);
      if (pick.action === 'delete' && (await confirmDialog('Delete macro', `Delete "${m.name}"?`, 'Delete'))) {
        await this.store.removeMacro(m.id);
      }
    }
  }

  /** Writes every macro to a .json file the VS Code extension and other installs can import. */
  private async exportMacros(macros: Macro[]): Promise<void> {
    if (!macros.length) {
      this.notify('No macros to export');
      return;
    }
    const saved = await goApp().SaveTextFile('Export macros', 'tn5250-macros.json', macrosToJson(macros), [{ name: 'TN5250 macros', patterns: '*.json' }]);
    if (saved) this.notify(`${macros.length} macro${macros.length === 1 ? '' : 's'} exported`);
  }

  /** Reads a macros .json file: the same id replaces, a key another macro has is dropped. */
  private async importMacros(): Promise<void> {
    const app = goApp();
    const file = await app.PickFile('Import macros', [{ name: 'TN5250 macros', patterns: '*.json' }, { name: 'All files', patterns: '*.*' }]);
    if (!file) return;
    const refused: string[] = [];
    const incoming = macrosFromJson(await app.ReadTextFile(file), refused);
    if (!incoming) {
      await messageDialog('Import macros', ['That file is not a macros export.']);
      return;
    }
    // Nothing is stored before the user has seen what comes in and what it replaces.
    const preview = macroImportPreview(incoming, this.store.macros, refused);
    if (!(await confirmDialog(preview.title, preview.note, 'Import', { detail: preview.detail, cancelDefault: true }))) return;
    const r = mergeMacros(this.store.macros, incoming);
    await this.store.replaceMacros(r.macros);
    const dropped = r.keysDropped.length ? ` The key of ${r.keysDropped.join(', ')} was already taken and was left off.` : '';
    const refusedNote = refused.length ? ` ${refused.length} key${refused.length === 1 ? ' was' : 's were'} refused (they would shadow ordinary keys): ${refused.map(cleanName).join(', ')}.` : '';
    this.notify(`${r.added} macro${r.added === 1 ? '' : 's'} added, ${r.replaced} replaced.${dropped}${refusedNote}`);
  }

  /** Actions > Run Macro: pick one for the active session. */
  private async runMacroDialog(): Promise<void> {
    const tab = this.activeTerminal();
    if (!tab || tab.isDemo) return;
    const macros = this.store.macros;
    const pick = await listDialog('Run Macro', '', macros.map((m) => this.macroRow(m)), ['Run'], [], 'No macros yet.');
    const m = pick && pick.row >= 0 ? macros[pick.row] : undefined;
    if (m) this.runMacro(m, tab);
  }

  /**
   * File > Import Connections: ACS 5250 session profiles (.hod) from the ACS folder or files
   * the user picks, into the saved sessions (shared readers in src/shared). A connection
   * already saved is updated in place; passwords are never read.
   */
  async importConnections(): Promise<void> {
    const app = goApp();
    const inAcs = await app.ListFiles(ACS_EMULATOR_DIR, '.hod').catch((): string[] => []);
    let files: string[];
    if (inAcs.length) {
      const pick = await listDialog(
        'Import Connections',
        'Only 5250 display sessions are imported; printer, 3270 and VT profiles are left out. Passwords are never read.',
        [`ACS session profiles: ${inAcs.length} in Documents\\IBM\\iAccessClient\\Emulator`, 'Choose .hod files…'],
        ['Select'],
        [],
      );
      if (!pick) return;
      files = pick.row === 0 ? inAcs : await app.PickFilesIn('Import ACS session profiles', HOD_FILTERS, ACS_EMULATOR_DIR);
    } else {
      files = await app.PickFilesIn('Import ACS session profiles', HOD_FILTERS, ACS_EMULATOR_DIR);
    }
    if (!files.length) return;
    const found = await readProfiles(files, (p) => app.ReadTextFile(p));
    if (!found.sessions.length) {
      this.notify(`No 5250 display sessions found.${unreadableNote(found.unreadable)}`);
      return;
    }
    const saved = this.store.readSessions();
    const rows = importRows(found.sessions, saved).map((r) => ({ label: r.label, detail: r.detail, tag: r.replaces ? 'replaces the saved one' : undefined }));
    const chosen = await checkListDialog(
      'Import Connections',
      "Select the connections to import. One already saved is updated in place: the profile's values win, what you set only here (a trusted certificate, bypass sign-on) stays.",
      rows,
      'Import',
    );
    if (!chosen?.length) return;
    // Nothing already saved changes without a word: ask first, and keep the old list for Undo.
    const incoming = chosen.map((i) => (found.sessions[i] as FoundSession).session);
    const alreadySaved = rows.filter((r, i) => r.tag && chosen.includes(i)).length;
    let updateSaved = true;
    if (alreadySaved) {
      const one = alreadySaved === 1;
      const answer = await choiceDialog(
        'Import Connections',
        [`${alreadySaved} of the selected connections ${one ? 'is' : 'are'} already saved.`, "Update: the profile's values win; a trusted certificate, demo mode and bypass sign-on stay. Keep: only the new connections are added, nothing already saved changes. Undo is offered afterwards."],
        ['Cancel', one ? 'Keep it as it is' : 'Keep them as they are', one ? 'Update it from the profile' : 'Update them from the profiles'],
      );
      if (!answer || answer === 'Cancel') return;
      updateSaved = answer.startsWith('Update');
    }
    const merged = mergeImported(saved, incoming, { updateSaved });
    if (!merged.touched.length) {
      this.notify(nothingImported(merged));
      return;
    }
    await this.store.writeSessions(merged.sessions);
    // A saved password never follows a connection to another host, port or TLS setting.
    let passwordsDropped = 0;
    for (const c of credentialsToDrop(merged)) {
      try {
        await this.credentials.remove(c.user, c.host, c.name);
        passwordsDropped++;
      } catch (err) {
        this.log(`import: could not delete the saved password of ${c.user}@${c.host}: ${errorText(err)}`);
      }
    }
    const message = importMessage(merged, found.unreadable, passwordsDropped);
    this.notify(message);
    const next = await choiceDialog('Import Connections', [message], ['Undo', 'Close', 'Open Settings']);
    if (next === 'Undo') {
      await this.store.writeSessions(saved);
      this.notify('Import undone, the connections are as they were.');
      return;
    }
    const first = merged.touched[0];
    if (next === 'Open Settings' && first !== undefined) this.openSettings(first);
  }

  /** first: no connection is saved yet, so this one is kept under the name given, or under its host. */
  private async newConnection(first = false): Promise<void> {
    const d = this.store.readDefaults();
    const values = await formDialog(
      first ? 'Create your first connection' : 'New connection',
      [
        { label: 'Host (host or host:port)', placeholder: 'myibmi.example.com' },
        { label: first ? 'Name (as it shows in the list; the host when empty)' : 'Session name (optional, saves the session)' },
      ],
      'Connect',
      first ? 'It is saved under Saved sessions. Colours, keys and everything else are in Settings, per connection.' : undefined,
    );
    if (!values) return;
    const [hostText = ''] = values;
    let name = values[1] ?? '';
    const target = parseHostInput(hostText, d.port);
    if (!target) {
      this.notify('Enter a host name or host:port');
      return;
    }
    if (first && !name.trim()) name = target.host;
    const profile = this.store.adHocSettings(target.host, target.port, target.port === 992 || d.tls);
    if (name.trim()) {
      profile.name = name.trim();
      await this.store.saveSession(-1, profile);
    }
    this.openSession(profile);
  }

  /**
   * What the window says while no tab is open: with no connection saved, how to make the
   * first one; otherwise the ways to connect.
   */
  private renderEmpty(noneSaved: boolean): void {
    const actions = byId<HTMLDivElement>('empty-actions');
    if (actions.dataset.state === String(noneSaved)) return;
    actions.dataset.state = String(noneSaved);
    byId<HTMLElement>('empty-title').textContent = noneSaved ? 'Create your first connection' : APP_NAME;
    const text = byId<HTMLElement>('empty-text');
    if (noneSaved) text.textContent = 'A host name is all it takes. The connection is saved, and its colours, keys and the rest are yours to set afterwards.';
    else text.innerHTML = 'Connect to an IBM i: type a host in <b>Quick connect</b>, double-click a saved session, or add one with <b>+</b>.';
    actions.replaceChildren(
      keyButton('New connection…', 'green', () => void this.newConnection(noneSaved), 'primary'),
      keyButton('Demo screen', 'grey', () => this.openDemo()),
    );
  }

  /** File > Defaults from a Connection: the look and behaviour of a saved connection become the defaults. */
  private async defaultsFromConnection(): Promise<void> {
    const defaults = this.store.readDefaults();
    const sessions = this.store.readSessions().map((s) => resolveSettings(defaults, s));
    if (!sessions.length) {
      this.notify('No connection is saved yet');
      return;
    }
    const pick = await listDialog(
      'Defaults from a Connection',
      'Its colours, font, keyboard, enhanced interface and the rest become the defaults for new connections. The host, the sign-on, the device name and the code page stay with it. A connection that does not set these itself follows the new defaults.',
      sessions.map((s) => s.name || s.host || '(no host)'),
      ['Use'],
      [],
      '',
    );
    if (!pick || pick.row < 0) return;
    const changed = await this.store.adoptDefaultsFrom(pick.row);
    await this.store.setDefaultsOffered();
    this.renderSessions();
    this.notify(changed.length ? `Defaults taken from ${sessions[pick.row]?.name || sessions[pick.row]?.host}: ${changed.length} setting${changed.length === 1 ? '' : 's'}` : 'That connection sets nothing of its own: the defaults stay as they are');
  }

  private quickConnect(): void {
    const input = byId<HTMLInputElement>('quick-host');
    const tls = byId<HTMLInputElement>('quick-tls').checked;
    const target = parseHostInput(input.value, tls ? 992 : this.store.readDefaults().port);
    if (!target) {
      this.notify('Enter a host name or host:port');
      input.focus();
      return;
    }
    this.openSession(this.store.adHocSettings(target.host, target.port, tls || target.port === 992));
  }

  private bindSidebar(): void {
    byId<HTMLFormElement>('quick').addEventListener('submit', (ev) => {
      ev.preventDefault();
      this.quickConnect();
    });
    byId<HTMLButtonElement>('side-new').addEventListener('click', () => {
      this.openSettings(-1);
      const tab = this.entries.find((e) => e.kind === 'settings');
      if (tab?.kind === 'settings') void tab.tab.handle({ type: 'addSession' });
    });
    byId<HTMLButtonElement>('side-previous').addEventListener('click', () => this.connectPrevious());
    byId<HTMLButtonElement>('backbar-go').addEventListener('click', () => {
      if (this.backEntry) this.activate(this.backEntry);
    });
    // A press in the list must not take the keyboard from the session: it lost it and got it back, and flickered.
    this.sessionList.addEventListener('mousedown', (ev) => ev.preventDefault());
    this.buildRail();
    // The panel floats over the work area and goes when the pointer has left it for a moment, as the rail
    // does (not on a press elsewhere). It stays while a host is being typed into it, and while no tab is open.
    let away: ReturnType<typeof setTimeout> | undefined;
    const quickHost = byId<HTMLInputElement>('quick-host');
    this.sidebar.addEventListener('mouseenter', () => clearTimeout(away));
    this.sidebar.addEventListener('mouseleave', () => {
      clearTimeout(away);
      away = setTimeout(() => {
        if (this.sidebar.hidden || !this.entries.length || this.sidebar.matches(':hover')) return;
        if (document.activeElement === quickHost && quickHost.value.trim()) return;
        this.toggleConnections(false);
      }, 450);
    });
  }

  /** The Connections tree: saved sessions with their open tabs (in every window) as children. */
  private renderSessions(): void {
    const defaults = this.store.readDefaults();
    const sessions = this.store.readSessions().map((s) => resolveSettings(defaults, s));
    const managed = this.store.managedSessions();
    // One tree so open tabs of the administrator's sessions group under them too.
    const tree = buildTree([...sessions, ...managed], this.registry);
    this.sessionList.replaceChildren();
    this.renderEmpty(sessions.length + managed.length === 0);
    if (this.rail?.classList.contains('open')) this.renderRail();
    if (!sessions.length && !managed.length && !tree.others.length) {
      const first = el('li', 'none first', 'Create your first connection');
      first.title = 'No connection is saved yet: click to make one';
      first.addEventListener('click', () => void this.newConnection(true));
      this.sessionList.append(first);
      return;
    }
    const tools = this.toolsByHost();
    const select = (li: HTMLElement, index: number, name: string): void => {
      this.selectedSession = index;
      this.selectedManaged = name;
      // The row is marked where it stands: drawing the list again would start its hover over.
      for (const x of Array.from(this.sessionList.querySelectorAll('li.selected'))) x.classList.remove('selected');
      li.classList.add('selected');
    };
    for (const row of tree.rows.filter((r) => r.index < sessions.length)) {
      const r = row.profile;
      const i = row.index;
      const li = el('li', i === this.selectedSession ? 'selected' : undefined);
      const head = this.connHead(r.name || r.host || '(no host)', r.host ? `${r.host}:${r.port}${r.tls ? ' TLS' : ''}` : 'not configured', r.host ? 'Double-click to connect' : 'Double-click to set up', tabsBadge(row));
      head.addEventListener('click', () => select(li, i, ''));
      head.addEventListener('dblclick', () => this.connectFrom(head, r, i));
      head.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        this.openSettings(i);
      });
      li.append(head);
      const mine = tools.take(r.host);
      if (row.tabs.length || mine.length) li.append(this.renderChildren(row.tabs, mine));
      this.sessionList.append(li);
    }
    const company = tree.rows.filter((r) => r.index >= sessions.length);
    if (company.length) {
      const head = el('li', 'group', 'Company connections');
      head.title = 'Set by your administrator in the machine-wide settings file';
      this.sessionList.append(head);
    }
    for (const row of company) {
      const r = row.profile;
      const li = el('li', this.selectedSession < 0 && r.name === this.selectedManaged ? 'selected managed' : 'managed');
      const head = this.connHead(r.name || r.host, `${r.host}:${r.port}${r.tls ? ' TLS' : ''}`, 'Double-click to connect', tabsBadge(row), true);
      head.addEventListener('click', () => select(li, -1, r.name));
      head.addEventListener('dblclick', () => this.connectFrom(head, r, -1));
      head.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        void this.managedSessionMenu(r);
      });
      li.append(head);
      const mine = tools.take(r.host);
      if (row.tabs.length || mine.length) li.append(this.renderChildren(row.tabs, mine));
      this.sessionList.append(li);
    }
    const rest = tools.rest();
    if (tree.others.length || rest.length) {
      const li = el('li', 'group', 'Other connections');
      li.append(this.renderChildren(tree.others, rest));
      this.sessionList.append(li);
    }
  }

  /**
   * The head of a connection's row: its name, and under it the address. Under the pointer the address
   * turns over into what a double click does, and the row glows (look.css), so no tooltip is needed.
   */
  private connHead(name: string, address: string, hint: string, badge: string, locked = false): HTMLElement {
    const head = el('div', 'conn');
    if (badge) head.append(el('span', 'badge', badge));
    if (locked) head.append(el('span', 'lock', '\u{1F512}'));
    head.append(el('span', 'name', name));
    const line = el('small', 'host');
    line.append(el('span', 'addr', address), el('span', 'hint', hint));
    head.append(line);
    return head;
  }

  /** The IFS and Run SQL Scripts tabs of this window by the host they work on, to stand under its connection. */
  private toolsByHost(): { take(host: string): Entry[]; rest(): Entry[] } {
    const left = new Set(this.entries.filter((e) => e.kind === 'ifs' || e.kind === 'sql'));
    const hostOf = (e: Entry): string => (/ - (.+?)(?: \*)?$/.exec(e.tab.title)?.[1] ?? '').toLowerCase();
    return {
      take: (host) => {
        const mine = host ? [...left].filter((e) => hostOf(e) === host.toLowerCase()) : [];
        for (const e of mine) left.delete(e);
        return mine;
      },
      rest: () => [...left],
    };
  }

  /**
   * Opens a connection from its row in the panel or its key in the rail: a drop leaves the row, flies to
   * the middle of the work area, and waves run out from where it lands.
   */
  private connectFrom(source: HTMLElement, r: TerminalSettings, index: number): void {
    if (!r.host) {
      this.openSettings(index);
      return;
    }
    const from = source.getBoundingClientRect();
    this.openSession(r);
    const area = this.work.getBoundingClientRect();
    const to = { x: area.left + area.width / 2, y: area.top + area.height / 2 };
    void flyDrop(from, to).then(() => waterRipple(this.work, to));
  }

  /**
   * The slim rail: it comes out of the left edge when the pointer is there and the panel is shut, over
   * the work area (nothing is resized). A key per connection (double click connects), under it the
   * tabs that are open on it, and in the middle an arrow that opens the whole panel on a press or a pull.
   */
  private buildRail(): void {
    const edge = el('div');
    edge.id = 'rail-edge';
    const rail = el('nav');
    rail.id = 'rail';
    rail.setAttribute('aria-label', 'Connections');
    const list = el('div', 'rail-list');
    const open = el('button', 'rail-open');
    open.type = 'button';
    open.title = 'Connections panel: press, or pull to the right';
    open.setAttribute('aria-label', 'Open the connections panel');
    open.innerHTML = '<svg viewBox="0 0 12 24" width="10" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 6 6 6-6 6"/></svg>';
    rail.append(list, open);
    byId<HTMLElement>('main').append(edge, rail);
    this.rail = rail;
    this.railList = list;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = (): void => {
      clearTimeout(timer);
      if (!this.sidebar.hidden || rail.classList.contains('open')) return;
      this.renderRail();
      rail.classList.add('open');
    };
    const hide = (after: number): void => {
      clearTimeout(timer);
      timer = setTimeout(() => rail.classList.remove('open'), after);
    };
    const panel = (): void => {
      clearTimeout(timer);
      rail.classList.remove('open');
      if (this.sidebar.hidden) this.toggleConnections(true);
    };
    edge.addEventListener('mouseenter', show);
    edge.addEventListener('mouseleave', () => hide(450));
    rail.addEventListener('mouseenter', show);
    rail.addEventListener('mouseleave', () => hide(320));
    // A press on the rail must not take the keyboard from the session.
    rail.addEventListener('mousedown', (ev) => ev.preventDefault());
    open.addEventListener('click', panel);
    open.addEventListener('pointerdown', (ev) => {
      const x0 = ev.clientX;
      const move = (m: PointerEvent): void => {
        if (m.clientX - x0 < 24) return;
        done();
        panel();
      };
      const done = (): void => {
        open.removeEventListener('pointermove', move);
        open.removeEventListener('pointerup', done);
        open.removeEventListener('pointercancel', done);
      };
      try {
        open.setPointerCapture(ev.pointerId);
      } catch {
        // capture is best effort
      }
      open.addEventListener('pointermove', move);
      open.addEventListener('pointerup', done);
      open.addEventListener('pointercancel', done);
    });
  }

  private renderRail(): void {
    const list = this.railList;
    if (!list) return;
    const defaults = this.store.readDefaults();
    const sessions = this.store.readSessions().map((s) => resolveSettings(defaults, s));
    const managed = this.store.managedSessions();
    const tree = buildTree([...sessions, ...managed], this.registry);
    const tools = this.toolsByHost();
    list.replaceChildren();
    const tab = (t: RegistryEntry): HTMLElement => {
      const b = el('button', `rail-tab ${t.status}`, t.letter || (Array.from(t.title)[0] ?? ''));
      b.type = 'button';
      b.title = t.window === this.windowName ? t.title : `${t.title} (other window)`;
      b.addEventListener('click', () => this.showTab(t));
      return b;
    };
    const tool = (e: Entry): HTMLElement => {
      const b = el('button', 'rail-tab tool');
      b.type = 'button';
      b.title = e.tab.title;
      b.innerHTML = this.iconOf(e);
      b.addEventListener('click', () => this.activate(e));
      return b;
    };
    for (const row of tree.rows) {
      const r = row.profile;
      const own = row.index < sessions.length;
      const name = r.name || r.host || '?';
      // Tab Setup's mark and colour for this connection, where they are set; else the first two letters of its name.
      const mark = r.tabIcon?.trim().slice(0, 3) ?? '';
      const b = el('button', 'rail-conn', mark || name.replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 2).toUpperCase() || '?');
      b.type = 'button';
      b.title = r.host ? `${name} (${r.host}): double-click to connect` : `${name}: double-click to set up`;
      const color = r.tabColor && /^#[0-9a-fA-F]{6}$/.test(r.tabColor) ? r.tabColor : '';
      if (color) {
        b.style.setProperty('--tab-color', color);
        b.classList.add('coloured');
      }
      b.addEventListener('dblclick', () => this.connectFrom(b, r, own ? row.index : -1));
      b.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        if (own) this.openSettings(row.index);
        else void this.managedSessionMenu(r);
      });
      list.append(b, ...row.tabs.map(tab), ...tools.take(r.host).map(tool));
    }
    list.append(...tree.others.map(tab), ...tools.rest().map(tool));
  }

  /** Right-click on one of the administrator's sessions: connect, or take a copy of your own. */
  private async managedSessionMenu(r: TerminalSettings): Promise<void> {
    const choice = await choiceDialog(
      `Company connection: ${r.name}`,
      [
        `${r.host}:${r.port}${r.tls ? ' TLS' : ''}, ${r.screenSize}, code page ${r.codePage}`,
        'Your administrator maintains this connection in the machine-wide settings file; it cannot be changed here. A copy in your own connections can be, and it then takes the place of this one in your list.',
      ],
      ['Connect', 'Copy to my connections', 'Close'],
    );
    if (choice === 'Connect') this.openSession(r);
    else if (choice === 'Copy to my connections') {
      await this.store.saveSession(-1, r);
      this.selectedManaged = '';
      this.openSettings(this.store.readSessions().length - 1);
    }
  }

  private renderChildren(tabs: RegistryEntry[], tools: Entry[] = []): HTMLUListElement {
    const ul = el('ul', 'children');
    const quiet = (li: HTMLElement): void => {
      li.addEventListener('dblclick', (ev) => ev.stopPropagation());
      li.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
    };
    // The IFS and Run SQL Scripts tabs that work on this connection's host.
    for (const e of tools) {
      const li = el('li', 'child here tool');
      const icon = el('span', 'tool-icon');
      icon.innerHTML = this.iconOf(e);
      li.append(icon, el('span', 'label', e.tab.title));
      quiet(li);
      li.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.activate(e);
      });
      ul.append(li);
    }
    for (const t of tabs) {
      const here = t.window === this.windowName;
      const li = el('li', here ? 'child here' : 'child');
      const dot = el('span', `dot ${t.status}`);
      dot.title = t.status;
      li.append(dot, el('span', 'label', t.title));
      if (!here) li.append(el('span', 'where', 'other window'));
      li.title = here ? 'Click to show this tab' : 'Click to bring its window to the front';
      const stop = (ev: Event): void => ev.stopPropagation();
      li.addEventListener('dblclick', stop);
      li.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      li.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.showTab(t);
      });
      ul.append(li);
    }
    return ul;
  }

  /** Brings a session's tab to the front, in this window or in the window that has it. */
  private showTab(t: RegistryEntry): void {
    if (t.window === this.windowName) {
      const entry = this.entries.find((e) => e.kind === 'terminal' && e.tab.id === t.tab);
      if (entry) this.activate(entry);
      return;
    }
    void goApp()
      .WindowFocus(t.window)
      .then(() => relayNow(t.window, { type: 'tab:activate', tab: t.tab }))
      .catch((err: unknown) => this.notify(`Could not switch windows: ${errorText(err)}`));
  }

  // --- frames ---

  /** A message from the broker: for one of our tabs, a dialog to show, or the app-wide registry. */
  /**
   * The settings changed, here (saved = true: tell the broker, which tells the other
   * windows) or in another window (reloaded from the file): apply them everywhere.
   */
  private storeChanged(saved: boolean): void {
    this.applyTheme();
    for (const e of this.entries) {
      if (e.kind === 'terminal') e.tab.pushConfig();
      else if (e.kind === 'settings') e.tab.push();
    }
    this.renderSessions();
    // The broker keeps its own copy of the settings (bypass sign-on, passwords, PC commands).
    if (saved) void relay('broker', { type: 'store:changed', window: this.windowName }).catch(() => undefined);
  }

  private onRelay(msg: ToWindow): void {
    if (msg.type === 'broker:ready') {
      brokerIsReady();
      return;
    }
    if (msg.type === 'store:changed') {
      void this.store
        .load()
        .then(() => this.storeChanged(false))
        .catch((err: unknown) => this.log(`settings not reloaded: ${errorText(err)}`));
      return;
    }
    if (msg.type === 'registry') {
      brokerIsReady();
      this.registry = msg.tabs;
      this.renderSessions();
      this.refresh();
      return;
    }
    if (msg.type === 'tab:activate') {
      const entry = this.entries.find((e) => e.kind === 'terminal' && e.tab.id === msg.tab);
      if (entry) this.activate(entry);
      return;
    }
    if (msg.type === 'ui:ask') {
      void this.askFromBroker(msg);
      return;
    }
    if (msg.type === 'tool:opened') {
      this.landed(this.openToolState(msg.state), msg.at);
      return;
    }
    const entry = this.entries.find((e) => e.kind === 'terminal' && e.tab.id === msg.tab);
    if (entry?.kind === 'terminal') {
      entry.tab.receive(msg);
    } else if (msg.type === 'tab:opened') {
      // A session handed to this window from another one: adopt it as a tab.
      const tab = new TerminalTab(this, msg.profile, { id: msg.tab, letter: msg.letter, profile: msg.profile, deviceTemplate: msg.deviceTemplate, status: msg.status, detail: msg.detail });
      this.sidebar.hidden = true;
      const adopted: Entry = { kind: 'terminal', tab, button: el('div') };
      this.addEntry(adopted, true);
      this.landed(adopted, msg.at);
    }
  }

  /** Opens another shell window; its page says hello to the broker when it has loaded. */
  private async newWindow(): Promise<string> {
    const name = `win-${Date.now().toString(36)}`;
    await goApp().WindowOpen(name, APP_NAME, -1, -1, 0, 0);
    return name;
  }

  /** The active session leaves for a new window; the broker keeps it connected throughout. */
  private async moveActiveToNewWindow(): Promise<void> {
    const entry = this.active;
    if (!entry || (entry.kind === 'terminal' && entry.tab.isDemo)) return;
    let name: string;
    try {
      name = await this.newWindow();
    } catch (err) {
      this.notify(`Could not open a window: ${errorText(err)}`);
      return;
    }
    await this.moveTab(entry, name);
  }

  /** The active session joins the main window (Window menu, from a detached window). */
  private async mergeActiveIntoMain(): Promise<void> {
    const entry = this.active;
    if (!entry || (entry.kind === 'terminal' && entry.tab.isDemo) || this.windowName === MAIN_WINDOW) return;
    await this.moveTab(entry, MAIN_WINDOW);
    void goApp().WindowFocus(MAIN_WINDOW).catch(() => undefined);
  }

  /**
   * Hands a terminal tab to another window: the broker re-homes the session and that
   * window adopts it. A detached window that gave away its last tab closes.
   */
  private async moveTab(entry: Entry, window: string, at?: Point): Promise<void> {
    if (entry.kind === 'terminal') {
      if (!entry.tab.profile) return;
      entry.tab.handOver();
      try {
        await relay('broker', { type: 'tab:move', tab: entry.tab.id, window, ...(at ? { at } : {}) });
      } catch (err) {
        this.notify(`Could not move the tab: ${errorText(err)}`);
        return;
      }
      this.removeEntry(entry);
    } else {
      // A tool tab: its state travels, the host-server session it uses stays open.
      const state = this.toolState(entry);
      if (!state) {
        this.notify('That tab is still signing on; move it once it is connected');
        return;
      }
      try {
        await relay('broker', { type: 'tool:move', window, state, ...(at ? { at } : {}) });
      } catch (err) {
        this.notify(`Could not move the tab: ${errorText(err)}`);
        return;
      }
      this.removeEntry(entry, true);
    }
    if (this.windowName !== MAIN_WINDOW && !this.entries.length) void goApp().WindowClose(this.windowName).catch(() => undefined);
  }

  /** A yes/no question the broker needs answered by the user of this window. */
  private async askFromBroker(msg: Extract<ToWindow, { type: 'ui:ask' }>): Promise<void> {
    const ok = await confirmDialog(msg.title, msg.text, msg.ok, { detail: msg.detail, cancelDefault: msg.cancelDefault });
    void relay('broker', { type: 'ui:answer', request: msg.request, ok }).catch(() => undefined);
    if (ok && msg.then === 'openSettings') {
      const entry = this.entries.find((e) => e.kind === 'terminal' && e.tab.id === msg.tab);
      const p = entry?.kind === 'terminal' ? entry.tab.profile : undefined;
      const index = p ? this.store.readSessions().findIndex((s) => s.name === p.name && s.host === p.host) : -1;
      this.openSettings(index);
    }
  }

  /** Sessions open in every window (for the Connections panel). */
  sessionsEverywhere(): RegistryEntry[] {
    return this.registry;
  }

  private onFrameMessage(ev: MessageEvent): void {
    const data = ev.data as { tn5250Frame?: boolean; message?: unknown } | undefined;
    if (!data?.tn5250Frame || typeof data.message !== 'object' || data.message === null) return;
    const entry = this.entries.find((e) => (e.kind === 'terminal' || e.kind === 'settings') && e.tab.frame.contentWindow === ev.source);
    if (!entry) return;
    const message = data.message as { type?: unknown };
    if (typeof message.type !== 'string') return;
    if (entry.kind === 'terminal') entry.tab.handle(message as WebviewToHost);
    else if (entry.kind === 'settings') void entry.tab.handle(message as SettingsToHost);
  }

  /** Shortcuts that work while focus is in the shell (menus, sidebar), not inside a terminal. */
  private onShellKey(ev: KeyboardEvent): void {
    // Ctrl+P (Cmd+P) with the focus outside a session: Print Screen of the session in front,
    // never the browser engine's print of the whole window. Inside a session the key map has it.
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === 'p') {
      ev.preventDefault();
      const t = this.activeTerminal();
      if (t && !t.isDemo) this.printScreen(t);
      return;
    }
    if (ev.key !== 'Escape') return;
    if (document.querySelector('.menu.open')) this.closeMenus();
    else if (this.logOpen) this.toggleLog(false);
  }

  // --- toolbar ---

  /** Shows or hides the connections panel (quick connect and saved sessions). */
  private toggleConnections(show = this.sidebar.hidden, keepFocus = false): void {
    this.rail?.classList.remove('open');
    // It slides in from the edge, and out again before it goes (shell.css; one short move, on the press only).
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.sidebar.classList.remove('sliding-in', 'sliding-out');
    if (show) {
      this.sidebar.hidden = false;
      if (!still) this.sidebar.classList.add('sliding-in');
    } else if (!this.sidebar.hidden && !still && typeof this.sidebar.getAnimations === 'function') {
      this.sidebar.classList.add('sliding-out');
      const gone = (): void => {
        if (!this.sidebar.classList.contains('sliding-out')) return;
        this.sidebar.classList.remove('sliding-out');
        this.sidebar.hidden = true;
        this.updateToolbar();
      };
      this.sidebar.addEventListener('animationend', gone, { once: true });
      // The end of the move is not left to the animation alone: a page that never plays it must not keep the panel.
      setTimeout(gone, 300);
      if (!keepFocus) this.focusActive();
      this.updateToolbar();
      return;
    } else {
      this.sidebar.hidden = true;
    }
    if (show) byId<HTMLInputElement>('quick-host').focus();
    else if (!keepFocus) this.focusActive();
    this.updateToolbar();
  }

  /**
   * The top row of the window (titleBar.ts): the tools of the app at its right end, and,
   * where the window has no frame of the system's, its title and its three buttons.
   */
  private buildTitleBar(): void {
    const call = (act: (rt: ReturnType<typeof wailsRuntime>) => void): void => {
      try {
        act(wailsRuntime());
      } catch {
        // not running inside the app (tests)
      }
    };
    this.titleBar = new TitleBar(byId<HTMLElement>('titlebar'), this.chrome, {
      minimise: () => call((rt) => rt.WindowMinimise()),
      toggleMaximise: () => call((rt) => rt.WindowToggleMaximise()),
      close: () => call((rt) => rt.WindowClose()),
      isMaximised: () => wailsRuntime().WindowIsMaximised(),
    });
    const buttons = this.titleBar.build(
      [
        { id: 'layout', icon: ICONS.layout, title: 'Arrange the panes: side by side, stacked, four', run: () => this.layoutPicker() },
        { id: 'update', icon: ICONS.update, label: 'Update', title: 'Check for updates', run: () => void this.checkForUpdates() },
        { id: 'help', icon: ICONS.help, title: `About ${APP_NAME}`, run: () => void this.about() },
        { id: 'settings', icon: ICONS.settings, title: 'Settings', run: () => this.openSettingsHere() },
      ],
      () => this.active?.tab.focus(),
    );
    this.updateButton = buttons.get('update');

    this.themeRocker = makeRocker(document, {
      name: 'Dark mode',
      className: 'rocker-theme',
      off: { dots: SUN_DOTS, label: 'light' },
      on: { dots: MOON_DOTS, label: 'dark' },
      onToggle: (dark) => this.toggleMode(dark),
    });
    const donate = el('button', 'title-tool title-donate');
    donate.type = 'button';
    donate.title = 'Buy me a coffee: support the project';
    donate.setAttribute('aria-label', 'Donate');
    // The cup keeps its place; "Donate" opens out to its left, drawn over the row, so nothing in the row moves.
    const pill = el('span', 'donate-pill');
    const cup = el('span', 'cup');
    cup.innerHTML = ICONS.coffee;
    pill.append(el('span', 'label', 'Donate'), cup);
    donate.append(pill);
    donate.addEventListener('mousedown', (ev) => ev.preventDefault());
    donate.addEventListener('click', () => {
      void goApp().OpenURL(DONATE_URL);
      this.active?.tab.focus();
    });
    byId<HTMLElement>('title-tools').prepend(donate, this.themeRocker.element);
    this.applyTheme();
  }

  private buildToolbar(): void {
    type Tool = { icon: IconName; title: string; run: () => void; enabled?: () => boolean; pressed?: () => boolean; text?: string } | '|' | 'power';
    const t = (): TerminalTab | undefined => this.activeTerminal();
    const live = (): boolean => !!t() && !t()?.isDemo;
    const on = (): boolean => !!t()?.connected;
    const tools: Tool[] = [
      { icon: 'connections', title: 'Connections: show or hide quick connect and saved sessions', run: () => this.toggleConnections(), pressed: () => !this.sidebar.hidden },
      { icon: 'newSession', title: 'New connection…', run: () => void this.newConnection() },
      '|',
      { icon: 'copy', title: 'Copy (selection, or the whole screen)', run: () => t()?.copy(), enabled: () => !!t() },
      { icon: 'paste', title: 'Paste', run: () => t()?.paste(), enabled: on },
      { icon: 'print', title: 'Print screen', run: () => t() && this.printScreen(t() as TerminalTab), enabled: live },
      '|',
      'power',
      '|',
      { icon: 'attn', text: 'Attn', title: 'Attention', run: () => t()?.press('attn'), enabled: on },
      { icon: 'sysreq', text: 'SysRq', title: 'System request', run: () => t()?.press('sysreq'), enabled: on },
      { icon: 'reset', text: 'Reset', title: 'Reset', run: () => t()?.press('reset'), enabled: on },
      '|',
      { icon: 'record', title: 'Record a macro (click again to stop)', run: () => (this.recordingTab ? void this.stopRecording() : this.startRecording()), enabled: () => live() || !!this.recordingTab, pressed: () => !!this.recordingTab },
      { icon: 'macro', title: 'Macros', run: () => void this.macrosDialog() },
      '|',
      { icon: 'ifs', title: 'Integrated File System', run: () => void this.openIfs() },
      { icon: 'sql', title: 'Run SQL Scripts', run: () => void this.openSql() },
    ];
    const bar = byId<HTMLDivElement>('toolbar');
    // The tools stand in groups, each a capsule of its own.
    let group = el('span', 'tool-group');
    bar.append(group);
    for (const tool of tools) {
      if (tool === '|') {
        group = el('span', 'tool-group');
        bar.append(group);
        continue;
      }
      if (tool === 'power') {
        // Connect and Disconnect are one switch: it shows which of the two the session is in.
        this.powerRocker = makeRocker(document, {
          name: 'Connection',
          className: 'rocker-power',
          off: { dots: OFF_DOTS, label: 'disconnected' },
          on: { dots: ON_DOTS, label: 'connected' },
          sparkAfter: 2600,
          onToggle: (connect) => {
            if (connect) t()?.connect();
            else t()?.disconnect();
            this.active?.tab.focus();
          },
        });
        group.classList.add('tool-group-power');
        group.append(this.powerRocker.element);
        continue;
      }
      if (tool.text) group.classList.add('tool-group-keys');
      const b = el('button', `tool tool-${tool.icon}${tool.text ? ' tool-text' : ''}`);
      b.type = 'button';
      b.title = tool.title;
      b.setAttribute('aria-label', tool.title);
      // Attn, SysRq and Reset are words: three small pictures of a key were not told apart.
      if (tool.text) b.textContent = tool.text;
      else b.innerHTML = ICONS[tool.icon];
      // Keep keyboard focus in the terminal: a toolbar click must not steal it.
      b.addEventListener('mousedown', (ev) => ev.preventDefault());
      b.addEventListener('click', () => {
        tool.run();
        if (tool.icon !== 'connections') this.active?.tab.focus();
      });
      group.append(b);
      this.toolbarItems.push({ button: b, enabled: tool.enabled, pressed: tool.pressed });
    }
    // The tool strip takes the rest of the row; the wheel scrolls it sideways when the tools overflow.
    bar.append(this.toolstrip);
    this.toolstrip.addEventListener('wheel', (ev) => {
      if (!ev.deltaY || ev.deltaX) return;
      ev.preventDefault();
      this.toolstrip.scrollLeft += ev.deltaY;
    });
  }

  private updateToolbar(): void {
    for (const item of this.toolbarItems) {
      item.button.disabled = item.enabled ? !item.enabled() : false;
      if (item.pressed) item.button.setAttribute('aria-pressed', String(item.pressed()));
    }
    if (this.powerRocker) {
      const tab = this.activeTerminal();
      const connected = !!tab?.connected;
      this.powerRocker.set(connected, connected ? 'Connected. Press to disconnect.' : 'Disconnected. Press to connect.');
      this.powerRocker.element.disabled = !tab || (!connected && !!tab.isDemo);
    }
    const u = this.updateInfo;
    if (this.updateButton) {
      const available = !!u?.available;
      this.updateButton.classList.toggle('update-available', available);
      this.updateButton.title = available ? `Update available: ${versionOf(u.latest)} (you have ${u.current})` : 'Check for updates';
      this.updateButton.setAttribute('aria-label', this.updateButton.title);
    }
  }

  // --- menus ---

  private closeMenus(): void {
    for (const m of document.querySelectorAll('.menu.open')) m.classList.remove('open');
  }

  private buildMenus(): void {
    type Item = { label: string; run: () => void; enabled?: () => boolean; checked?: () => boolean; hint?: string } | '-';
    const printKey = this.chrome.os === 'darwin' ? '\u2318P' : 'Ctrl+P';
    const t = (): TerminalTab | undefined => this.activeTerminal();
    const live = (): boolean => !!t() && !t()?.isDemo;
    const press = (action: KeyAction) => (): void => t()?.press(action);
    const menus: Array<{ label: string; items: Item[] }> = [
      {
        label: 'File',
        items: [
          { label: 'New Connection…', run: () => void this.newConnection() },
          { label: 'Import Connections…', run: () => void this.importConnections().catch((err: unknown) => this.notify(`Import failed: ${errorText(err)}`)) },
          { label: 'Connect to Previous', run: () => this.connectPrevious(), enabled: () => !!this.store.lastSession },
          '-',
          { label: 'Settings…', run: () => this.openSettingsHere() },
          { label: 'Defaults from a Connection…', run: () => void this.defaultsFromConnection(), enabled: () => this.store.readSessions().length > 0 },
          '-',
          { label: 'Print Screen…', hint: printKey, run: () => t() && this.printScreen(t() as TerminalTab), enabled: live },
          { label: 'Print Screen Setup…', run: () => void this.printSetupDialog() },
          { label: 'Save Screen As…', run: () => void this.saveScreen(), enabled: live },
          { label: 'Save Trace…', run: () => void this.saveTrace(), enabled: live },
          { label: 'Save Diagnostic Report…', run: () => void this.saveDiagnosticReport() },
          '-',
          { label: 'Exit', run: () => void this.exit() },
        ],
      },
      {
        label: 'Edit',
        items: [{ label: 'Copy Screen', run: () => void this.copyScreen(), enabled: live }],
      },
      {
        label: 'View',
        items: [
          { label: 'Connections Panel', run: () => this.toggleConnections(), checked: () => !this.sidebar.hidden },
          { label: 'Session Log', run: () => this.toggleLog(), checked: () => this.logOpen },
          { label: 'Key Overlay', run: () => t()?.toggleKeyOverlay(), enabled: () => !!t() },
          '-',
          { label: 'Themes…', run: () => void this.themesDialog() },
          { label: 'Appearance: System', run: () => void this.setMode('system'), checked: () => this.store.appTheme === 'system' },
          { label: 'Appearance: Light', run: () => void this.setMode('light'), checked: () => this.store.appTheme === 'light' },
          { label: 'Appearance: Dark', run: () => void this.setMode('dark'), checked: () => this.store.appTheme === 'dark' },
          { label: 'Start-up Animation', run: () => setStartAnimation(!startAnimationOn()), checked: startAnimationOn },
          '-',
          { label: 'Window Frame: Built-in', run: () => void this.setWindowFrame('app'), checked: () => this.store.windowFrame === 'app' },
          { label: 'Window Frame: System', run: () => void this.setWindowFrame('system'), checked: () => this.store.windowFrame === 'system' },
          '-',
          { label: 'Demo Screen', run: () => this.openDemo() },
          { label: 'Demo Screen Size 24x80 / 27x132', run: () => t()?.toggleScreenSize(), enabled: () => !!t()?.isDemo },
        ],
      },
      {
        label: 'Communication',
        items: [
          { label: 'Connect', run: () => t()?.connect(), enabled: () => live() && !t()?.connected },
          { label: 'Disconnect', run: () => t()?.disconnect(), enabled: () => !!t()?.connected },
          { label: 'Disconnect All', run: () => void this.disconnectAll(), enabled: () => this.terminals().some((x) => x.connected) },
        ],
      },
      {
        label: 'Actions',
        items: [
          { label: 'Attention', run: press('attn'), enabled: () => !!t()?.connected },
          { label: 'System Request', run: press('sysreq'), enabled: () => !!t()?.connected },
          { label: 'Reset', run: press('reset'), enabled: () => !!t()?.connected },
          { label: 'Help', run: press('help'), enabled: () => !!t()?.connected },
          { label: 'Clear', run: press('clear'), enabled: () => !!t()?.connected },
          { label: 'Print (host)', run: press('print'), enabled: () => !!t()?.connected },
          '-',
          { label: 'Macros…', run: () => void this.macrosDialog() },
          { label: 'Run Macro…', run: () => void this.runMacroDialog(), enabled: () => live() && this.store.macros.length > 0 },
          { label: 'Record Macro', run: () => this.startRecording(), enabled: () => live() && !this.recordingTab },
          { label: 'Stop Recording', run: () => void this.stopRecording(), enabled: () => !!this.recordingTab },
          { label: 'Stop Macro', run: () => this.stopMacro(), enabled: () => !!this.macroRun },
        ],
      },
      {
        label: 'Tools',
        items: [
          { label: 'Integrated File System…', run: () => void this.openIfs() },
          { label: 'Run SQL Scripts…', run: () => void this.openSql() },
          '-',
          { label: 'Saved Passwords…', run: () => void this.managePasswords() },
        ],
      },
      {
        label: 'Window',
        items: [
          { label: 'Next Tab', run: () => this.cycle(1), enabled: () => this.entries.length > 1 },
          { label: 'Previous Tab', run: () => this.cycle(-1), enabled: () => this.entries.length > 1 },
          '-',
          { label: 'Duplicate Session', run: () => this.duplicate(), enabled: live },
          { label: 'Close Tab', run: () => this.active && void this.close(this.active), enabled: () => !!this.active },
          '-',
          { label: 'Split Right', run: () => this.active && this.pinTab(this.active, 'right'), enabled: () => this.canSplit(this.active) },
          { label: 'Split Left', run: () => this.active && this.pinTab(this.active, 'left'), enabled: () => this.canSplit(this.active) },
          { label: 'Split Down', run: () => this.active && this.pinTab(this.active, 'down'), enabled: () => this.canSplit(this.active) },
          { label: 'Split Up', run: () => this.active && this.pinTab(this.active, 'up'), enabled: () => this.canSplit(this.active) },
          { label: 'Unsplit', run: () => this.setLayout(single()), enabled: () => pinned(this.layout).length > 0 },
          '-',
          { label: 'Arrange: One, and Two Stacked on the Right', run: () => this.arrange('main-and-stack'), enabled: () => this.entries.length > 1 },
          { label: 'Arrange: Four', run: () => this.arrange('grid'), enabled: () => this.entries.length > 1 },
          '-',
          { label: 'New Window', run: () => void this.newWindow().catch((err: unknown) => this.notify(`Could not open a window: ${errorText(err)}`)) },
          { label: 'Move Tab to New Window', run: () => void this.moveActiveToNewWindow(), enabled: live },
          { label: 'Merge Tab into Main Window', run: () => void this.mergeActiveIntoMain(), enabled: () => live() && this.windowName !== MAIN_WINDOW },
        ],
      },
      {
        label: 'Help',
        items: [
          { label: 'Project Website', run: () => void goApp().OpenURL(PROJECT_URL) },
          { label: 'Settings File Location', run: () => void this.showSettingsPath() },
          { label: 'Save Diagnostic Report…', run: () => void this.saveDiagnosticReport() },
          '-',
          { label: 'Check for Updates…', run: () => void this.checkForUpdates() },
          {
            label: 'Check for Updates at Startup',
            run: () => void this.store.setCheckForUpdates(!this.store.checkForUpdates),
            checked: () => this.store.checkForUpdates,
            enabled: () => !this.store.updatesLocked,
          },
          '-',
          { label: `About ${APP_NAME}`, run: () => void this.about() },
        ],
      },
    ];

    const bar = byId<HTMLElement>('menubar');
    for (const menu of menus) {
      const wrap = el('div', 'menu');
      const head = el('button', undefined, menu.label);
      head.type = 'button';
      head.setAttribute('aria-haspopup', 'true');
      const list = el('ul', 'menu-items');
      list.setAttribute('role', 'menu');
      const render = (): void => {
        list.replaceChildren();
        for (const item of menu.items) {
          const li = el('li');
          if (item === '-') {
            li.append(el('hr'));
          } else {
            const b = el('button', item.checked?.() ? 'checked' : undefined);
            b.type = 'button';
            b.setAttribute('role', 'menuitem');
            b.append(el('span', undefined, item.label));
            if (item.hint) b.append(el('span', 'hint', item.hint));
            b.disabled = item.enabled ? !item.enabled() : false;
            b.addEventListener('click', () => {
              this.closeMenus();
              const panelWasHidden = this.sidebar.hidden;
              item.run();
              if (!(panelWasHidden && !this.sidebar.hidden)) this.focusActive();
            });
            li.append(b);
          }
          list.append(li);
        }
      };
      head.addEventListener('click', () => {
        const open = wrap.classList.contains('open');
        this.closeMenus();
        if (!open) {
          render();
          wrap.classList.add('open');
        }
      });
      head.addEventListener('mouseenter', () => {
        if (document.querySelector('.menu.open') && !wrap.classList.contains('open')) {
          this.closeMenus();
          render();
          wrap.classList.add('open');
        }
      });
      wrap.append(head, list);
      bar.append(wrap);
    }
    document.addEventListener('mousedown', (ev) => {
      if (!(ev.target instanceof Node) || !bar.contains(ev.target)) this.closeMenus();
    });
    window.addEventListener('blur', () => this.closeMenus());
  }

  /** View > Window Frame: who draws the title bar. A window keeps the frame it was made with. */
  private async setWindowFrame(frame: 'app' | 'system'): Promise<void> {
    if (this.store.windowFrame === frame) return;
    await this.store.setWindowFrame(frame);
    this.notify(`Window frame: ${frame === 'app' ? 'built-in' : 'system'}. It changes when ${APP_NAME} is started again.`);
  }

  private cycle(step: number): void {
    const list = this.entries.filter((e) => !this.pinnedIn(e));
    if (!this.active || list.length < 2) return;
    const i = list.indexOf(this.active);
    const next = list[(i + step + list.length) % list.length];
    if (next) this.activate(next);
  }

  /** The session log grows up out of the status bar (click it, View > Session Log) and minimises back (Esc, the arrow). */
  private toggleLog(show = !this.logOpen): void {
    this.logPane.classList.toggle('open', show);
    this.statusBar.classList.toggle('log-open', show);
    this.statusText.title = show ? 'Minimise the session log' : 'Session log';
    if (show) {
      this.logEl.textContent = this.logLines.join('\n');
      this.logEl.scrollTop = this.logEl.scrollHeight;
    } else {
      this.focusActive();
    }
  }

  private async copyScreen(): Promise<void> {
    const text = this.activeTerminal()?.screenText();
    if (text === undefined) return;
    await goApp().ClipboardSet(text);
    this.notify('Screen copied');
  }

  private fileSafe(title: string): string {
    return title.replace(/[^\w.-]+/g, '_');
  }

  private async saveScreen(): Promise<void> {
    const t = this.activeTerminal();
    const text = t?.screenText();
    if (!t || text === undefined) return;
    if (await goApp().SaveTextFile('Save screen', `${this.fileSafe(t.title)}.txt`, text + '\n', [{ name: 'Text', patterns: '*.txt' }])) this.notify('Screen saved');
  }

  private async saveTrace(): Promise<void> {
    const t = this.activeTerminal();
    if (!t) return;
    const trace = await t.exportTrace();
    if (!trace) return;
    const saved = await goApp().SaveTextFile('Save session trace', `tn5250-trace-${this.fileSafe(t.title)}.json`, JSON.stringify(trace, null, 1) + '\n', [{ name: 'JSON', patterns: '*.json' }]);
    if (saved) await messageDialog('Trace saved', ['The trace contains screen contents; share it only with people allowed to see them.']);
  }

  /** File and Help > Save Diagnostic Report…: settings, negotiation, table status, screen and trace in one text file. */
  private async saveDiagnosticReport(): Promise<void> {
    const t = this.activeTerminal();
    if (!t || !t.profile) {
      await messageDialog('Save Diagnostic Report', ['Open the connection first: the report is about the session in the active tab.']);
      return;
    }
    const go = await confirmDialog(
      'Save Diagnostic Report',
      `The file holds the settings of this connection, the data exchanged with the host for this session and the screens that were shown. ${PRIVACY_SENTENCE} The host name, your password and the connection title are left out of the settings part.`,
      'Save…',
    );
    if (!go) return;
    const ime = await goApp()
      .ImeInfo()
      .catch(() => null);
    const trace = await t.exportTrace();
    const system = await goApp()
      .SystemInfo()
      .catch(() => undefined);
    const version = await goApp()
      .Version()
      .catch(() => '');
    const now = new Date();
    const text = buildDiagnosticReport({
      generated: now,
      appVersion: version,
      platform: system?.platform ?? '',
      userAgent: navigator.userAgent,
      language: navigator.language,
      locale: Intl.DateTimeFormat().resolvedOptions().locale,
      profile: t.profile,
      status: t.status,
      statusDetail: t.statusDetail,
      dbcsTables: t.dbcsTables,
      ime: ime ?? undefined,
      screenText: t.screenText() ?? '',
      trace,
    });
    const saved = await goApp().SaveTextFile('Save diagnostic report', reportFileName(now), text, [{ name: 'Text', patterns: '*.txt' }]);
    if (saved) await messageDialog('Report saved', ['Look through the file before you send it: it contains the user ID, the device name and what the screens showed.']);
  }

  private async disconnectAll(): Promise<void> {
    const open = this.terminals().filter((x) => x.connected);
    if (open.length > 1 && this.store.readDefaults().warnOnCloseMultiple) {
      if (!(await confirmDialog('Disconnect all', `Disconnect ${open.length} sessions?`, 'Disconnect'))) return;
    }
    for (const x of open) x.disconnect();
  }

  private async exit(): Promise<void> {
    const open = this.terminals().filter((x) => x.connected);
    if (open.length && !(await confirmDialog('Exit', `Disconnect ${open.length} session(s) and exit?`, 'Exit'))) return;
    wailsRuntime().Quit();
  }

  private async showSettingsPath(): Promise<void> {
    const p = await goApp().SettingsPaths();
    const lines = [`Your settings: ${p.user}`];
    if (p.managed) {
      const state = this.store.managedError ? `present but ${this.store.managedError}` : p.managedExists ? 'present' : 'not present';
      lines.push(`Company settings, read at every start and never changed by the app: ${p.managed} (${state})`);
    }
    if (p.preload) lines.push(`First-start seed for a user without settings: ${p.preload}`);
    lines.push('Passwords are kept in the operating system credential store, not in these files.');
    await messageDialog('Settings files', lines);
  }

  private async about(): Promise<void> {
    const version = await goApp()
      .Version()
      .catch(() => '');
    await messageDialog(`About ${APP_NAME}`, [
      ...(version ? [`Version ${version}`] : []),
      'iOn for IBM i: 5250 sessions, SQL and the IFS in one app (formerly TN5250 Terminal). Free and open source (MIT).',
      PROJECT_URL,
      'No telemetry. Connections go only to the hosts you enter, and to github.com to check for updates (Help > Check for Updates at Startup turns that off).',
      GOPHER_CREDIT,
    ]);
  }
}

/** What the system shows now. */
function systemDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

const START_ANIMATION_KEY = 'tn5250.startAnimation';

/** View > Start-up Animation; on unless it was turned off on this computer. */
function startAnimationOn(): boolean {
  try {
    return localStorage.getItem(START_ANIMATION_KEY) !== 'off';
  } catch {
    return true;
  }
}

function setStartAnimation(on: boolean): void {
  try {
    if (on) localStorage.removeItem(START_ANIMATION_KEY);
    else localStorage.setItem(START_ANIMATION_KEY, 'off');
  } catch {
    // no storage: the animation stays on
  }
}

/** The session name older versions keyed a saved password by, when the profile is for host. */
function sameName(profile: TerminalSettings, host: string): string {
  return profile.host === host ? profile.name : '';
}

/** "v0.1.3" -> "0.1.3". */
function versionOf(tag: string): string {
  return tag.replace(/^v/, '');
}

// The system the page runs on, for the style sheets (theme.css: [data-os="linux"]); the frames
// take it from here (frameShim.ts).
document.documentElement.dataset['os'] = chromeFromUrl(location.search).os;
void new Shell().start();
