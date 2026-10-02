import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { analyze } from '../src/tokenizer.ts';
import { importFiles, moduleProblems, readModule, resolveHint } from '../src/modules.ts';

const dir = mkdtempSync(join(tmpdir(), 'basex-lsp-'));
const home = join(dir, 'home');   // stands for the user's home, so that the tests do not see a real ~/basex
const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
mkdirSync(home);
process.env.HOME = process.env.USERPROFILE = home;
for (const file of ['main.xq', 'lib/a.xqm', 'lib/a&b.xqm', 'lib/sub dir/b.xqm', 'other/c.xqm']) {
  mkdirSync(join(dir, file, '..'), { recursive: true });
  writeFileSync(join(dir, file), '');
}
const doc = pathToFileURL(join(dir, 'main.xq')).href;
const file = (name: string) => pathToFileURL(join(dir, name)).href;
test.after(() => {
  for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  rmSync(dir, { recursive: true, force: true });
});

test('a relative hint is resolved against the importing document', () => {
  assert.equal(resolveHint('lib/a.xqm', doc), file('lib/a.xqm'));
  assert.equal(resolveHint('./lib/a.xqm', doc), file('lib/a.xqm'));
  assert.equal(resolveHint('lib/sub dir/b.xqm', doc), file('lib/sub dir/b.xqm'));
  assert.equal(resolveHint('lib\\a.xqm', doc), file('lib/a.xqm'));
  assert.equal(resolveHint('../main.xq', file('lib/a.xqm')), file('main.xq'));
  assert.equal(resolveHint('lib/a&b.xqm', doc), file('lib/a&b.xqm'));
});

test('a declared base URI replaces the document location, and is itself relative to it', () => {
  assert.equal(resolveHint('c.xqm', doc, 'other/'), file('other/c.xqm'));
  assert.equal(resolveHint('c.xqm', doc, file('other/')), file('other/c.xqm'));
  assert.equal(resolveHint('c.xqm', doc, 'lib/'), undefined);
  assert.equal(resolveHint('c.xqm', doc, join(dir, 'other') + '/'), file('other/c.xqm'));   // a native path, with a drive letter on Windows
});

test('absolute paths and file URLs stand for themselves', () => {
  assert.equal(resolveHint(join(dir, 'lib', 'a.xqm'), doc), file('lib/a.xqm'));
  assert.equal(resolveHint(file('lib/a.xqm'), doc), file('lib/a.xqm'));
});

test('hints that are not existing local files are not resolved', () => {
  assert.equal(resolveHint('lib/missing.xqm', doc), undefined);
  assert.equal(resolveHint('lib', doc), undefined);   // a directory
  assert.equal(resolveHint('http://example.com/m.xqm', doc), undefined);
  assert.equal(resolveHint('lib/a.xqm', 'untitled:Untitled-1'), undefined);
  assert.equal(resolveHint('', doc), undefined);
});

test('module files are decoded as BaseX does: UTF-16 with a byte order mark, else UTF-8, ignoring a declared encoding', () => {
  const text = 'module namespace m = "urn:m"; declare function m:fü() { 1 };';
  const write = (name: string, data: Buffer) => { const path = join(dir, name); writeFileSync(path, data); return path; };
  const bom = (...bytes: number[]) => Buffer.from(bytes);
  assert.equal(readModule(write('utf8.xqm', Buffer.from(text, 'utf8'))), text);
  assert.equal(readModule(write('utf8bom.xqm', Buffer.concat([bom(0xEF, 0xBB, 0xBF), Buffer.from(text, 'utf8')]))), text);
  assert.equal(readModule(write('utf16le.xqm', Buffer.concat([bom(0xFF, 0xFE), Buffer.from(text, 'utf16le')]))), text);
  assert.equal(readModule(write('utf16be.xqm', Buffer.concat([bom(0xFE, 0xFF), Buffer.from(text, 'utf16le').swap16()]))), text);
  // the declaration is not used: these bytes are UTF-8 although they claim UTF-16, and Latin-1 bytes are not decoded as Latin-1
  const declared = 'xquery encoding "UTF-16"; ' + text;
  assert.equal(readModule(write('declared.xqm', Buffer.from(declared, 'utf8'))), declared);
  assert.equal(readModule(write('latin1.xqm', Buffer.from('xquery encoding "ISO-8859-1"; m:f\xFC()', 'latin1'))), 'xquery encoding "ISO-8859-1"; m:f�()');
});

test('imports for which no module is found are reported, as XQST0059', () => {
  const problems = (text: string, uri = doc) => {
    const analysis = analyze(text);
    return moduleProblems(analysis.imports, uri, analysis.baseUri).map(p => [p.severity, p.text, text.slice(p.begin, p.end)]);
  };
  // a location hint that is not an existing local file is an error, but remote ones are not looked at
  assert.deepEqual(problems('import module namespace a = "urn:a" at "lib/a.xqm", "lib/gone.xqm", "http://example.com/m.xqm";\n1'),
    [['error', 'Cannot retrieve module: lib/gone.xqm.', 'lib/gone.xqm']]);
  assert.deepEqual(problems('declare base-uri "other/";\nimport module namespace c = "urn:c" at "c.xqm", "lib/a.xqm";\n1'),
    [['error', 'Cannot retrieve module: lib/a.xqm.', 'lib/a.xqm']]);
  // without hints, modules that BaseX provides are fine, and any other one is a warning, as the repository is not everything
  assert.deepEqual(problems('import module namespace d = "http://basex.org/modules/db";\nimport module namespace j = "java:org.Foo";\n'
    + 'import module namespace m = "urn:m";\n1'), [['warning', 'Module not found: urn:m (no repository found, see the setting basex.repository).', 'urn:m']]);
  assert.deepEqual(problems('import module namespace m = "urn:m";\n1', 'untitled:Untitled-1'), []);   // no location to start from
});

test('an import without hints is found in the nearest repo folder', () => {
  const project = join(dir, 'project');
  mkdirSync(join(project, 'repo', 'urn'), { recursive: true });
  mkdirSync(join(project, 'sub'), { recursive: true });
  writeFileSync(join(project, 'repo', 'urn', 'm.xqm'), '');
  const main = pathToFileURL(join(project, 'sub', 'main.xq')).href;
  const analysis = analyze('import module namespace m = "urn:m";\nimport module namespace n = "urn:n";\n1');
  assert.deepEqual(moduleProblems(analysis.imports, main).map(p => p.text), ['Module not found: urn:n (searched: ' + join(project, 'repo') + ').']);
  assert.deepEqual(importFiles(analysis.imports[0], main), [pathToFileURL(join(project, 'repo', 'urn', 'm.xqm')).href]);
  assert.deepEqual(importFiles(analysis.imports[1], main), []);
});

test('a relative REPOPATH of the options file is explained in the warning, as it is not used', () => {
  const project = join(dir, 'relative');
  mkdirSync(join(project, 'repo'), { recursive: true });
  writeFileSync(join(project, '.basex'), 'REPOPATH = libs\n');
  const main = pathToFileURL(join(project, 'main.xq')).href;
  const analysis = analyze('import module namespace q = "urn:q";\n1');
  assert.deepEqual(moduleProblems(analysis.imports, main).map(p => p.text), [
    `Module not found: urn:q (searched: ${join(project, 'repo')}; REPOPATH "libs" in ${join(project, '.basex')} is relative to the working directory of BaseX, and not used; see the setting basex.repository).`,
  ]);
});
