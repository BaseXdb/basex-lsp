// Installs the packaged .vsix into VS Code (default profile): node scripts/install.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const { name, version } = JSON.parse(readFileSync('editors/vscode/package.json', 'utf8'));
execFileSync('code', ['--install-extension', `dist/${name}-${version}.vsix`, '--force'], { stdio: 'inherit', shell: true });
console.log('Installed; reload the VS Code window to pick it up.');
