import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize } from '../src/tokenizer.ts';

/** "type:text" for each token, with the text taken from the source. */
function show(text: string) {
  const lines = text.split(/\r\n|\r|\n/);
  return tokenize(text).map(t => `${t.type}:${lines[t.line].substr(t.start, t.length)}`);
}

test('names get their role from context', () => {
  assert.deepEqual(show('declare function local:f($a as xs:integer) { fn:count($a) + 1 }'), [
    'keyword:declare', 'keyword:function', 'namespace:local', 'function:f', 'variable:$a', 'keyword:as',
    'namespace:xs', 'type:integer', 'namespace:fn', 'function:count', 'variable:$a', 'operator:+', 'number:1',
  ]);
});

test('a function name is known before its call or body is complete', () => {
  assert.deepEqual(show('declare function local:f($a) { fn:count(').slice(2, 4), ['namespace:local', 'function:f']);
  assert.deepEqual(show('fn:count('), ['namespace:fn', 'function:count']);
});

test('keywords in the role of names are names', () => {
  assert.deepEqual(show('let $for := <return a="1"/> return $for'), [
    'keyword:let', 'variable:$for', 'operator::=', 'operator:<', 'class:return', 'property:a', 'operator:=',
    'string:"1"', 'operator:/>', 'keyword:return', 'variable:$for',
  ]);
});

test('comments are nested, and split at line ends', () => {
  assert.deepEqual(tokenize('(1, (: a (: b :)\r\n c :) 2)'), [
    { line: 0, start: 1, length: 1, type: 'number' },
    { line: 0, start: 4, length: 12, type: 'comment' },
    { line: 1, start: 0, length: 5, type: 'comment' },
    { line: 1, start: 6, length: 1, type: 'number' },
  ]);
});

test('a syntax error restarts at the error, or behind the offending token', () => {
  assert.deepEqual(show('let $x := (1, 2 return $x ; for $y in 3 return $y').slice(-6),
    ['keyword:for', 'variable:$y', 'keyword:in', 'number:3', 'keyword:return', 'variable:$y']);
});

test('splits at line ends (LF, CRLF, CR)', () => {
  for (const eol of ['\n', '\r\n', '\r'])
    assert.deepEqual(tokenize(`(1,${eol}2)`).map(t => [t.line, t.start]), [[0, 1], [1, 0]]);
});
