// Installs the packaged .vsix into VS Code (default profile, or the one named): node scripts/install.mjs [profile]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const { name, version } = JSON.parse(readFileSync('editors/vscode/package.json', 'utf8'));
const profile = process.argv[2] ? ['--profile', process.argv[2]] : [];
execFileSync('code', [...profile, '--install-extension', `dist/${name}-${version}.vsix`, '--force'], { stdio: 'inherit', shell: true });
console.log('Installed; reload the VS Code window to pick it up.');
