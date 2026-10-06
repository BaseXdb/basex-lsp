// Downloads what the Eclipse plugin is compiled against, so that no Eclipse installation is needed: into out/eclipse-libs/plugins,
// in the layout of an Eclipse installation. What is downloaded, and how it is checked, is in scripts/eclipse-libs.mjs.
// The jars are written to a folder of their own first, and replace the earlier ones only when all of them have been checked,
// so that nothing else is left in out/eclipse-libs/plugins: no jar of an earlier run, and no part of a failed one.
import { createHash } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CENTRAL, JARS, LSP4E, MAVEN } from './eclipse-libs.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, 'out', 'eclipse-libs', 'plugins');
const staging = path.join(root, 'out', 'eclipse-libs', 'plugins.download');

async function get(url, binary = true) {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`${url}: ${response.status}${response.status === 404 ? ' (has the file been removed? see scripts/eclipse-libs.mjs)' : ''}`);
  return binary ? Buffer.from(await response.arrayBuffer()) : response.text();
}

function check(url, bytes, algorithm, expected) {
  const actual = createHash(algorithm).update(bytes).digest('hex');
  if (actual !== expected) throw new Error(`${url}: ${algorithm} ${actual} instead of ${expected}`);
}

await rm(staging, { recursive: true, force: true });
await mkdir(staging, { recursive: true });
try {
  const lsp4e = await get(LSP4E.url);
  check(LSP4E.url, lsp4e, 'sha256', LSP4E.sha256);
  await writeFile(path.join(staging, JARS['org.eclipse.lsp4e']), lsp4e);

  for (const [id, version] of MAVEN) {
    const url = `${CENTRAL}/${id}/${version}/${id}-${version}.jar`;
    const jar = await get(url);
    check(url, jar, 'sha1', (await get(`${url}.sha1`, false)).trim().split(/\s+/)[0]);
    await writeFile(path.join(staging, JARS[id]), jar);
  }
  await rm(target, { recursive: true, force: true });
  await rename(staging, target);
} catch (error) {
  await rm(staging, { recursive: true, force: true });
  throw error;
}
for (const name of Object.values(JARS)) console.log(name);
