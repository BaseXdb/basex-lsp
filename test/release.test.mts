import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { nextSnapshot, prepareAssets, releaseFiles, releaseTitle, selectVersion, validateVersion, verifyAssets, writeChecksums } from '../scripts/release.mjs';

async function temporary(t: TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), 'basex-release-test-'));
  assert.ok(path.resolve(dir).startsWith(path.resolve(tmpdir()) + path.sep));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('release versions require three non-negative components without prefixes, suffixes or leading zeros', () => {
  for (const version of ['0.1.0', '1.0.0', '12.34.56', '2147483647.0.0']) {
    assert.equal(validateVersion(version), version);
  }
  for (const version of [undefined, '', '1', '1.2', '1.2.3.4', 'v1.2.3', '01.2.3', '1.02.3', '1.2.03',
    '1.2.3-SNAPSHOT', '1.2.3+build', ' 1.2.3', '1.2.3\n', '-1.2.3', '2147483648.0.0', '1/2/3']) {
    assert.throws(() => validateVersion(version), /three-component release version/);
  }
});

test('automatic releases start at 1.0.0 and ignore unrelated tags', () => {
  assert.equal(selectVersion([]), '1.0.0');
  assert.equal(selectVersion(['v99.0.0', 'preview', '1.0.0-SNAPSHOT', '01.0.0']), '1.0.0');
  assert.equal(selectVersion(['0.1.0']), '1.0.0');
});

test('automatic releases use the highest numeric major among tags and draft release versions', () => {
  assert.equal(selectVersion(['9.0.0', '10.0.0', '2.0.0', '10.0.0']), '11.0.0');
  // Both API result lists are combined, so even a draft with no tag reserves its number.
  const tags = ['1.0.0', '2.4.5'];
  const drafts = ['7.0.0'];
  assert.equal(selectVersion([...tags, ...drafts]), '8.0.0');
});

test('release overrides must be valid and unused, and automatic versions cannot overflow', () => {
  assert.equal(selectVersion(['4.0.0'], '12.0.0'), '12.0.0');
  assert.equal(selectVersion(['4.0.0'], '2.1.0'), '2.1.0');
  assert.throws(() => selectVersion(['4.0.0'], '4.0.0'), /already exists/);
  for (const invalid of ['v5.0.0', '5', '5.0.0\n', '5.0.0\nRELEASE_TITLE=bad', ' ']) {
    assert.throws(() => selectVersion([], invalid), /three-component release version/);
  }
  assert.throws(() => selectVersion(['2147483647.0.0']), /three-component release version/);
});

test('release titles shorten counter versions while preserving exceptional override versions', () => {
  assert.equal(releaseTitle('1.0.0'), '1');
  assert.equal(releaseTitle('12.0.0'), '12');
  assert.equal(releaseTitle('2.1.0'), '2.1.0');
  assert.equal(releaseTitle('2.0.1'), '2.0.1');
  assert.throws(() => releaseTitle('v2'), /three-component release version/);
});

test('the upcoming snapshot follows the highest reserved release, including older overrides and newer drafts', () => {
  assert.equal(nextSnapshot([], '1.0.0'), '2.0.0-SNAPSHOT');
  assert.equal(nextSnapshot(['1.0.0', '10.0.0', '9.0.0'], '2.1.0'), '11.0.0-SNAPSHOT');
  assert.equal(nextSnapshot(['1.0.0', '7.0.0'], '1.0.0'), '8.0.0-SNAPSHOT');
  assert.throws(() => nextSnapshot([], '2147483647.0.0'), /three-component release version/);
});

test('release selection CLI writes the resolved version and title for subsequent workflow steps', async t => {
  const dir = await temporary(t);
  const versions = path.join(dir, 'versions.txt');
  await writeFile(versions, '9.0.0\r\n10.0.0\r\npreview\r\n');
  const select = (override: string) => execFileSync(process.execPath,
    ['scripts/release.mjs', 'select', override, versions], { encoding: 'utf8', stdio: 'pipe' });
  assert.equal(select(''), 'RELEASE_VERSION=11.0.0\nRELEASE_TITLE=11\n');
  assert.equal(select('20.0.0'), 'RELEASE_VERSION=20.0.0\nRELEASE_TITLE=20\n');
  assert.equal(execFileSync(process.execPath,
    ['scripts/release.mjs', 'next-snapshot', '2.0.0', versions], { encoding: 'utf8' }), '11.0.0-SNAPSHOT\n');
  assert.throws(() => select('2147483647.0.0'), /three-component release version/);
  // The read-only build selected 11.0.0; the publisher's write token also sees a tagless draft reserving it.
  await writeFile(versions, '9.0.0\n10.0.0\n11.0.0\n');
  assert.throws(() => select('11.0.0'), /already exists as a tag or release, including a draft/);
});

test('release and snapshot preparation keep all manifests, the lockfile and README aligned without lowering a newer snapshot', async t => {
  const dir = await temporary(t);
  const files = ['README.md', 'package.json', 'package-lock.json', 'scripts/release.mjs', 'scripts/version.mjs',
    'editors/eclipse/META-INF/MANIFEST.MF', 'editors/vscode/package.json', 'editors/codemirror/package.json',
    'editors/basex-cm6/package.json'];
  for (const parent of ['packages', 'apps']) {
    for (const child of await readdir(parent)) {
      const file = `${parent}/${child}/package.json`;
      try { await readFile(file); files.push(file); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  }
  for (const file of files) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await copyFile(file, path.join(dir, file));
  }
  execFileSync(process.execPath, ['scripts/release.mjs', 'prepare', '12.34.56'], { cwd: dir });
  assert.match(execFileSync(process.execPath, ['scripts/version.mjs'], { cwd: dir, encoding: 'utf8' }), /versions agree/);
  assert.equal(JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8')).version, '12.34.56');
  assert.match(await readFile(path.join(dir, 'README.md'), 'utf8'), /^\*Version 12\.34\.56\.\*$/m);
  const snapshot = (version: string) => execFileSync(process.execPath,
    ['scripts/release.mjs', 'snapshot', version], { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
  assert.equal(snapshot('13.0.0-SNAPSHOT').trim(), '13.0.0-SNAPSHOT');
  assert.match(execFileSync(process.execPath, ['scripts/version.mjs'], { cwd: dir, encoding: 'utf8' }), /versions agree/);
  assert.match(await readFile(path.join(dir, 'README.md'), 'utf8'), /^\*Development \(13\.0\.0-SNAPSHOT\)\.\*$/m);
  const lock = await readFile(path.join(dir, 'package-lock.json'), 'utf8');
  assert.equal(snapshot('2.0.0-SNAPSHOT').trim(), '13.0.0-SNAPSHOT');
  assert.equal(await readFile(path.join(dir, 'package-lock.json'), 'utf8'), lock);
  assert.equal(snapshot('13.1.0-SNAPSHOT').trim(), '13.1.0-SNAPSHOT');
  assert.equal(snapshot('13.0.0-SNAPSHOT').trim(), '13.1.0-SNAPSHOT');
  assert.throws(() => snapshot('14.0.0'), /Use a snapshot version/);
  execFileSync(process.execPath, ['scripts/release.mjs', 'prepare', '13.1.0'], { cwd: dir });
  assert.match(execFileSync(process.execPath, ['scripts/version.mjs'], { cwd: dir, encoding: 'utf8' }), /versions agree/);
  assert.match(await readFile(path.join(dir, 'README.md'), 'utf8'), /^\*Version 13\.1\.0\.\*$/m);
});

test('SHA256SUMS covers exactly the five named assets with their actual hashes', async t => {
  const dir = await temporary(t);
  const files = releaseFiles('1.2.3');
  assert.deepEqual(files, ['basex-cm6-1.2.3.js', 'basex-codemirror-lang-xquery-1.2.3.tgz',
    'basex-lsp-1.2.3.vsix', 'basex-playground-1.2.3.tar.gz', 'org.basex.lsp.eclipse_1.2.3.jar']);
  for (const file of files) await writeFile(path.join(dir, file), `content of ${file}`);
  await writeFile(path.join(dir, 'unrelated-file'), 'not a release asset');
  await writeChecksums(dir, '1.2.3');
  const expected = files.map(file => `${createHash('sha256').update(`content of ${file}`).digest('hex')}  ${file}\n`).join('');
  assert.equal(await readFile(path.join(dir, 'SHA256SUMS'), 'utf8'), expected);
});

test('release checksums reject missing and empty assets', async t => {
  const dir = await temporary(t);
  const files = releaseFiles('1.2.3');
  await assert.rejects(writeChecksums(dir, '1.2.3'), /ENOENT/);
  for (const file of files) await writeFile(path.join(dir, file), 'asset');
  await writeFile(path.join(dir, files[2]), '');
  await assert.rejects(writeChecksums(dir, '1.2.3'), /non-empty file/);
  await assert.rejects(readFile(path.join(dir, 'SHA256SUMS')), /ENOENT/);
});

test('publishing verifies the exact asset set and rejects modified assets or checksums', async t => {
  const dir = await temporary(t);
  const files = releaseFiles('1.2.3');
  for (const file of files) await writeFile(path.join(dir, file), file);
  await writeChecksums(dir, '1.2.3');
  await verifyAssets(dir, '1.2.3');
  assert.deepEqual(execFileSync(process.execPath, ['scripts/release.mjs', 'verify', '1.2.3', dir],
    { encoding: 'utf8' }).trim().split(/\r?\n/).sort(), [...files, 'SHA256SUMS'].map(file => path.join(dir, file)).sort());
  await writeFile(path.join(dir, files[0]), 'modified asset');
  await assert.rejects(verifyAssets(dir, '1.2.3'), /checksums do not match/);
  await writeFile(path.join(dir, files[0]), files[0]);
  await writeFile(path.join(dir, 'SHA256SUMS'), 'invalid checksum manifest');
  await assert.rejects(verifyAssets(dir, '1.2.3'), /checksums do not match/);
  await writeChecksums(dir, '1.2.3');
  await writeFile(path.join(dir, 'unexpected-file'), 'not a release asset');
  await assert.rejects(verifyAssets(dir, '1.2.3'), /exactly the expected files/);
});

test('playground release archive contains only the deployable files and requires the prepared version', async t => {
  const dir = await temporary(t);
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ version: '1.2.3' }));
  const web = path.join(dir, 'apps', 'web', 'out');
  const dist = path.join(dir, 'dist');
  await mkdir(web, { recursive: true });
  await mkdir(dist);
  for (const file of ['index.html', 'main.js', 'basex.svg', 'main.js.map']) await writeFile(path.join(web, file), file);
  for (const file of releaseFiles('1.2.3').filter(file => !file.endsWith('.tar.gz'))) {
    await writeFile(path.join(dist, file), file);
  }
  await assert.rejects(prepareAssets(dir, '1.2.4'), /does not match/);
  await prepareAssets(dir, '1.2.3');
  const archive = 'basex-playground-1.2.3.tar.gz';
  assert.deepEqual(execFileSync('tar', ['-tzf', archive], { cwd: dist, encoding: 'utf8' }).trim().split(/\r?\n/).sort(),
    ['basex.svg', 'index.html', 'main.js']);
  assert.equal((await readFile(path.join(dist, 'SHA256SUMS'), 'utf8')).trim().split('\n').length, 5);
});
