// One version for everything: the version of the root package.json is the canonical one.
//   node scripts/version.mjs            checks that all manifests agree with it
//   node scripts/version.mjs set 0.2.0  sets it everywhere (x.y.z or x.y.z-SNAPSHOT)
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const manifests = () => [
  'package.json',
  ...readdirSync('editors').map(d => `editors/${d}/package.json`),   // all of them, so that a new one cannot be left out
  ...readdirSync('packages').map(d => `packages/${d}/package.json`),
  ...readdirSync('apps').map(d => `apps/${d}/package.json`),
].filter(f => existsSync(f));
const MANIFEST = 'editors/eclipse/META-INF/MANIFEST.MF';
const LOCK = 'package-lock.json';

/** The entries of the lockfile that hold a version: the project itself, and each workspace (by its folder). */
const lockKeys = (lock) => ['', ...manifests().slice(1).map(f => f.replace(/\/package\.json$/, '')).filter(dir => dir in lock.packages)];
const VERSION = /^(\d+\.\d+\.\d+)(-SNAPSHOT)?$/;

/** What disagrees with the version of the root package.json. The Eclipse manifest has x.y.z.qualifier for either form. */
export function problems() {
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
  const found = [];
  if (!VERSION.test(version)) found.push(`package.json: ${version} is neither x.y.z nor x.y.z-SNAPSHOT`);
  for (const file of manifests()) {
    const own = JSON.parse(readFileSync(file, 'utf8')).version;
    if (own !== version) found.push(`${file}: ${own} instead of ${version}`);
  }
  const lock = JSON.parse(readFileSync(LOCK, 'utf8'));
  if (lock.version !== version) found.push(`${LOCK}: ${lock.version} instead of ${version}`);
  for (const key of lockKeys(lock)) if (lock.packages[key].version !== version) found.push(`${LOCK}: ${key || 'the project'} has ${lock.packages[key].version} instead of ${version}`);
  const bundle = /^Bundle-Version: (.*)$/m.exec(readFileSync(MANIFEST, 'utf8'))?.[1].trim();
  if (bundle !== `${version.replace('-SNAPSHOT', '')}.qualifier`) found.push(`${MANIFEST}: ${bundle} instead of ${version.replace('-SNAPSHOT', '')}.qualifier`);
  return found;
}

/** Sets the version in all manifests, by changing the text only, so that nothing else in them moves. */
export function setVersion(version) {
  if (!VERSION.test(version)) throw new Error('Use x.y.z or x.y.z-SNAPSHOT');
  for (const file of manifests()) {
    writeFileSync(file, readFileSync(file, 'utf8').replace(/"version": "[^"]*"/, () => `"version": "${version}"`));
  }
  const lock = JSON.parse(readFileSync(LOCK, 'utf8'));   // npm would do the same on `npm install`, but needs no network for it
  lock.version = version;
  for (const key of lockKeys(lock)) lock.packages[key].version = version;
  writeFileSync(LOCK, JSON.stringify(lock, null, 2) + '\n');
  writeFileSync(MANIFEST, readFileSync(MANIFEST, 'utf8').replace(/^Bundle-Version: .*$/m, () => `Bundle-Version: ${version.replace('-SNAPSHOT', '')}.qualifier`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, version] = process.argv.slice(2);
  if (command === 'set') { setVersion(version); console.log(`version ${version}`); }
  else {
    const found = problems();
    if (found.length) { console.error(found.join('\n')); process.exit(1); }
    console.log('versions agree');
  }
}
