/**
 * The command line of the desktop app, as another program or a shortcut gives it:
 *
 *   tn5250-terminal [--tls] [--new] [--demo] [--session=NAME | NAME | host[:port]]
 *
 * NAME is the name of a saved connection; a host that a saved connection has works the same.
 * Anything else is taken as a host to connect to with the defaults. `--session NAME`,
 * `--session:NAME` and the Windows spelling `/session=NAME` say the same as `--session=NAME`.
 * A session of that connection that is already open comes to the front instead of a second
 * one; `--new` opens another. The same line given to a second start of the app goes to the
 * window that is already running.
 */
export interface LaunchRequest {
  demo: boolean;
  tls: boolean;
  /** Open another session even when one of that connection is open. */
  fresh: boolean;
  /** The name of a saved connection, or a host. */
  target?: string;
}

const SESSION_WITH_VALUE = /^(?:--|\/)session[=:](.*)$/i;
const SESSION_ALONE = /^(?:--|\/)session$/i;

export function parseLaunchArgs(args: readonly string[]): LaunchRequest {
  const request: LaunchRequest = { demo: false, tls: false, fresh: false };
  let named: string | undefined;
  let bare: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    const lower = arg.toLowerCase();
    const withValue = SESSION_WITH_VALUE.exec(arg);
    if (lower === '--demo') request.demo = true;
    else if (lower === '--tls') request.tls = true;
    else if (lower === '--new') request.fresh = true;
    else if (withValue) named = withValue[1];
    else if (SESSION_ALONE.test(arg)) named = args[++i];
    else if (!arg.startsWith('-') && bare === undefined) bare = arg;
  }
  const target = (named ?? bare ?? '').trim().replace(/^"(.*)"$/, '$1').trim();
  if (target) request.target = target;
  return request;
}

/**
 * The saved connection a target names: by its name first, then by its host. Upper and lower
 * case are the same. -1 when no saved connection has that name or host.
 */
export function findLaunchSession(target: string, saved: ReadonlyArray<{ name?: string; host: string }>): number {
  const want = target.trim().toLowerCase();
  if (!want) return -1;
  const byName = saved.findIndex((s) => (s.name ?? '').trim().toLowerCase() === want);
  if (byName >= 0) return byName;
  return saved.findIndex((s) => s.host.trim().toLowerCase() === want);
}
