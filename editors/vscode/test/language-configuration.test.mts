import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** The language configuration that VS Code and Eclipse use: comments, brackets, and the pairs that are closed when typed. */
const configuration = JSON.parse(readFileSync(new URL('../../../assets/language-configuration.json', import.meta.url), 'utf8'));
const pairs: { open: string; close: string; notIn: string[] }[] = configuration.autoClosingPairs;

test('the multi-character delimiters are closed, but not in strings and comments', () => {
  const multiple = pairs.filter(p => p.open.length > 1);
  assert.deepEqual(multiple.map(p => [p.open, p.close]), [['<!--', '-->'], ['<?', '?>'], ['<![CDATA[', ']]>'], ['``[', ']``']]);
  for (const pair of multiple) assert.deepEqual(pair.notIn, ['string', 'comment'], pair.open);
});

test('no multi-character opener starts with a single character that is closed on its own', () => {
  // `(:` and `(#` are not closed: typing `(` closes it with `)`, and typing `:` then adds `:)` before that `)`, which leaves a
  // stray `)`. Without a pair, `(:` gives `(:)`, and `(: text :` completes the comment with the `)` that is there already.
  const single = pairs.filter(p => p.open.length === 1).map(p => p.open);
  for (const pair of pairs.filter(p => p.open.length > 1)) assert.ok(!single.includes(pair.open[0]), `${pair.open} starts with ${pair.open[0]}`);
});

test('the comment syntax is the one of XQuery', () => {
  assert.deepEqual(configuration.comments.blockComment, ['(:', ':)']);
});
