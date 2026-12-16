/**
 * The small pictures before the names in the IFS list: a folder, or a page that says what
 * kind of file it is (a table for CSV, a red page for PDF, a picture, a box for an archive ...).
 * The kind comes from the name alone; nothing is read from the host for it.
 */

export type FileKind = 'folder' | 'link' | 'object' | 'text' | 'table' | 'sheet' | 'doc' | 'slides' | 'pdf' | 'image' | 'archive' | 'code' | 'data' | 'web' | 'key' | 'program' | 'media' | 'file';

const BY_EXTENSION: Record<string, FileKind> = {};
const kinds: Array<[FileKind, string]> = [
  ['text', 'txt log md rst out lst err msg ini cfg conf properties env readme text'],
  ['table', 'csv tsv tab dsv psv'],
  ['sheet', 'xls xlsx xlsm ods numbers'],
  ['doc', 'doc docx rtf odt pages'],
  ['slides', 'ppt pptx odp key'],
  ['pdf', 'pdf afp ps'],
  ['image', 'png jpg jpeg gif bmp tif tiff webp svg ico heic'],
  ['archive', 'zip gz tgz tar bz2 xz 7z rar jar war ear savf save file iso'],
  ['code', 'sql rpgle sqlrpgle rpg clle clp cl dds dspf prtf pf lf cmd cbl cblle c h cpp hpp java js ts mjs py rb php go rs sh bash ksh pl bnd mbr'],
  ['data', 'json xml yaml yml toml ndjson jsonl avro parquet'],
  ['web', 'html htm css xhtml jsp'],
  ['key', 'pem crt cer der p12 pfx kdb sth rdb jks key pub csr'],
  ['program', 'exe dll msi bat ps1 com bin so pgm srvpgm module class'],
  ['media', 'mp3 wav ogg flac mp4 mov avi mkv webm'],
];
for (const [kind, list] of kinds) for (const ext of list.split(' ')) BY_EXTENSION[ext] ??= kind;

/** What a list row is, for its picture. `type` is the file server's (4 = a QSYS.LIB object). */
export function fileKind(e: { name: string; dir: boolean; symlink?: boolean; type?: number }): FileKind {
  if (e.dir) return 'folder';
  if (e.symlink) return 'link';
  if (e.type === 4) return 'object';
  const dot = e.name.lastIndexOf('.');
  if (dot <= 0 || dot === e.name.length - 1) return /^(readme|license|notice|changelog)$/i.test(e.name) ? 'text' : 'file';
  return BY_EXTENSION[e.name.slice(dot + 1).toLowerCase()] ?? 'file';
}

/** A page with its corner folded, 16 by 16; the kind draws on it. */
const PAGE = '<path class="page" d="M3.5 1.5h6l3 3v10h-9z"/><path class="fold" d="M9.5 1.5v3h3"/>';
const svg = (inner: string): string => `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">${inner}</svg>`;

const PICTURES: Record<FileKind, string> = {
  folder: svg('<path class="tab" d="M1.5 4.5v-1a1 1 0 0 1 1-1h3.2l1.3 1.6h6.5a1 1 0 0 1 1 1v.4z"/><path class="body" d="M1.5 5.2h13v7.3a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z"/>'),
  link: svg(`${PAGE}<path class="mark" d="M6 11.5l3.5-3.5M7 8h2.5v2.5"/>`),
  object: svg('<path class="page" d="M2.5 5 8 2l5.5 3v6L8 14l-5.5-3z"/><path class="mark" d="M2.5 5 8 8l5.5-3M8 8v6"/>'),
  text: svg(`${PAGE}<path class="mark" d="M5.5 7.5h5M5.5 9.500h5M5.5 11.500h3"/>`),
  table: svg(`${PAGE}<path class="mark" d="M5.5 7h5v5h-5zM5.5 9.500h5M8 7v5"/>`),
  sheet: svg(`${PAGE}<path class="mark" d="M5.5 7h5v5h-5zM5.5 9.500h5M8 7v5"/>`),
  doc: svg(`${PAGE}<path class="mark" d="M5.5 7h5M5.5 9h5M5.5 11h5"/>`),
  slides: svg(`${PAGE}<path class="mark" d="M5.5 7.500h5v3.500h-5zM8 11v1.5"/>`),
  pdf: svg(`${PAGE}<path class="band" d="M3.5 9.500h9v5h-9z"/>`),
  image: svg(`${PAGE}<circle class="dot" cx="6.5" cy="7.5" r="1"/><path class="mark" d="M4.5 12.500l2.5-2.5 1.5 1.5 1.5-2 1.5 3z"/>`),
  archive: svg(`${PAGE}<path class="mark" d="M7 2.500h1.500M7 4.500h1.500M7 6.500h1.500M7 8.500h1.500v3h-1.500z"/>`),
  code: svg(`${PAGE}<path class="mark" d="M7 8l-1.8 1.800L7 11.600M9 8l1.8 1.800L9 11.6"/>`),
  data: svg(`${PAGE}<path class="mark" d="M7 7.500c-1 0-1 .8-1 1.300s-.5.9-1 .900c.5 0 1 .4 1 .900s0 1.3 1 1.300M9 7.500c1 0 1 .8 1 1.300s.5.9 1 .900c-.5 0-1 .4-1 .900s0 1.3-1 1.3"/>`),
  web: svg(`${PAGE}<circle class="mark" cx="8" cy="9.7" r="2.6"/><path class="mark" d="M5.4 9.700h5.200M8 7.100c-1.2 1.5-1.2 3.7 0 5.200M8 7.100c1.2 1.5 1.2 3.7 0 5.2"/>`),
  key: svg(`${PAGE}<circle class="mark" cx="6.7" cy="10.5" r="1.4"/><path class="mark" d="M8 9.600l2.8-2.300M9.7 8.200l.9 1"/>`),
  program: svg(`${PAGE}<path class="mark" d="M5.5 7.500l2 1.7-2 1.700M8.5 11.500h2"/>`),
  media: svg(`${PAGE}<path class="band" d="M6.5 7.300v4.600l4-2.300z"/>`),
  file: svg(PAGE),
};

/** The picture for a row: `<span class="icon ft-KIND">` with its drawing. */
export function entryIcon(e: { name: string; dir: boolean; symlink?: boolean; type?: number }): HTMLSpanElement {
  const kind = fileKind(e);
  const span = document.createElement('span');
  span.className = `icon ft-${kind}${kind === 'folder' ? ' folder' : ' file'}`;
  span.innerHTML = PICTURES[kind];
  return span;
}
