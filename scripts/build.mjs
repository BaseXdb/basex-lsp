// Builds the bundles: the language server (packages/server/out/server.cjs) and the VS Code client, and puts what the VS Code
// extension needs into editors/vscode/. With --watch, it rebuilds on changes.
import { context } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/** Copies files, so that the extension can be run (F5) and packaged from its folder. */
function copy(copies) {
  for (const [from, to] of copies) { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); }
}

// what is shared: copied once, before the builds
copy([
    ['assets/language-configuration.json', 'editors/vscode/language-configuration.json'],
    ['assets/media/basex.png', 'editors/vscode/media/basex.png'],
    ['LICENSE', 'editors/vscode/LICENSE'],
    ['LICENSES', 'editors/vscode/LICENSES'],
]);

// the server goes into the extension after each of its own builds, so that it is never copied before it exists
const staging = {
  name: 'stage-server',
  setup: (build) => build.onEnd(result => {
    if (!result.errors.length) copy([['packages/server/out/server.cjs', 'editors/vscode/out/server.js'], ['packages/server/out/server.cjs.map', 'editors/vscode/out/server.cjs.map']]);
  }),
};
const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node20', sourcemap: true };

const contexts = await Promise.all([
  context({ ...common, entryPoints: { server: 'packages/server/src/server.ts' }, outdir: 'packages/server/out', outExtension: { '.js': '.cjs' }, plugins: [staging] }),
  context({ ...common, entryPoints: { client: 'editors/vscode/src/client.ts' }, outdir: 'editors/vscode/out', external: ['vscode'] }),
]);

if (process.argv.includes('--watch')) await Promise.all(contexts.map(c => c.watch()));
else for (const c of contexts) { await c.rebuild(); await c.dispose(); }
