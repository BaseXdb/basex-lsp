import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { analyze } from '../src/tokenizer.ts';
import { importedDeclaration } from '../src/imports.ts';

const dir = mkdtempSync(join(tmpdir(), 'basex-lsp-'));
mkdirSync(join(dir, 'lib'));
const module = [
  'module namespace mod = "urn:m";',
  'declare variable $mod:v := 1;',
  'declare function mod:f($a) { $a };',
  'declare function mod:f($a, $b) { $a };',
  'declare function mod:g($a, $b := 2) { $a };',
  'declare type mod:t as xs:integer;',
  'declare function mod:h() { let $mod:local := 1 return $mod:local };',
].join('\n');
writeFileSync(join(dir, 'lib', 'm.xqm'), module);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const main = pathToFileURL(join(dir, 'main.xq')).href;
const load = (uri: string) => ({ analysis: analyze(readFileSync(fileURLToPath(uri), 'utf8')) });

/** For each use of the given kind in `text` that is not declared there: its text, and the text and line of its declaration in the module, if found. */
function imported(text: string, kind: 'variable' | 'function' | 'type') {
  const analysis = analyze(text);
  return analysis.occurrences.filter(o => o.kind === kind && !o.declaration && o.target < 0).map(use => {
    const found = importedDeclaration(use, analysis, main, load)?.occurrence;
    return [text.slice(use.begin, use.end), found ? module.slice(found.begin, found.end) : null,
      found ? module.slice(0, found.begin).split('\n').length : null] as const;
  });
}

const head = 'import module namespace x = "urn:m" at "lib/m.xqm";\n';

test('functions are found in the imported module by namespace and arity, whatever the prefixes', () => {
  assert.deepEqual(imported(head + 'x:f(1), x:f(1, 2), x:g(1), x:g(1, 2), x:missing(), Q{urn:m}h(), 1 => x:f(2)', 'function'), [
    ['x:f', 'mod:f', 3],   // one parameter
    ['x:f', 'mod:f', 4],   // two parameters
    ['x:g', 'mod:g', 5],   // the second parameter has a default
    ['x:g', 'mod:g', 5],
    ['x:missing', null, null],
    ['Q{urn:m}h', 'mod:h', 7],
    ['x:f', 'mod:f', 4],   // the left-hand side of the arrow is the first argument
  ]);
});

test('variables are found if the module declares them in its prolog, and types by name', () => {
  assert.deepEqual(imported(head + '$x:v, $x:local, $x:none', 'variable'), [['$x:v', '$mod:v', 2], ['$x:local', null, null], ['$x:none', null, null]]);
  assert.deepEqual(imported(head + '1 instance of x:t, 1 instance of x:u', 'type'), [['x:t', 'mod:t', 6], ['x:u', null, null]]);
});

test('only imports with a location hint for the namespace of the name are searched', () => {
  assert.deepEqual(imported('import module namespace x = "urn:m";\nx:f(1)', 'function'), [['x:f', null, null]]);   // no hint
  assert.deepEqual(imported('import module namespace x = "urn:other" at "lib/m.xqm";\nx:f(1)', 'function'), [['x:f', null, null]]);   // other namespace
  assert.deepEqual(imported('import module namespace x = "urn:m" at "lib/missing.xqm";\nx:f(1)', 'function'), [['x:f', null, null]]);   // no such file
  assert.deepEqual(imported('declare base-uri "lib/";\nimport module namespace x = "urn:m" at "m.xqm";\nx:f(1)', 'function'), [['x:f', 'mod:f', 3]]);
});

test('overloads of a function in several modules of a namespace are taken together, whatever the order of the hints', () => {
  writeFileSync(join(dir, 'lib', 'a.xqm'), 'module namespace p = "urn:o";\ndeclare function p:f($a) { $a };\n');
  writeFileSync(join(dir, 'lib', 'b.xqm'), 'module namespace q = "urn:o";\ndeclare function q:f($a, $b) { $a };\n');
  const file = (name: string) => pathToFileURL(join(dir, 'lib', name)).href;
  for (const hints of ['"lib/a.xqm", "lib/b.xqm"', '"lib/b.xqm", "lib/a.xqm", "lib/a.xqm"']) {
    const text = `import module namespace x = "urn:o" at ${hints};\nx:f(1), x:f(1, 2), x:f(1, 2, 3)`;
    const analysis = analyze(text);
    const files = analysis.occurrences.filter(o => o.kind === 'function' && !o.declaration)
      .map(use => importedDeclaration(use, analysis, main, load)?.uri);
    assert.deepEqual(files, [file('a.xqm'), file('b.xqm'), undefined]);   // the call with three arguments fits neither
  }
});
