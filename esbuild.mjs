// Builds the desktop page bundles into dist/desktop, which the Go binary embeds (main.go).
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';

const production = process.argv.includes('--production') || process.env.PRODUCTION === '1';
const watch = process.argv.includes('--watch');
const outdir = 'dist/desktop';

mkdirSync(outdir, { recursive: true });
cpSync('src/desktop/static', outdir, { recursive: true });

const pages = await esbuild.context({
  bundle: true,
  sourcemap: production ? false : 'inline',
  minify: production,
  target: 'es2022',
  logLevel: 'info',
  entryPoints: {
    // The terminal and settings pages are the VS Code webview bundles, unchanged.
    main: 'src/webview/main.ts',
    terminal: 'src/webview/terminal.css',
    settings: 'src/settings/main.ts',
    'settings-style': 'src/settings/settings.css',
    // Desktop only: the shell page and the frame shim.
    shell: 'src/desktop/shell.ts',
    broker: 'src/desktop/broker.ts',
    ghost: 'src/desktop/ghost.ts',
    shim: 'src/desktop/frameShim.ts',
  },
  outdir,
  format: 'iife',
  platform: 'browser',
});

// The double-byte (beta) tables, one script per host code page in dist/desktop/dbcs. The broker
// page adds one to itself (src/desktop/dbcsLoader.ts) only when a connection asks for the
// double-byte display, so the page bundles stay small without them.
const dbcsPages = [930, 939, 1399, 933, 1364, 935, 1388, 937, 1371];
const dbcs = await Promise.all(
  dbcsPages.map((c) =>
    esbuild.context({
      bundle: true,
      sourcemap: false,
      minify: production,
      target: 'es2022',
      logLevel: 'info',
      charset: 'utf8',
      entryPoints: [`src/engine/dbcs/cp${c}.generated.ts`],
      outfile: `${outdir}/dbcs/cp${c}.js`,
      format: 'iife',
      globalName: `__dbcsTables${c}`,
      platform: 'browser',
    }),
  ),
);

if (watch) {
  await Promise.all([pages.watch(), ...dbcs.map((c) => c.watch())]);
} else {
  await Promise.all([pages.rebuild(), ...dbcs.map((c) => c.rebuild())]);
  await Promise.all([pages.dispose(), ...dbcs.map((c) => c.dispose())]);
}
