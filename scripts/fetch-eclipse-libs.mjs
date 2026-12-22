// Downloads what the Eclipse plugin is compiled against, so that no Eclipse installation is needed: into out/eclipse-libs/plugins,
// in the layout of an Eclipse installation. What is downloaded, and how it is checked, is in scripts/eclipse-libs.mjs.
// The jars are written to a folder of their own first, and replace the earlier ones only when all of them have been checked,
// so that nothing else is left in out/eclipse-libs/plugins: no jar of an earlier run, and no part of a failed one.
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CENTRAL, JARS, LSP4E, MAVEN } from './eclipse-libs.mjs';
import { cachedJar } from './eclipse-download.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, 'out', 'eclipse-libs', 'plugins');
const staging = path.join(root, 'out', 'eclipse-libs', 'plugins.download');

async function stageJar(id, url, sha256) {
  const name = JARS[id];
  const { bytes, cached } = await cachedJar({ url, file: path.join(target, name), sha256 });
  if (cached) console.log(`Verified cached ${name}`);
  await writeFile(path.join(staging, name), bytes);
}

await rm(staging, { recursive: true, force: true });
await mkdir(staging, { recursive: true });
try {
  await stageJar('org.eclipse.lsp4e', LSP4E.url, LSP4E.sha256);

  for (const { id, version, sha256 } of MAVEN) {
    const url = `${CENTRAL}/${id}/${version}/${id}-${version}.jar`;
    await stageJar(id, url, sha256);
  }
  await rm(target, { recursive: true, force: true });
  await rename(staging, target);
} catch (error) {
  await rm(staging, { recursive: true, force: true });
  throw error;
}
for (const name of Object.values(JARS)) console.log(name);
