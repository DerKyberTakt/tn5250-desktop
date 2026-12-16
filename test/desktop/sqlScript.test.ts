import { describe, expect, it } from 'vitest';
import { splitStatements, statementLabel, statementMarks, statementsFrom, statementsIn } from '../../src/desktop/sqlScript';

const script = [
  '-- customers of one rep',
  "SELECT * FROM MYLIB.CUST WHERE REP = 'A;B' AND NOTE <> 'it''s;'; -- trailing",
  'CL: DSPLIBL;',
  'cl: WRKACTJOB',
  'QSH: cd /home; ls -l | head -5',
  '/* a block; comment */',
  'UPDATE MYLIB.CUST',
  '   SET X = 1',
  ' WHERE ID = 2',
  '',
].join('\n');

describe('splitStatements', () => {
  it('splits on semicolons outside quotes and comments, and reads CL: lines', () => {
    const s = splitStatements(script);
    expect(s.map((x) => [x.kind, x.text])).toEqual([
      ['sql', "SELECT * FROM MYLIB.CUST WHERE REP = 'A;B' AND NOTE <> 'it''s;'"],
      ['cl', 'DSPLIBL'],
      ['cl', 'WRKACTJOB'],
      ['qsh', 'cd /home; ls -l | head -5'],
      ['sql', 'UPDATE MYLIB.CUST\n   SET X = 1\n WHERE ID = 2'],
    ]);
    expect(s.map((x) => x.line)).toEqual([2, 3, 4, 5, 7]);
    expect(statementLabel(s[3]!)).toBe('QSH: cd /home; ls -l | head -5');
    expect(script.slice(s[0]!.start, s[0]!.end)).toBe("SELECT * FROM MYLIB.CUST WHERE REP = 'A;B' AND NOTE <> 'it''s;'");
  });

  it('tells CL and Qshell lines without a prefix, with continuations', () => {
    const s = splitStatements(['DSPLIBL OUTPUT(*PRINT);', 'CHGCURLIB +', '   CURLIB(QGPL)', 'ls -l /tmp \\', '  /home', "SELECT 1 FROM sysibm.sysdummy1;", 'CALL PGM(QGPL/HELLO)', "CALL QSYS2.QCMDEXC('DSPLIBL');"].join('\n'));
    expect(s.map((x) => [x.kind, x.text, x.why])).toEqual([
      ['cl', 'DSPLIBL OUTPUT(*PRINT)', 'CL verb DSPLIBL'],
      ['cl', 'CHGCURLIB CURLIB(QGPL)', 'CL verb CHGCURLIB'],
      ['qsh', 'ls -l /tmp /home', 'shell command ls'],
      ['sql', 'SELECT 1 FROM sysibm.sysdummy1', 'SQL keyword SELECT'],
      ['cl', 'CALL PGM(QGPL/HELLO)', 'CL CALL'],
      ['sql', "CALL QSYS2.QCMDEXC('DSPLIBL')", 'SQL CALL'],
    ]);
    expect(s.map((x) => x.line)).toEqual([1, 2, 4, 6, 7, 8]);
  });

  it('handles an unterminated last statement, double quotes and empty input', () => {
    expect(splitStatements('SELECT 1 FROM "MY;TABLE"').map((x) => x.text)).toEqual(['SELECT 1 FROM "MY;TABLE"']);
    expect(splitStatements('  ;; -- nothing\n')).toEqual([]);
    expect(splitStatements('')).toEqual([]);
  });
});

describe('picking statements by position', () => {
  const s = splitStatements(script);

  it('a caret picks the statement it is in; a selection picks what it touches', () => {
    const inFirst = script.indexOf('WHERE REP');
    expect(statementsIn(s, inFirst, inFirst, script).map((x) => x.kind)).toEqual(['sql']);
    // Just after the semicolon, on the same line: still that statement.
    const afterSemicolon = script.indexOf("s;';") + 4;
    expect(statementsIn(s, afterSemicolon, afterSemicolon, script).map((x) => x.kind)).toEqual(['sql']);
    // On the comment line above everything: nothing.
    expect(statementsIn(s, 3, 3, script)).toEqual([]);
    const from = script.indexOf('DSPLIBL');
    const to = script.indexOf('UPDATE') + 3;
    expect(statementsIn(s, from, to, script).map((x) => x.text.split(/\s/)[0])).toEqual(['DSPLIBL', 'WRKACTJOB', 'cd', 'UPDATE']);
  });

  it('run from cursor takes the statement under the caret and everything after', () => {
    expect(statementsFrom(s, script.indexOf('WRKACTJOB'), script).map((x) => x.kind)).toEqual(['cl', 'qsh', 'sql']);
    expect(statementsFrom(s, 0, script).length).toBe(5);
    // The caret at the very end is inside the unterminated last statement.
    expect(statementsFrom(s, script.length, script).map((x) => x.kind)).toEqual(['sql']);
    // Nothing runnable after the caret: a trailing comment line.
    const tail = 'SELECT 1 FROM SYSIBM.SYSDUMMY1;\n-- done\n';
    expect(statementsFrom(splitStatements(tail), tail.indexOf('done'), tail)).toEqual([]);
  });

  it('labels are one line and shortened', () => {
    expect(statementLabel(s[4]!)).toBe('UPDATE MYLIB.CUST SET X = 1 WHERE ID = 2');
    expect(statementLabel(s[1]!)).toBe('CL: DSPLIBL');
    expect(statementLabel(s[0]!, 20)).toHaveLength(20);
  });
});

describe('splitStatements: a shell line the classifier tells by its shape', () => {
  it('a hyphenated command with empty quotes is one Qshell line, between two others', () => {
    const src = 'ssh -V\nssh-keygen -t rsa -b 4096 -N "" -C "a-comment" -f /home/jsmith/keys/test_rsa\nls -l /home/jsmith/keys\n';
    const got = splitStatements(src);
    expect(got.map((s) => [s.kind, s.text])).toEqual([
      ['qsh', 'ssh -V'],
      ['qsh', 'ssh-keygen -t rsa -b 4096 -N "" -C "a-comment" -f /home/jsmith/keys/test_rsa'],
      ['qsh', 'ls -l /home/jsmith/keys'],
    ]);
  });
});

describe('what the first column of the editor says', () => {
  it('marks the line every statement starts on with what it is', () => {
    const script = ['SELECT *', '  FROM QSYS2.SYSTABLES;', '', 'DSPLIBL OUTPUT(*PRINT);', 'ls -l /home', 'git status'].join('\n');
    expect(statementMarks(script)).toEqual([
      { line: 1, kind: 'sql' },
      { line: 4, kind: 'cl' },
      { line: 5, kind: 'qsh' },
      { line: 6, kind: 'qsh' },
    ]);
  });

  it('one mark for a line: the first statement on it names it', () => {
    expect(statementMarks('SELECT 1 FROM SYSIBM.SYSDUMMY1; SELECT 2 FROM SYSIBM.SYSDUMMY1;')).toEqual([{ line: 1, kind: 'sql' }]);
  });

  it('/help has none: it is a question to the editor, not a line for the host', () => {
    expect(statementMarks('/help\nls -l /home')).toEqual([{ line: 2, kind: 'qsh' }]);
  });

  it('comments and empty lines have none', () => {
    expect(statementMarks('-- a note\n\n')).toEqual([]);
    expect(statementMarks('')).toEqual([]);
  });
});
