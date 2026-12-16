import type { TerminalSettings } from '../shared/settings';

/**
 * What belongs to one connection and never becomes a default for the others: where it goes,
 * how it signs on, its device name, its code page, and the demo marks.
 */
export const CONNECTION_KEYS: ReadonlyArray<keyof TerminalSettings> = [
  'name',
  'host',
  'port',
  'tls',
  'verifyCertificate',
  'tlsPinnedCertificate',
  'tlsCaFile',
  'tlsClientAuth',
  'tlsClientCert',
  'tlsClientKey',
  'deviceName',
  'codePage',
  'dbcs',
  'dbcsCodePage',
  'autoConnect',
  'autoSignon',
  'signonUser',
  'kerberosSignon',
  'kerberosDnsLookup',
  'demoMode',
  'demoLabel',
  'demoColor',
];

/**
 * The defaults a connection's look and behaviour would make (colours, font, keyboard, the
 * enhanced interface, paste and copy, sounds ...): its values, except what belongs to the
 * connection itself, which stays as the defaults have it.
 */
export function defaultsFromSession(defaults: TerminalSettings, session: TerminalSettings): TerminalSettings {
  const next: TerminalSettings = { ...session };
  const keep = next as unknown as Record<string, unknown>;
  const from = defaults as unknown as Record<string, unknown>;
  for (const key of CONNECTION_KEYS) keep[key] = from[key];
  return next;
}

/** The settings that differ between two sets (for "12 settings would change"). */
export function changedSettings(a: TerminalSettings, b: TerminalSettings): string[] {
  const x = a as unknown as Record<string, unknown>;
  const y = b as unknown as Record<string, unknown>;
  return Object.keys(x).filter((key) => JSON.stringify(x[key]) !== JSON.stringify(y[key]));
}
