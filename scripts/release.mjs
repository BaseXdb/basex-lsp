// Release preparation only: this script never commits, tags, pushes or creates a GitHub release.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setVersion } from './version.mjs';

export function validateVersion(version) {
  if (typeof version !== 'string' || version !== version.trim()
      || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)
      || version.split('.').some(part => Number(part) > 2_147_483_647)) {
    throw new Error('Use a three-component release version such as 0.1.0 (no v prefix, leading zeros or suffix).');
  }
  return version;
}

export function selectVersion(existingVersions, override = '') {
  const highest = existingVersions.reduce((major, version) =>
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)
      ? Math.max(major, Number(version.split('.')[0])) : major, 0);
  const version = validateVersion(override || `${highest + 1}.0.0`);
  if (existingVersions.includes(version)) throw new Error(`Release version ${version} already exists as a tag or release, including a draft.`);
  return version;
}

/** The highest of the published releases below the given one, or '' if there is none. */
export function previousRelease(published, version) {
  validateVersion(version);
  const compare = (a, b) => a.localeCompare(b, 'en', { numeric: true });
  return published.filter(other => /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(other) && compare(other, version) < 0)
    .sort(compare).at(-1) ?? '';
}

export function releaseTitle(version) {
  validateVersion(version);
  return version.endsWith('.0.0') ? version.split('.')[0] : version;
}

export function nextSnapshot(existingVersions, releasedVersion) {
  validateVersion(releasedVersion);
  return `${selectVersion([...existingVersions, releasedVersion])}-SNAPSHOT`;
}

/** The files of the playgrounds, in apps/web/out, as they are deployed: without the source maps. */
export const PLAYGROUND = ['index.html', 'codemirror.html', 'codemirror.js', 'monaco.html', 'monaco.js', 'monaco.css', 'editor.worker.js', 'page.css', 'basex.svg', 'THIRD-PARTY-NOTICES.txt'];

export function releaseFiles(version) {
  validateVersion(version);
  return [
    `basex-lsp-${version}.vsix`,
    `basex-codemirror-lang-xquery-${version}.tgz`,
    `basex-monaco-xquery-${version}.tgz`,
    `basex-cm6-${version}.js`,
    `org.basex.lsp.eclipse_${version}.jar`,
    `basex-playground-${version}.tar.gz`,
  ].sort();
}

export async function prepareVersion(version) {
  validateVersion(version);
  await writeVersion(version);
}

export async function prepareSnapshot(version) {
  if (typeof version !== 'string' || !version.endsWith('-SNAPSHOT')) throw new Error('Use a snapshot version such as 2.0.0-SNAPSHOT.');
  const requested = validateVersion(version.slice(0, -'-SNAPSHOT'.length));
  const current = validateVersion(JSON.parse(await readFile('package.json', 'utf8')).version.replace(/-SNAPSHOT$/, ''));
  const before = current.split('.').map(Number), after = requested.split('.').map(Number);
  for (let i = 0; i < before.length; i++) {
    if (before[i] > after[i]) { version = `${current}-SNAPSHOT`; break; }
    if (before[i] < after[i]) break;
  }
  await writeVersion(version);
  return version;
}

async function writeVersion(version) {
  const readme = await readFile('README.md', 'utf8');
  const banner = /^\*(?:(?:Pre-release|Development) \([^\r\n]+\)|Version [^\r\n]+)\.\*$/m;
  if (!banner.test(readme)) throw new Error('README.md has no version banner.');
  setVersion(version);
  const label = version.endsWith('-SNAPSHOT') ? `Development (${version})` : `Version ${version}`;
  await writeFile('README.md', readme.replace(banner, `*${label}.*`));
}

async function assertPackageVersion(root, version) {
  validateVersion(version);
  const actual = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
  if (actual !== version) throw new Error(`Package version ${actual} does not match release ${version}.`);
}

export async function checkAssets(directory, version) {
  for (const file of releaseFiles(version)) {
    const info = await stat(path.join(directory, file));
    if (!info.isFile() || info.size === 0) throw new Error(`Release asset is not a non-empty file: ${file}`);
  }
}

export async function verifyAssets(directory, version) {
  const actual = (await readdir(directory)).sort();
  if (actual.join('\n') !== releaseFiles(version).join('\n')) throw new Error('The release asset directory does not contain exactly the expected files.');
  await checkAssets(directory, version);
}

export async function prepareAssets(root, version) {
  await assertPackageVersion(root, version);
  const dist = path.join(root, 'dist');
  await mkdir(dist, { recursive: true });
  // GNU tar interprets a Windows drive prefix in an archive path as a remote host.
  execFileSync('tar', ['-czf', `dist/basex-playground-${version}.tar.gz`,
    '-C', 'apps/web/out', ...PLAYGROUND], { cwd: root, stdio: 'inherit' });
  await checkAssets(dist, version);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, version, versionsFile] = process.argv.slice(2);
  if (command === 'select') {
    const existing = (await readFile(versionsFile, 'utf8')).split(/\r?\n/).filter(Boolean);
    const selected = selectVersion(existing, version);
    // Check that the following snapshot is representable before any release is created.
    nextSnapshot(existing, selected);
    console.log(`RELEASE_VERSION=${selected}\nRELEASE_TITLE=${releaseTitle(selected)}`);
  } else if (command === 'next-snapshot') {
    const existing = (await readFile(versionsFile, 'utf8')).split(/\r?\n/).filter(Boolean);
    console.log(nextSnapshot(existing, version));
  } else if (command === 'previous') {
    const published = (await readFile(versionsFile, 'utf8')).split(/\r?\n/).filter(Boolean);
    console.log(previousRelease(published, version));
  } else if (command === 'validate') console.log(`Release version: ${validateVersion(version)}`);
  else if (command === 'prepare') await prepareVersion(version);
  else if (command === 'snapshot') console.log(await prepareSnapshot(version));
  else if (command === 'assets') await prepareAssets(process.cwd(), version);
  else if (command === 'verify') {
    await verifyAssets(versionsFile, version);
    for (const file of releaseFiles(version)) console.log(path.join(versionsFile, file));
  } else if (command === 'files') {
    await assertPackageVersion(process.cwd(), version);
    await checkAssets('dist', version);
    for (const file of releaseFiles(version)) console.log(path.join('dist', file));
  } else throw new Error('Usage: node scripts/release.mjs select "[x.y.z]" versions-file | next-snapshot x.y.z versions-file | previous x.y.z published-file | snapshot x.y.z-SNAPSHOT | verify x.y.z assets-directory | validate|prepare|assets|files x.y.z');
}
