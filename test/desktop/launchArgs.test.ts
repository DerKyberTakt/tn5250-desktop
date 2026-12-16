import { describe, expect, it } from 'vitest';
import { findLaunchSession, parseLaunchArgs } from '../../src/desktop/launchArgs';

describe('the command line of the desktop app', () => {
  it('a bare argument is the target, as it always was', () => {
    expect(parseLaunchArgs(['host.example.com:992'])).toEqual({ demo: false, tls: false, fresh: false, target: 'host.example.com:992' });
    expect(parseLaunchArgs(['--tls', '10.0.0.21']).target).toBe('10.0.0.21');
    expect(parseLaunchArgs(['--tls', '10.0.0.21']).tls).toBe(true);
  });

  it('every spelling of the session option names the same target', () => {
    for (const args of [['--session=SYSTEM1'], ['--session:SYSTEM1'], ['--session', 'SYSTEM1'], ['/session=SYSTEM1'], ['/SESSION=SYSTEM1'], ['/session', 'SYSTEM1']]) {
      expect(parseLaunchArgs(args).target).toBe('SYSTEM1');
    }
  });

  it('a name with blanks, with or without its quotes', () => {
    expect(parseLaunchArgs(['--session=My system']).target).toBe('My system');
    expect(parseLaunchArgs(['--session="My system"']).target).toBe('My system');
    expect(parseLaunchArgs(['--session', ' My system ']).target).toBe('My system');
  });

  it('the session option wins over a bare argument; the first bare argument counts', () => {
    expect(parseLaunchArgs(['other', '--session=SYSTEM1']).target).toBe('SYSTEM1');
    expect(parseLaunchArgs(['first', 'second']).target).toBe('first');
  });

  it('nothing to open: no target', () => {
    expect(parseLaunchArgs([])).toEqual({ demo: false, tls: false, fresh: false });
    expect(parseLaunchArgs(['--session='])).toEqual({ demo: false, tls: false, fresh: false });
    expect(parseLaunchArgs(['--session'])).toEqual({ demo: false, tls: false, fresh: false });
    expect(parseLaunchArgs(['--demo', '--new', '--unknown'])).toEqual({ demo: true, tls: false, fresh: true });
  });
});

describe('the saved connection a command line names', () => {
  const saved = [
    { name: 'Production', host: 'prod.example.com' },
    { name: 'Test', host: '10.0.0.21' },
    { name: '10.0.0.21', host: 'named-like-a-host.example.com' },
    { host: 'unnamed.example.com' },
  ];

  it('by name, whatever the case', () => {
    expect(findLaunchSession('production', saved)).toBe(0);
    expect(findLaunchSession(' TEST ', saved)).toBe(1);
  });

  it('a name comes before a host of the same text', () => {
    expect(findLaunchSession('10.0.0.21', saved)).toBe(2);
  });

  it('by host when no name matches', () => {
    expect(findLaunchSession('PROD.EXAMPLE.COM', saved)).toBe(0);
    expect(findLaunchSession('unnamed.example.com', saved)).toBe(3);
  });

  it('none', () => {
    expect(findLaunchSession('elsewhere.example.com', saved)).toBe(-1);
    expect(findLaunchSession('', saved)).toBe(-1);
    expect(findLaunchSession('prod', saved)).toBe(-1);
  });
});
