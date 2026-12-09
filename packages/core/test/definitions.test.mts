import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze } from '../src/analysis.ts';
import { declarationOf, occurrenceAt } from '../src/navigate.ts';
import { incompleteCallAt } from '../src/help.ts';

/**
 * The shared cases of go to definition: a query with `|` at the name of a use, and the name of its declaration, as written, between `‹` and `›`, if it has one.
 * Offsets here are UTF-16 offsets; a project that counts UTF-8 bytes must convert before comparing.
 */
const CASES: { name: string; query: string }[] = JSON.parse(readFileSync(new URL('../../../test/shared/definitions.json', import.meta.url), 'utf-8'));

for (const { name, query } of CASES) {
  test(`definition: ${name}`, () => {
    let text = '', cursor = -1, open = -1, close = -1;   // the markers are not part of the text
    for (const c of query) {
      if (c === '|') cursor = text.length;
      else if (c === '‹') open = text.length;
      else if (c === '›') close = text.length;
      else text += c;
    }
    const analysis = analyze(text);
    const i = occurrenceAt(analysis.occurrences, cursor);
    const declaration = i < 0 ? (incompleteCallAt(text, analysis, cursor)?.declaration ?? -1) : declarationOf(analysis.occurrences, i);
    if (open < 0) assert.equal(declaration, -1);
    else assert.deepEqual(declaration < 0 ? undefined : [analysis.occurrences[declaration].begin, analysis.occurrences[declaration].end], [open, close]);
  });
}

test('the namespace of an import is normalized like the URI of a prefix, and an incomplete call keeps its use for imports', () => {
  const text = 'import module namespace a = "  urn:&amp;amp; ";\na:f(';
  const analysis = analyze(text);
  assert.equal(analysis.imports[0].namespace.text, 'urn:&amp;');
  assert.equal(analysis.names.namespace({ kind: 'function', name: 'a:f' } as never), 'urn:&amp;');
  const call = incompleteCallAt(text, analysis, text.length - 2);
  assert.deepEqual([call?.use.name, call?.use.arity, call?.declaration], ['a:f', 1, -1]);
});

test('the namespaces of an element that the parser does not complete end at the syntax error', () => {
  const text = 'declare namespace a = "urn:outer";\ndeclare function a:f() { () };\n<e xmlns:a="urn:inner">{ 1 + }</e>;\n\n\na:f()';
  const analysis = analyze(text), use = analysis.occurrences.find(o => !o.declaration && o.name === 'a:f')!;
  assert.equal(analysis.names.namespace(use), 'urn:outer');   // behind the error, the element is not around
});
