import { errorText, goApp, wailsRuntime, type IfsConnectRequest, type IfsEntry, type IfsProgress } from './bridge';
import { confirmDialog, downloadDialog, keyButton, messageDialog, promptDialog, type DownloadChoice } from './dialogs';
import { actionButton, type ActionIconName, type ActionTone } from './icons';
import { entryIcon } from './ifsIcons';
import { decodeIfs, fromBase64, guessCcsid } from './ifsText';
import { IfsTreeModel, canMoveInto, crumbs, filterTreeRows, foldLevels, joinPath, parentPath, pathCandidates, splitTyped, type TreeNode } from './ifsTree';
import { Glider } from './glider';
import { explainToolError } from './toolErrors';
import { dragHandle, type HandleDrag } from './dragHandle';

/** The path bar shows this many levels; a longer path folds its middle. */
const LEVELS_BEFORE_FOLD = 4;
const CRUMB_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
const CRUMB_HOME = CRUMB_SVG + '<path d="M4 11.5 12 4l8 7.5"/><path d="M6.5 10v9.5h11V10"/><path d="M10 19.5v-5h4v5"/></svg>';
const CRUMB_CARET = CRUMB_SVG + '<path d="m9 6 6 6-6 6"/></svg>';
const CRUMB_MORE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18.5" cy="12" r="1.7"/></svg>';

export interface IfsHost {
  notify(text: string): void;
  log(line: string): void;
  changed(tab: IfsTab): void;
  /** Opens a file of this browser's session in a viewer tab. */
  openViewer(tab: IfsTab, path: string, info: { size: number; modified: string }): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

const join = joinPath;
const parent = parentPath;
/** The MIME type of a drag that starts on our own rows (never set by the operating system). */
const DRAG_TYPE = 'application/x-tn5250-ifs';
/** Whether the folder tree pane is shown; remembered for the next tab of this run. */
let treeShown = true;

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

function typeName(e: IfsEntry): string {
  if (e.symlink) return 'Link';
  if (e.dir) return 'Folder';
  if (e.type === 4) return 'Object';
  const dot = e.name.lastIndexOf('.');
  return dot > 0 ? `${e.name.slice(dot + 1).toUpperCase()} file` : 'File';
}

type SortKey = 'name' | 'size' | 'modified' | 'type';
let transferCounter = 0;
/** What Download... was last told (where to, UTF-8 or not): the dialog opens with it again. */
let lastDownload: DownloadChoice | undefined;

/** An ACS-style Integrated File System browser for one host, over the IBM i file server. */
export class IfsTab {
  readonly frame: HTMLDivElement;
  title: string;
  private session = '';
  private cwd = '/';
  private history: string[] = [];
  private entries: IfsEntry[] = [];
  private selected = new Set<string>();
  private anchor: string | undefined;
  private sort: { key: SortKey; asc: boolean } = { key: 'name', asc: true };
  private readonly headers = new Map<SortKey, HTMLTableCellElement>();
  private readonly searchInput: HTMLInputElement;
  private readonly subtreeButton: HTMLButtonElement;
  /** Lower-case text typed in the search box: the loaded rows are filtered by it at once. */
  private filter = '';
  /** Set while the rows are a host search's hits instead of the folder's entries. */
  private searching: { text: string; subtree: boolean } | undefined;
  private busy = false;

  private readonly pathInput: HTMLInputElement;
  /** Names under the path being typed, as a list to pick from (Tab completes). */
  private readonly completeEl: HTMLUListElement;
  private completeIndex = -1;
  /** Folder listings seen so far, for the path completion (dropped on refresh), and the ones on their way. */
  private readonly listed = new Map<string, IfsEntry[]>();
  private readonly listing = new Map<string, Promise<IfsEntry[]>>();
  private readonly crumbsEl: HTMLDivElement;
  private readonly treeFilter: HTMLInputElement;
  private readonly treeEl: HTMLDivElement;
  private readonly treePane: HTMLDivElement;
  private readonly tree = new IfsTreeModel();
  private readonly body: HTMLTableSectionElement;
  private readonly statusEl: HTMLSpanElement;
  private readonly progressEl: HTMLDivElement;
  private readonly messageEl: HTMLDivElement;
  private readonly buttons: Record<string, HTMLButtonElement> = {};
  private stopProgress: (() => void) | undefined;

  constructor(
    private readonly host: IfsHost,
    readonly request: IfsConnectRequest,
    /** Told whether the sign-on worked (error = why not). */
    private readonly onSignon?: (error?: unknown) => void,
    /** A tab handed over by another window: its session is open already, carry on where it was. */
    private readonly resume?: { session: string; cwd: string; history: string[] },
  ) {
    this.title = `IFS - ${request.host}`;
    this.frame = el('div', 'terminal-frame ifs');
    this.frame.tabIndex = -1;

    const bar = el('div', 'ifs-bar');
    // The icon buttons share their look (and the ring drawn on hover) with the Macros dialog.
    const btn = (key: string, icon: ActionIconName, tone: ActionTone, title: string, run: () => void): HTMLButtonElement => {
      const b = actionButton(icon, title, tone);
      b.addEventListener('click', run);
      this.buttons[key] = b;
      return b;
    };
    bar.append(
      btn('back', 'back', 'blue', 'Back', () => void this.back()),
      btn('up', 'up', 'blue', 'Up one level (Backspace)', () => void this.go(parent(this.cwd))),
      btn('refresh', 'refresh', 'blue', 'Refresh (F5)', () => void this.go(this.cwd, false)),
    );
    // The path: clickable segments; click the pencil (or press Ctrl+L) to type a path.
    const pathBox = el('div', 'ifs-pathbox');
    this.crumbsEl = el('div', 'ifs-crumbs');
    this.crumbsEl.title = 'Click a folder to go there';
    this.pathInput = el('input', 'ifs-path');
    this.pathInput.spellcheck = false;
    this.pathInput.hidden = true;
    this.pathInput.title = 'Type a path: the names under it are offered as you type; Tab completes, Enter goes there';
    this.pathInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const picked = this.completeIndex >= 0 ? this.completeEl.children[this.completeIndex] : undefined;
        if (picked instanceof HTMLElement && picked.dataset.path) {
          this.pathInput.value = picked.dataset.path;
          this.completeIndex = -1;
          void this.offerCompletions();
          return;
        }
        this.editPath(false);
        void this.go(this.pathInput.value);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.editPath(false);
      } else if (e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault();
        this.completeTyped();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = this.completeEl.childElementCount;
        if (n) this.moveCompletion(e.key === 'ArrowDown' ? 1 : -1, n);
      }
    });
    this.pathInput.addEventListener('input', () => void this.offerCompletions());
    this.pathInput.addEventListener('blur', () => {
      // A click in the list must land before the box closes.
      setTimeout(() => {
        if (document.activeElement !== this.pathInput) this.editPath(false);
      }, 120);
    });
    this.completeEl = el('ul', 'ifs-path-complete');
    this.completeEl.hidden = true;
    pathBox.append(this.crumbsEl, this.pathInput, this.completeEl);
    const fav = el('select', 'ifs-fav');
    fav.title = 'Go to';
    for (const [label, p] of [['Go to…', ''], ['Home', `/home/${request.user.toUpperCase()}`], ['/tmp', '/tmp'], ['QSYS.LIB (libraries)', '/QSYS.LIB'], ['QIBM/UserData', '/QIBM/UserData'], ['Root /', '/']] as const) {
      const o = el('option', undefined, label);
      o.value = p;
      fav.append(o);
    }
    fav.addEventListener('change', () => {
      if (fav.value) void this.go(fav.value);
      fav.value = '';
    });
    // Search: typing filters the rows on show; Enter asks the host (the folder, or the whole
    // tree below it), so a folder of tens of thousands of files never comes over in full.
    const searchBox = el('div', 'ifs-searchbox icon-actions');
    this.searchInput = el('input', 'ifs-search');
    this.searchInput.type = 'search';
    this.searchInput.spellcheck = false;
    this.searchInput.placeholder = 'Search names (Enter: ask the host)';
    this.searchInput.title = 'Typing filters the rows on show. Enter searches this folder on the host (* and ? wildcards); Escape clears.';
    this.searchInput.addEventListener('input', () => {
      this.filter = this.searchInput.value.trim().toLowerCase();
      if (!this.filter && this.searching) {
        void this.go(this.cwd, false);
        return;
      }
      this.render();
    });
    this.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void this.search();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.searchInput.value = '';
        this.filter = '';
        if (this.searching) void this.go(this.cwd, false);
        else this.render();
        this.frame.focus();
      }
    });
    this.subtreeButton = actionButton('subtree', 'Search the whole tree below this folder (through the database host server) instead of this folder only', 'blue');
    this.subtreeButton.classList.add('ifs-search-sub');
    this.subtreeButton.setAttribute('aria-pressed', 'false');
    this.subtreeButton.addEventListener('click', () => {
      const on = this.subtreeButton.getAttribute('aria-pressed') !== 'true';
      this.subtreeButton.setAttribute('aria-pressed', String(on));
      this.subtreeButton.classList.toggle('pressed', on);
      if (this.searchInput.value.trim()) void this.search();
      else this.searchInput.focus();
    });
    searchBox.append(this.searchInput, this.subtreeButton);
    bar.append(pathBox, fav);
    const actions = el('div', 'ifs-actions');
    actions.append(
      btn('tree', 'folderTree', 'blue', 'Show or hide the folder tree', () => this.toggleTree()),
      btn('upload', 'exportFile', 'green', 'Upload files from this computer (or drop files on the list)', () => void this.upload([])),
      btn('mkdir', 'newFolder', 'green', 'New folder here', () => void this.mkdir()),
      btn('rename', 'pencil', 'yellow', 'Rename the selected item (F2)', () => void this.rename()),
      btn('delete', 'trash', 'red', 'Delete the selected items (Del)', () => void this.remove()),
      btn('view', 'eye', 'blue', 'Open the selected file in a viewer tab (Enter, double-click)', () => void this.view()),
    );
    this.buttons.tree?.classList.toggle('pressed', treeShown);

    const table = el('table', 'ifs-list');
    const head = el('thead');
    const hr = el('tr');
    for (const [key, label] of [['name', 'Name'], ['size', 'Size'], ['modified', 'Modified'], ['type', 'Type']] as const) {
      const th = el('th', `col-${key}`, label);
      th.title = `Sort by ${label.toLowerCase()} (again: the other way round)`;
      th.append(el('span', 'sort-arrow'));
      th.addEventListener('click', () => {
        this.sort = { key, asc: this.sort.key === key ? !this.sort.asc : true };
        this.markSort();
        this.render();
      });
      this.headers.set(key, th);
      hr.append(th);
    }
    this.markSort();
    head.append(hr);
    this.body = el('tbody');
    table.append(head, this.body);
    const scroller = el('div', 'ifs-scroll');
    this.messageEl = el('div', 'ifs-message');
    this.messageEl.hidden = true;
    scroller.append(table, this.messageEl);
    // The name filter sits on its own row above the headers, so it plainly belongs to the list.
    const filterRow = el('div', 'ifs-filter-row icon-actions');
    filterRow.append(searchBox);
    const listPane = el('div', 'ifs-listpane');
    listPane.append(filterRow, scroller);
    // Dropping rows on the blank part of the list moves nothing; dropping on a folder row does.
    scroller.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes(DRAG_TYPE)) e.preventDefault();
    });

    // Folder tree on the left, a splitter, the list on the right.
    this.treePane = el('div', 'ifs-treepane');
    this.treeFilter = el('input', 'ifs-tree-filter');
    this.treeFilter.type = 'search';
    this.treeFilter.spellcheck = false;
    this.treeFilter.placeholder = 'Filter folders (Enter: ask the host)';
    this.treeFilter.title = 'Typing narrows the tree to the folders whose names contain the text. Enter asks the host for folders below the current one and adds them.';
    this.treeFilter.addEventListener('input', () => this.renderTree());
    this.treeFilter.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void this.searchFolders();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.treeFilter.value = '';
        this.renderTree();
      }
    });
    this.treeEl = el('div', 'ifs-tree');
    this.treeEl.setAttribute('role', 'tree');
    this.treePane.append(this.treeFilter, this.treeEl);
    this.treePane.hidden = !treeShown;
    const vsplit = el('div', 'ifs-vsplit');
    vsplit.title = 'Drag to resize';
    vsplit.hidden = !treeShown;
    dragHandle(vsplit, () => this.treeResize());
    const main = el('div', 'ifs-main');
    main.append(this.treePane, vsplit, listPane);

    const foot = el('div', 'ifs-foot');
    this.statusEl = el('span', 'ifs-status', 'Connecting…');
    this.progressEl = el('div', 'ifs-progress');
    this.progressEl.hidden = true;
    foot.append(this.statusEl, this.progressEl);

    const top = el('div', 'ifs-top icon-actions');
    top.append(bar, actions);
    this.frame.append(top, main, foot);
    // Files dragged in from this computer are taken anywhere on the tab (the window only
    // accepts a drop on an element that says it is a target) and go to the folder on show.
    this.frame.setAttribute('data-file-drop-target', '');
    this.frame.addEventListener('keydown', (e) => this.onKey(e));
    scroller.addEventListener('contextmenu', (e) => this.contextMenu(e));
    this.updateButtons();
    this.renderCrumbs();
    this.renderTree();
  }

  // ---- path, tree -------------------------------------------------------------

  private editPath(on: boolean): void {
    this.pathInput.hidden = !on;
    this.crumbsEl.hidden = on;
    this.completeEl.hidden = true;
    this.completeIndex = -1;
    if (on) {
      this.pathInput.value = this.cwd;
      this.pathInput.focus();
      this.pathInput.select();
    }
  }

  /** The listing of a folder, from what this tab has seen or from the host. */
  private listDir(dir: string): Promise<IfsEntry[]> {
    const known = this.listed.get(dir);
    if (known) return Promise.resolve(known);
    const pending = this.listing.get(dir);
    if (pending) return pending;
    const p = goApp()
      .IfsList(this.session, dir)
      .then((list) => {
        this.listed.set(dir, list);
        return list;
      })
      .finally(() => this.listing.delete(dir));
    this.listing.set(dir, p);
    return p;
  }

  /** Fills the list under the path box with the names that continue what was typed. */
  private async offerCompletions(): Promise<void> {
    const typed = this.pathInput.value;
    const { dir, partial } = splitTyped(typed);
    let entries: IfsEntry[];
    try {
      entries = this.session ? await this.listDir(normalise(dir)) : [];
    } catch {
      entries = [];
    }
    if (this.pathInput.value !== typed || this.pathInput.hidden) return;
    const { names } = pathCandidates(entries, partial);
    this.completeEl.replaceChildren();
    this.completeIndex = -1;
    for (const n of names) {
      const li = el('li', n.dir ? 'folder' : 'file');
      li.append(el('span', `icon ${n.dir ? 'folder' : 'file'}`), el('span', undefined, n.name));
      li.dataset.path = join(normalise(dir), n.name) + (n.dir ? '/' : '');
      li.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.pathInput.value = li.dataset.path ?? '';
        this.pathInput.focus();
        if (n.dir) void this.offerCompletions();
        else {
          this.editPath(false);
          void this.go(parent(li.dataset.path ?? ''));
        }
      });
      this.completeEl.append(li);
    }
    this.completeEl.hidden = !names.length;
  }

  /** Tab: the one name that fits, or as far as the fitting names agree. */
  private completeTyped(): void {
    const typed = this.pathInput.value;
    const { dir, partial } = splitTyped(typed);
    const picked = this.completeIndex >= 0 ? this.completeEl.children[this.completeIndex] : this.completeEl.childElementCount === 1 ? this.completeEl.firstElementChild : undefined;
    if (picked instanceof HTMLElement && picked.dataset.path) {
      this.pathInput.value = picked.dataset.path;
      void this.offerCompletions();
      return;
    }
    const entries = this.listed.get(normalise(dir)) ?? [];
    const { common } = pathCandidates(entries, partial);
    if (common.length > partial.length) {
      this.pathInput.value = join(normalise(dir), common);
      void this.offerCompletions();
    }
  }

  private moveCompletion(step: number, n: number): void {
    this.completeIndex = (this.completeIndex + step + n) % n;
    [...this.completeEl.children].forEach((li, i) => li.classList.toggle('active', i === this.completeIndex));
  }

  /**
   * The path as a row of levels: the root is a house, a long path folds its middle into a "more" key
   * that gives one level back per press, the folder shown carries a mark. A highlight rests on the
   * folder shown and glides to the level under the pointer.
   */
  private renderCrumbs(): void {
    this.crumbsEl.replaceChildren();
    const list = crumbs(this.cwd);
    if (this.crumbsFor !== this.cwd) {
      this.crumbsFor = this.cwd;
      this.crumbsUnfolded = 0;
    }
    const { shown, folded } = foldLevels(list.length, LEVELS_BEFORE_FOLD + this.crumbsUnfolded);
    const sep = (): HTMLSpanElement => {
      const s = el('span', 'sep');
      s.innerHTML = CRUMB_CARET;
      return s;
    };
    shown.forEach((i, at) => {
      const c = list[i];
      if (!c) return;
      if (at > 0) this.crumbsEl.append(sep());
      const b = el('button', `crumb${i === list.length - 1 ? ' current' : ''}${i === 0 ? ' home' : ''}`);
      b.type = 'button';
      b.dataset.path = c.path;
      b.title = c.path;
      if (i === 0) {
        b.innerHTML = CRUMB_HOME;
        b.setAttribute('aria-label', c.path);
      } else {
        b.textContent = c.name;
      }
      b.addEventListener('click', () => void this.go(c.path));
      this.acceptDrops(b, c.path);
      this.crumbsEl.append(b);
      if (at === 0 && folded.length) {
        const more = el('button', 'crumb more');
        more.type = 'button';
        more.innerHTML = CRUMB_MORE;
        const names = folded.map((f) => list[f]?.name ?? '').join(' / ');
        more.title = `Show one more level (${names})`;
        more.setAttribute('aria-label', more.title);
        more.addEventListener('click', () => {
          this.crumbsUnfolded++;
          this.renderCrumbs();
        });
        this.crumbsEl.append(sep(), more);
      }
    });
    if (!this.crumbGlider) {
      const pick = (): HTMLElement | null => this.crumbsEl.querySelector<HTMLElement>('.crumb:hover') ?? this.crumbsEl.querySelector<HTMLElement>('.crumb.current');
      const glider = new Glider(this.crumbsEl, pick);
      this.crumbGlider = glider;
      this.crumbsEl.addEventListener('pointerover', () => glider.sync());
      this.crumbsEl.addEventListener('pointerleave', () => glider.sync());
    }
    // A click on the free space edits the path, as in a file manager.
    this.crumbsEl.onclick = (e) => {
      if (e.target === this.crumbsEl) this.editPath(true);
    };
  }

  /** The folder the path bar was last drawn for, and how many folded levels "more" has given back. */
  private crumbsFor = '';
  private crumbsUnfolded = 0;
  private crumbGlider: Glider | undefined;

  private toggleTree(): void {
    treeShown = !treeShown;
    this.buttons.tree?.classList.toggle('pressed', treeShown);
    this.treePane.hidden = !treeShown;
    const split = this.treePane.nextElementSibling as HTMLElement | null;
    if (split) split.hidden = !treeShown;
    if (treeShown) this.renderTree();
  }

  private treeResize(): HandleDrag {
    const startW = this.treePane.getBoundingClientRect().width;
    return {
      move: (dx) => {
        this.treePane.style.width = `${Math.max(120, Math.min(600, startW + dx))}px`;
      },
    };
  }

  /** Lists the folders above the current one that the tree has only as placeholders (root first). */
  private async loadAncestors(): Promise<void> {
    if (this.treePane.hidden) return;
    for (const c of crumbs(this.cwd).slice(0, -1)) {
      const node = this.tree.find(c.path);
      if (node && !node.listed) await this.loadNode(node);
    }
  }

  /** Lists the sub-folders of a tree node that has not been listed yet. */
  private async loadNode(node: TreeNode): Promise<void> {
    if (!this.session || node.listed || node.loading) return;
    node.loading = true;
    this.renderTree();
    try {
      // One listing per folder: the path completion may have asked for it already.
      let list = this.listed.get(node.path);
      if (!list) {
        const pending = this.listing.get(node.path);
        if (pending) list = await pending;
        else {
          const p = goApp().IfsList(this.session, node.path);
          this.listing.set(node.path, p);
          try {
            list = await p;
          } finally {
            this.listing.delete(node.path);
          }
          this.listed.set(node.path, list);
        }
      }
      this.tree.setChildren(node.path, list.filter((e) => e.dir).map((e) => e.name));
    } catch (err) {
      node.loading = false;
      node.error = errorText(err);
    }
    this.renderTree();
  }

  /** Enter in the tree filter: the host names the folders below the current one; they join the tree. */
  private async searchFolders(): Promise<void> {
    const text = this.treeFilter.value.trim();
    if (!text || !this.session) return;
    this.setBusy(true);
    try {
      const hits = (await goApp().IfsSearch(this.session, this.cwd, text, true)).filter((h) => h.dir);
      for (const h of hits) this.tree.ensurePath(join(this.cwd, h.name));
      this.renderTree();
      this.host.notify(hits.length ? `${hits.length} folder${hits.length === 1 ? '' : 's'} named like "${text}" below ${this.cwd}` : `No folder below ${this.cwd} is named like "${text}"`);
    } catch (err) {
      this.host.notify(errorText(err));
    } finally {
      this.setBusy(false);
    }
  }

  private renderTree(): void {
    if (this.treePane.hidden) return;
    this.treeEl.replaceChildren();
    for (const { node, depth } of filterTreeRows(this.tree.rows(), this.treeFilter.value)) {
      const row = el('div', `ifs-node${node.path === this.cwd ? ' current' : ''}`);
      row.setAttribute('role', 'treeitem');
      row.dataset.path = node.path;
      row.style.paddingLeft = `${6 + depth * 14}px`;
      const arrow = el('span', 'arrow', node.loading ? '\u2026' : node.listed && !node.children?.length ? '' : node.expanded ? '\u25be' : '\u25b8');
      arrow.title = node.expanded ? 'Collapse' : 'Expand';
      arrow.addEventListener('click', (e) => {
        e.stopPropagation();
        void this.toggleNode(node);
      });
      const name = el('span', 'name', node.name);
      if (node.error) {
        row.classList.add('error');
        row.title = node.error;
      } else row.title = node.path;
      row.append(arrow, entryIcon({ name: node.name, dir: true }), name);
      row.addEventListener('click', () => void this.go(node.path));
      row.addEventListener('dblclick', () => void this.toggleNode(node));
      row.addEventListener('contextmenu', (e) => this.contextMenu(e, node.path));
      this.acceptDrops(row, node.path);
      this.treeEl.append(row);
    }
  }

  private async toggleNode(node: TreeNode): Promise<void> {
    if (!node.listed) {
      node.expanded = true;
      await this.loadNode(node);
      return;
    }
    this.tree.toggle(node.path);
    this.renderTree();
  }

  // ---- drag and drop between folders ----------------------------------------------

  /** Makes an element a drop target for rows dragged from the list: dropping moves them into `target`. */
  private acceptDrops(elm: HTMLElement, target: string): void {
    elm.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      elm.classList.add('drop-target');
    });
    elm.addEventListener('dragleave', () => elm.classList.remove('drop-target'));
    elm.addEventListener('drop', (e) => {
      elm.classList.remove('drop-target');
      const raw = e.dataTransfer?.getData(DRAG_TYPE);
      if (!raw) return;
      e.preventDefault();
      e.stopPropagation();
      let paths: string[];
      try {
        paths = JSON.parse(raw) as string[];
      } catch {
        return;
      }
      void this.moveInto(paths, target);
    });
  }

  /** Moves items into a folder (a rename on the host); asks first. */
  async moveInto(paths: string[], target: string): Promise<void> {
    const movable = paths.filter((p) => canMoveInto(p, target));
    if (!movable.length || !this.session) return;
    const what = movable.length === 1 ? `"${movable[0]?.split('/').pop()}"` : `${movable.length} items`;
    if (!(await confirmDialog('Move', `Move ${what} to ${target}?`, 'Move'))) return;
    this.setBusy(true);
    let moved = 0;
    try {
      for (const p of movable) {
        await goApp().IfsRename(this.session, p, join(target, p.split('/').pop() ?? ''));
        moved++;
      }
      this.host.notify(`Moved ${moved} item(s) to ${target}`);
    } catch (err) {
      this.host.notify(`${moved ? `Moved ${moved}, then: ` : ''}${errorText(err)}`);
    } finally {
      this.setBusy(false);
      for (const p of movable) this.tree.forget(parent(p));
      this.tree.forget(target);
      await this.go(this.cwd, false);
    }
  }

  focus(): void {
    this.frame.focus();
  }

  /** Everything another window needs to carry this tab on. */
  snapshot(): { session: string; cwd: string; history: string[] } {
    return { session: this.session, cwd: this.cwd, history: [...this.history] };
  }

  async start(): Promise<void> {
    const { host, user, timeoutMs } = this.request;
    if (this.resume?.session) {
      this.session = this.resume.session;
      this.history = [...this.resume.history];
      await this.go(this.resume.cwd, false, true);
      return;
    }
    this.setBusy(true);
    this.statusEl.textContent = 'Connecting…';
    this.showLoading(`Signing on to ${host} as ${user.toUpperCase()}…`);
    const slow = setTimeout(
      () => this.showLoading(`Still signing on to ${host}… The network or VPN is slow; this gives up after ${Math.round(timeoutMs / 1000)} seconds.`),
      5000,
    );
    try {
      this.session = await goApp().IfsConnect(this.request);
      this.messageEl.hidden = true;
      this.host.log(`[IFS ${this.request.host}] signed on as ${this.request.user.toUpperCase()}`);
      this.onSignon?.();
      await this.go(`/home/${this.request.user.toUpperCase()}`, false, true);
    } catch (err) {
      const raw = errorText(err);
      // A refused sign-on is not retried with the same password (the host counts failed
      // attempts and may disable the profile); the shell asks for the password again.
      const refused = /sign-on refused/i.test(raw);
      const why = explainToolError('IFS', host, raw);
      this.showMessage(`Could not open the IFS on ${host}: ${why.message}${why.hint ? ` ${why.hint}` : ''}`, !refused);
      this.statusEl.textContent = 'Not connected';
      this.onSignon?.(err);
    } finally {
      clearTimeout(slow);
      this.setBusy(false);
    }
  }

  /** The centre message with a moving bar, while signing on. */
  private showLoading(text: string): void {
    this.messageEl.replaceChildren(el('div', 'ifs-loader'), el('p', undefined, text));
    this.messageEl.hidden = false;
  }

  /** With keepSession the file-server session stays open: another window takes the tab over. */
  dispose(opts: { keepSession?: boolean } = {}): void {
    this.stopProgress?.();
    if (this.session && !opts.keepSession) void goApp().IfsClose(this.session);
    this.frame.remove();
  }

  private setBusy(b: boolean): void {
    this.busy = b;
    this.frame.classList.toggle('busy', b);
    this.updateButtons();
  }

  private showMessage(text: string, retry = false): void {
    this.messageEl.replaceChildren(el('p', undefined, text));
    if (retry) {
      this.messageEl.append(keyButton('Retry', 'green', () => void this.start()));
    }
    this.messageEl.hidden = false;
  }

  /** Lists a folder. Falls back to "/" when the home folder does not exist. */
  async go(path: string, pushHistory = true, fallbackToRoot = false): Promise<void> {
    if (!this.session) return;
    const target = path.trim() || '/';
    this.setBusy(true);
    try {
      if (!pushHistory && normalise(target) === this.cwd) {
        // Refresh: forget what was seen under this folder, so collapsed sub-folders list again.
        this.listed.clear();
        for (const c of this.tree.find(this.cwd)?.children ?? []) this.tree.forget(c.path);
      }
      const list = await goApp().IfsList(this.session, target);
      this.listed.set(normalise(target), list);
      if (pushHistory && target !== this.cwd) this.history.push(this.cwd);
      if (this.searching || this.cwd !== normalise(target)) {
        // A new folder (or a search that ends) starts with an empty search box.
        this.searching = undefined;
        this.searchInput.value = '';
        this.filter = '';
      }
      this.cwd = normalise(target);
      this.entries = list;
      this.selected.clear();
      this.anchor = undefined;
      this.messageEl.hidden = true;
      this.tree.setChildren(this.cwd, list.filter((e) => e.dir).map((e) => e.name)).expanded = true;
      this.render();
      void this.loadAncestors();
    } catch (err) {
      if (fallbackToRoot && target !== '/') {
        this.setBusy(false);
        await this.go('/', false);
        return;
      }
      this.host.notify(errorText(err));
      this.pathInput.value = this.cwd;
    } finally {
      this.setBusy(false);
    }
  }

  /** Asks the host for the names that match the box: this folder, or the whole tree below it. */
  async search(): Promise<void> {
    const text = this.searchInput.value.trim();
    if (!this.session) return;
    if (!text) {
      if (this.searching) await this.go(this.cwd, false);
      return;
    }
    const subtree = this.subtreeButton.getAttribute('aria-pressed') === 'true';
    this.setBusy(true);
    try {
      const hits = await goApp().IfsSearch(this.session, this.cwd, text, subtree);
      this.searching = { text, subtree };
      this.filter = '';
      this.entries = hits.map((h) => ({ name: h.name, dir: h.dir, symlink: false, size: h.size, modified: h.modified, created: '', type: h.dir ? 2 : 1, readOnly: false, hidden: false }));
      this.selected.clear();
      this.anchor = undefined;
      this.render();
      const where = subtree ? `in ${this.cwd} and below` : `in ${this.cwd}`;
      this.host.notify(hits.length ? `${hits.length === 2000 ? 'The first 2,000 of the' : hits.length} name${hits.length === 1 ? '' : 's'} containing "${text}" ${where}` : `No name contains "${text}" ${where}`);
    } catch (err) {
      this.host.notify(errorText(err));
    } finally {
      this.setBusy(false);
    }
  }

  private async back(): Promise<void> {
    const prev = this.history.pop();
    if (prev) await this.go(prev, false);
  }

  /** Shows the sort column and direction on the headers (the arrow the list is sorted by). */
  private markSort(): void {
    for (const [key, th] of this.headers) {
      const on = key === this.sort.key;
      th.classList.toggle('sorted-asc', on && this.sort.asc);
      th.classList.toggle('sorted-desc', on && !this.sort.asc);
      if (on) th.setAttribute('aria-sort', this.sort.asc ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    }
  }

  private sorted(): IfsEntry[] {
    const { key, asc } = this.sort;
    const dirFirst = (a: IfsEntry, b: IfsEntry): number => Number(b.dir) - Number(a.dir);
    const cmp = (a: IfsEntry, b: IfsEntry): number => {
      switch (key) {
        case 'size':
          return a.size - b.size;
        case 'modified':
          return Date.parse(a.modified) - Date.parse(b.modified);
        case 'type':
          return typeName(a).localeCompare(typeName(b));
        default:
          return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
      }
    };
    return [...this.entries].sort((a, b) => dirFirst(a, b) || (asc ? cmp(a, b) : -cmp(a, b)));
  }

  private render(): void {
    this.pathInput.value = this.cwd;
    this.renderCrumbs();
    this.renderTree();
    this.body.replaceChildren();
    const rows = this.filter ? this.sorted().filter((e) => e.name.toLowerCase().includes(this.filter)) : this.sorted();
    this.frame.classList.toggle('searching', !!this.searching);
    for (const e of rows) {
      const tr = el('tr', this.selected.has(e.name) ? 'selected' : undefined);
      tr.dataset.name = e.name;
      const name = el('td', 'col-name');
      name.append(entryIcon(e), el('span', undefined, e.name));
      const modified = e.modified && !e.modified.startsWith('0001') ? new Date(e.modified).toLocaleString() : '';
      tr.append(name, el('td', 'col-size', e.dir ? '' : formatSize(e.size)), el('td', 'col-modified', modified), el('td', 'col-type', typeName(e)));
      tr.addEventListener('mousedown', (ev) => this.select(e.name, ev, rows));
      tr.addEventListener('dblclick', () => (e.dir ? void this.go(join(this.cwd, e.name)) : this.view(e)));
      // Rows can be dragged onto a folder row, a tree node or a path segment to move them.
      tr.draggable = true;
      tr.addEventListener('dragstart', (ev) => {
        if (!this.selected.has(e.name)) {
          this.selected = new Set([e.name]);
          this.anchor = e.name;
          for (const r of this.body.rows) r.classList.toggle('selected', r === tr);
        }
        const paths = this.selection().map((s) => join(this.cwd, s.name));
        ev.dataTransfer?.setData(DRAG_TYPE, JSON.stringify(paths));
        ev.dataTransfer?.setData('text/plain', paths.join('\n'));
        if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move';
      });
      if (e.dir) this.acceptDrops(tr, join(this.cwd, e.name));
      this.body.append(tr);
    }
    if (!rows.length) this.showMessage(this.searching ? `No name contains "${this.searching.text}".` : this.filter ? `No name here contains "${this.searchInput.value.trim()}".` : 'This folder is empty.');
    else this.messageEl.hidden = true;
    const files = rows.filter((e) => !e.dir);
    const bytes = files.reduce((n, e) => n + e.size, 0);
    this.statusEl.textContent = `${rows.length} item(s), ${formatSize(bytes)} · ${this.request.user.toUpperCase()}@${this.request.host}${this.request.tls ? ' (TLS)' : ''}`;
    this.updateButtons();
    this.host.changed(this);
  }

  private select(name: string, ev: MouseEvent, rows: IfsEntry[]): void {
    if (ev.button === 2 && this.selected.has(name)) return; // keep the selection for the context menu
    if (ev.shiftKey && this.anchor) {
      const names = rows.map((r) => r.name);
      const i = names.indexOf(this.anchor);
      const j = names.indexOf(name);
      if (!ev.ctrlKey) this.selected.clear();
      for (const n of names.slice(Math.min(i, j), Math.max(i, j) + 1)) this.selected.add(n);
    } else if (ev.ctrlKey || ev.metaKey) {
      if (this.selected.has(name)) this.selected.delete(name);
      else this.selected.add(name);
      this.anchor = name;
    } else {
      this.selected = new Set([name]);
      this.anchor = name;
    }
    // Only the highlight changes: rebuilding the rows here made the second click of a
    // double-click land on a fresh element, so dblclick never fired.
    for (const r of this.body.rows) r.classList.toggle('selected', this.selected.has(r.dataset.name ?? ''));
    this.updateButtons();
  }

  /** The IFS session id, for tabs that read or write files of this host (the viewer). */
  get sessionId(): string {
    return this.session;
  }

  get hostName(): string {
    return this.request.host;
  }

  private selection(): IfsEntry[] {
    return this.entries.filter((e) => this.selected.has(e.name));
  }

  private updateButtons(): void {
    const sel = this.selection();
    const off = !this.session || this.busy;
    const set = (k: string, enabled: boolean): void => {
      const b = this.buttons[k];
      if (b) b.disabled = !enabled;
    };
    set('back', !off && this.history.length > 0);
    set('up', !off && this.cwd !== '/');
    set('refresh', !!this.session && !this.busy);
    set('upload', !off);
    set('mkdir', !off);
    set('rename', !off && sel.length === 1);
    set('delete', !off && sel.length > 0);
    set('view', !off && sel.length === 1 && !sel[0]?.dir);
  }

  private onKey(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement) return;
    if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      this.editPath(true);
    } else if (e.ctrlKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      this.searchInput.focus();
      this.searchInput.select();
    } else if (e.key === 'F5') {
      e.preventDefault();
      void this.go(this.cwd, false);
    } else if (e.key === 'Delete') {
      void this.remove();
    } else if (e.key === 'F2') {
      void this.rename();
    } else if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowUp')) {
      e.preventDefault();
      void this.go(parent(this.cwd));
    } else if (e.key === 'Enter') {
      const [one] = this.selection();
      if (one?.dir) void this.go(join(this.cwd, one.name));
      else if (one) this.view(one);
    } else if (e.ctrlKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      this.selected = new Set(this.entries.map((x) => x.name));
      this.render();
    }
  }

  private contextMenu(e: MouseEvent, folder?: string): void {
    e.preventDefault();
    e.stopPropagation();
    document.querySelector('.ifs-menu')?.remove();
    const menu = el('div', 'ifs-menu');
    if (folder !== undefined) {
      // A tree node: the menu is about that folder.
      const item = (text: string, run: () => void): void => {
        const b = el('button', undefined, text);
        b.type = 'button';
        b.addEventListener('click', () => {
          menu.remove();
          run();
        });
        menu.append(b);
      };
      item('Open', () => void this.go(folder));
      item('Refresh', () => {
        this.tree.forget(folder);
        const node = this.tree.find(folder);
        if (node) void this.loadNode(node);
      });
      item('Copy Path', () => void goApp().ClipboardSet(folder));
      this.placeMenu(menu, e);
      return;
    }
    const sel = this.selection();
    const item = (text: string, enabled: boolean, run: () => void): void => {
      const b = el('button', undefined, text);
      b.type = 'button';
      b.disabled = !enabled;
      b.addEventListener('click', () => {
        menu.remove();
        run();
      });
      menu.append(b);
    };
    const rule = (): void => void menu.append(el('div', 'sep'));
    const one = sel.length === 1 ? sel[0] : undefined;
    const oneFile = one && !one.dir && one.type !== 4 ? one : undefined;
    const on = !!this.session && !this.busy;
    // The order ACS has in its Integrated File System window.
    item('New Folder…', on, () => void this.mkdir());
    item('Delete', on && sel.length > 0, () => void this.remove());
    item('Rename…', on && !!one, () => void this.rename());
    rule();
    item('Download', on && sel.length > 0, () => void this.download());
    item('Download…', on && sel.length > 0, () => void this.downloadAs());
    item('Download and View', on && !!oneFile, () => void this.downloadAndView());
    item('Upload…', on, () => void this.upload([]));
    rule();
    if (one?.dir) item('Open', on, () => void this.go(join(this.cwd, one.name)));
    else item('View', on && !!oneFile, () => this.view(oneFile));
    item('Copy Path', true, () => void goApp().ClipboardSet(one ? join(this.cwd, one.name) : this.cwd));
    item('Properties', !!one, () => void this.properties());
    rule();
    item('Refresh', !!this.session, () => void this.go(this.cwd, false));
    this.placeMenu(menu, e);
  }

  private placeMenu(menu: HTMLElement, e: MouseEvent): void {
    menu.style.left = `${e.clientX}px`;
    menu.style.top = `${e.clientY}px`;
    document.body.append(menu);
    const close = (ev: MouseEvent): void => {
      if (!menu.contains(ev.target as Node)) {
        menu.remove();
        document.removeEventListener('mousedown', close);
      }
    };
    setTimeout(() => document.addEventListener('mousedown', close));
  }

  // ---- actions --------------------------------------------------------------

  private async mkdir(): Promise<void> {
    const name = await promptDialog('New folder', `Folder name in ${this.cwd}`);
    if (!name?.trim()) return;
    await this.run(() => goApp().IfsMkdir(this.session, join(this.cwd, name.trim())), `Created ${name.trim()}`);
  }

  private async rename(): Promise<void> {
    const [one] = this.selection();
    if (!one) return;
    const name = await promptDialog('Rename', `New name for ${one.name}`, { value: one.name });
    if (!name?.trim() || name.trim() === one.name) return;
    this.tree.forget(this.cwd);
    await this.run(() => goApp().IfsRename(this.session, join(this.cwd, one.name), join(this.cwd, name.trim())), `Renamed to ${name.trim()}`);
  }

  private async remove(): Promise<void> {
    const sel = this.selection();
    if (!sel.length) return;
    const what = sel.length === 1 ? `"${sel[0]?.name}"` : `${sel.length} items`;
    if (!(await confirmDialog('Delete', `Delete ${what} from ${this.cwd}? This cannot be undone.`, 'Delete'))) return;
    this.setBusy(true);
    try {
      for (const e of sel) {
        const p = join(this.cwd, e.name);
        try {
          await goApp().IfsDelete(this.session, p, e.dir, false);
        } catch (err) {
          if (e.dir && /not empty/.test(errorText(err))) {
            if (!(await confirmDialog('Folder is not empty', `"${e.name}" contains files. Delete the folder and everything in it?`, 'Delete all'))) continue;
            await goApp().IfsDelete(this.session, p, true, true);
          } else {
            throw err;
          }
        }
      }
      this.host.notify(`Deleted ${what}`);
    } catch (err) {
      this.host.notify(errorText(err));
    } finally {
      this.setBusy(false);
      await this.go(this.cwd, false);
    }
  }

  private async run(action: () => Promise<unknown>, done: string): Promise<void> {
    this.setBusy(true);
    try {
      await action();
      this.host.notify(done);
    } catch (err) {
      this.host.notify(errorText(err));
    } finally {
      this.setBusy(false);
      await this.go(this.cwd, false);
    }
  }

  /** Opens a file in a viewer tab (text decoded by its CCSID, or a hex dump; editable). */
  private view(entry?: IfsEntry): void {
    const e = entry ?? this.selection()[0];
    if (!e || e.dir || !this.session) return;
    if (e.type === 4) {
      this.host.notify('That is a QSYS.LIB object, not a stream file; open it in a 5250 session or with SQL.');
      return;
    }
    this.host.openViewer(this, join(this.cwd, e.name), { size: e.size, modified: e.modified });
  }

  // ---- transfers ------------------------------------------------------------

  private beginTransfer(label: string): string {
    const id = `t${++transferCounter}`;
    this.progressEl.replaceChildren();
    const text = el('span', 'ifs-progress-text', label);
    const bar = el('div', 'ifs-progress-bar');
    const fill = el('div', 'fill');
    bar.append(fill);
    const cancel = keyButton('Cancel', 'grey', () => void goApp().IfsCancel(id), 'small');
    this.progressEl.append(text, bar, cancel);
    this.progressEl.hidden = false;
    this.stopProgress?.();
    this.stopProgress = wailsRuntime().EventsOn('ifs:progress', (raw) => {
      const p = raw as IfsProgress;
      if (p.transfer !== id) return;
      const pct = p.total > 0 ? Math.min(100, (p.done / p.total) * 100) : 100;
      fill.style.width = `${pct.toFixed(1)}%`;
      text.textContent = `${label} ${p.filesNow}/${p.files} · ${formatSize(p.done)} of ${formatSize(p.total)}`;
    });
    return id;
  }

  private endTransfer(): void {
    this.stopProgress?.();
    this.stopProgress = undefined;
    this.progressEl.hidden = true;
  }

  /** The read limit for a converted download; bigger files are downloaded as they are. */
  static readonly CONVERT_LIMIT = 16 * 1024 * 1024;

  /** What a file or a folder is, in the words of a Properties window. */
  private async properties(): Promise<void> {
    const [e] = this.selection();
    if (!e) return;
    const when = (iso: string): string => (iso && !iso.startsWith('0001') ? new Date(iso).toLocaleString() : '');
    const rows: Array<[string, string]> = [
      ['Name', e.name],
      ['Location', this.cwd],
      ['Type', typeName(e)],
      ['Size', e.dir ? '' : `${formatSize(e.size)} (${e.size.toLocaleString()} bytes)`],
      ['Modified', when(e.modified)],
      ['Created', when(e.created)],
      ['Read-only', e.readOnly ? 'Yes' : 'No'],
      ['Hidden', e.hidden ? 'Yes' : 'No'],
      ['Host', `${this.request.host} as ${this.request.user.toUpperCase()}`],
    ];
    await messageDialog(
      'Properties',
      rows.filter(([, value]) => value).map(([name, value]) => `${name}: ${value}`),
    );
  }

  /** Runs a download into a folder of this computer with its progress bar; undefined when it failed or was cancelled. */
  private async downloadTo(entries: IfsEntry[], dest: string): Promise<{ files: number; folder: string; paths: string[] } | undefined> {
    const id = this.beginTransfer('Downloading');
    try {
      const r = await goApp().IfsDownloadTo(this.session, entries.map((e) => join(this.cwd, e.name)), dest, id);
      return { files: r.files, folder: r.folder, paths: r.paths ?? [] };
    } catch (err) {
      this.host.notify(errorText(err) === 'cancelled' ? 'Download cancelled' : errorText(err));
      return undefined;
    } finally {
      this.endTransfer();
    }
  }

  private downloaded(files: number, names: IfsEntry[], folder: string): void {
    const what = names.length === 1 && !names[0]?.dir ? (names[0]?.name ?? '') : `${files} file${files === 1 ? '' : 's'}`;
    this.host.notify(`Downloaded ${what} to ${folder}`);
  }

  /** Download: the selected items go into the Downloads folder as they are on the host, without a question. */
  private async download(): Promise<void> {
    const sel = this.selection();
    if (!sel.length || !this.session || this.busy) return;
    const r = await this.downloadTo(sel, 'downloads');
    if (r) this.downloaded(r.files, sel, r.folder);
  }

  /** Download...: asks where to (Downloads, the Desktop, a folder to pick) and whether text is saved as UTF-8. */
  private async downloadAs(): Promise<void> {
    const sel = this.selection();
    if (!sel.length || !this.session || this.busy) return;
    const what = sel.length === 1 ? (sel[0]?.name ?? '') : `${sel.length} items from ${this.cwd}`;
    const choice = await downloadDialog(what, () => goApp().IfsPickFolder(), lastDownload);
    if (!choice) return;
    lastDownload = choice;
    if (!choice.utf8) {
      const r = await this.downloadTo(sel, choice.dest);
      if (r) this.downloaded(r.files, sel, r.folder);
      return;
    }
    // Text becomes UTF-8 here (the code page comes from the file); a folder, a QSYS.LIB object
    // or a file past the limit is copied as it is.
    const text = sel.filter((e) => !e.dir && e.type !== 4 && e.size <= IfsTab.CONVERT_LIMIT);
    const asIs = sel.filter((e) => !text.includes(e));
    let converted = 0;
    let folder = '';
    this.setBusy(true);
    try {
      for (const e of text) {
        const r = await goApp().IfsReadBytes(this.session, join(this.cwd, e.name), IfsTab.CONVERT_LIMIT);
        if (r.truncated) {
          asIs.push(e);
          continue;
        }
        const bytes = fromBase64(r.data);
        const saved = await goApp().IfsSaveText(choice.dest, e.name, decodeIfs(bytes, guessCcsid(bytes, r.ccsid)));
        folder = parentLocal(saved);
        converted++;
      }
    } catch (err) {
      this.host.notify(errorText(err));
      return;
    } finally {
      this.setBusy(false);
    }
    let copied = 0;
    if (asIs.length) {
      const r = await this.downloadTo(asIs, choice.dest);
      if (!r) return;
      copied = r.files;
      folder = r.folder;
    }
    this.host.notify(`Saved ${converted} file${converted === 1 ? '' : 's'} as UTF-8${copied ? ` and ${copied} as on the host` : ''} to ${folder}`);
  }

  /** Download and View: the file goes into Downloads and opens in the program this computer has for it. */
  private async downloadAndView(): Promise<void> {
    const [e] = this.selection();
    if (!e || e.dir || e.type === 4 || !this.session || this.busy) return;
    const r = await this.downloadTo([e], 'downloads');
    const local = r?.paths[0];
    if (!r || !local) return;
    this.downloaded(r.files, [e], r.folder);
    try {
      await goApp().IfsOpenLocal(local, false);
    } catch (err) {
      this.host.notify(`Downloaded, but it could not be opened: ${errorText(err)}`);
    }
  }

  /** Uploads local paths (or asks for files when empty) into the current folder. */
  async upload(paths: string[]): Promise<void> {
    if (!this.session || this.busy) return;
    const id = this.beginTransfer('Uploading');
    try {
      let n: number;
      try {
        n = await goApp().IfsUpload(this.session, this.cwd, paths, false, id);
      } catch (err) {
        const text = errorText(err);
        if (!text.startsWith('EXISTS: ')) throw err;
        const ok = await confirmDialog('Replace files?', `These already exist in ${this.cwd}: ${text.slice(8)}. Replace them?`, 'Replace');
        if (!ok) return;
        n = await goApp().IfsUpload(this.session, this.cwd, paths, true, id);
      }
      if (n > 0) this.host.notify(`Uploaded ${n} file(s) to ${this.cwd}`);
    } catch (err) {
      const text = errorText(err);
      if (text === 'cancelled') this.host.notify('Upload cancelled');
      else await messageDialog('Upload failed', [text]);
    } finally {
      this.endTransfer();
      await this.go(this.cwd, false);
    }
  }
}

/** The folder of a path on this computer (either kind of slash). */
function parentLocal(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i > 0 ? p.slice(0, i) : p;
}

/** Absolute, forward slashes, "." and ".." resolved, no trailing slash (like ifs.Clean in Go). */
export function normalise(p: string): string {
  const out: string[] = [];
  for (const part of p.trim().replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return `/${out.join('/')}`;
}
