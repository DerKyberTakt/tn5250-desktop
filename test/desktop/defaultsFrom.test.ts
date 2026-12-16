import { describe, expect, it } from 'vitest';
import { changedSettings, defaultsFromSession } from '../../src/desktop/defaultsFrom';
import { SETTINGS_DEFAULTS, resolveSettings } from '../../src/shared/settings';

describe('defaults taken from a connection', () => {
  const defaults = resolveSettings(SETTINGS_DEFAULTS, { host: '' });
  const session = resolveSettings(defaults, {
    name: 'Production',
    host: 'ibmi.example.com',
    port: 992,
    tls: true,
    signonUser: 'JSMITH',
    deviceName: 'JSMITHA1',
    codePage: 273,
    colorGreen: '#33ff66',
    fontSize: 18,
    uiMode: 'enhanced',
    keymap: { 'Ctrl+K': 'clear' },
  });

  it('takes the look and the behaviour, and leaves what belongs to the connection', () => {
    const next = defaultsFromSession(defaults, session);
    expect(next.colorGreen).toBe('#33ff66');
    expect(next.fontSize).toBe(18);
    expect(next.uiMode).toBe('enhanced');
    expect(next.keymap).toEqual({ 'Ctrl+K': 'clear' });
    // Where it goes and who signs on stay with the connection.
    expect(next.host).toBe(defaults.host);
    expect(next.port).toBe(defaults.port);
    expect(next.tls).toBe(defaults.tls);
    expect(next.signonUser).toBe(defaults.signonUser);
    expect(next.deviceName).toBe(defaults.deviceName);
    expect(next.codePage).toBe(defaults.codePage);
    expect(next.name).toBe(defaults.name);
  });

  it('counts what would change', () => {
    expect(changedSettings(defaults, defaultsFromSession(defaults, session)).sort()).toEqual(['colorGreen', 'fontSize', 'keymap', 'uiMode']);
    // A connection that only says where it goes changes nothing.
    const plain = resolveSettings(defaults, { name: 'Dev', host: 'dev.example.com', signonUser: 'X' });
    expect(changedSettings(defaults, defaultsFromSession(defaults, plain))).toEqual([]);
  });
});
