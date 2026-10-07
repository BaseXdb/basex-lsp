import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { LanguageDescription, ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { xmlLanguage } from '@codemirror/lang-xml';
import { NodeProp, parseMixed } from '@lezer/common';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import { xqueryEmbedded } from '../src/index.ts';

const xqueryFences = [LanguageDescription.of({ name: 'XQuery', alias: ['xquery', 'xq'], support: xqueryEmbedded() })];
const markdownSupport = markdown({ codeLanguages: xqueryFences });

/** XML whose text is Markdown, as basex-help has it: the text nodes are parsed by the Markdown parser, and its code blocks by the language of their info string. */
const markdownParser = markdownSupport.language.parser;
const xmlMarkdown = xmlLanguage.configure({ wrap: parseMixed(node => node.name === 'Text' ? { parser: markdownParser } : null) });

const stateOf = (doc: string, language = markdownSupport.language) => EditorState.create({ doc, extensions: [language] });

/** The text of each coloured piece with its classes (those of `classHighlighter`), for the part of the document that has some. */
function coloured(state: EditorState): [string, string][] {
  const found: [string, string][] = [];
  highlightTree(ensureSyntaxTree(state, state.doc.length, 5000)!, classHighlighter, (from, to, classes) => found.push([state.sliceDoc(from, to), classes]));
  return found;
}

/** The pieces of a kind (a class that the classes contain), by their text. */
const withClass = (state: EditorState, name: string) => coloured(state).filter(([, classes]) => classes.split(' ').includes(name)).map(([text]) => text);

/** The trees that are mounted in the tree of the state: the nested languages. */
function mounted(state: EditorState) {
  const trees: unknown[] = [];
  syntaxTree(state).iterate({ enter: node => { const mount = node.tree?.prop(NodeProp.mounted); if (mount) trees.push(mount.tree); } });
  return trees;
}

test('a fenced block of XQuery in Markdown is coloured by its tokens, and the Markdown around it keeps its colours', () => {
  const state = stateOf('# Title\n\nSome *emphasis*.\n\n```xquery\nlet $x := "a" return $x + 1\n```\n');
  assert.deepEqual(withClass(state, 'tok-keyword'), ['let', 'return']);
  assert.deepEqual(withClass(state, 'tok-variableName'), ['$x', '$x']);
  assert.deepEqual(withClass(state, 'tok-string'), ['"a"']);
  assert.ok(withClass(state, 'tok-emphasis').includes('emphasis'), 'the Markdown around it');
  assert.ok(withClass(state, 'tok-heading').length > 0);
  assert.equal(coloured(stateOf('```json\nlet $x := 1\n```\n')).some(([text]) => text === 'let'), false, 'only a block of that language');
});

test('the same in an XML page whose text is Markdown, as basex-help has it', () => {
  const doc = '<page title="x">\nSome *emphasis* here.\n\n```xquery\nfor $i in 1 to 3 return $i + (: n :) 1\n```\n</page>';
  const state = stateOf(doc, xmlMarkdown);
  assert.deepEqual(withClass(state, 'tok-keyword'), ['for', 'in', 'to', 'return']);
  assert.ok(withClass(state, 'tok-emphasis').includes('emphasis'), 'the Markdown in the XML');
  assert.ok(withClass(state, 'tok-typeName').includes('page'), 'the XML around it');
  assert.deepEqual(withClass(state, 'tok-variableName'), ['$i', '$i']);
  assert.deepEqual(withClass(state, 'tok-comment'), ['(: n :)']);
});

test('an edit in the fenced block colours the new text, and the tokens are where the text is', () => {
  const doc = '<p>\n```xquery\nlet $a := 1 return $a\n```\n</p>';
  const state = stateOf(doc, xmlMarkdown);
  assert.deepEqual(withClass(state, 'tok-keyword'), ['let', 'return']);
  const from = doc.indexOf('let $a := 1 return $a');
  const edited = state.update({ changes: { from, to: from + 'let $a := 1'.length, insert: 'for $b in "x"' } }).state;
  assert.deepEqual(withClass(edited, 'tok-keyword'), ['for', 'in', 'return']);
  assert.deepEqual(withClass(edited, 'tok-string'), ['"x"']);
  for (const [text] of coloured(edited)) assert.ok(edited.doc.toString().includes(text), text);
});

test('a block in a quotation is one text of several ranges: the names do not join, and the marks of the quotation are no tokens', () => {
  const state = stateOf('> ```xquery\n> let $a := 1\n> return $a\n> ```\n');
  assert.deepEqual(withClass(state, 'tok-keyword'), ['let', 'return']);
  assert.deepEqual(withClass(state, 'tok-variableName'), ['$a', '$a']);
  // a name at the end of a line and one at the start of the next stay two
  const two = stateOf('> ```xquery\n> let $a := foo\n> bar\n> ```\n');
  assert.ok(!coloured(two).some(([text]) => text.includes('>')) || coloured(two).every(([text, classes]) => !text.includes('>') || !classes.includes('tok-variableName')));
  const names = coloured(stateOf('> ```xquery\n> (: a\n> b :) 1\n> ```\n')).filter(([, classes]) => classes.includes('tok-comment')).map(([text]) => text);
  assert.ok(names.every(text => !text.includes('>')), 'the mark of the quotation is not part of the comment');
});

test('an unterminated string or comment at the end of the block does not run into the text after the block', () => {
  const doc = '```xquery\nlet $a := "open\n```\n\nAfter *this*.\n';
  const state = stateOf(doc);
  assert.deepEqual(withClass(state, 'tok-keyword'), ['let']);   // the open string is no token: the parser restarts behind it
  assert.ok(coloured(state).every(([text, classes]) => classes.includes('tok-meta') || classes.includes('tok-emphasis') || !text.includes('After')), 'nothing runs on into the text after the block');
  assert.ok(withClass(state, 'tok-emphasis').includes('this'));
  const comment = withClass(stateOf('```xquery\n(: open\n```\n'), 'tok-comment');
  assert.ok(comment.length > 0 && comment.every(text => !text.includes('```')), JSON.stringify(comment));   // as far as the parser takes it: it restarts behind the error
});

test('the nested language has the data of XQuery: comments, closers', () => {
  const doc = '# t\n\n```xquery\n1 + 1\n```\n';
  const state = stateOf(doc);
  const at = doc.indexOf('1 + 1');
  assert.deepEqual(state.languageDataAt<any>('commentTokens', at).map(data => data.block), [{ open: '(:', close: ':)' }]);
  assert.deepEqual(state.languageDataAt<any>('commentTokens', 1).map(data => data.block), [{ open: '<!--', close: '-->' }], 'the heading has those of Markdown');
});

test('an edit outside of the block leaves the tree of the block as it was, as far as the mixed parser lets it (measured, not promised)', () => {
  const doc = '# Title\n\nText.\n\n```xquery\nlet $x := 1 return $x\n```\n';
  const state = stateOf(doc);
  ensureSyntaxTree(state, state.doc.length, 5000);
  const before = mounted(state);
  assert.equal(before.length, 1);
  const edited = state.update({ changes: { from: 2, insert: 'New ' } }).state;
  ensureSyntaxTree(edited, edited.doc.length, 5000);
  const after = mounted(edited);
  assert.equal(after.length, 1);
  // what the mixed parser does with a tree that it already has: record it, so that a change of the libraries shows
  assert.equal(after[0] === before[0], true, 'the nested tree of the block was made again, although the block did not change');
});

test('a long block in a quotation, which has a range for each line, gets the tokens that the same block has in one range', () => {
  const code = Array.from({ length: 400 }, (_, i) => `let $v${i} := ${i} return $v${i},`).join('\n') + '\n()';
  const tokens = (doc: string) => coloured(stateOf(doc)).filter(([, classes]) => !classes.includes('tok-meta') && !classes.includes('tok-labelName'));
  const plain = tokens('```xquery\n' + code + '\n```\n');
  const quoted = tokens('> ```xquery\n' + code.split('\n').map(line => `> ${line}`).join('\n') + '\n> ```\n');
  assert.ok(plain.length > 2000);
  assert.deepEqual(quoted.map(([text, classes]) => [text, classes]), plain.map(([text, classes]) => [text, classes]));
});

// in an XML page, the character references are those of XML: `&gt;` is `>` for the XQuery that is in the fenced block
const entityFences = [LanguageDescription.of({ name: 'XQuery', alias: ['xquery'], support: xqueryEmbedded({ xmlEntities: true }) })];
const entityMarkdown = markdown({ codeLanguages: entityFences });
// the XML parser makes a Text node of what is between two references, so that Markdown on each of them would cut a block at them: the Markdown of an element is
// the text of the element, with its references, as one text (an overlay)
const xmlMarkdownEntities = xmlLanguage.configure({
  wrap: parseMixed(node => {
    if (node.name !== 'Element') return null;
    const { from, to } = node;   // the reference moves on with the walk through the tree: what the element is is kept
    const text = ['Text', 'EntityReference', 'CharacterReference'];
    return { parser: entityMarkdown.language.parser, overlay: part => text.includes(part.name) && part.node.parent?.from === from && part.node.parent?.to === to };
  }),
});

test('with xmlEntities, the character references of XML are what they stand for, and the tokens that contain them cover them', () => {
  const state = stateOf('<p>\n```xquery\nlet $o := $i =&gt; csv:parse($x) return $o\n```\n</p>', xmlMarkdownEntities);
  assert.deepEqual(withClass(state, 'tok-keyword'), ['let', 'return']);
  assert.ok(withClass(state, 'tok-operator').includes('=&gt;'), JSON.stringify(withClass(state, 'tok-operator')));   // the arrow, as one token with its reference
  assert.ok(withClass(state, 'tok-namespace').includes('csv'));
  // a constructor, written as XML text has to write it
  const element = stateOf('<p>\n```xquery\n&lt;b a="x"/&gt;\n```\n</p>', xmlMarkdownEntities);
  assert.deepEqual(withClass(element, 'tok-punctuation').filter(text => text.includes('&')), ['&lt;', '/&gt;']);
  assert.ok(withClass(element, 'tok-string').includes('"x"'));
});

test('without the option, a reference is text, as in Markdown that is no XML', () => {
  const state = stateOf('```xquery\nlet $o := $i =&gt; f() return $o\n```\n');
  assert.ok(!withClass(state, 'tok-operator').includes('=&gt;'));
});

test('the references of the numbers, and those beyond the plane, are one token each with their text; the tokens are those of the literal characters', () => {
  const literal = '"a>b", 1 > 0, "\u{1F600}", \'x\' || "q", 1 < 2';
  const written = '&quot;a&gt;b&quot;, 1 &#62; 0, &quot;&#x1F600;&quot;, &apos;x&apos; || &quot;q&quot;, 1 &#x3C; 2';
  const classes = (doc: string, language = markdownSupport.language) => coloured(stateOf('```xquery\n' + doc + '\n```\n', language)).map(([, classes]) => classes);
  assert.deepEqual(classes(written, entityMarkdown.language), classes(literal));
  const state = stateOf('```xquery\n' + written + '\n```\n', entityMarkdown.language);
  assert.ok(withClass(state, 'tok-string').includes('&quot;&#x1F600;&quot;') || withClass(state, 'tok-string').some(text => text.includes('&#x1F600;')));
  assert.ok(withClass(state, 'tok-operator').includes('&#62;') && withClass(state, 'tok-operator').includes('&#x3C;'));
});

test('an edit in a fenced block with references colours the new text where it is', () => {
  const doc = '<p>\n```xquery\nlet $a := 1 return $a =&gt; f()\n```\n</p>';
  const state = stateOf(doc, xmlMarkdownEntities);
  const at = doc.indexOf('return');
  const edited = state.update({ changes: { from: at, to: at + 'return'.length, insert: 'where $a &lt; 3 return' } }).state;
  assert.deepEqual(withClass(edited, 'tok-keyword'), ['let', 'where', 'return']);
  assert.ok(withClass(edited, 'tok-operator').includes('&lt;') && withClass(edited, 'tok-operator').includes('=&gt;'));
  for (const [text] of coloured(edited)) assert.ok(edited.doc.toString().includes(text), text);
});
