// Packs the CodeMirror package (editors/codemirror, after `npm run build`) as dist/<name>-<version>.tgz, the file that
// `npm publish` would upload, and checks what it contains.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const folder = path.join(root, 'editors', 'codemirror');
const dist = path.join(root, 'dist');
mkdirSync(dist, { recursive: true });

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const result = spawnSync(npm, ['pack', '--json', '--pack-destination', dist], { cwd: folder, encoding: 'utf8', shell: process.platform === 'win32' });
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`npm pack exited with ${result.status}: ${result.stderr}`);
const [packed] = JSON.parse(result.stdout);

const files = packed.files.map(f => f.path).sort();
const expected = ['LICENSE', 'LICENSES', 'README.md', 'dist/index.cjs', 'dist/index.d.ts', 'dist/index.js', 'package.json'];
const missing = expected.filter(f => !files.includes(f)), unexpected = files.filter(f => !expected.includes(f));
if (missing.length || unexpected.length) throw new Error(`The package is not what it should be. Missing: ${missing.join(', ') || 'nothing'}. Unexpected: ${unexpected.join(', ') || 'nothing'}.`);
const { version } = JSON.parse(readFileSync(path.join(folder, 'package.json'), 'utf8'));
if (packed.version !== version) throw new Error(`Packed ${packed.version} instead of ${version}`);
console.log(path.join(dist, packed.filename));
