import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, completionsAt, maskedOf } from '@basex/core';
import { snippetOf } from '../src/snippet.ts';

/** What an editor inserts for a snippet: placeholders show their default, `$0` is the cursor, a backslash escapes. */
function expand(snippet: string): string {
  let out = '', depth = 0;
  for (let i = 0; i < snippet.length; i++) {
    const c = snippet[i];
    if (c === '\\') out += snippet[++i];
    else if (c === '$' && snippet[i + 1] === '{') { depth++; i += snippet.indexOf(':', i) - i; }   // `${n:`
    else if (c === '$') i++;   // `$0`
    else if (c === '}' && depth > 0) depth--;
    else out += c;
  }
  return out;
}

/** The snippet of the proposal with a label, at the `|` of a text. */
function snippet(marked: string, label: string) {
  const offset = marked.indexOf('|'), text = marked.replace('|', ''), lines = text.split('\n'), analysis = analyze(text);
  const masked = maskedOf(analysis, (line, character) => lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0) + character);
  return snippetOf(completionsAt(text, analysis, masked, offset)!.items.find(i => i.label === label)!);
}

test('a call is inserted with a placeholder for each required parameter', () => {
  assert.equal(snippet('get|', 'db:get'), 'db:get(${1:\\$database})$0');
  assert.equal(snippet('pi|', 'math:pi'), 'math:pi($0)');
  assert.equal(snippet('declare function local:f($a, $b := 1) { 1 };\nlocal:|', 'local:f'), 'local:f(${1:\\$a})$0');
  assert.equal(snippetOf({ label: 'x', kind: 'keyword', insert: 'x', sort: '4' }), undefined);   // no function: plain text
});

test('names with `$`, `}` or a backslash are escaped, so that the editor inserts them as written', () => {
  const prefixed = snippet('declare function local:f($p:name, $q := 1) { 1 };\nlocal:|', 'local:f')!;
  assert.equal(prefixed, 'local:f(${1:\\$p:name})$0');
  assert.equal(expand(prefixed), 'local:f($p:name)');
  const qualified = snippet('declare function local:g($Q{urn:p}name) { 1 };\nlocal:|', 'local:g')!;
  assert.equal(qualified, 'local:g(${1:\\$Q{urn:p\\}name})$0');   // `}` is escaped in the placeholder
  assert.equal(expand(qualified), 'local:g($Q{urn:p}name)');
});
