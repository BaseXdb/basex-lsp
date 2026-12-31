// Type-checks every project. The configurations differ on purpose: the core has neither Node nor DOM types, the web app and the CodeMirror
// package have DOM but no Node types, the server and the tests have Node types.
import { spawnSync } from 'node:child_process';

const projects = [
  'packages/core', 'packages/core/test', 'packages/server', 'packages/server/test',
  'editors/vscode', 'editors/vscode/test', 'editors/codemirror', 'editors/codemirror/test', 'editors/monaco', 'editors/monaco/test', 'editors/basex-cm6', 'editors/basex-cm6/test', 'apps/web',
];
let failed = false;
for (const project of projects) {
  const result = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', project], { stdio: 'inherit' });
  if (result.status !== 0) { console.error(`type errors in ${project}`); failed = true; }
}
if (failed) process.exit(1);
