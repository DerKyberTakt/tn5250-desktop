/**
 * Typed access to the Go host. The Go `App` service (app.go) is called by name
 * through the Wails v3 runtime (`Call.ByName("main.App.X", ...)`), and its events
 * arrive as one JSON payload each (`Events.On`). Only the shell page bundles the
 * runtime; the terminal and settings frames talk to the shell with postMessage.
 * Tests may install fakes on window.go.main.App / window.runtime instead.
 */
import { Application, Browser, Call, Events, Window } from '@wailsio/runtime';

export interface SettingsPaths {
  user: string;
  managed: string;
  managedExists: boolean;
  preload: string;
}

export interface ConnectOptionsDto {
  host: string;
  port: number;
  tls: boolean;
  trustAnyCertificate: boolean;
  pinnedFingerprint: string;
  caFile: string;
  timeoutMs: number;
  keepAlive: boolean;
}

/** Run SQL Scripts (app_sql.go). */
export interface SqlConnectRequest {
  host: string;
  tls: boolean;
  trustAnyCertificate: boolean;
  user: string;
  password: string;
  timeoutMs: number;
  /** 'sql' (schema.table) or 'sys' (library/file). */
  naming: string;
  defaultSchema: string;
}

export interface SqlColumn {
  name: string;
  label?: string;
  type: string;
  length: number;
  scale: number;
  nullable: boolean;
  ccsid?: number;
}

export interface SqlMessage {
  /** SQLSTATE, or a CPF/CPD message id. */
  id: string;
  code: number;
  severity: number;
  text: string;
}

/** How a Run SQL Scripts session talks to the host (SqlInfo). */
export interface SqlConnInfo {
  /** 'database' = the database host server; 'cl' = the RUNSQL/CPYTOIMPF fallback. */
  transport: 'database' | 'cl';
  /** Why the fallback is in use. */
  reason?: string;
  release?: string;
  job?: string;
  ccsid?: number;
  warnings?: SqlMessage[];
  /** The relational database name of the host, and the job's schema and path at sign-on. */
  database?: string;
  schema?: string;
  path?: string;
}

export interface SqlResult {
  kind: 'rows' | 'count' | 'none' | 'error';
  columns?: SqlColumn[];
  /** null = SQL NULL. */
  rows?: (string | null)[][];
  more: boolean;
  cursor?: string;
  updateCount: number;
  messages: SqlMessage[];
  elapsedMs: number;
}

/** Result of App.UpdateCheck (app_update.go). */
export interface UpdateInfo {
  current: string;
  /** Latest release tag, e.g. "v0.1.3"; empty when nothing is published. */
  latest: string;
  available: boolean;
  /** Release notes page. */
  page: string;
  mode: 'installer' | 'portable' | 'appimage' | 'bundle' | 'manual';
  reason?: string;
  /** CHANGELOG.md sections between current and latest, newest first; missing when the file could not be read. */
  notes?: ReleaseNotes[];
}

/** One release's section of CHANGELOG.md. */
export interface ReleaseNotes {
  version: string;
  date?: string;
  items: string[];
}

export interface FileFilter {
  name: string;
  /** Semicolon-separated globs, e.g. "*.json;*.txt". */
  patterns: string;
}

export interface SystemInfo {
  computerName: string;
  userName: string;
  platform: string;
  /** The name given in TN5250_PROFILE: a separate copy of the app for tests (profile.go). Absent in the usual copy. */
  profile?: string;
}

/** A window's place on the virtual screen (windows.go). */
export interface WindowBounds {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface IfsEntry {
  name: string;
  dir: boolean;
  symlink: boolean;
  size: number;
  modified: string;
  created: string;
  /** 1 file, 2 directory, 3 symbolic link, 4 native object (QSYS.LIB), 5 FIFO ... */
  type: number;
  readOnly: boolean;
  hidden: boolean;
}

/** What IfsDownloadTo did: `paths` has the local path of every item asked for. */
export interface IfsDownloaded {
  files: number;
  folder: string;
  paths: string[] | null;
}

/** One match of IfsSearch: `name` is the path relative to the folder searched. */
export interface IfsHit {
  name: string;
  dir: boolean;
  size: number;
  modified: string;
}

export interface IfsConnectRequest {
  host: string;
  tls: boolean;
  trustAnyCertificate: boolean;
  user: string;
  password: string;
  timeoutMs: number;
}

/** A file's bytes for the viewer (IfsReadBytes). */
export interface IfsBytes {
  /** Base64. */
  data: string;
  /** The data CCSID the host reports; 0 when it does not say. */
  ccsid: number;
  size: number;
  /** The data stops short of the size (the read limit). */
  truncated: boolean;
}

export interface IfsProgress {
  transfer: string;
  file: string;
  done: number;
  total: number;
  files: number;
  filesNow: number;
}

interface GoApp {
  /** Delivers an event to one window (the broker or a visible window). */
  Relay(to: string, name: string, data: unknown): Promise<void>;
  WindowOpen(name: string, title: string, x: number, y: number, width: number, height: number): Promise<void>;
  WindowFocus(name: string): Promise<void>;
  WindowClose(name: string): Promise<void>;
  WindowList(): Promise<WindowBounds[] | null>;
  WindowBounds(name: string): Promise<WindowBounds>;
  /** The drag ghost window (app_ghost.go): created hidden, shown at a screen point, moved, hidden. */
  GhostPrepare(): Promise<void>;
  GhostShow(label: string, theme: string, x: number, y: number): Promise<void>;
  GhostMove(x: number, y: number): Promise<void>;
  GhostHide(): Promise<void>;
  /** The dragged tab's card as JSON (a TabCard), before GhostShow. */
  GhostCard(card: string): Promise<void>;
  GhostLabel(): Promise<GhostInfo>;
  NetConnect(id: string, options: ConnectOptionsDto): Promise<void>;
  NetSend(id: string, base64: string): Promise<void>;
  NetClose(id: string): Promise<void>;
  SystemInfo(): Promise<SystemInfo>;
  LaunchArgs(): Promise<string[]>;
  Version(): Promise<string>;
  UpdateCheck(): Promise<UpdateInfo>;
  UpdateInstall(tag: string): Promise<void>;
  SqlConnect(request: SqlConnectRequest): Promise<string>;
  SqlInfo(id: string): Promise<SqlConnInfo>;
  SqlClose(id: string): Promise<void>;
  SqlRun(id: string, statement: string, maxRows: number): Promise<SqlResult>;
  SqlFetch(id: string, cursor: string, maxRows: number): Promise<SqlResult>;
  SqlCancel(id: string): Promise<void>;
  CmdRun(id: string, command: string): Promise<SqlResult>;
  /** Qshell command; output lines come back as rows of one column. */
  QshRun(id: string, command: string): Promise<SqlResult>;
  /** PASE command (/QOpenSys/usr/bin/sh through QP2SHELL, open-source packages on PATH); output lines as rows. */
  PaseRun(id: string, command: string): Promise<SqlResult>;
  SettingsLoad(): Promise<string>;
  SettingsSave(text: string): Promise<void>;
  SettingsFilePath(): Promise<string>;
  /** The Run SQL Scripts history file (statement text and outcome lines), '' when there is none yet. */
  SqlHistoryLoad(): Promise<string>;
  SqlHistorySave(text: string): Promise<void>;
  /** The administrator's machine-wide settings file, '' when there is none. */
  ManagedSettingsLoad(): Promise<string>;
  SettingsPaths(): Promise<SettingsPaths>;
  SecretGet(key: string): Promise<string>;
  SecretSet(key: string, value: string): Promise<void>;
  SecretDelete(key: string): Promise<void>;
  PickFile(title: string, filters: FileFilter[]): Promise<string>;
  /** PickFile opening in a folder when it exists; '~/...' is under the home directory. */
  PickFileIn(title: string, filters: FileFilter[], dir: string): Promise<string>;
  /** PickFileIn for several files; empty when cancelled. */
  PickFilesIn(title: string, filters: FileFilter[], dir: string): Promise<string[]>;
  /** The files in a folder (not its subfolders) with the extension, sorted; none when the folder does not exist. */
  ListFiles(dir: string, ext: string): Promise<string[]>;
  SaveTextFile(title: string, defaultName: string, text: string, filters: FileFilter[]): Promise<boolean>;
  ReadTextFile(path: string): Promise<string>;
  ImageDataURL(path: string): Promise<string>;
  /** Opens or closes the system input method for the terminal with the keyboard focus (Windows; dropped elsewhere). */
  ImeSet(open: boolean): Promise<void>;
  /** The state of the input method for the Diagnostic Report (Windows; none elsewhere). */
  ImeInfo(): Promise<string[] | null>;
  ClipboardSet(text: string): Promise<void>;
  ClipboardGet(): Promise<string>;
  OpenURL(url: string): Promise<void>;
  /** STRPCCMD: runs a command through the user's shell; wait = resolve when it exits. */
  RunPcCommand(command: string, wait: boolean): Promise<void>;
  IfsConnect(request: IfsConnectRequest): Promise<string>;
  IfsClose(id: string): Promise<void>;
  IfsList(id: string, dir: string): Promise<IfsEntry[]>;
  /** Entries of `dir` whose names contain `text` (* ? wildcards); `subtree` searches the whole tree below through the database server. */
  IfsSearch(id: string, dir: string, text: string, subtree: boolean): Promise<IfsHit[]>;
  IfsMkdir(id: string, path: string): Promise<void>;
  IfsRename(id: string, from: string, to: string): Promise<void>;
  IfsDelete(id: string, path: string, dir: boolean, recursive: boolean): Promise<void>;
  IfsDownload(id: string, remotes: string[], transfer: string): Promise<number>;
  /** Asks for a folder of this computer to download into ('' when cancelled); IfsDownloadTo and IfsSaveText then take it. */
  IfsPickFolder(): Promise<string>;
  /** Copies remote paths into 'downloads', 'desktop' or a folder IfsPickFolder returned; what is there already keeps its name. */
  IfsDownloadTo(id: string, remotes: string[], dest: string, transfer: string): Promise<IfsDownloaded>;
  /** Writes text into such a folder under a free name; returns the path. */
  IfsSaveText(dest: string, name: string, text: string): Promise<string>;
  /** Opens something this run downloaded in the system's program for it; reveal (or anything that would run) shows it in its folder. */
  IfsOpenLocal(path: string, reveal: boolean): Promise<void>;
  IfsUpload(id: string, remoteDir: string, paths: string[], replace: boolean, transfer: string): Promise<number>;
  IfsCancel(transfer: string): Promise<void>;
  IfsReadBytes(id: string, path: string, maxBytes: number): Promise<IfsBytes>;
  /** Writes base64 data; a created file is tagged with the CCSID. Without replace, an existing file answers EXISTS: name. */
  IfsWriteBytes(id: string, path: string, dataB64: string, ccsid: number, replace: boolean): Promise<void>;
}

interface WailsRuntime {
  /** Subscribes to a Go event; the callback gets the event's data payload. Returns the unsubscribe. */
  EventsOn(name: string, callback: (data: unknown) => void): () => void;
  /** Files dropped on the window (paths resolved by the host). */
  OnFileDrop(callback: (x: number, y: number, paths: string[]) => void, useDropTarget: boolean): void;
  WindowSetTitle(title: string): void;
  /** The window's own buttons, for the title bar the page draws (src/desktop/titleBar.ts). */
  WindowMinimise(): void;
  WindowToggleMaximise(): void;
  WindowClose(): void;
  WindowIsMaximised(): Promise<boolean>;
  /** Prints the page through the system (on macOS the web view's own print call does nothing). */
  WindowPrint(): void;
  /** Opens a URL in the default browser (the Go OpenURL is used for host-driven links). */
  OpenURL(url: string): void;
  Quit(): void;
}

declare global {
  interface Window {
    go?: { main?: { App?: GoApp } };
    runtime?: WailsRuntime;
    /** Set by the Wails runtime inside the app. */
    _wails?: unknown;
  }
}

const SERVICE = 'main.App.';

/** Every method of the Go App service, called by name. */
const service = new Proxy({} as Record<string, (...args: unknown[]) => Promise<unknown>>, {
  get: (_target, name) => (...args: unknown[]) => Call.ByName(SERVICE + String(name), ...args),
}) as unknown as GoApp;

const runtime: WailsRuntime = {
  EventsOn: (name, callback) => Events.On(name, (ev) => callback(ev.data)),
  OnFileDrop: (callback) => void Events.On('files:dropped', (ev) => callback(0, 0, (ev.data as string[] | null) ?? [])),
  WindowSetTitle: (title) => void Window.SetTitle(title),
  WindowMinimise: () => void Window.Minimise(),
  WindowToggleMaximise: () => void Window.ToggleMaximise(),
  WindowClose: () => void Window.Close(),
  WindowIsMaximised: () => Window.IsMaximised(),
  WindowPrint: () => void Window.Print(),
  OpenURL: (url) => void Browser.OpenURL(url),
  Quit: () => void Application.Quit(),
};

function inApp(): boolean {
  return typeof window !== 'undefined' && window._wails !== undefined;
}

export function goApp(): GoApp {
  const fake = window.go?.main?.App;
  if (fake) return fake;
  if (!inApp()) throw new Error('Go host not available');
  return service;
}

export function wailsRuntime(): WailsRuntime {
  if (window.runtime) return window.runtime;
  if (!inApp()) throw new Error('Wails runtime not available');
  return runtime;
}

let brokerReady = false;
const brokerQueue: unknown[] = [];

/** Several relay messages carried by one Go call; onRelay hands them out one by one, in order. */
interface RelayBatch {
  type: 'relay:batch';
  msgs: unknown[];
}

const isBatch = (m: unknown): m is RelayBatch => typeof m === 'object' && m !== null && (m as { type?: unknown }).type === 'relay:batch' && Array.isArray((m as { msgs?: unknown }).msgs);

const outbound = new Map<string, unknown[]>();
let flushScheduled = false;
let chain: Promise<void> = Promise.resolve();

/**
 * Sends a relay message to one window (src/desktop/relay.ts). Messages for the broker wait
 * until its page has said it listens (broker:ready, or a registry reply to window:hello):
 * an event delivered to a page that has not loaded is lost.
 *
 * Order is kept. Every Go binding call runs on a goroutine of its own, so two calls made
 * back to back can reach the other window in either order: the two screens of one host
 * chunk (the menu, then its command field) arrived swapped now and then, and the tab
 * painted the older one last. Messages queued within one tick travel in a single call,
 * and the next call waits for the previous one to be delivered.
 */
export function relay(to: string, msg: unknown): Promise<void> {
  if (to === 'broker' && !brokerReady) {
    brokerQueue.push(msg);
    return Promise.resolve();
  }
  const q = outbound.get(to);
  if (q) q.push(msg);
  else outbound.set(to, [msg]);
  if (!flushScheduled) {
    flushScheduled = true;
    queueMicrotask(flushRelay);
  }
  return chain;
}

function flushRelay(): void {
  flushScheduled = false;
  const batches = [...outbound.entries()];
  outbound.clear();
  chain = chain
    .then(async () => {
      for (const [to, msgs] of batches) {
        await goApp().Relay(to, 'relay', msgs.length === 1 ? msgs[0] : ({ type: 'relay:batch', msgs } satisfies RelayBatch));
      }
    })
    .catch(() => undefined);
}

/** Sends at once, queue or not (the window:hello handshake). */
export function relayNow(to: string, msg: unknown): Promise<void> {
  return goApp().Relay(to, 'relay', msg);
}

/** The broker listens: send what waited. */
export function brokerIsReady(): void {
  if (brokerReady) return;
  brokerReady = true;
  for (const msg of brokerQueue.splice(0)) void goApp().Relay('broker', 'relay', msg).catch(() => undefined);
}

/** Relay messages addressed to this window, one at a time and in the order they were sent. */
export function onRelay(callback: (msg: unknown) => void): () => void {
  return wailsRuntime().EventsOn('relay', (m) => {
    if (isBatch(m)) for (const x of m.msgs) callback(x);
    else callback(m);
  });
}

/** The command line a second launch of the exe was started with (forwarded by the host). */
export function onLaunchArgs(callback: (args: string[]) => void): () => void {
  return wailsRuntime().EventsOn('launch:args', (data) => callback((data as string[] | null) ?? []));
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export function base64ToBytes(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** What the ghost window shows: the dragged tab's name and the app's appearance ("system" | "light" | "dark"). */
export interface GhostInfo {
  label: string;
  theme: string;
}
