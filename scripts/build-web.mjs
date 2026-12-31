// Builds the playgrounds of apps/web/ into apps/web/out/: a start page, and a page each for CodeMirror and Monaco. Open
// apps/web/out/index.html in a browser, or serve the folder. From a file, the browser does not let Monaco start its web worker:
// Monaco says so in the console, and does the work of the worker on the main thread.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { notices } from './notices.mjs';

rmSync('apps/web/out', { recursive: true, force: true });
mkdirSync('apps/web/out', { recursive: true });
const common = { bundle: true, loader: { '.txt': 'text', '.ttf': 'dataurl' }, format: 'iife', platform: 'browser', target: 'es2022', minify: true, sourcemap: true, metafile: true, banner: { js: '/*! Licenses of the contained work: THIRD-PARTY-NOTICES.txt */', css: '/*! Licenses of the contained work: THIRD-PARTY-NOTICES.txt */' } };
const pages = await build({ ...common, entryPoints: ['apps/web/codemirror.ts', 'apps/web/monaco.ts'], outdir: 'apps/web/out' });
const worker = await build({ ...common, entryPoints: ['monaco-editor/editor/editor.worker'], outfile: 'apps/web/out/editor.worker.js' });
// the pages show the version of the project
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
for (const file of ['index.html', 'codemirror.html', 'monaco.html']) writeFileSync(`apps/web/out/${file}`, readFileSync(`apps/web/${file}`, 'utf8').replaceAll('%VERSION%', version));
copyFileSync('apps/web/page.css', 'apps/web/out/page.css');
copyFileSync('assets/media/basex.svg', 'apps/web/out/basex.svg');
writeFileSync('apps/web/out/THIRD-PARTY-NOTICES.txt', notices([pages, worker].flatMap(result => Object.keys(result.metafile.inputs))));
console.log('apps/web/out/index.html');
