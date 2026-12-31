// The grammar run by the tokenizer of Monaco, which does not need a DOM. Its modules are internal: they may move with a new version.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error the internal modules have no declarations
import { compile } from 'monaco-editor/editor/standalone/common/monarch/monarchCompile';
// @ts-expect-error
import { MonarchTokenizer } from 'monaco-editor/editor/standalone/common/monarch/monarchLexer';
import { grammar } from '../src/grammar.ts';

const configuration = { getValue: () => 20000, onDidChangeConfiguration: () => ({ dispose() {} }) };
const tokenizer = new MonarchTokenizer({}, {}, 'xquery', compile('xquery', grammar), configuration);

/** The characters of a text that are neither string nor comment to Monaco, which decides where brackets are matched and closed. */
function code(text: string): string {
  let state = tokenizer.getInitialState();
  return text.split('\n').map(line => {
    const { tokens, endState } = tokenizer.tokenize(line, true, state);
    state = endState;
    return tokens.map((t: { offset: number; type: string }, i: number) =>
      /\b(comment|string)\b/.test(t.type) ? '' : line.slice(t.offset, tokens[i + 1]?.offset)).join('');
  }).join('\n');
}

test('strings and comments are told from code', () => {
  for (const [text, expected] of [
    ['f("(") + g(\'{\')', 'f() + g()'],
    ['"a ""(b"" c" (1)', ' (1)'],
    ['1 (: ( (: [ :) { :) (2)', '1  (2)'],
    ['(: (\n[ :) (3)', '\n (3)'],
    ['Q{http://x}f()', 'f()'],
    ['(# p:q ( #) { 1 }', ' { 1 }'],
    ['<!-- ( --> <![CDATA[ [ ]]> ()', '  ()'],
  ]) assert.equal(code(text), expected, text);
});

test('what is enclosed in a string is code', () => {
  for (const [text, expected] of [
    ['`a ( {{ {f("(")} b`', '{f()}'],
    ['``[ ( `{ g("[") }` ) ]``', '`{ g() }`'],
    ['`{ map { "}": `x{1}` } }`', '{ map { : {1} } }'],
  ]) assert.equal(code(text), expected, text);
});

test('the token types are such that themes do not colour them', () => {
  const { tokens } = tokenizer.tokenize('"a" (: b :)', true, tokenizer.getInitialState());
  for (const t of tokens) assert.match(t.type, /^(meta|source)\./);
});
