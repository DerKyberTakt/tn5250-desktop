import { describe, expect, it, vi } from 'vitest';
import type { ConnectionEvents, ConnectOptions, Transport } from '../../src/extension/connection';
import type { DbcsTables } from '../../src/engine/dbcs';
import type { ConnectionStatus } from '../../src/shared/protocol';
import * as cp930 from '../../src/engine/dbcs/cp930.generated';
import * as cp937 from '../../src/engine/dbcs/cp937.generated';
import * as cp939 from '../../src/engine/dbcs/cp939.generated';
import { loadDbcsTables as loadIntoPage } from '../../src/desktop/dbcsLoader';
import { loadDbcsTables } from '../../src/extension/dbcsLoader';
import { SessionController } from '../../src/extension/sessionController';
import { SETTINGS_DEFAULTS, type TerminalSettings } from '../../src/shared/settings';
import { bytesToHex, hexToBytes } from '../helpers/fixture';
import { readUcmFixture } from '../helpers/ucm';

class Fake implements Transport {
  writes: Uint8Array[] = [];
  open = true;
  constructor(readonly events: ConnectionEvents) {}
  connect(_o: ConnectOptions): Promise<void> {
    return Promise.resolve();
  }
  write(bytes: Uint8Array): void {
    this.writes.push(bytes);
  }
  close(): void {}
}

const frame = (hex: string): Uint8Array => {
  const payload = hexToBytes(hex);
  const total = 10 + payload.length;
  return Uint8Array.from([(total >> 8) & 0xff, total & 0xff, 0x12, 0xa0, 0, 0, 4, 0, 0, 0x03, ...payload, 0xff, 0xef]);
};

function harness(overrides: Partial<TerminalSettings>, tables?: () => DbcsTables) {
  vi.useRealTimers();
  const profile: TerminalSettings = { ...SETTINGS_DEFAULTS, host: 'pub400.com', port: 23, ...overrides };
  const statuses: Array<{ status: ConnectionStatus; detail: string }> = [];
  let transport: Fake | undefined;
  const controller = new SessionController(
    profile,
    {
      screen: () => undefined,
      status: (status, detail) => statuses.push({ status, detail }),
      alarm: () => undefined,
      log: () => undefined,
      dbcsTables: tables ? () => tables() : undefined,
    },
    (events) => {
      transport = new Fake(events);
      return transport;
    },
  );
  return { controller, statuses, transport: () => transport as Fake };
}

describe('SessionController double-byte beta', () => {
  it('negotiates IBM-5555-C01 with the language, shows a double-byte screen and saves a whole trace', async () => {
    const h = harness({ dbcs: true, dbcsCodePage: 930, screenSize: '27x132', deviceName: 'DBCS1' }, () => cp930);
    await h.controller.connect();
    const t = h.transport();
    const IAC = 255;
    const SB = 250;
    const SE = 240;
    t.events.data(Uint8Array.from([IAC, 253, 24, IAC, 253, 39, IAC, SB, 24, 1, IAC, SE, IAC, SB, 39, 1, IAC, SE]));
    // A screen: SO, a Japanese character, SI.
    const ri = readUcmFixture(930).find((e) => e.flag === 0 && e.code === 0x65e5);
    const bytes = bytesToHex([0x0e, ...(ri?.bytes ?? []), 0x0f]);
    t.events.data(frame('04110000' + '110101' + bytes + '04520000'));
    await new Promise((r) => setTimeout(r, 0));
    const trace = h.controller.exportTrace() as {
      term: string;
      negotiated: string[];
      records: number;
      dbcs?: { codePage: number };
      events: Array<{ dir: string; hex: string }>;
    };
    expect(trace.term).toBe('IBM-5555-C01');
    expect(trace.negotiated).toEqual(expect.arrayContaining(['TERMINAL-TYPE IBM-5555-C01', 'NEW-ENVIRON IBMIGCFEAT=2424J4', 'NEW-ENVIRON KBDTYPE=JKB', 'NEW-ENVIRON CODEPAGE=290', 'NEW-ENVIRON CHARSET=1172']));
    expect(trace.dbcs?.codePage).toBe(930);
    expect(trace.records).toBe(1);
    // every byte of the exchange is in the trace: the host's negotiation, our answers, the record
    const inbound = trace.events.filter((e) => e.dir === 'in').map((e) => e.hex).join('');
    expect(inbound).toContain(bytes);
    expect(trace.events.filter((e) => e.dir === 'out').length).toBeGreaterThanOrEqual(3);
    // and the 5555 type, in ASCII, is in what we sent
    const out = trace.events.filter((e) => e.dir === 'out').map((e) => e.hex).join('');
    expect(out).toContain(bytesToHex(Array.from('IBM-5555-C01', (c) => c.charCodeAt(0))));
  });

  it('a double-byte trace is not cut at the normal limit', async () => {
    const h = harness({ dbcs: true, dbcsCodePage: 937 }, () => cp937);
    await h.controller.connect();
    for (let i = 0; i < 6000; i++) h.transport().events.data(Uint8Array.from([255, 241]));
    const trace = h.controller.exportTrace() as { events: unknown[] };
    expect(trace.events.length).toBeGreaterThan(5000);
  });

  it('says so and stays disconnected when the tables cannot be loaded', async () => {
    const h = harness({ dbcs: true, dbcsCodePage: 933 }, () => {
      throw new Error('no such file');
    });
    await h.controller.connect();
    expect(h.statuses[h.statuses.length - 1]?.status).toBe('disconnected');
    expect(h.statuses[h.statuses.length - 1]?.detail).toContain('Double-byte display (beta)');
  });

  it('with the beta off the session is the single-byte one and the tables are never asked for', async () => {
    let asked = 0;
    const h = harness({ dbcs: false, screenSize: '27x132' }, () => {
      asked += 1;
      return cp930;
    });
    await h.controller.connect();
    h.transport().events.data(Uint8Array.from([255, 253, 24, 255, 250, 24, 1, 255, 240]));
    expect(asked).toBe(0);
    expect((h.controller.exportTrace() as { term: string }).term).toBe('IBM-3477-FC');
  });

  it('the desktop loader hands the controller the tables the page has read, and nothing before', async () => {
    expect(() => loadDbcsTables(939)).toThrow('not loaded');
    // without the broker's preload the controller stays disconnected and says so
    const early = harness({ dbcs: true, dbcsCodePage: 939 });
    await early.controller.connect();
    expect(early.statuses[early.statuses.length - 1]?.status).toBe('disconnected');
    expect(early.statuses[early.statuses.length - 1]?.detail).toContain('Double-byte display (beta)');
    // after the page has loaded the script, the default path of the controller works
    await loadIntoPage(939, async () => {
      (globalThis as Record<string, unknown>).__dbcsTables939 = cp939;
    });
    expect(loadDbcsTables(939).sb.length).toBe(256);
    const h = harness({ dbcs: true, dbcsCodePage: 939 });
    await h.controller.connect();
    expect(h.statuses.some((s) => s.status === 'connecting')).toBe(true);
    expect((h.controller.exportTrace() as { term: string }).term).toBe('IBM-5555-C01');
  });

  it('the trace of a double-byte session blanks what is typed into a non-display field', async () => {
    const asked: string[] = [];
    const profile: TerminalSettings = { ...SETTINGS_DEFAULTS, host: 'pub400.com', port: 23, dbcs: true, dbcsCodePage: 939, autoSignon: true, signonUser: 'user1' };
    let transport: Fake | undefined;
    const controller = new SessionController(
      profile,
      {
        screen: () => undefined,
        status: () => undefined,
        alarm: () => undefined,
        log: () => undefined,
        dbcsTables: () => cp939,
        password: async () => {
          asked.push('x');
          return 's3cret';
        },
      },
      (events) => (transport = new Fake(events)),
    );
    await controller.connect();
    // two entry fields, the second one non-display: the shape of a sign-on screen
    transport?.events.data(frame('04110008' + '11060a' + '1d4000200010' + '11070a' + '1d4000270010' + '04520000'));
    await new Promise((r) => setTimeout(r, 0));
    expect(asked.length).toBe(1);
    const enc = (t: string): string => bytesToHex(Array.from(t, (c) => cp939.sb.indexOf(c)));
    const wire = (transport?.writes ?? []).map((b) => bytesToHex(b)).join(' ');
    expect(wire).toContain(enc('s3cret'));
    const trace = controller.exportTrace() as { events: Array<{ dir: string; hex: string }> };
    const out = trace.events.filter((ev) => ev.dir === 'out').map((ev) => ev.hex).join(' ');
    expect(out).toContain(enc('user1'));
    expect(out).not.toContain(enc('s3cret'));
    expect(out).toContain('40'.repeat(6));
  });
});
