import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, definitionText, diagnosticsOf, highlightsAt, outlineOf, semanticData, signatureMarkdown, signatureNote, tooLongMessage, usesAt } from '../src/index.ts';

test('the diagnostics are the errors, the static errors and the warnings, each with its code', () => {
  assert.deepEqual(diagnosticsOf(analyze('1 +')).map(d => [d.severity, d.code]), [['error', 'XPST0003']]);
  const found = diagnosticsOf(analyze('declare function local:f() { 1 }; $x'), [{ begin: 0, end: 1, code: 'XPST0017', message: 'imported' }]);
  assert.deepEqual(found.map(d => [d.severity, d.code]), [['error', 'XPST0008'], ['error', 'XPST0017'], ['hint', 'unused-function']]);
  assert.equal(found[2].unnecessary, true);
});

test('the outline has what the text declares', () => {
  assert.deepEqual(outlineOf(analyze('declare variable $v := 1; declare record local:r(a); $v')).map(d => d.name), ['$v', 'local:r']);
});

test('the highlights are the uses of a name, or else the names of the tags of an element', () => {
  const uses = analyze('let $a := 1 return $a');
  assert.deepEqual(highlightsAt(uses, 5), [[4, 6], [19, 21]]);
  assert.equal(usesAt(uses, 5, false).length, 1);
  assert.deepEqual(highlightsAt(analyze('<a></a>'), 1), [[1, 2], [5, 6]]);
  assert.deepEqual(highlightsAt(analyze('1'), 0), []);
});

test('the semantic tokens are relative to the token before', () => {
  const data = semanticData([{ line: 0, start: 2, length: 3, type: 'keyword' }, { line: 0, start: 7, length: 1, type: 'string' }, { line: 2, start: 4, length: 2, type: 'keyword' }]);
  assert.deepEqual(data, [0, 2, 3, 0, 0, 0, 5, 1, 1, 0, 2, 4, 2, 0, 0]);
});

test('a signature is followed by the documentation or the place of the definition', () => {
  const lineOf = (offset: number) => offset + 1;
  assert.equal(signatureNote(lineOf, 'https://x', { begin: 0, end: 1 }), '[Documentation](https://x)');
  assert.equal(signatureNote(lineOf, undefined, { begin: 4, end: 5 }), 'Definition: line 5');
  assert.equal(signatureNote(lineOf), undefined);
  assert.equal(definitionText(3, 'lib.xqm'), 'Definition: lib.xqm, line 3');
  assert.equal(signatureMarkdown('f()'), '```xquery\nf()\n```');
});

test('the message of a document that is too long names the setting where there is one', () => {
  assert.match(tooLongMessage(5, 4), /has 5 characters, more than the 4 that are analyzed: no/);
  assert.match(tooLongMessage(5, 4, 'basex.maxAnalysisLength'), /analyzed \(the setting basex\.maxAnalysisLength\): no/);
});
