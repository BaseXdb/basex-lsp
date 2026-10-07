// Builds the playground of apps/web/ into apps/web/out/: open apps/web/out/index.html in a browser, no server is needed.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';

mkdirSync('apps/web/out', { recursive: true });
await build({
  entryPoints: ['apps/web/main.ts'], outfile: 'apps/web/out/main.js',
  bundle: true, loader: { '.txt': 'text' }, format: 'iife', platform: 'browser', target: 'es2022', minify: true, sourcemap: true,
});
copyFileSync('apps/web/index.html', 'apps/web/out/index.html');
copyFileSync('assets/media/basex.svg', 'apps/web/out/basex.svg');
console.log('apps/web/out/index.html');
