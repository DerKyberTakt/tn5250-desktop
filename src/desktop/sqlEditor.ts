/**
 * The Run SQL Scripts editor: CodeMirror 6 with the Db2 for i dialect (sqlDialect.ts).
 * SqlTab talks to this small wrapper (value, selection, focus) and never to the
 * EditorView, so the rest of the tab reads as it did with the textarea.
 *
 * Colours come from CSS variables (sql.css: --sql-kw, --sql-fn, ...), so light, dark
 * and user themes flow through. CodeMirror injects its own style sheets; the page's
 * CSP allows them through EDITOR_STYLE_NONCE (static/index.html).
 */
import { acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionSource } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, bracketMatching, indentUnit, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { EditorState, Prec, RangeSetBuilder, StateEffect, StateField, type Extension, type RangeSet } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  GutterMarker,
  MatchDecorator,
  ViewPlugin,
  drawSelection,
  gutter,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import type { Tree } from '@lezer/common';
import { highlightTree, tagHighlighter, tags as t } from '@lezer/highlight';
import { clLanguage, shellLanguage } from './langModes';
import { SERVICE_REFERENCE, db2iLanguage } from './sqlDialect';
import { asksForHelp, statementMarks, type StatementMark } from './sqlScript';

/** The nonce the page's Content-Security-Policy grants to the editor's style sheets. */
export const EDITOR_STYLE_NONCE = 'tn5250-editor';

export interface SqlEditorOptions {
  placeholder?: string;
  /** The document changed (typing, paste, undo, setScript). */
  onChange?: () => void;
  /** Shortcuts the tab owns: Ctrl+R, Ctrl+Shift+R, Ctrl+Alt+R, Ctrl+S (Cmd on macOS). */
  /** help: Enter on a line that says /help (the line is taken out again; the examples are the answer). */
  keys?: Partial<Record<'run' | 'runAll' | 'save' | 'newScript' | 'help', () => void>>;
  /** The cursor moved or the document changed: for the status line (Lines, Ln, Col). */
  onCursor?: (at: EditorPosition) => void;
}

/**
 * One script as the editor holds it: its text, its selection and its undo history. A tab
 * with several scripts keeps one of these for each and shows one at a time.
 */
export type EditorDocument = EditorState;

export function documentText(doc: EditorDocument): string {
  return doc.doc.toString();
}

/** The size of the document and where the cursor is, counted from 1. */
export interface EditorPosition {
  lines: number;
  line: number;
  col: number;
}

function positionOf(state: EditorState): EditorPosition {
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  return { lines: state.doc.lines, line: line.number, col: head - line.from + 1 };
}

/** Syntax colours by token kind, for every language the app edits; the variables are defined in sql.css. */
export const codeHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.operatorKeyword], color: 'var(--sql-kw)' },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: 'var(--sql-type)' },
  { tag: [t.standard(t.name), t.function(t.variableName), t.function(t.propertyName), t.macroName], color: 'var(--sql-fn)' },
  { tag: [t.string, t.special(t.string), t.regexp, t.attributeValue], color: 'var(--sql-str)' },
  { tag: [t.number, t.bool, t.null, t.atom, t.literal], color: 'var(--sql-num)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--sql-comment)', fontStyle: 'italic' },
  { tag: [t.operator, t.punctuation, t.separator], color: 'var(--sql-op)' },
  { tag: [t.special(t.name), t.variableName, t.propertyName, t.attributeName, t.labelName], color: 'var(--sql-var)' },
  { tag: [t.meta, t.processingInstruction, t.annotation], color: 'var(--sql-cmd)' },
  { tag: t.heading, fontWeight: 'bold', color: 'var(--sql-kw)' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strong, fontWeight: 'bold' },
  { tag: t.link, textDecoration: 'underline', color: 'var(--sql-fn)' },
  { tag: t.invalid, color: 'var(--sql-err)' },
]);

/** The editor chrome, in the app's own variables. */
export const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--vscode-editor-background)',
    color: 'var(--vscode-editor-foreground, var(--vscode-foreground))',
    fontSize: '13px',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--vscode-editor-font-family, Consolas, monospace)',
    lineHeight: '1.4',
  },
  '.cm-content': { padding: '6px 0', caretColor: 'var(--vscode-editor-foreground, var(--vscode-foreground))' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--vscode-editor-foreground, var(--vscode-foreground))' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--sql-selection)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--chrome-bg)',
    color: 'var(--sql-gutter)',
    borderRight: '1px solid var(--chrome-border)',
  },
  '.cm-activeLine': { backgroundColor: 'var(--sql-active-line)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--sql-active-line)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--sql-match)' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--sql-match)', outline: '1px solid var(--chrome-border)' },
  '.cm-sql-service': { color: 'var(--sql-fn)' },
  '.cm-running': { backgroundColor: 'var(--sql-running)' },
  '.cm-cl-line': { backgroundColor: 'var(--sql-cmd-bg)' },
  '.cm-cl-prefix': { color: 'var(--sql-cmd)', fontWeight: '600' },
  '.cm-placeholder': { color: 'var(--sql-gutter)' },
  '.cm-panels': { backgroundColor: 'var(--chrome-bg)', color: 'var(--vscode-foreground)', borderColor: 'var(--chrome-border)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--chrome-border)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--chrome-border)' },
  '.cm-panel input, .cm-panel button': { font: 'inherit' },
  '.cm-tooltip': { backgroundColor: 'var(--chrome-bg)', color: 'var(--vscode-foreground)', border: '1px solid var(--chrome-border)' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--sql-selection)', color: 'inherit' },
});

const clLine = Decoration.line({ class: 'cm-cl-line' });
const clPrefix = Decoration.mark({ class: 'cm-cl-prefix' });
const tokenMarks = new Map<string, Decoration>();

function tokenMark(classes: string): Decoration {
  let d = tokenMarks.get(classes);
  if (!d) {
    d = Decoration.mark({ class: classes });
    tokenMarks.set(classes, d);
  }
  return d;
}

/**
 * The `CL:` / `QSH:` lines of a script: tinted as a whole with the prefix in bold, and the
 * command after the prefix coloured by the CL mode (a QSH line by the shell mode), the SQL
 * grammar knowing nothing about either.
 */
function commandLineDecorations(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = view.state.doc.lineAt(pos);
      const m = /^(\s*)(CL|QSH|PASE):/i.exec(line.text);
      if (m) {
        b.add(line.from, line.from, clLine);
        b.add(line.from + m[1]!.length, line.from + m[0].length, clPrefix);
        const body = line.text.slice(m[0].length).replace(/;\s*$/, '');
        const base = line.from + m[0].length;
        const lang = m[2]!.toUpperCase() === 'CL' ? clLanguage : shellLanguage;
        highlightTree(lang.parser.parse(body), tokenClasses, (s, e, classes) => b.add(base + s, base + e, tokenMark(classes)));
      }
      pos = line.to + 1;
    }
  }
  return b.finish();
}

const commandLines = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = commandLineDecorations(view);
    }
    update(u: ViewUpdate): void {
      if (u.docChanged || u.viewportChanged) this.decorations = commandLineDecorations(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);

/** The statement on its way to the host: tinted until its answer is in (SqlEditor.showRunning). */
const setRunning = StateEffect.define<{ from: number; to: number } | null>();
const runningMark = Decoration.mark({ class: 'cm-running' });
const runningField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setRunning)) deco = e.value && e.value.to > e.value.from ? Decoration.set([runningMark.range(e.value.from, e.value.to)]) : Decoration.none;
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** Token classes for text highlighted outside an editor (the Output pane's echo); styled in sql.css. */
const tokenClasses = tagHighlighter([
  { tag: t.keyword, class: 'sq-kw' },
  { tag: t.typeName, class: 'sq-type' },
  { tag: t.standard(t.name), class: 'sq-fn' },
  { tag: [t.string, t.special(t.string)], class: 'sq-str' },
  { tag: [t.number, t.bool, t.null], class: 'sq-num' },
  { tag: t.comment, class: 'sq-comment' },
  { tag: t.operator, class: 'sq-op' },
  { tag: t.special(t.name), class: 'sq-var' },
]);

/** SQL text with its syntax colours as spans, the same colours as the editor, for the Output pane. */
export function highlightedSql(text: string): DocumentFragment {
  return highlighted(text, db2iLanguage().language);
}

/** A CL or QSH command line coloured by its mode, for the Output pane. */
export function highlightedCommand(text: string, kind: 'cl' | 'qsh' | 'pase'): DocumentFragment {
  return highlighted(text, kind === 'cl' ? clLanguage : shellLanguage);
}

function highlighted(text: string, lang: { parser: { parse(text: string): Tree } }): DocumentFragment {
  const frag = document.createDocumentFragment();
  let pos = 0;
  const plain = (to: number): void => {
    if (to > pos) frag.append(document.createTextNode(text.slice(pos, to)));
    pos = to;
  };
  highlightTree(lang.parser.parse(text), tokenClasses, (from, to, classes) => {
    plain(from);
    const span = document.createElement('span');
    span.className = classes;
    span.textContent = text.slice(from, to);
    frag.append(span);
    pos = to;
  });
  plain(text.length);
  return frag;
}

const serviceMark = Decoration.mark({ class: 'cm-sql-service' });

/** `QSYS2.SYSTABLES` and friends, coloured like built-ins (not inside comments or strings). */
const serviceMatcher = new MatchDecorator({
  regexp: SERVICE_REFERENCE,
  decoration: (_m, view, pos) => (/Comment|String/.test(syntaxTree(view.state).resolveInner(pos, 1).name) ? null : serviceMark),
});

const serviceReferencesPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = serviceMatcher.createDeco(view);
    }
    update(u: ViewUpdate): void {
      this.decorations = serviceMatcher.updateDeco(u, this.decorations);
    }
  },
  { decorations: (v) => v.decorations },
);

/**
 * The first column of the editor, left of the line numbers: on the line a statement starts
 * on, what it is. SQL goes to the database server, CL is run as a command, QSH is a shell
 * line; the three are told apart by the text (runKind.ts), and this column shows how a line
 * was read before it is run.
 */
class KindMarker extends GutterMarker {
  constructor(readonly kind: StatementMark) {
    super();
  }

  override eq(other: GutterMarker): boolean {
    return other instanceof KindMarker && other.kind === this.kind;
  }

  override toDOM(): Node {
    const mark = document.createElement('span');
    mark.className = `sq-kind sq-kind-${this.kind}`;
    mark.textContent = this.kind.toUpperCase();
    return mark;
  }
}

const KIND_MARKERS: Record<StatementMark, KindMarker> = { sql: new KindMarker('sql'), cl: new KindMarker('cl'), qsh: new KindMarker('qsh') };

function kindMarkers(state: EditorState): RangeSet<GutterMarker> {
  const builder = new RangeSetBuilder<GutterMarker>();
  for (const mark of statementMarks(state.doc.toString())) {
    if (mark.line > state.doc.lines) break;
    const from = state.doc.line(mark.line).from;
    builder.add(from, from, KIND_MARKERS[mark.kind]);
  }
  return builder.finish();
}

const kindField = StateField.define<RangeSet<GutterMarker>>({
  create: kindMarkers,
  update: (marks, tr) => (tr.docChanged ? kindMarkers(tr.state) : marks),
});

const kindGutter: Extension = [
  kindField,
  gutter({
    class: 'cm-kind-gutter',
    markers: (view) => view.state.field(kindField),
    // The column is as wide as its widest word from the start: it does not jump when the first statement is typed.
    initialSpacer: () => KIND_MARKERS.qsh,
  }),
];

/**
 * The completions of the language (its keywords, the catalog names), but none on a line that
 * starts with "/": that is /help or a path, and SQL words offered there get in the way of
 * Enter. The language registers a few sources; each is asked through one of these.
 */
const languageSource =
  (i: number): CompletionSource =>
  (context) => {
    if (/^\s*\//.test(context.state.doc.lineAt(context.pos).text)) return null;
    const source = context.state.languageDataAt<CompletionSource>('autocomplete', context.pos)[i];
    return source ? source(context) : null;
  };

/** Everything but the per-instance pieces (placeholder, keys, change listener). */
export function sqlEditorExtensions(): Extension[] {
  return [
    db2iLanguage(),
    syntaxHighlighting(codeHighlight),
    editorTheme,
    commandLines,
    serviceReferencesPlugin,
    runningField,
    kindGutter,
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    history(),
    drawSelection(),
    bracketMatching(),
    closeBrackets(),
    highlightSelectionMatches(),
    autocompletion({ override: [0, 1, 2, 3].map(languageSource) }),
    EditorState.tabSize.of(4),
    indentUnit.of('    '),
    // Tab takes the completion on offer (as VS Code does); with none open it indents.
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap, ...completionKeymap, { key: 'Tab', run: acceptCompletion }, indentWithTab]),
    EditorView.cspNonce.of(EDITOR_STYLE_NONCE),
  ];
}

export class SqlEditor {
  /** The host element (class `sql-editor`); the tab places and sizes it. */
  readonly element: HTMLDivElement;
  private readonly view: EditorView;
  private readonly extensions: Extension[];

  constructor(opts: SqlEditorOptions = {}) {
    this.element = document.createElement('div');
    this.element.className = 'sql-editor';
    const own: Extension[] = [];
    if (opts.placeholder) own.push(placeholder(opts.placeholder));
    if (opts.onChange) {
      const onChange = opts.onChange;
      own.push(
        EditorView.updateListener.of((u) => {
          if (u.docChanged) onChange();
        }),
      );
    }
    if (opts.onCursor) {
      const onCursor = opts.onCursor;
      own.push(
        EditorView.updateListener.of((u) => {
          if (u.docChanged || u.selectionSet) onCursor(positionOf(u.state));
        }),
      );
    }
    const k = opts.keys ?? {};
    const bind = (key: string, fn?: () => void) =>
      fn
        ? [
            {
              key,
              run: () => {
                fn();
                return true;
              },
            },
          ]
        : [];
    const help = k.help;
    const helpKey = help
      ? [
          {
            key: 'Enter',
            run: (view: EditorView): boolean => {
              const sel = view.state.selection.main;
              const line = view.state.doc.lineAt(sel.head);
              if (!sel.empty || !asksForHelp(line.text)) return false;
              view.dispatch({ changes: { from: line.from, to: line.to, insert: '' }, selection: { anchor: line.from } });
              help();
              return true;
            },
          },
        ]
      : [];
    own.push(Prec.highest(keymap.of([...bind('Mod-r', k.run), ...bind('Mod-Shift-r', k.runAll), ...bind('Mod-s', k.save), ...bind('Mod-n', k.newScript), ...helpKey])));
    this.extensions = [...sqlEditorExtensions(), ...own];
    this.view = new EditorView({ parent: this.element, state: this.newDocument() });
  }

  /** A document of its own (text, selection, undo history) that this editor can show. */
  newDocument(text = ''): EditorDocument {
    return EditorState.create({ doc: text, extensions: this.extensions });
  }

  /** The document on show. Setting another one keeps each one's undo history apart. */
  get document(): EditorDocument {
    return this.view.state;
  }

  set document(doc: EditorDocument) {
    this.view.setState(doc);
  }

  get value(): string {
    return this.view.state.doc.toString();
  }

  set value(text: string) {
    this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: text } });
  }

  position(): EditorPosition {
    return positionOf(this.view.state);
  }

  /** The main selection as offsets (start = end when there is just a cursor). */
  selection(): { start: number; end: number } {
    const { from, to } = this.view.state.selection.main;
    return { start: from, end: to };
  }

  /** Selects the statement and tints it while it runs (the selection stays when the tint goes). */
  showRunning(from: number, to: number): void {
    const end = Math.min(to, this.view.state.doc.length);
    const start = Math.max(0, Math.min(from, end));
    this.view.dispatch({ selection: { anchor: start, head: end }, effects: [setRunning.of({ from: start, to: end }), EditorView.scrollIntoView(start, { y: 'nearest' })] });
  }

  clearRunning(): void {
    this.view.dispatch({ effects: setRunning.of(null) });
  }

  /** Puts the cursor at an offset (for tests and for "hand over a statement"). */
  setCursor(pos: number): void {
    const p = Math.max(0, Math.min(pos, this.view.state.doc.length));
    this.view.dispatch({ selection: { anchor: p } });
  }

  focus(): void {
    this.view.focus();
  }

  destroy(): void {
    this.view.destroy();
  }
}
