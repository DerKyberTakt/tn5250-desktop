/**
 * The Diagnostic Report (File and Help menus): one UTF-8 text file with everything a developer
 * needs to read a session, so a tester sends one file and describes nothing by hand. A pure
 * function over plain values; the shell collects the values and saves the text.
 *
 * Left out on purpose: host name, user, password, device (workstation) name and the connection
 * title. Typed passwords and other hidden fields are already blanked in the trace by the engine;
 * the user ID and whatever the screens show are in the file, and the dialog says so.
 */
import type { TerminalSettings } from '../shared/settings';
import { withoutContinuations } from '../shared/wide';

export const LEFT_OUT = '(left out)';

/** The privacy sentence: the dialog and the file's header say the same. */
export const PRIVACY_SENTENCE =
  'Typed passwords and other hidden fields are blanked, but the user ID, the device name and everything visible on the screens are in this file, so look through it before sending.';

/** What the broker knows about the tables of the double-byte host code page of a session. */
export interface DbcsTableStatus {
  codePage: number;
  script: string;
  loaded: boolean;
  error?: string;
}

export interface DiagnosticInput {
  generated: Date;
  appVersion: string;
  /** The commit the build was made from, when the app knows it. */
  buildCommit?: string;
  platform: string;
  userAgent: string;
  language: string;
  /** The operating system's locale (Intl), when it differs from navigator.language. */
  locale: string;
  profile: TerminalSettings;
  status: string;
  statusDetail: string;
  /** From the broker; undefined when it has not tried to load tables (connection not started). */
  dbcsTables?: DbcsTableStatus;
  /** The state of the system input method, from the program (Windows); undefined elsewhere. */
  ime?: string[];
  screenText: string;
  /** The trace exactly as Save Trace writes it; undefined when the session gave none. */
  trace?: Record<string, unknown>;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** tn5250-report-YYYYMMDD-HHMM.txt, in local time. */
export function reportFileName(d: Date): string {
  return `tn5250-report-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.txt`;
}

/** Removes every secret-ish value of the connection from free text (a status message may name the host). */
function scrub(text: string, p: TerminalSettings): string {
  let out = text;
  for (const secret of [p.host, p.signonUser, p.deviceName, p.name]) {
    const v = (secret ?? '').trim();
    if (v.length >= 2) out = out.split(v).join(LEFT_OUT);
  }
  return out;
}

const onOff = (b: boolean): string => (b ? 'on' : 'off');

function negotiatedValue(negotiated: string[], variable: string): string | undefined {
  const prefix = `NEW-ENVIRON ${variable}=`;
  return negotiated.find((l) => l.startsWith(prefix))?.slice(prefix.length);
}

/** The negotiation lines with the workstation name and any user or password variable removed. */
export function safeNegotiated(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(String).map((line) => {
    const m = /^NEW-ENVIRON (\w+)=/.exec(line);
    if (!m) return line;
    return /^(DEVNAME|USER|USERID|PASSWORD|IBMRSEED|IBMSUBSPW|IBMCURLIB|IBMIMENU|IBMPROGRAM)$/i.test(m[1] ?? '') ? `NEW-ENVIRON ${m[1]}=${LEFT_OUT}` : line;
  });
}

/** The trace as Save Trace writes it, with the connection title (in its description) left out. */
function safeTrace(trace: Record<string, unknown>, p: TerminalSettings): Record<string, unknown> {
  const out: Record<string, unknown> = { ...trace };
  if (typeof out.description === 'string') out.description = scrub(out.description, p).replace(/ - .*$/, ` - ${LEFT_OUT}`);
  if ('negotiated' in out) out.negotiated = safeNegotiated(out.negotiated);
  return out;
}

function tableStatus(p: TerminalSettings, t: DbcsTableStatus | undefined): string {
  if (!p.dbcs) return 'not used (double-byte display beta is off)';
  const script = `dist/desktop/dbcs/cp${p.dbcsCodePage}.js`;
  if (!t) return `requested ${script}; not loaded yet (the connection has not started)`;
  if (t.loaded) return `requested ${t.script}; loaded`;
  return `requested ${t.script}; NOT loaded${t.error ? `: ${t.error}` : ''}`;
}

export function buildDiagnosticReport(i: DiagnosticInput): string {
  const p = i.profile;
  const negotiated = safeNegotiated(i.trace?.negotiated);
  const term = typeof i.trace?.term === 'string' ? i.trace.term : 'unknown (no trace)';
  const charset = negotiatedValue(negotiated, 'CHARSET');
  const lines: string[] = [
    'TN5250 desktop - diagnostic report',
    PRIVACY_SENTENCE,
    '',
    '== Program ==',
    `Generated: ${i.generated.toISOString()}`,
    `App version: ${i.appVersion || 'unknown'}`,
    `Build commit: ${i.buildCommit || 'not recorded in this build'}`,
    `Operating system: ${i.platform || 'unknown'}`,
    `OS locale: ${i.locale || 'unknown'}`,
    `Webview user agent: ${i.userAgent}`,
    `navigator.language: ${i.language}`,
    '',
    '== Connection settings ==',
    `Host name: ${LEFT_OUT}`,
    `User: ${LEFT_OUT}`,
    `Password: ${LEFT_OUT}`,
    `Device name: ${LEFT_OUT} here; the trace below holds it in the bytes sent to the host`,
    `Connection title: ${LEFT_OUT}`,
    `Port: ${p.port}`,
    `TLS: ${onOff(p.tls)}`,
    `Verify certificate: ${onOff(p.verifyCertificate)}`,
    `Client certificate: ${p.tlsClientAuth}`,
    `Terminal type: ${term}`,
    `Screen size: ${p.screenSize}`,
    `Host code page: ${p.codePage}${p.dbcs ? ' (single-byte setting, not used while the double-byte display is on)' : ''}`,
    `Keyboard type: ${p.keyboardType ? p.keyboardType : 'automatic (derived from the host code page)'}`,
    `Keyboard type set by hand: ${p.keyboardType ? 'yes' : 'no'}`,
    `Character set: ${charset ?? 'not known (none sent to the host)'}`,
    `Double-byte display (beta): ${onOff(p.dbcs)}`,
    `Double-byte language / code page: ${p.dbcs ? p.dbcsCodePage : 'n/a'}`,
    `Type-ahead: ${onOff(p.typeAhead)}`,
    `Keep-alive: ${onOff(p.keepAlive)}`,
    `Connect timeout: ${p.connectTimeoutSeconds} s`,
    `Auto reconnect: ${onOff(p.autoReconnect)}`,
    `Auto sign-on: ${onOff(p.autoSignon)}`,
    `PC commands (STRPCCMD): ${p.pcCommands}`,
    '',
    '== Negotiated with the host ==',
    `Connection state: ${i.status}${i.statusDetail ? ` - ${scrub(i.statusDetail, p)}` : ''}`,
    `TERMINAL-TYPE sent: ${term}`,
    ...(negotiated.length ? negotiated.map((l) => `  ${l}`) : ['  (nothing sent yet)']),
    '',
    '== Double-byte tables ==',
    `Tables: ${tableStatus(p, i.dbcsTables)}`,
    `Input method (IME) by field type: ${p.dbcs ? onOff(p.dbcsImeAuto) : 'n/a'}`,
    ...(i.ime?.length ? i.ime.map((l) => `Input method: ${l}`) : ['Input method: not reported on this system']),
    '',
    '== Current screen (hidden fields blank) ==',
    i.screenText ? withoutContinuations(i.screenText) : '(no screen yet)',
    '',
    '== Trace (as File > Save Trace writes it) ==',
    i.trace ? JSON.stringify(safeTrace(i.trace, p), null, 1) : '(no trace: the session gave none)',
  ];
  return lines.join('\n') + '\n';
}
