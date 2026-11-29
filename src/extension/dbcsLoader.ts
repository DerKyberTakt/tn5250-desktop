import type { DbcsTables } from '../engine/dbcs';
import { cachedDbcsTables } from '../desktop/dbcsLoader';

/**
 * The desktop's version of this file (the extension reads dist/dbcs with Node's require, which
 * a page cannot do). The session controller asks for the tables of the double-byte host code
 * page (beta) synchronously; the broker page has read them before it connects
 * (src/desktop/dbcsLoader.ts), so this only hands over what is loaded.
 */
export function loadDbcsTables(ccsid: number): DbcsTables {
  const tables = cachedDbcsTables(ccsid);
  if (!tables) throw new Error(`double-byte tables of ${ccsid} are not loaded`);
  return tables;
}
