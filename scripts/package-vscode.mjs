// Packages the VS Code extension (editors/vscode, after `npm run build`) as dist/<name>-<version>.vsix.
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extension = path.join(root, 'editors', 'vscode');
const { name, version, repository } = JSON.parse(await readFile(path.join(extension, 'package.json'), 'utf8'));
const dist = path.join(root, 'dist');
await mkdir(dist, { recursive: true });
await mkdir(path.join(extension, 'out'), { recursive: true });
const output = path.join(dist, `${name}-${version}.vsix`);
// The Marketplace page is the README, and vsce rejects SVG images there: use the PNG logo in the packaged copy.
const readme = path.join(extension, 'out', 'README.vsix.md');   // a build intermediate, which is not a deliverable like what is in dist/
await writeFile(readme, (await readFile(path.join(root, 'README.md'), 'utf8')).replaceAll('basex.svg', 'basex.png'));
// vsce detects only GitHub and gitlab.com repositories, so it is given the URLs of the self-hosted GitLab for relative links.
const project = repository.url.replace(/\.git$/, '');
const vsce = path.join(root, 'node_modules', '@vscode', 'vsce', 'vsce');
const args = [vsce, 'package', '--no-dependencies', '--out', output, '--readme-path', 'out/README.vsix.md',
  '--baseContentUrl', `${project}/-/blob/main`, '--baseImagesUrl', `${project}/-/raw/main`];
const result = spawnSync(process.execPath, args, { cwd: extension, stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`vsce exited with ${result.status}`);
