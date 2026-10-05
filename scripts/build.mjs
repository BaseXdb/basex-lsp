// Builds the bundles: the language server (packages/server/out/server.cjs), the VS Code client, and the CodeMirror package
// (editors/codemirror/dist), and puts what the VS Code extension and the CodeMirror package need into their folders.
// With --watch, it rebuilds on changes.
import { context } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** Copies files, so that the extension and the package can be run and packaged from their own folders. */
function copy(copies) {
  for (const [from, to] of copies) { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); }
}

// what is shared: copied once, before the builds
copy([
  ['assets/language-configuration.json', 'editors/vscode/language-configuration.json'],
  ['assets/media/basex.png', 'editors/vscode/media/basex.png'],
  ['LICENSE', 'editors/vscode/LICENSE'],
  ['LICENSES', 'editors/vscode/LICENSES'],
  ['LICENSE', 'editors/codemirror/LICENSE'],
  ['LICENSES', 'editors/codemirror/LICENSES'],
]);

// the server goes into the extension after each of its own builds, so that it is never copied before it exists
const staging = {
  name: 'stage-server',
  setup: (build) => build.onEnd(result => {
    if (!result.errors.length) copy([['packages/server/out/server.cjs', 'editors/vscode/out/server.js'], ['packages/server/out/server.cjs.map', 'editors/vscode/out/server.cjs.map']]);
  }),
};
const node = { bundle: true, platform: 'node', format: 'cjs', target: 'node20', sourcemap: true };
// the CodeMirror package: the core is inlined, as it is not published; what CodeMirror provides is the peer dependencies of the host
const library = { bundle: true, platform: 'browser', target: 'es2022', external: ['@codemirror/*', '@lezer/*'], entryPoints: { index: 'editors/codemirror/src/index.ts' }, outdir: 'editors/codemirror/dist' };

const contexts = await Promise.all([
  context({ ...node, entryPoints: { server: 'packages/server/src/server.ts' }, outdir: 'packages/server/out', outExtension: { '.js': '.cjs' }, plugins: [staging] }),
  context({ ...node, entryPoints: { client: 'editors/vscode/src/client.ts' }, outdir: 'editors/vscode/out', external: ['vscode'] }),
  context({ ...library, format: 'esm' }),
  context({ ...library, format: 'cjs', outExtension: { '.js': '.cjs' } }),
]);

/**
 * The declarations of the CodeMirror package: only index.d.ts, which has to say all that the package exports by itself, so
 * that it refers to CodeMirror only. The other declarations that the compiler emits would refer to the core, which is inlined.
 */
function declarations() {
  const out = mkdtempSync(join(tmpdir(), 'basex-codemirror-'));
  try {
    const result = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'editors/codemirror', '--noEmit', 'false',
      '--declaration', '--emitDeclarationOnly', '--rootDir', '.', '--outDir', out], { stdio: 'inherit' });
    if (result.status !== 0) throw new Error('tsc failed to emit the declarations');
    const text = readFileSync(join(out, 'editors/codemirror/src/index.d.ts'), 'utf8');
    const foreign = [...text.matchAll(/from '([^']+)'/g)].map(m => m[1]).filter(s => !s.startsWith('@codemirror/') && !s.startsWith('@lezer/'));
    if (foreign.length) throw new Error(`editors/codemirror/dist/index.d.ts refers to ${foreign.join(', ')}: define in index.ts what it exports`);
    mkdirSync('editors/codemirror/dist', { recursive: true });
    writeFileSync('editors/codemirror/dist/index.d.ts', text);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

if (process.argv.includes('--watch')) await Promise.all(contexts.map(c => c.watch()));
else {
  for (const c of contexts) { await c.rebuild(); await c.dispose(); }
  declarations();
}
