// Removes the build artifacts: the bundles in out/, and the packages in dist/. Not node_modules.
import { rmSync } from 'node:fs';

for (const dir of ['out', 'dist']) rmSync(dir, { recursive: true, force: true });
