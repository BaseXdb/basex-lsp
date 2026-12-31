import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

/** The Monaco package as it is published (after `npm run build`): self-contained, as the host hands it Monaco. */
const folder = 'editors/monaco';

/** The modules that a file imports or requires, i.e. what is not inlined. */
const dependencies = (file: string) => [...new Set(
  [...readFileSync(file, 'utf8').matchAll(/^(?:import|export)\b[^;"']*?\bfrom\s*["']([^"']+)["']|^import\s*["']([^"']+)["']|\brequire\(\s*["']([^"']+)["']\)/gm)]
    .map(m => m[1] ?? m[2] ?? m[3]))];

for (const [file, expected] of [['index.js', []], ['index.cjs', []], ['index.d.ts', ['monaco-editor']]] as const) {
  test(`${file} of the Monaco package depends on ${expected[0] ?? 'nothing'}`, () => {
    assert.ok(existsSync(`${folder}/dist/${file}`), `${file} is missing: run npm run build`);
    assert.deepEqual(dependencies(`${folder}/dist/${file}`), expected);
    assert.ok(!readFileSync(`${folder}/dist/${file}`, 'utf8').includes('@basex/'), 'no reference to the private packages');
  });
}

test('the bundles of the Monaco package load, as an ES module and as CommonJS', async () => {
  const esm = await import(pathToFileURL(`${folder}/dist/index.js`).href);
  const cjs = createRequire(import.meta.url)(`../${folder}/dist/index.cjs`);
  assert.deepEqual(Object.keys(esm), ['registerXQuery']);
  assert.deepEqual(Object.keys(cjs), ['registerXQuery']);
});
