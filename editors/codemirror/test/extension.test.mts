import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Compartment, EditorState, RangeSet } from '@codemirror/state';
import { CompletionContext, type Completion } from '@codemirror/autocomplete';
import { HighlightStyle, IndentContext, defaultHighlightStyle, foldable, getIndentation, language, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import type { EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { xquery, xqueryLanguage, xqueryOutline } from '../src/index.ts';
import { completionSource } from '../src/completion.ts';
import { closerFor, insideString, PAIRS } from '../src/editing.ts';
import { highlightDecorations, marksStale } from '../src/highlight.ts';
import { diagnosticsOf } from '../src/lint.ts';
import { definitionIn } from '../src/hover.ts';
import { occurrencesAt } from '../src/navigation.ts';
import { signatureTooltip } from '../src/signature.ts';

/** A state with the language support, and the cursor at the `|` of a text. */
function stateOf(marked: string, ...more: any[]) {
  const anchor = marked.includes('|') ? marked.indexOf('|') : marked.length;
  return EditorState.create({ doc: marked.replace('|', ''), selection: { anchor }, extensions: [xquery(), ...more] });
}

test('the language: a flat tree, and the data that other extensions ask for', () => {
  const state = stateOf('let $x := 1 return $x');
  assert.equal(state.facet(language), xqueryLanguage);
  assert.equal(syntaxTree(state).type.name, 'XQuery');
  assert.deepEqual(state.languageDataAt<any>('commentTokens', 0)[0].block, { open: '(:', close: ':)' });
  assert.ok(state.languageDataAt<any>('closeBrackets', 0)[0].brackets.includes('`'));
});

test('colours: a mark per token, with the class of the highlight style of the editor', () => {
  const classes = (state: EditorState) => {
    const found: [string, string][] = [];
    for (const iter = RangeSet.iter([highlightDecorations(state)]); iter.value; iter.next()) {
      found.push([state.sliceDoc(iter.from, iter.to), (iter.value.spec as { class: string }).class]);
    }
    return found;
  };
  /** A state without any highlight style, for the classes of the tokens alone. */
  const bare = (doc: string) => EditorState.create({ doc, extensions: [xquery({ defaultStyle: false })] });
  const plain = classes(bare('let $x := "a" return $x'));
  assert.deepEqual(plain.map(([text, cls]) => [text, cls]), [
    ['let', 'cm-xq-keyword'], ['$x', 'cm-xq-variable'], [':=', 'cm-xq-operator'], ['"a"', 'cm-xq-string'], ['return', 'cm-xq-keyword'], ['$x', 'cm-xq-variable'],
  ]);
  const styled = classes(stateOf('let $x := 1 return $x', syntaxHighlighting(defaultHighlightStyle)));
  assert.ok(styled[0][1].startsWith('cm-xq-keyword ') && styled[0][1].length > 'cm-xq-keyword '.length, 'the class of the style is added');
  // the delimiters of tags have a class of their own
  assert.deepEqual(classes(bare('<a/>')).filter(c => c[1].includes('macro')), [['<', 'cm-xq-macro'], ['/>', 'cm-xq-macro']]);
  // a keyword that is used as a name is no keyword
  assert.deepEqual(classes(bare('let $return := 1 return $return')).map(c => c[1]).filter(c => c === 'cm-xq-keyword'), ['cm-xq-keyword', 'cm-xq-keyword']);
  // colours out of the box: the default style of CodeMirror, as a fallback, so that a style of the editor wins
  const keywordClass = (state: EditorState) => classes(state)[0][1];
  const defaulted = keywordClass(stateOf('let $x := 1 return $x'));
  assert.ok(defaulted.startsWith('cm-xq-keyword ') && defaulted.length > 'cm-xq-keyword '.length, 'the default style colours the keyword');
  const own = syntaxHighlighting(HighlightStyle.define([{ tag: tags.keyword, color: 'red' }]));
  const hosted = keywordClass(stateOf('let $x := 1 return $x', own));
  assert.ok(hosted.startsWith('cm-xq-keyword ') && hosted !== defaulted, 'the style of the editor is used instead, not both');
  assert.equal(keywordClass(bare('let $x := 1 return $x')), 'cm-xq-keyword', 'and the default can be left out');
});

test('errors are marked; an ambiguity of the grammar is only an information', () => {
  assert.deepEqual(diagnosticsOf(stateOf('let $x := 1 return $x')), []);
  const [error] = diagnosticsOf(stateOf('for $x in (1, 2 return $x'));
  assert.deepEqual([error.severity, error.source], ['error', 'XPST0003']);
  assert.ok(error.from < error.to && error.to <= 'for $x in (1, 2 return $x'.length);
  // where there is no syntax error, the static errors that BaseX reports, and warnings
  assert.deepEqual(diagnosticsOf(stateOf('$x, foo(), p:a')).map(d => [d.source, d.severity]), [['XPST0008', 'error'], ['XPST0017', 'error'], ['XPST0081', 'error']]);
  assert.deepEqual(diagnosticsOf(stateOf('declare function local:f() { . }; local:f()')).map(d => [d.source, d.from, d.to]), [['context-value', 29, 30]]);   // the `.` in the body
  // unused names are hints (which CodeMirror fades), the context value is a warning
  assert.deepEqual(diagnosticsOf(stateOf('declare function local:f() { . }; let $x := 1 return 2')).map(d => [d.source, d.severity]), [['unused-function', 'hint'], ['context-value', 'warning'], ['unused-variable', 'hint']]);
  const [ambiguity] = diagnosticsOf(stateOf('element div { 1 }'));
  assert.deepEqual([ambiguity.severity, ambiguity.source], ['hint', 'ambiguous-input']);
});

test('folding: from the end of the first line to the end of the last', () => {
  const state = stateOf('declare function local:f() {\n  1\n};\n1');
  const line = state.doc.line(1);
  assert.deepEqual(foldable(state, line.from, line.to), { from: line.to, to: state.doc.line(2).to });   // the closing brace stays visible
  assert.equal(foldable(state, state.doc.line(4).from, state.doc.line(4).to), null);
});

test('completion: variables, functions with snippets, and nothing in strings', () => {
  const at = (marked: string, explicit = false) => {
    const state = stateOf(marked);
    return completionSource(new CompletionContext(state, state.selection.main.head, explicit));
  };
  assert.deepEqual(at('let $total := 1 return $t')!.options.map(o => o.label), ['$total']);
  const found = at('math:sq')!;
  assert.equal(found.from, 0);
  const [sqrt] = found.options.filter(o => o.label === 'math:sqrt');
  assert.equal(sqrt.type, 'function');
  assert.equal(typeof sqrt.apply, 'function');   // a snippet with a placeholder for the parameter
  assert.equal(typeof sqrt.info, 'function');   // the signature and the documentation
  const keyword = at('ret')!.options.find(o => o.label === 'return') as Completion;
  assert.equal(keyword.type, 'keyword');
  assert.equal(keyword.apply, undefined);
  assert.equal(at('"ab|c"'), null);   // inside a string
  assert.equal(at(''), null, 'nothing typed, not requested');
  // the names of elements and attributes come at once: after `<`, in a start tag, and in a path
  assert.deepEqual(at('<book id="1"/>, <|')!.options.map(o => o.label), ['book']);
  assert.deepEqual(at('<book id="1"/>, <book |')!.options.map(o => o.label), ['id']);
  assert.deepEqual(at('<book id="1"/>/@|')!.options.map(o => o.label), ['id']);
  assert.equal(at('<book id="1"/>, 1 <|'), null, 'a comparison');
  assert.equal(at('<book id="1"/>, abs(|'), null, 'no names to propose: not at once');
  assert.ok(at('', true)!.options.length > 500, 'requested: everything');
});

test('signature help: a tooltip above the cursor inside the arguments of a call', () => {
  const tooltip = signatureTooltip(stateOf('concat(1, |'));
  assert.equal(tooltip?.pos, 'concat(1, '.length);
  assert.equal(tooltip?.above, true);
  assert.equal(signatureTooltip(stateOf('1 + |')), null);
  const selecting = EditorState.create({ doc: 'abs(1)', selection: { anchor: 0, head: 3 }, extensions: [xquery()] });
  assert.equal(signatureTooltip(selecting), null);   // not while text is selected
});

test('navigation: the declaration and the uses of the name at the cursor', () => {
  const view = { state: stateOf('let $x := 1 return $x + $x') } as EditorView;
  const text = view.state.doc.toString();
  const ranges = occurrencesAt(view, text.lastIndexOf('$x') + 1);
  assert.deepEqual(ranges.map(([from, to]) => text.slice(from, to)), ['$x', '$x', '$x']);
  assert.deepEqual(occurrencesAt(view, 0), []);   // on a keyword
});

test('closers: typing an opener adds its closer; the longest opener wins', () => {
  const close = (before: string, text: string, after = '') => closerFor(PAIRS, before, text, after);
  assert.deepEqual(close('(', ':')?.pair, { open: '(:', close: ':)' });
  assert.deepEqual(close('<!-', '-')?.pair, { open: '<!--', close: '-->' });
  assert.deepEqual(close('<![CDATA', '[')?.pair, { open: '<![CDATA[', close: ']]>' });
  assert.equal(close('', '`'), null);   // one backtick opens nothing
  assert.deepEqual(close('`', '`[')?.pair, { open: '``[', close: ']``' });   // typed in one piece, as by a paste of two characters
  assert.deepEqual(close('``', '[')?.pair, { open: '``[', close: ']``' });
  assert.equal(close('a', 'b'), null);
  // `(:` typed inside the `()` that the editor closed on its own: the `)` that is already there is part of the closer
  assert.equal(close('(', ':', ')')?.consume, 1);
  assert.equal(close('(', ':', 'x')?.consume, 0);
});

test('indentation: like the line before, in steps of two spaces', () => {
  const state = stateOf('  declare x');
  const pos = state.doc.length;   // a line break typed here: the new line is indented like this one
  assert.equal(getIndentation(new IndentContext(state, { simulateBreak: pos }), pos), 2);
});

test('colours are made again when the highlight style is reconfigured, and not for a mere cursor move', () => {
  const style = new Compartment();
  const styleA = syntaxHighlighting(HighlightStyle.define([{ tag: tags.keyword, color: 'red' }]));
  const styleB = syntaxHighlighting(HighlightStyle.define([{ tag: tags.keyword, color: 'blue' }]));
  const state = EditorState.create({ doc: 'let $x := 1 return $x', extensions: [xquery(), style.of(styleA)] });
  const keywordClass = (s: EditorState) => (RangeSet.iter([highlightDecorations(s)]).value!.spec as { class: string }).class;
  const reconfigure = state.update({ effects: style.reconfigure(styleB) });
  assert.equal(marksStale({ docChanged: false, transactions: [reconfigure] }), true);
  assert.notEqual(keywordClass(state), keywordClass(reconfigure.state), 'the class of the new style');
  assert.equal(marksStale({ docChanged: false, transactions: [state.update({ selection: { anchor: 3 } })] }), false);
  assert.equal(marksStale({ docChanged: true, transactions: [state.update({ changes: { from: 0, insert: ' ' } })] }), true);
});

test('closers are not wanted inside a string', () => {
  const state = stateOf('("foo(" , (: x :) , <a b="(">(</a>)');
  const text = state.doc.toString();
  assert.equal(insideString(state, text.indexOf('foo(') + 4), true);   // behind the parenthesis in the string
  assert.equal(insideString(state, 1), false);   // before the opening quote
  assert.equal(insideString(state, text.indexOf('" ,') + 1), false);   // behind the closing quote
  assert.equal(insideString(state, text.indexOf('(: x') + 2), false);   // a comment: a nested one is valid
  assert.equal(insideString(state, text.indexOf('b="(') + 4), true);   // an attribute value
});

test('the outline: the declarations of the prolog', () => {
  const state = stateOf('declare namespace ex = "urn:ex";\ndeclare variable $v := 1;\ndeclare function ex:f($a, $b) { 1 };\n1');
  assert.deepEqual(xqueryOutline(state).map(d => [d.kind, d.name, state.sliceDoc(d.nameBegin, d.nameEnd)]), [
    ['namespace', 'ex', 'ex'], ['variable', '$v', '$v'], ['function', 'ex:f', 'ex:f'],
  ]);
  assert.equal(xqueryOutline(state)[2].detail, '($a, $b)');
  assert.deepEqual(xqueryOutline(EditorState.create({ doc: 'declare variable $v := 1;' })), []);   // without xquery()
});

test('the definition of a function of the document: its line, and a link that selects the declaration', () => {
  const state = stateOf('declare function local:f($a) { 1 };\n\nlocal:f(1)');
  const dispatched: any[] = [];
  const view = { state, dispatch: (spec: unknown) => dispatched.push(spec), focus() {} } as unknown as EditorView;
  const begin = state.doc.toString().indexOf('local:f'), end = begin + 'local:f'.length;
  const definition = definitionIn(view, { begin, end })!;
  assert.equal(definition.line, 1);
  definition.select();
  assert.deepEqual(dispatched, [{ selection: { anchor: begin, head: end }, scrollIntoView: true }]);
  assert.equal(definitionIn(view, { module: 'lib.xqm', line: 3 }), undefined);   // another module: not here
  assert.equal(definitionIn(view, undefined), undefined);   // a built-in function has its documentation
});
