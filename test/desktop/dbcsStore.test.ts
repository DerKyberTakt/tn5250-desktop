// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { Store } from '../../src/desktop/store';
import { SETTINGS_DEFAULTS } from '../../src/shared/settings';

let userText = '';
let saved: string[] = [];

beforeEach(() => {
  userText = '';
  saved = [];
  const app = {
    SettingsLoad: async () => userText,
    SettingsSave: async (text: string) => {
      saved.push(text);
      userText = text;
    },
    ManagedSettingsLoad: async () => '',
  };
  window.go = { main: { App: app as never } };
});

describe('double-byte beta setting in the desktop store', () => {
  it('is off by default and for a connection saved before the setting existed', async () => {
    expect(SETTINGS_DEFAULTS.dbcs).toBe(false);
    expect(SETTINGS_DEFAULTS.dbcsCodePage).toBe(930);
    userText = JSON.stringify({ version: 1, defaults: {}, sessions: [{ name: 'Old', host: 'pub400.com', screenSize: '27x132' }] });
    const store = new Store();
    await store.load();
    const s = store.resolvedSessions()[0];
    expect(s?.dbcs).toBe(false);
    expect(s?.dbcsCodePage).toBe(930);
    expect(s?.screenSize).toBe('27x132');
  });

  it('is saved with the connection and read back', async () => {
    const store = new Store();
    await store.load();
    await store.writeSessions([{ name: 'Tokyo', host: 'pub400.com', dbcs: true, dbcsCodePage: 939 }]);
    const written = JSON.parse(saved[saved.length - 1] ?? '{}') as { sessions: Array<Record<string, unknown>> };
    expect(written.sessions[0]).toMatchObject({ dbcs: true, dbcsCodePage: 939 });
    const again = new Store();
    await again.load();
    const s = again.resolvedSessions()[0];
    expect(s?.dbcs).toBe(true);
    expect(s?.dbcsCodePage).toBe(939);
  });

  it('can be the default of every connection', async () => {
    userText = JSON.stringify({ version: 1, defaults: { dbcs: true, dbcsCodePage: 1399 }, sessions: [{ name: 'A', host: 'x' }] });
    const store = new Store();
    await store.load();
    expect(store.readDefaults()).toMatchObject({ dbcs: true, dbcsCodePage: 1399 });
    expect(store.resolvedSessions()[0]).toMatchObject({ dbcs: true, dbcsCodePage: 1399 });
  });
});
