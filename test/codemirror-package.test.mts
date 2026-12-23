import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

/** The CodeMirror package as it is published (after `npm run build`): self-contained, with CodeMirror as its only dependency. */
const folder = 'editors/codemirror';
const manifest = JSON.parse(readFileSync(`${folder}/package.json`, 'utf8'));
const peers = Object.keys(manifest.peerDependencies);

/** The packages that a file imports or requires, i.e. what is not inlined. */
const dependencies = (file: string) => [...new Set(
  [...readFileSync(file, 'utf8').matchAll(/^(?:import|export)\b[^;"']*?\bfrom\s*["']([^"']+)["']|^import\s*["']([^"']+)["']|\brequire\(\s*["']([^"']+)["']\)/gm)]
    .map(m => m[1] ?? m[2] ?? m[3]).filter(s => !s.startsWith('.')))];
const packageOf = (specifier: string) => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');

for (const file of ['index.js', 'index.cjs', 'index.d.ts']) {
  test(`${file} depends on CodeMirror packages that are declared as peer dependencies, and on nothing else`, () => {
    assert.ok(existsSync(`${folder}/dist/${file}`), `${file} is missing: run npm run build`);
    const used = dependencies(`${folder}/dist/${file}`).map(packageOf);
    assert.deepEqual(used.filter(p => !peers.includes(p)), []);
    assert.ok(!readFileSync(`${folder}/dist/${file}`, 'utf8').includes('@basex/'), 'no reference to the private packages');
  });
}

test('the bundles load, as an ES module and as CommonJS, and offer the same', async () => {
  const esm = await import(pathToFileURL(`${folder}/dist/index.js`).href);
  const cjs = createRequire(import.meta.url)(`../${folder}/dist/index.cjs`);
  assert.deepEqual(Object.keys(esm).sort(), ['refreshModules', 'xquery', 'xqueryEmbedded', 'xqueryLanguage', 'xqueryOutline']);
  assert.deepEqual(Object.keys(cjs).sort(), ['refreshModules', 'xquery', 'xqueryEmbedded', 'xqueryLanguage', 'xqueryOutline']);
  assert.equal(esm.xquery().language, esm.xqueryLanguage);
  assert.equal(cjs.xqueryLanguage.name, 'xquery');
});
