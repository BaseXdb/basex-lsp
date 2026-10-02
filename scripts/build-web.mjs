// Builds the browser prototype of web/ into out/web/: open out/web/index.html in a browser, no server is needed.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';

mkdirSync('out/web', { recursive: true });
await build({
  entryPoints: ['web/main.ts'], outfile: 'out/web/main.js',
  bundle: true, format: 'iife', platform: 'browser', target: 'es2022', minify: true, sourcemap: true,
});
copyFileSync('web/index.html', 'out/web/index.html');
copyFileSync('media/basex.svg', 'out/web/basex.svg');
console.log('out/web/index.html');
