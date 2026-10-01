import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize } from '../src/tokenizer.ts';

test('splits letter runs from everything else', () => {
  assert.deepEqual(tokenize('let $x := 42'), [
    { line: 0, start: 0, length: 3, type: 'keyword' },
    { line: 0, start: 3, length: 2, type: 'string' },
    { line: 0, start: 5, length: 1, type: 'keyword' },
    { line: 0, start: 6, length: 6, type: 'string' },
  ]);
});

test('splits at line ends (LF, CRLF, CR) and never spans lines', () => {
  for (const eol of ['\n', '\r\n', '\r'])
    assert.deepEqual(tokenize(`ab${eol}cd`).map(t => [t.line, t.start]), [[0, 0], [1, 0]]);
});
