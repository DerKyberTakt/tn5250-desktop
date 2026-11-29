import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import * as cp937 from '../../src/engine/dbcs/cp937.generated';
import { cachedDbcsTables, dbcsGlobalName, loadDbcsTables } from '../../src/desktop/dbcsLoader';

const g = globalThis as Record<string, unknown>;

afterEach(() => {
  for (const c of [937, 4242]) delete g[dbcsGlobalName(c)];
});

describe('desktop double-byte tables loader', () => {
  it('asks for dbcs/cpNNN.js, reads the global the script sets, and loads a page once', async () => {
    const urls: string[] = [];
    const inject = async (url: string): Promise<void> => {
      urls.push(url);
      g[dbcsGlobalName(937)] = cp937;
    };
    expect(cachedDbcsTables(937)).toBeUndefined();
    const [a, b] = await Promise.all([loadDbcsTables(937, inject), loadDbcsTables(937, inject)]);
    expect(a).toBe(b);
    expect(a.sb.length).toBe(256);
    expect(urls).toEqual(['dbcs/cp937.js']);
    expect(cachedDbcsTables(937)).toBe(a);
    await loadDbcsTables(937, inject);
    expect(urls).toHaveLength(1);
  });

  it('refuses a script that sets no tables or damaged ones, and tries again on the next call', async () => {
    await expect(loadDbcsTables(4242, async () => undefined)).rejects.toThrow('damaged');
    g[dbcsGlobalName(4242)] = { sb: 'short' };
    await expect(loadDbcsTables(4242, async () => undefined)).rejects.toThrow('damaged');
    await expect(
      loadDbcsTables(4242, async () => {
        throw new Error('dbcs/cp4242.js could not be loaded');
      }),
    ).rejects.toThrow('could not be loaded');
    expect(cachedDbcsTables(4242)).toBeUndefined();
  });

  // The bundle esbuild writes to dist/desktop/dbcs (npm run build) is the file the app serves.
  const built = join(__dirname, '..', '..', 'dist', 'desktop', 'dbcs');
  it.skipIf(!existsSync(join(built, 'cp930.js')))('the built script sets the global with the same tables as the source', () => {
    const sandbox: Record<string, unknown> = {};
    runInNewContext(readFileSync(join(built, 'cp930.js'), 'utf8'), sandbox);
    const t = sandbox[dbcsGlobalName(930)] as { sb: string; db: Record<number, string> };
    expect(t.sb.length).toBe(256);
    expect(t.db[0x40]?.charAt(0)).toBe('　');
  });
});
