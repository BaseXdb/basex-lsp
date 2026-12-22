// Release preparation only: this script never commits, tags, pushes or creates a GitHub release.
import { createHash } from 'node:crypto';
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

export function releaseTitle(version) {
  validateVersion(version);
  return version.endsWith('.0.0') ? version.split('.')[0] : version;
}

export function nextSnapshot(existingVersions, releasedVersion) {
  validateVersion(releasedVersion);
  return `${selectVersion([...existingVersions, releasedVersion])}-SNAPSHOT`;
}

export function releaseFiles(version) {
  validateVersion(version);
  return [
    `basex-lsp-${version}.vsix`,
    `basex-codemirror-lang-xquery-${version}.tgz`,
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

async function checksumText(directory, version) {
  const lines = [];
  for (const file of releaseFiles(version)) {
    const target = path.join(directory, file);
    const info = await stat(target);
    if (!info.isFile() || info.size === 0) throw new Error(`Release asset is not a non-empty file: ${file}`);
    const digest = createHash('sha256').update(await readFile(target)).digest('hex');
    lines.push(`${digest}  ${file}\n`);
  }
  return lines.join('');
}

export async function writeChecksums(directory, version) {
  await writeFile(path.join(directory, 'SHA256SUMS'), await checksumText(directory, version));
}

export async function verifyAssets(directory, version) {
  const expected = [...releaseFiles(version), 'SHA256SUMS'].sort();
  const actual = (await readdir(directory)).sort();
  if (actual.join('\n') !== expected.join('\n')) throw new Error('The release asset directory does not contain exactly the expected files.');
  if (await readFile(path.join(directory, 'SHA256SUMS'), 'utf8') !== await checksumText(directory, version)) {
    throw new Error('Release asset checksums do not match SHA256SUMS.');
  }
}

export async function prepareAssets(root, version) {
  await assertPackageVersion(root, version);
  const dist = path.join(root, 'dist');
  await mkdir(dist, { recursive: true });
  // GNU tar interprets a Windows drive prefix in an archive path as a remote host.
  execFileSync('tar', ['-czf', `dist/basex-playground-${version}.tar.gz`,
    '-C', 'apps/web/out', 'index.html', 'main.js', 'basex.svg'], { cwd: root, stdio: 'inherit' });
  await writeChecksums(dist, version);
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
  } else if (command === 'validate') console.log(`Release version: ${validateVersion(version)}`);
  else if (command === 'prepare') await prepareVersion(version);
  else if (command === 'snapshot') console.log(await prepareSnapshot(version));
  else if (command === 'assets') await prepareAssets(process.cwd(), version);
  else if (command === 'verify') {
    await verifyAssets(versionsFile, version);
    for (const file of [...releaseFiles(version), 'SHA256SUMS']) console.log(path.join(versionsFile, file));
  } else if (command === 'files') {
    await assertPackageVersion(process.cwd(), version);
    for (const file of [...releaseFiles(version), 'SHA256SUMS']) {
      const target = path.join('dist', file);
      const info = await stat(target);
      if (!info.isFile() || info.size === 0) throw new Error(`Missing or empty release asset: ${target}`);
      console.log(target);
    }
  } else throw new Error('Usage: node scripts/release.mjs select "[x.y.z]" versions-file | next-snapshot x.y.z versions-file | snapshot x.y.z-SNAPSHOT | verify x.y.z assets-directory | validate|prepare|assets|files x.y.z');
}
