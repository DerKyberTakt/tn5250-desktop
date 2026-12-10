import { describe, expect, it } from 'vitest';
import { Session5250 } from '../../src/engine/session';
import { SETTINGS_DEFAULTS, type TerminalSettings } from '../../src/shared/settings';
import { buildDiagnosticReport, reportFileName, safeNegotiated, LEFT_OUT, PRIVACY_SENTENCE, type DiagnosticInput } from '../../src/desktop/diagnosticReport';

const profile: TerminalSettings = { ...SETTINGS_DEFAULTS, name: 'Payroll Prod', host: 'ibmi.example.com', port: 992, tls: true, signonUser: 'TESTUSER', deviceName: 'KYTEST01', codePage: 1027, dbcs: true, dbcsCodePage: 939 };

const base = (over: Partial<DiagnosticInput> = {}): DiagnosticInput => ({
  generated: new Date(2026, 10, 29, 19, 5),
  appVersion: '0.3.8',
  platform: 'windows',
  userAgent: 'Mozilla/5.0 Edg/120',
  language: 'ja-JP',
  locale: 'ja-JP',
  profile,
  status: 'connected',
  statusDetail: 'ibmi.example.com:992 as TESTUSER',
  screenText: 'Sign On\nUser . . . . . TESTUSER',
  trace: { description: 'TN5250 trace (IBM-5555-C01) - Payroll Prod', port: 992, term: 'IBM-5555-C01', negotiated: ['TERMINAL-TYPE IBM-5555-C01', 'NEW-ENVIRON DEVNAME=KYTEST01', 'NEW-ENVIRON CHARSET=1172'], records: 1, events: [{ t: 0, dir: 'in', hex: 'aabb' }] },
  ...over,
});

describe('buildDiagnosticReport', () => {
  it('the state of the input method, when the program reports it', () => {
    const on = buildDiagnosticReport(base({ ime: ['Now: focus window Chrome_WidgetWin_1; keyboard layout 0411; input method open 1; conversion mode 0x19', 'Last switch by field type: none in this run'] }));
    expect(on).toContain('Input method: Now: focus window Chrome_WidgetWin_1; keyboard layout 0411; input method open 1; conversion mode 0x19');
    expect(on).toContain('Input method: Last switch by field type: none in this run');
    expect(buildDiagnosticReport(base())).toContain('Input method: not reported on this system');
  });

  it('prints a double-byte screen without the second-cell markers and says where the device name still is', () => {
    const text = buildDiagnosticReport(base({ screenText: 'MENU 管￿理￿ 1' }));
    expect(text).toContain('MENU 管理 1');
    expect(text).not.toContain('￿');
    expect(text).toContain(`Device name: ${LEFT_OUT} here; the trace below holds it in the bytes sent to the host`);
  });

  it('leaves out host, user, device name and connection title everywhere but the screen text', () => {
    const text = buildDiagnosticReport(base({ screenText: '' }));
    for (const secret of ['ibmi.example.com', 'TESTUSER', 'KYTEST01', 'Payroll Prod']) expect(text).not.toContain(secret);
    expect(text).toContain(`Host name: ${LEFT_OUT}`);
    expect(text).toContain(`Device name: ${LEFT_OUT}`);
    expect(text).toContain(`Connection title: ${LEFT_OUT}`);
    expect(text).toContain('NEW-ENVIRON DEVNAME=(left out)');
    expect(text).toContain('Port: 992');
    expect(text).toContain('TLS: on');
    expect(text).toContain('Host code page: 1027');
    expect(text).toContain('Character set: 1172');
    expect(text).toContain('Double-byte language / code page: 939');
  });

  it('starts with the header and the privacy sentence, then the program block', () => {
    const lines = buildDiagnosticReport(base()).split('\n');
    expect(lines[0]).toMatch(/diagnostic report/);
    expect(lines[1]).toBe(PRIVACY_SENTENCE);
    expect(lines.join('\n')).toContain('App version: 0.3.8');
    expect(lines.join('\n')).toContain('navigator.language: ja-JP');
  });

  it('states the double-byte table status: loaded, failed with the error, not requested yet, not used', () => {
    expect(buildDiagnosticReport(base({ dbcsTables: { codePage: 939, script: 'dist/desktop/dbcs/cp939.js', loaded: true } }))).toContain('Tables: requested dist/desktop/dbcs/cp939.js; loaded');
    expect(buildDiagnosticReport(base({ dbcsTables: { codePage: 939, script: 'dist/desktop/dbcs/cp939.js', loaded: false, error: 'dbcs/cp939.js could not be loaded' } }))).toContain('NOT loaded: dbcs/cp939.js could not be loaded');
    expect(buildDiagnosticReport(base())).toContain('not loaded yet');
    expect(buildDiagnosticReport(base({ profile: { ...profile, dbcs: false } }))).toContain('not used');
  });

  it('works with an empty trace and a refused connection', () => {
    const text = buildDiagnosticReport(base({ trace: undefined, screenText: '', status: 'disconnected', statusDetail: 'connection refused by ibmi.example.com' }));
    expect(text).toContain('(no trace');
    expect(text).toContain('(no screen yet)');
    expect(text).toContain('Connection state: disconnected - connection refused by (left out)');
    expect(text).not.toContain('ibmi.example.com');
  });

  it('keeps the screen text and the full trace', () => {
    const text = buildDiagnosticReport(base());
    expect(text).toContain('User . . . . . TESTUSER');
    expect(text).toContain('"hex": "aabb"');
    expect(text.indexOf('== Current screen')).toBeLessThan(text.indexOf('== Trace'));
  });

  it('names the file by local date and time', () => {
    expect(reportFileName(new Date(2026, 10, 29, 7, 5))).toBe('tn5250-report-20261129-0705.txt');
  });
});

describe('no password in the negotiation or the report', () => {
  it('a real session never announces a user or password variable', () => {
    const sent: Uint8Array[] = [];
    const s = new Session5250({ codePage: 37, deviceName: 'DEV1' }, { send: (b) => sent.push(b) });
    // The host asks for terminal type and for NEW-ENVIRON, listing the sign-on variables too.
    const ask = [255, 253, 24, 255, 253, 39, 255, 250, 24, 1, 255, 240, 255, 250, 39, 1, 0, 'USER'.charCodeAt(0), 0, 3, ...Array.from('IBMRSEED', (c) => c.charCodeAt(0)), 255, 240];
    s.feed(Uint8Array.from(ask));
    const wire = Buffer.concat(sent.map((b) => Buffer.from(b))).toString('latin1');
    expect(wire).not.toMatch(/IBMRSEED|IBMSUBSPW|PASSWORD|USERID/);
    expect(s.negotiation().some((l) => /PASSWORD|IBMSUBSPW|IBMRSEED|USER=/i.test(l))).toBe(false);
  });

  it('safeNegotiated blanks the value of any user or password variable', () => {
    expect(safeNegotiated(['NEW-ENVIRON USER=bob', 'NEW-ENVIRON IBMSUBSPW=x', 'NEW-ENVIRON KBDTYPE=JPB'])).toEqual([`NEW-ENVIRON USER=${LEFT_OUT}`, `NEW-ENVIRON IBMSUBSPW=${LEFT_OUT}`, 'NEW-ENVIRON KBDTYPE=JPB']);
  });
});
