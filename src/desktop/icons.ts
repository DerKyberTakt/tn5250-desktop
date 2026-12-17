/**
 * Toolbar icons as inline SVG (no external files, so the strict CSP stays as it is).
 * 24x24 view box, drawn for 18 px; colours follow the ACS toolbar loosely.
 */

const svg = (body: string): string =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  /** Show / hide the connections panel (quick connect). */
  connections: svg(
    '<rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor"/><path d="M9 4v16" stroke="currentColor"/><path d="M5 8h2M5 11h2M5 14h2" stroke="#2e9b48"/>',
  ),
  /** New 5250 session. */
  newSession: svg(
    '<rect x="2.5" y="4" width="15" height="11" rx="1.5" stroke="currentColor"/><path d="M7 19h6M10 15v4" stroke="currentColor"/><path d="M5.5 8h3M5.5 11h6" stroke="#2e9b48"/><path d="M19 13v8M15 17h8" stroke="#2e9b48" stroke-width="2.2"/>',
  ),
  copy: svg('<rect x="8" y="8" width="12" height="13" rx="1.5" stroke="currentColor"/><path d="M16 8V5a1.5 1.5 0 0 0-1.5-1.5h-9A1.5 1.5 0 0 0 4 5v11a1.5 1.5 0 0 0 1.5 1.5H8" stroke="currentColor"/>'),
  paste: svg(
    '<path d="M9 4h6v3H9z" stroke="currentColor"/><path d="M15 5h2.5A1.5 1.5 0 0 1 19 6.5V20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V6.5A1.5 1.5 0 0 1 6.5 5H9" stroke="currentColor"/><path d="M9 12h6M9 16h4" stroke="#1f5fa8"/>',
  ),
  print: svg(
    '<path d="M7 9V3.5h10V9" stroke="currentColor"/><rect x="3" y="9" width="18" height="8" rx="1.5" stroke="currentColor"/><path d="M7 14h10v6.5H7z" stroke="currentColor"/><circle cx="17.5" cy="12" r=".8" fill="#2e9b48" stroke="none"/>',
  ),
  /** Record a macro; the dot blinks while recording (CSS on .dot). */
  record: svg('<circle cx="12" cy="12" r="8" stroke="currentColor"/><circle class="dot" cx="12" cy="12" r="4.5" fill="#c4372c" stroke="none"/>'),
  /** Macros: a green play button in a ring. */
  macro: svg('<circle cx="12" cy="12" r="9.5" stroke="currentColor"/><path d="M9.5 7.5v9l7.5-4.5z" fill="#2e9b48" stroke="none"/>'),
  connect: svg('<path d="M12 3v8" stroke="#2e9b48" stroke-width="2.2"/><path d="M7.5 6.5a7 7 0 1 0 9 0" stroke="#2e9b48" stroke-width="2.2"/>'),
  disconnect: svg('<path d="M12 3v8" stroke="#c4372c" stroke-width="2.2"/><path d="M7.5 6.5a7 7 0 1 0 9 0" stroke="#c4372c" stroke-width="2.2"/><path d="M4 20 20 4" stroke="#c4372c" stroke-width="2"/>'),
  attn: svg('<rect x="2.5" y="6" width="19" height="12" rx="2.5" stroke="currentColor"/><text x="12" y="15.2" text-anchor="middle" font-size="7.5" font-weight="700" font-family="Segoe UI, sans-serif" fill="#c4372c" stroke="none">ATTN</text>'),
  sysreq: svg('<rect x="2.5" y="6" width="19" height="12" rx="2.5" stroke="currentColor"/><text x="12" y="15.2" text-anchor="middle" font-size="7.5" font-weight="700" font-family="Segoe UI, sans-serif" fill="#1f5fa8" stroke="none">SYS</text>'),
  reset: svg('<rect x="2.5" y="6" width="19" height="12" rx="2.5" stroke="currentColor"/><text x="12" y="15.2" text-anchor="middle" font-size="7.5" font-weight="700" font-family="Segoe UI, sans-serif" fill="#2e9b48" stroke="none">RST</text>'),
  /**
   * A filing cabinet, seen from the front. On hover the top drawer comes out toward you: the inside of the
   * drawer shows above its front (cab-tray), the folders in it stand up (cab-files) and pages fly off
   * (cab-pages); look.css moves them. The three groups are hidden wherever nothing moves them.
   */
  ifs: svg(
    '<rect x="5" y="2.5" width="14" height="19" rx="1.6" stroke="#8a6a16" fill="#e2b23c"/>' +
      '<path class="cab-tray" d="M6.8 4.7h10.4l.9 2.9H5.9z" fill="#3d2c06" stroke="#8a6a16" stroke-width="0.8"/>' +
      '<g class="cab-files"><path class="folder f1" d="M7.5 8.2V4.9h2.2l.6.8h2.1v2.5z" fill="#f3c969" stroke="#8a6a16" stroke-width="0.7"/><path class="folder f2" d="M11.7 8.2V5.3h2l.6.8h2.3v2.1z" fill="#ffe29a" stroke="#8a6a16" stroke-width="0.7"/></g>' +
      '<g class="cab-pages"><path class="page p1" d="M8.1 3.6h2.5l.9.9v3.3H8.1z" fill="#fffdf2" stroke="#8a6a16" stroke-width="0.6"/><path class="page p2" d="M12.6 3.9h2.5l.9.9v3.3h-3.4z" fill="#fffdf2" stroke="#8a6a16" stroke-width="0.6"/><path class="page p3" d="M10.3 3.3h2.5l.9.9v3.3h-3.4z" fill="#fffdf2" stroke="#8a6a16" stroke-width="0.6"/></g>' +
      '<g class="drawer d2"><rect x="6.8" y="12.6" width="10.4" height="7" rx="0.8" fill="#f7dc8c" stroke="#8a6a16" stroke-width="1.2"/><path d="M10.5 16.1h3" stroke="#7a5a10" stroke-width="1.6"/></g>' +
      '<g class="drawer d1"><rect x="6.8" y="4.6" width="10.4" height="7" rx="0.8" fill="#f7dc8c" stroke="#8a6a16" stroke-width="1.2"/><path d="M10.5 8.1h3" stroke="#7a5a10" stroke-width="1.6"/></g>',
  ),
  /** SQL, CL and QSH in one tool: a rack, a database beside it, a gear and a bolt. On hover the bolt flashes, the gear turns and the database glows. */
  sql: svg(
    '<rect x="2.8" y="3" width="10.4" height="18" rx="1.3" stroke="#1f5fa8"/>' +
      '<path d="M2.8 9h10.4M2.8 15h10.4" stroke="#1f5fa8" stroke-width="1.2"/>' +
      '<path d="M5.3 6h2.2M5.3 12h2.2" stroke="#2e9b48" stroke-width="1.6"/>' +
      '<g class="gear"><path d="M7.31 16.18L7.42 15.16 L8.58 15.16 L8.69 16.18A1.95 1.95 0 0 1 9.24 16.49L10.17 16.08 L10.75 17.08 L9.92 17.68A1.95 1.95 0 0 1 9.92 18.32L10.75 18.92 L10.17 19.92 L9.24 19.51A1.95 1.95 0 0 1 8.69 19.82L8.58 20.84 L7.42 20.84 L7.31 19.82A1.95 1.95 0 0 1 6.76 19.51L5.83 19.92 L5.25 18.92 L6.08 18.32A1.95 1.95 0 0 1 6.08 17.68L5.25 17.08 L5.83 16.08 L6.76 16.49A1.95 1.95 0 0 1 7.31 16.18 ZM7.15 18 a0.85 0.85 0 1 0 1.7 0 a0.85 0.85 0 1 0 -1.7 0 Z" fill="#6b7a8c" stroke="none" fill-rule="evenodd"/></g>' +
      '<g class="db"><path d="M13 15.2c0-1 1.7-1.7 3.9-1.7s3.9.7 3.9 1.7v4c0 1-1.7 1.7-3.9 1.7S13 20.2 13 19.2z" fill="#dce9f8" stroke="#1f5fa8" stroke-width="1.3"/><path d="M13 15.2c0 1 1.7 1.7 3.9 1.7s3.9-.7 3.9-1.7" stroke="#1f5fa8" stroke-width="1.3"/></g>' +
      '<path class="bolt" d="m18 2.2-3.4 5.3h2.5l-1.3 4 4.2-5.6h-2.6z" fill="#e0a21b" stroke="#b97f0a" stroke-width="0.6"/>',
  ),
  /** Split right: a window with a second pane beside the first. */
  split: svg('<rect x="3" y="5" width="18" height="14" rx="1.5" stroke="currentColor"/><path d="M12 5v14" stroke="currentColor"/><path d="M15 10.5 17.5 12 15 13.5" stroke="#2e9b48" stroke-width="1.6"/>'),
  /** Arrange the panes: a window in three parts. */
  layout: svg('<rect x="3" y="4.5" width="18" height="15" rx="2" stroke="currentColor"/><path d="M12 4.5v15M12 12h9" stroke="currentColor"/>'),
  /** Unsplit: the pane folds back into the tab bar. */
  unsplit: svg('<rect x="3" y="5" width="18" height="14" rx="1.5" stroke="currentColor"/><path d="M12 5v14" stroke="currentColor"/><path d="m18 10.5-2.5 1.5 2.5 1.5" stroke="#c4372c" stroke-width="1.6"/>'),
  /** A file viewer tab: a page with lines. */
  viewer: svg('<path d="M6 3.5h8l4 4V20.5H6z" stroke="currentColor"/><path d="M14 3.5v4h4" stroke="currentColor"/><path d="M8.5 12h7M8.5 15h7M8.5 18h4" stroke="#1f5fa8"/>'),
  /** Settings: a gear (eight teeth around a hub). */
  settings: svg('<g class="cog"><path d="M10.11 5.16L10.38 2.54 L13.62 2.54 L13.89 5.16A7.1 7.1 0 0 1 15.5 5.82L17.54 4.16 L19.84 6.46 L18.18 8.5A7.1 7.1 0 0 1 18.84 10.11L21.46 10.38 L21.46 13.62 L18.84 13.89A7.1 7.1 0 0 1 18.18 15.5L19.84 17.54 L17.54 19.84 L15.5 18.18A7.1 7.1 0 0 1 13.89 18.84L13.62 21.46 L10.38 21.46 L10.11 18.84A7.1 7.1 0 0 1 8.5 18.18L6.46 19.84 L4.16 17.54 L5.82 15.5A7.1 7.1 0 0 1 5.16 13.89L2.54 13.62 L2.54 10.38 L5.16 10.11A7.1 7.1 0 0 1 5.82 8.5L4.16 6.46 L6.46 4.16 L8.5 5.82A7.1 7.1 0 0 1 10.11 5.16 ZM8.9 12 a3.1 3.1 0 1 0 6.2 0 a3.1 3.1 0 1 0 -6.2 0 Z" fill="currentColor" stroke="none" fill-rule="evenodd"/></g>'),
  /** Check for updates: glows green when a newer release exists. */
  update: svg(
    '<path class="tray" d="M4.5 16v2.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V16" stroke="currentColor"/>' +
      '<path class="arrow" d="M12 3.5v11M7.5 10l4.5 4.5 4.5-4.5" stroke="currentColor" stroke-width="2"/>' +
      '<path class="flow shaft" d="M12 3.5v10.6" pathLength="100" stroke-width="2.2"/>' +
      '<path class="flow tip" d="M7.5 10l4.5 4.5 4.5-4.5" pathLength="100" stroke-width="2.2"/>' +
      '<path class="burst" d="M12 16v2.4M9.6 15.6l-1.9 1.9M14.4 15.6l1.9 1.9M7.6 13.4l-2.2.6M16.4 13.4l2.2.6" stroke-width="1.6"/>',
  ),
  help: svg('<circle cx="12" cy="12" r="9" stroke="#1f5fa8"/><path d="M9.5 9.5a2.6 2.6 0 1 1 3.6 2.4c-.7.3-1.1.9-1.1 1.6v.5" stroke="#1f5fa8"/><circle cx="12" cy="17" r=".9" fill="#1f5fa8" stroke="none"/>'),
  /** Donate: a cup of coffee; the steam rises while the pointer is on it. */
  coffee: svg(
    '<path d="M5 10h11v4.5a4.5 4.5 0 0 1-4.5 4.5h-2A4.5 4.5 0 0 1 5 14.5z" stroke="currentColor" fill="#c98a4b" fill-opacity=".28"/>' +
      '<path d="M16 11h1.6a2.2 2.2 0 0 1 0 4.4H16" stroke="currentColor"/>' +
      '<path d="M4 21h13" stroke="currentColor"/>' +
      '<path class="steam s1" d="M8 7.5c-.9-1 .9-1.8 0-2.9" stroke="#c98a4b"/>' +
      '<path class="steam s2" d="M10.6 7.5c-.9-1 .9-1.8 0-2.9" stroke="#c98a4b"/>' +
      '<path class="steam s3" d="M13.2 7.5c-.9-1 .9-1.8 0-2.9" stroke="#c98a4b"/>',
  ),
} as const;

export type IconName = keyof typeof ICONS;

/**
 * Icons for the buttons of the macros dialog, 24x24 drawn for 22 px. The ring is drawn on
 * hover (CSS animates its dash offset); the trash lid is a group of its own so it can open.
 */
const action = (body: string): string =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle class="ring" cx="12" cy="12" r="11" pathLength="100"/>${body}</svg>`;

export const ACTION_ICONS = {
  /** Run: a play triangle. */
  play: action('<path class="shape" d="M9.3 7.2v9.6l7.9-4.8z" fill="currentColor" stroke="none"/>'),
  /** Run all: two play triangles. */
  playAll: action('<path class="shape" d="M5.5 7.4v9.2l6.4-4.6zM12.3 7.4v9.2l6.4-4.6z" fill="currentColor" stroke="none"/>'),
  /** Stop: a square. */
  stop: action('<rect class="shape" x="7.5" y="7.5" width="9" height="9" rx="1.2" fill="currentColor" stroke="none"/>'),
  /** Open: a folder opening. */
  folderOpen: action('<g class="shape"><path d="M4.5 8V6.5a1 1 0 0 1 1-1h3.2l1.4 1.4h7.4a1 1 0 0 1 1 1V10"/><path class="flap" d="M3.8 10.5h14.9l-1.6 7.5a1 1 0 0 1-1 .8H6.2a1 1 0 0 1-1-.8z"/></g>'),
  /** Markdown: a page with an M. */
  markdown: action('<g class="shape"><rect x="5" y="6" width="14" height="12" rx="1.2"/><path d="M8 15v-6l2.5 3 2.5-3v6"/><path d="M15.5 9.5v5.5M14 13.5l1.5 1.5 1.5-1.5"/></g>'),
  /** TSV: a table. */
  tsv: action('<g class="shape"><rect x="5" y="6" width="14" height="12" rx="1.2"/><path d="M5 10h14M5 14h14M10 6v12M15 6v12"/></g>'),
  /** CSV file: a page with a down arrow. */
  csv: action('<g class="shape"><path d="M7 4.5h6.5L17 8v11.5H7z"/><path d="M13.5 4.5V8H17"/><path d="M12 10.5v6M9.8 14.3l2.2 2.2 2.2-2.2"/></g>'),
  /** Fetch more: rows with an arrow down. */
  fetchMore: action('<g class="shape"><path d="M5.5 7h8M5.5 10.5h8M5.5 14h5"/><path d="M17 7v10M14.6 14.6 17 17l2.4-2.4"/></g>'),
  /** Retrieve all: rows with a double arrow down. */
  fetchAll: action('<g class="shape"><path d="M5.5 7h7M5.5 10.5h7M5.5 14h4"/><path d="M17 5.5v12M14.6 11.2 17 13.6l2.4-2.4M14.6 15.1 17 17.5l2.4-2.4"/></g>'),
  /** Edit: a pencil. */
  pencil: action('<path class="trace" d="M6.5 20.5h9" pathLength="100"/><g class="shape"><path d="m14.6 6.4 3 3L9.4 17.6 6 18l.4-3.4z"/><path d="m13.2 7.8 3 3"/></g>'),
  /** Delete: a trash can; the lid is its own group and swings open on hover. */
  trash: action('<g class="lid"><path d="M6.5 8h11"/><path d="M9.8 8V6.6a1 1 0 0 1 1-1h2.4a1 1 0 0 1 1 1V8"/></g><g class="shape"><path d="M7.6 8.2 8.3 17a1.6 1.6 0 0 0 1.6 1.5h4.2A1.6 1.6 0 0 0 15.7 17l.7-8.8"/><path d="M10.4 11v5M13.6 11v5"/></g>'),
  /** New: a page with a folded corner and a plus. */
  newPage: action('<g class="shape"><path d="M7 4.5h6.5L17 8v11.5H7z"/><path d="M13.5 4.5V8H17"/><path d="M12 11v5M9.5 13.5h5"/></g>'),
  /** Record: a dot in a ring. */
  record: action('<circle class="shape" cx="12" cy="12" r="4.6" fill="currentColor" stroke="none"/>'),
  /** Import: an arrow down into a tray. */
  importFile: action('<g class="shape"><g class="arrow"><path d="M12 5v9"/><path d="m8.5 10.5 3.5 3.5 3.5-3.5"/></g><path d="M6 15v2.5a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5V15"/></g>'),
  /** Export: an arrow up out of a tray. */
  exportFile: action('<g class="shape"><g class="arrow"><path d="M12 14V5"/><path d="M8.5 8.5 12 5l3.5 3.5"/></g><path d="M6 15v2.5a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5V15"/></g>'),
  /** Back: an arrow to the left. */
  back: action('<g class="shape"><path d="M17 12H7"/><path d="m11 7.5-4.5 4.5 4.5 4.5"/></g>'),
  /** Up one level: an arrow up with a bar. */
  up: action('<g class="shape"><path d="M12 18V8"/><path d="m7.5 12.5 4.5-4.5 4.5 4.5"/><path d="M7 5.5h10"/></g>'),
  /** Refresh: a circular arrow. */
  refresh: action('<g class="shape"><path d="M17.5 10.5A6 6 0 1 0 18 13.5"/><path d="M18 6v4.5h-4.5"/></g>'),
  /** Folder tree: a folder with a branch. */
  folderTree: action('<g class="shape"><path d="M5.5 8.5V6a1 1 0 0 1 1-1h3l1.5 1.5H17a1 1 0 0 1 1 1v2"/><path d="M4.5 10.5h15l-1 8.5H5.5z"/><path d="M8.5 14h3M8.5 16.5h5"/></g>'),
  /** Subfolders: a folder with two smaller folders branching below it. */
  subtree: action('<g class="shape"><path d="M4.5 6.5a1 1 0 0 1 1-1h2.6l1.2 1.2H12a1 1 0 0 1 1 1V10H4.5z"/><path d="M7 10v7.5h3.5"/><path d="M7 13.5h3.5"/><path d="M10.5 12.3a.8.8 0 0 1 .8-.8h1.9l.9.9h4.3a.8.8 0 0 1 .8.8v2.3h-8.7z"/><path d="M10.5 16.3a.8.8 0 0 1 .8-.8h1.9l.9.9h4.3a.8.8 0 0 1 .8.8v2.3h-8.7z"/></g>'),
  /** New folder: a folder with a plus. */
  newFolder: action('<g class="shape"><path d="M4 7.5a1.5 1.5 0 0 1 1.5-1.5H9l1.5 1.5h7A1.5 1.5 0 0 1 19 9v8a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 17z"/><path d="M11.5 11v5M9 13.5h5"/></g>'),
  /** View: an eye. */
  eye: action('<g class="shape"><path d="M3.5 12s3.2-5.5 8.5-5.5 8.5 5.5 8.5 5.5-3.2 5.5-8.5 5.5S3.5 12 3.5 12z"/><circle cx="12" cy="12" r="2.6"/></g>'),
  /** Save: a floppy disk. */
  save: action('<g class="shape"><path d="M5.5 5.5h10l3 3v10a1 1 0 0 1-1 1h-12a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1z"/><path d="M8.5 5.5v4.5h6V5.5"/><path d="M8 19.5v-5h8v5"/></g>'),
  /** Save as: the disk with a pencil over its corner. */
  saveAs: action('<g class="shape"><path d="M5.5 5.5h10l3 3v4.5"/><path d="M4.5 6.5v12a1 1 0 0 0 1 1h7"/><path d="M8.5 5.5v4.5h6V5.5"/><path d="m15.2 13.3 2.5 2.5-4.2 4.2-3 .5.5-3z"/></g>'),
  /** Copy: two pages. */
  copy: action('<g class="shape"><rect x="9" y="8.5" width="9.5" height="10.5" rx="1"/><path d="M15 8.5V6.5a1 1 0 0 0-1-1H6.5a1 1 0 0 0-1 1V15a1 1 0 0 0 1 1H9"/></g>'),
  /** Find: a magnifier. */
  find: action('<g class="shape"><circle cx="10.5" cy="10.5" r="5"/><path d="m14.2 14.2 4.8 4.8"/></g>'),
  /** History: a clock with a counter-clockwise arrow. */
  history: action('<g class="shape"><path d="M6.4 12a5.6 5.6 0 1 0 1.7-4"/><path d="M6.2 5.6v2.8h2.8"/><path d="M12 9v3.2l2.1 1.3"/></g>'),
  /** Wrap long lines: a returning arrow under text. */
  wrap: action('<g class="shape"><path d="M5 7.5h14M5 12h10.5a2.5 2.5 0 0 1 0 5H13"/><path d="m14.5 15.5-1.5 1.5 1.5 1.5"/><path d="M5 16.5h4"/></g>'),
} as const;

export type ActionIconName = keyof typeof ACTION_ICONS;

/** Colour on hover: play is green, edit yellow, delete red; blue for the rest. */
export type ActionTone = 'green' | 'yellow' | 'red' | 'blue';

/**
 * An icon button for an `.icon-actions` container (the Macros dialog, the IFS tool bars): the
 * ring draws around it on hover in its tone. `label` is the tooltip and the accessible name.
 */
export function actionButton(icon: ActionIconName, label: string, tone?: ActionTone): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = `act ${icon}${tone ? ` ${tone}` : ''}`;
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  b.innerHTML = ACTION_ICONS[icon];
  return b;
}
