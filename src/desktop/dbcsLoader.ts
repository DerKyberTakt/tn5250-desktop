import type { DbcsTables } from '../engine/dbcs';

/**
 * Loads the tables of a double-byte host code page (beta) in the broker page. esbuild.mjs builds
 * each page src/engine/dbcs/cpNNN.generated.ts into its own script, dist/desktop/dbcs/cpNNN.js
 * (embedded in the app like every other page file), which sets the global `__dbcsTablesNNN`.
 * The script is added to the page only when a connection asks for the double-byte display, so
 * the normal bundles do not carry the tables. The page's content security policy allows scripts
 * from the app itself only, so a script element is the way in (no fetch and eval).
 */
const cache = new Map<number, DbcsTables>();
const pending = new Map<number, Promise<DbcsTables>>();

export const dbcsGlobalName = (ccsid: number): string => `__dbcsTables${ccsid}`;

/** Adds `<script src=url>` to the page and resolves when it has run. */
export function injectScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = url;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error(`${url} could not be loaded`));
    document.head.appendChild(el);
  });
}

function tablesOf(ccsid: number): DbcsTables {
  const mod = (globalThis as unknown as Record<string, DbcsTables | undefined>)[dbcsGlobalName(ccsid)];
  if (!mod || typeof mod.sb !== 'string' || mod.sb.length !== 256) throw new Error(`double-byte tables of ${ccsid} are damaged`);
  return mod;
}

/** The tables of a page that loadDbcsTables has already read; undefined until then. */
export function cachedDbcsTables(ccsid: number): DbcsTables | undefined {
  return cache.get(ccsid);
}

/** Reads the tables of a host code page once; later calls (and calls made while it loads) share the result. */
export function loadDbcsTables(ccsid: number, inject: (url: string) => Promise<void> = injectScript): Promise<DbcsTables> {
  const hit = cache.get(ccsid);
  if (hit) return Promise.resolve(hit);
  const running = pending.get(ccsid);
  if (running) return running;
  const p = inject(`dbcs/cp${ccsid}.js`)
    .then(() => {
      const tables = tablesOf(ccsid);
      cache.set(ccsid, tables);
      return tables;
    })
    .finally(() => pending.delete(ccsid));
  pending.set(ccsid, p);
  return p;
}
