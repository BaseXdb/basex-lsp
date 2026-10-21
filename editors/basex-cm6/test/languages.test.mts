import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree, syntaxTree, type LanguageSupport } from '@codemirror/language';
import { diagnosticsOf, languageOf } from '../src/languages.ts';
import { parseErrors } from '../src/parse-errors.ts';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import type { Input, Tree } from '@lezer/common';
import { withoutStray } from '../src/xml-markdown.ts';

function stateOf(doc: string, name: string): EditorState {
  const state = EditorState.create({ doc, extensions: [languageOf(name)] });
  ensureSyntaxTree(state, state.doc.length, 5000);   // the tree of the state is complete from now on
  return state;
}

/** The pieces of the document that the classes of `classHighlighter` give a class of that name, by their text. The parse is complete, not one within the time of an editor. */
function withClass(doc: string, language: string, name: string): string[] {
  const found: string[] = [], tree: Tree = (languageOf(language) as LanguageSupport).language.parser.parse(doc);
  highlightTree(tree, classHighlighter, (from, to, classes) => { if (classes.split(' ').includes(name)) found.push(doc.slice(from, to)); });
  return found;
}

test('the languages of the DBA: a name that is not one is plain text', () => {
  for (const name of ['xquery', 'xml', 'xml-markdown', 'html', 'json']) assert.notDeepEqual(languageOf(name), [], name);
  for (const name of ['text', 'unknown', undefined, '']) assert.deepEqual(languageOf(name), [], String(name));
  assert.equal(syntaxTree(stateOf('<a><b/></a>', 'xml')).topNode.type.name, 'Document');
  assert.equal(syntaxTree(stateOf('{"a": 1}', 'json')).topNode.type.name, 'JsonText');
});

test('the marks of the syntax errors: the gutter for XQuery, which reports its own, the Lezer errors for XML and JSON, nothing for the others', () => {
  const size = (name: string | undefined, parseErrors = true) => (([diagnosticsOf(name, parseErrors)] as unknown[][]).flat(Infinity) as unknown[]).length;
  const gutter = size('xquery');
  assert.ok(gutter > 0);
  const flat = (e: unknown) => ([e] as unknown[][]).flat(Infinity).length;
  assert.ok(flat((languageOf('xquery', true) as LanguageSupport).support) > flat((languageOf('xquery', false) as LanguageSupport).support), 'the lint of XQuery follows the option');
  for (const name of ['xml', 'xml-markdown', 'json']) assert.ok(size(name) > gutter, name);   // plus the linter of the error nodes
  for (const name of ['html', 'text', undefined]) assert.equal(size(name), 0, String(name));
  assert.equal(size('xml', false), 0, 'when the DBA does not want them');
  assert.equal(size('xquery', false), 0);
});

test('the error nodes of XML and JSON are diagnostics, and an empty document has none', () => {
  const xml = stateOf('<a b=></a>', 'xml');
  const errors = parseErrors(xml);
  assert.ok(errors.length > 0 && errors.every(e => e.severity === 'error' && e.source === 'parser'), JSON.stringify(errors));
  assert.match(errors[0].message, /^(Unexpected|Syntax error)/);
  assert.deepEqual(parseErrors(stateOf('<a><b/></a>', 'xml')), []);
  assert.ok(parseErrors(stateOf('{"a": }', 'json')).length > 0);
  assert.deepEqual(parseErrors(stateOf('  \n', 'xml')), []);
  assert.deepEqual(parseErrors(stateOf('', 'json')), []);
});

test('xml-markdown: XQuery in a fenced block, with the references of XML, is coloured; the other languages of blocks too', () => {
  const doc = '<p>\nText with *emphasis*.\n\n```xquery\nlet $a := 1 return $a =&gt; f()\n```\n\n```json\n{ "k": [1, 2] }\n```\n</p>';
  assert.deepEqual(withClass(doc, 'xml-markdown', 'tok-keyword'), ['let', 'return']);
  assert.ok(withClass(doc, 'xml-markdown', 'tok-operator').includes('=&gt;'));
  assert.ok(withClass(doc, 'xml-markdown', 'tok-emphasis').includes('emphasis'));
  assert.ok(withClass(doc, 'xml-markdown', 'tok-propertyName').includes('"k"'), 'JSON in a block');
  assert.ok(withClass(doc, 'xml-markdown', 'tok-typeName').includes('p'), 'the XML around it');
  // the text of some elements is left as it is
  const code = ['<code>', '```xquery', 'let $a := 1', '```', '</code>'].join('\n');
  assert.deepEqual(withClass(code, 'xml-markdown', 'tok-keyword'), []);
});

test('xml-markdown: a `<` that starts no tag does not hide the blocks after it, and the XQuery of the blocks is read as it is', () => {
  const doc = '<p>\n```xquery\nif (count(.) < 10) then 1 else 2\n```\n\n```xquery\nlet $x := 1 return $x\n```\n</p>';
  assert.deepEqual(withClass(doc, 'xml-markdown', 'tok-keyword'), ['if', 'then', 'else', 'let', 'return']);   // the first block as well
  assert.ok(withClass(doc, 'xml-markdown', 'tok-operator').includes('<'));   // the nested parsers do not get the substitute
  assert.deepEqual(withClass('<a><b/>x</a>', 'xml-markdown', 'tok-keyword'), []);   // tags are tags
});

test('xml-markdown: tags with names of any script are tags, and a `<` before a space, a digit or a symbol is not', () => {
  const tags = (text: string) => {
    const tree = (languageOf('xml-markdown') as LanguageSupport).language.parser.parse(text), names: string[] = [];
    tree.iterate({ enter: n => { if (n.name === 'TagName') names.push(text.slice(n.from, n.to)); } });
    return names;
  };
  assert.deepEqual(tags('<p><\u00e9>x</\u00e9><\u4e2d/><\u{10400}/></p>'), ['p', '\u00e9', '\u00e9', '\u4e2d', '\u{10400}', 'p']);
  assert.deepEqual(tags('<p>1 < 2 and 3 <4 and a < b</p>'), ['p', 'p']);
});

test('xml-markdown: the substitute is made across the chunks of the input', () => {
  const text = 'a < b <c/> <\u{10400}/> <';
  const chunked = (size: number): Input => ({
    length: text.length, lineChunks: false,
    chunk: from => text.slice(from, from + size), read: (from, to) => text.slice(from, to),
  });
  for (const size of [1, 2, 3, 5, 100]) {
    const input = withoutStray(chunked(size));
    let all = '';
    for (let from = 0; from < text.length; from += input.chunk(from).length) all += input.chunk(from);
    assert.equal(all, 'a _ b <c/> <\u{10400}/> _', 'size ' + size);
    assert.equal(input.read(0, text.length), all);
  }
});

test('xml-markdown: an edit that adds or removes a stray `<` is followed by the blocks', () => {
  const doc = '<p>\n```xquery\nif (count(.) 10) then 1 else 2\n```\n\n```xquery\nlet $x := 1 return $x\n```\n</p>';
  const keywords = (state: EditorState) => {
    const found: string[] = [];
    highlightTree(ensureSyntaxTree(state, state.doc.length, 5000)!, classHighlighter, (from, to, classes) => { if (classes.includes('tok-keyword')) found.push(state.sliceDoc(from, to)); });
    return found;
  };
  const state = stateOf(doc, 'xml-markdown'), at = doc.indexOf(') 10') + 2;
  const added = state.update({ changes: { from: at, insert: '< ' } }).state;
  assert.ok(keywords(added).includes('let'), 'after adding');
  const removed = added.update({ changes: { from: at, to: at + 2 } }).state;
  assert.deepEqual(keywords(removed), keywords(state), 'after removing');
});
