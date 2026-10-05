// Removes the build artifacts: the bundles (out/), what the build copies into editors/vscode/, and the packages in dist/.
// Not node_modules.
import { rmSync } from 'node:fs';

for (const path of [
  'dist', 'out', 'packages/server/out', 'apps/web/out', 'editors/vscode/out',
  'editors/vscode/media', 'editors/vscode/language-configuration.json', 'editors/vscode/LICENSE', 'editors/vscode/LICENSES',
]) rmSync(path, { recursive: true, force: true });
