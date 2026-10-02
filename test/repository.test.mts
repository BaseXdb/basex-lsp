import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isProvided, repoModule, repositories, uriToPath, XQUERY_SUFFIXES } from '../src/repository.ts';

test('the path of a namespace in the repository follows the rule of BaseX', () => {
  assert.equal(uriToPath('http://basex.org/modules/foo'), 'org/basex/modules/foo');
  assert.equal(uriToPath('http://example.com/a.b/c'), 'com/example/a/b/c');   // dots of the path become slashes
  assert.equal(uriToPath('http://example.com/'), 'com/example/index');
  assert.equal(uriToPath('http://example.com'), 'com/example/index');
  assert.equal(uriToPath('http://host:8080/m'), 'host-8080/m');               // special characters become dashes
  assert.equal(uriToPath('urn:x:y'), 'urn/x/y');                              // opaque URIs
  assert.equal(uriToPath('urn:isbn:0-12'), 'urn/isbn/0-12');
  assert.equal(uriToPath('http://example.com/a b'), 'http-/example.com/a-b'); // not a valid URI: used as it is
  assert.equal(uriToPath('http://example.com/ü'), 'com/example/-');
  assert.equal(uriToPath(''), 'index');
});

test('modules that BaseX provides need no file', () => {
  for (const namespace of ['http://basex.org/modules/db', 'http://expath.org/ns/file', 'http://expath.org/ns/http-client',
    'http://www.w3.org/2005/xpath-functions/map', 'http://exquery.org/ns/restxq', 'java:org.example.Foo']) assert.ok(isProvided(namespace), namespace);
  for (const namespace of ['http://basex.org/modules/nothing', 'urn:m', 'http://example.com/m']) assert.ok(!isProvided(namespace), namespace);
});

const dir = mkdtempSync(join(tmpdir(), 'basex-lsp-'));
const home = join(dir, 'home');   // stands for the user's home, so that the tests do not see a real ~/basex
const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
mkdirSync(home);
process.env.HOME = process.env.USERPROFILE = home;
test.after(() => {
  for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  rmSync(dir, { recursive: true, force: true });
});
const make = (file: string, content = '') => { mkdirSync(join(dir, file, '..'), { recursive: true }); writeFileSync(join(dir, file), content); };
const uri = (file: string) => pathToFileURL(join(dir, file)).href;
const at = (...parts: string[]) => join(dir, ...parts);

make('plain/repo/org/basex/modules/foo.xqm');
make('plain/repo/urn/m.xq');
make('plain/src/deep/main.xq');
make('plain/src/repo/nested.xqm');            // a nearer repository
make('plain/src/deep/other/repo');            // a file named repo is not a repository

test('a configured repository is the only one, and a relative one is taken from the folder of the document', () => {
  assert.deepEqual(repositories(uri('plain/src/deep/main.xq'), at('custom')), [{ path: at('custom'), source: 'setting' }]);
  assert.deepEqual(repositories(uri('plain/src/deep/main.xq'), 'libs'), [{ path: at('plain', 'src', 'deep', 'libs'), source: 'setting' }]);
});

test('without a BaseX home, the nearest folder repo next to the document or above it is the repository', () => {
  assert.deepEqual(repositories(uri('plain/src/deep/main.xq')), [{ path: at('plain', 'src', 'repo'), source: 'nearest' }]);   // not the one above
  assert.deepEqual(repositories(uri('plain/src/deep/other/x.xq')), [{ path: at('plain', 'src', 'repo'), source: 'nearest' }]);   // not the file
  assert.deepEqual(repositories(uri('plain/main.xq')), [{ path: at('plain', 'repo'), source: 'nearest' }]);
  assert.deepEqual(repositories('untitled:Untitled-1'), []);
});

test('the BaseX home is the nearest folder above the document with .basex or .basexhome, and has REPOPATH or a folder repo', () => {
  make('proj/.basex', '# General Options\nDEBUG = false\n  REPOPATH = libs/modules  \n# Local Options\nREPOPATH = ignored\n');
  make('proj/src/main.xq');
  make('proj/repo/urn/n.xqm');
  make('proj/libs/modules/urn/q.xqm');
  // a relative REPOPATH is relative to the working directory of BaseX: it is reported but not used; the nearest repo is still a fallback
  const repos = repositories(uri('proj/src/main.xq'));
  assert.deepEqual(repos, [{ path: 'libs/modules', source: 'relative', file: at('proj', '.basex') }, { path: at('proj', 'repo'), source: 'nearest' }]);
  assert.equal(repoModule('urn:q', repos), undefined);
  assert.equal(repoModule('urn:n', repos), at('proj', 'repo', 'urn', 'n.xqm'));
  make('proj2/.basexhome');
  make('proj2/a/b/main.xq');
  make('proj2/repo/urn/m.xqm');
  assert.deepEqual(repositories(uri('proj2/a/b/main.xq')), [{ path: at('proj2', 'repo'), source: 'basex' }]);   // the same folder is listed once
  make('proj3/.basex', 'REPOPATH = ' + at('elsewhere', 'repo') + '\n');                                         // an absolute option
  make('proj3/main.xq');
  assert.deepEqual(repositories(uri('proj3/main.xq')), [{ path: at('elsewhere', 'repo'), source: 'basex' }]);
});

test('without a marker, the folder basex in the home of the user is the BaseX home, if it exists', () => {
  make('home/basex/.basex', 'REPOPATH = ' + join(home, 'basex', 'packages') + '\n');
  try {
    assert.deepEqual(repositories(uri('plain/main.xq')), [{ path: join(home, 'basex', 'packages'), source: 'basex' }, { path: at('plain', 'repo'), source: 'nearest' }]);
    assert.deepEqual(repositories(uri('proj3/main.xq')), [{ path: at('elsewhere', 'repo'), source: 'basex' }]);   // a marker is nearer
  } finally {
    rmSync(join(home, 'basex'), { recursive: true, force: true });
  }
});

test('a module is found by the path of its namespace and an XQuery suffix, in the first repository that has it', () => {
  const repos = repositories(uri('plain/main.xq'));
  const repo = at('plain', 'repo');
  assert.equal(repoModule('http://basex.org/modules/foo', repos), join(repo, 'org', 'basex', 'modules', 'foo.xqm'));
  assert.equal(repoModule('urn:m', repos), join(repo, 'urn', 'm.xq'));
  assert.equal(repoModule('urn:missing', repos), undefined);
  const two = repositories(uri('proj/src/main.xq'));
  assert.equal(repoModule('urn:n', two), at('proj', 'repo', 'urn', 'n.xqm'));   // not in the first
  assert.equal(repoModule('urn:n', []), undefined);
});

test('the extensions that the editors associate with XQuery are the suffixes of BaseX', () => {
  const expected = XQUERY_SUFFIXES.map(suffix => suffix.slice(1));
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.deepEqual(manifest.contributes.languages[0].extensions.map((e: string) => e.slice(1)), expected);   // VS Code
  const plugin = readFileSync('eclipse/plugin.xml', 'utf8');
  assert.deepEqual(/file-extensions="([^"]*)"/.exec(plugin)![1].split(','), expected);                         // Eclipse
  const readme = readFileSync('README.md', 'utf8');
  assert.ok(readme.includes(`the extensions \`${XQUERY_SUFFIXES.join(' ')}\``), 'README lists the suffixes');
});

test('uriToPath gives what BaseX gives, for the URIs in test/uri2path.json (produced by running Strings.uri2path in Java)', () => {
  const cases: [string, string][] = JSON.parse(readFileSync('test/uri2path.json', 'utf8'));
  const differences = cases.filter(([uri, path]) => uriToPath(uri) !== path).map(([uri, path]) => `${JSON.stringify(uri)}: ${uriToPath(uri)} instead of ${path}`);
  assert.deepEqual(differences, []);
  assert.ok(cases.length > 50);
});
