import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Compartment, EditorState, RangeSet } from '@codemirror/state';
import { CompletionContext, type Completion } from '@codemirror/autocomplete';
import { HighlightStyle, IndentContext, defaultHighlightStyle, foldable, getIndentation, matchBrackets, language, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { xquery, xqueryLanguage, xqueryOutline } from '../src/index.ts';
import { completionSource } from '../src/completion.ts';
import { analysisOf } from '../src/analysis.ts';
import { closerFor, insideString, PAIRS } from '../src/editing.ts';
import { highlightDecorations, marksStale } from '../src/highlight.ts';
import { diagnosticsOf } from '../src/lint.ts';
import { definitionIn, hoverIn } from '../src/hover.ts';
import { occurrencesAt } from '../src/navigation.ts';
import { signatureTooltip } from '../src/signature.ts';

/** A state with the language support, and the cursor at the `|` of a text. */
function stateOf(marked: string, ...more: any[]) {
  const anchor = marked.includes('|') ? marked.indexOf('|') : marked.length;
  return EditorState.create({ doc: marked.replace('|', ''), selection: { anchor }, extensions: [xquery(), ...more] });
}

test('the language: a top node with nodes for what is no code, and the data that other extensions ask for', () => {
  const state = stateOf('let $x := 1 return $x');
  assert.equal(state.facet(language), xqueryLanguage);
  assert.equal(syntaxTree(state).type.name, 'XQuery');
  assert.deepEqual(state.languageDataAt<any>('commentTokens', 0)[0].block, { open: '(:', close: ':)' });
  assert.ok(state.languageDataAt<any>('closeBrackets', 0)[0].brackets.includes('`'));
});

test('bracket matching: brackets in strings, comments and character data are not those of the code', () => {
  /** The partner of the bracket after the cursor, as the offset of its start, or `null`. */
  const partner = (marked: string) => {
    const state = stateOf(marked), m = matchBrackets(state, state.selection.main.head, 1);
    return m?.end ? m.end.from : null;
  };
  assert.equal(partner('|(1)'), 2);
  assert.equal(partner('|(1 + "(" + 2)'), 12);   // not the one in the string
  assert.equal(partner('|(1 + ")" + 2)'), 12);
  assert.equal(partner('|(1 (: ) :) + 2)'), 14);   // nor the one in a comment
  assert.equal(partner("|(1 + '(' + 2)"), 12);
  assert.equal(partner('|(1 + `(` + 2)'), 12);   // a string template
  assert.equal(partner('|(``[(]`` , 2)'), 12);   // a string constructor
  assert.equal(partner('|(<a>)</a>, 2)'), 12);   // character data
  assert.equal(partner('|(<a b="(">c</a>)'), 15);   // an attribute value
  // from inside: a bracket in a string is matched with one in the same string only, and one in a comment with the comment, not its delimiters
  assert.equal(partner('"|(1)"'), 3);
  assert.equal(partner('(: |( ) :)'), 5);
  assert.equal(partner('(: |( :)'), null);
  assert.equal(partner('(: |( :) (1)'), null);
  assert.equal(partner('|(<!-- ( (: ) ) -->, 2)'), 21);   // XML comments are one comment
  assert.equal(partner('<!-- |( (: ) ) -->'), 12);
  assert.equal(partner('(: <!-- :) |(1)'), 13);   // and no comment in an XQuery comment
  // the size limit of the analysis also holds for the tree
  const small = EditorState.create({ doc: '(1 + "(" + 2)', extensions: [xquery({ maxAnalysisLength: 5 })] });
  assert.equal(syntaxTree(small).length, 13);
  assert.equal(syntaxTree(small).topNode.firstChild, null);
  assert.equal(partner('(: a (: |( :) ) :)'), 13);   // nested comments: the delimiter of the inner one is no partner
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

test('errors are marked', () => {
  assert.deepEqual(diagnosticsOf(stateOf('let $x := 1 return $x')), []);
  const [error] = diagnosticsOf(stateOf('for $x in (1, 2 return $x'));
  assert.deepEqual([error.severity, error.source], ['error', 'XPST0003']);
  assert.ok(error.from < error.to && error.to <= 'for $x in (1, 2 return $x'.length);
  // where there is no syntax error, the static errors that BaseX reports, and warnings
  assert.deepEqual(diagnosticsOf(stateOf('$x, foo(), p:a')).map(d => [d.source, d.severity]), [['XPST0008', 'error'], ['XPST0017', 'error'], ['XPST0081', 'error']]);
  assert.deepEqual(diagnosticsOf(stateOf('declare function local:f() { . }; local:f()')).map(d => [d.source, d.from, d.to]), [['context-value', 29, 30]]);   // the `.` in the body
  // unused names are hints (which CodeMirror fades), the context value is a warning
  assert.deepEqual(diagnosticsOf(stateOf('declare function local:f() { . }; let $x := 1 return 2')).map(d => [d.source, d.severity]), [['unused-function', 'hint'], ['context-value', 'warning'], ['unused-variable', 'hint']]);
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
  assert.equal(definitionIn(view, { module: 'lib.xqm', line: 3, nameBegin: 0, nameEnd: 1 }), undefined);   // another module: not here
  assert.equal(definitionIn(view, undefined), undefined);   // a built-in function has its documentation
});

test('a document that is longer than the limit is not analyzed, and the one information says so', () => {
  const limited = (doc: string, maxAnalysisLength = 40) => EditorState.create({ doc, extensions: [xquery({ maxAnalysisLength })] });
  const short = '$undeclared', long = 'declare variable $v := 1; declare variable $w := 2; $v + $w + $undeclared';
  // up to the limit, as always
  assert.deepEqual(diagnosticsOf(limited(short)).map(d => d.source), ['XPST0008']);
  assert.ok(highlightDecorations(limited(short)).size > 0);
  // beyond it: one information at the start, no colours, no outline, no completion, no signature
  const state = limited(long);
  const found = diagnosticsOf(state);
  assert.deepEqual(found.map(d => [d.source, d.severity, d.from, d.to]), [['size', 'info', 0, 1]]);
  assert.match(found[0].message, new RegExp(`${long.length} characters, more than the 40`));
  assert.equal(highlightDecorations(state).size, 0);
  assert.deepEqual(xqueryOutline(state), []);
  assert.equal(completionSource(new CompletionContext(state, 5, true)), null);
  const call = 'concat(1, ' + ' '.repeat(40);
  assert.ok(signatureTooltip(EditorState.create({ doc: call, selection: { anchor: call.length }, extensions: [xquery({ maxAnalysisLength: 400 })] })), 'within the limit, the signature help is shown');
  assert.equal(signatureTooltip(EditorState.create({ doc: call, selection: { anchor: call.length }, extensions: [xquery({ maxAnalysisLength: 40 })] })), null);
  // an edit that makes it short again is analyzed again, and so is a document where the limit is lifted
  const shorter = state.update({ changes: { from: 0, to: state.doc.length, insert: short } }).state;
  assert.deepEqual(diagnosticsOf(shorter).map(d => d.source), ['XPST0008']);
  assert.deepEqual(diagnosticsOf(limited(long, Infinity)).map(d => d.source), ['XPST0008']);
  // closers are for text where a string can be told: `:` after `(` in a string that nothing has analyzed would add `:)` to the string
  const typedColon = (state: EditorState, pos: number): boolean => {   // the input handlers, with a view that only takes note of what is dispatched
    const dispatched: unknown[] = [];
    const view = { state, dispatch: (spec: unknown) => dispatched.push(spec) } as unknown as EditorView;
    for (const handler of state.facet(EditorView.inputHandler)) if (handler(view, pos, pos, ':', () => ({}) as never)) break;
    return dispatched.length > 0;
  };
  const inString = 'let $s := "a(" return 1', outside = 'let $s := 1 return (';
  assert.equal(typedColon(limited(inString, 400), inString.indexOf('(') + 1), false, 'in a string: no closer');
  assert.equal(typedColon(limited(outside, 400), outside.length), true, 'outside of a string: the closer of a comment');
  assert.equal(typedColon(limited(inString, 10), inString.indexOf('(') + 1), false, 'too long to be analyzed: no closer in the string');
  assert.equal(typedColon(limited(outside, 10), outside.length), false, 'and none elsewhere, as it is not known where the strings are');
  // the limit can be changed, with and without a change of the text, and the analysis follows
  const compartment = new Compartment(), configured = (doc: string, maxAnalysisLength: number) => EditorState.create({ doc, extensions: compartment.of(xquery({ maxAnalysisLength })) });
  const sizes = (s: EditorState) => diagnosticsOf(s).map(d => d.source);
  const raised = configured(long, 40).update({ effects: compartment.reconfigure(xquery({ maxAnalysisLength: 1000 })) }).state;
  assert.deepEqual(sizes(raised), ['XPST0008'], 'raised above the length: analyzed');
  const lowered = configured(long, 1000).update({ effects: compartment.reconfigure(xquery({ maxAnalysisLength: 40 })) }).state;
  assert.deepEqual(sizes(lowered), ['size'], 'lowered below the length: not analyzed');
  const both = configured(long, 40).update({ changes: { from: long.length, insert: ' + $z' }, effects: compartment.reconfigure(xquery({ maxAnalysisLength: 1000 })) }).state;
  assert.deepEqual(sizes(both), ['XPST0008', 'XPST0008'], 'the text and the limit together');
  const before = configured(short, 40);   // a limit that changes nothing for this document leaves its analysis as it is
  assert.equal(analysisOf(before.update({ effects: compartment.reconfigure(xquery({ maxAnalysisLength: 30 })) }).state), analysisOf(before));
  // the default is high enough for what people write
  assert.deepEqual(diagnosticsOf(EditorState.create({ doc: long, extensions: [xquery()] })).map(d => d.source), ['XPST0008']);
});

test('hover: the signature of a call, but not while the signature help shows it; the error marks are not affected', () => {
  const text = 'declare function local:f($a, $b := 1) { 1 };\nlocal:f(1, 2, 3)', at = text.indexOf('local:f(1') + 2;
  const outside = EditorState.create({ doc: text, selection: { anchor: 0 }, extensions: [xquery()] });
  assert.ok(hoverIn(outside, at), 'a hover where the cursor is elsewhere');
  const inside = EditorState.create({ doc: text, selection: { anchor: text.length - 1 }, extensions: [xquery()] });
  assert.equal(hoverIn(inside, at), undefined, 'the signature help shows the same signature');
  const without = EditorState.create({ doc: text, selection: { anchor: text.length - 1 }, extensions: [xquery({ signatureHelp: false })] });
  assert.ok(hoverIn(without, at), 'the hover stays where there is no signature help');
  assert.equal(diagnosticsOf(inside).filter(d => d.source === 'XPST0017').length, 1, 'the error is still marked, with its own tooltip');
});

test('closers are not wanted at the end or on a later line of a string or CDATA section that is not closed', () => {
  for (const [text, pos] of [['"unfinished', 11], ["'a''(", 5], ["'a''", 4], ['"a\nb', 3], ['"a\nb', 4], ['<a><![CDATA[ unfinished', 23], ['<a><![CDATA[ a\nb', 15]] as const)
    assert.equal(insideString(stateOf(text), pos), true, `${JSON.stringify(text)} at ${pos}`);
  assert.equal(insideString(stateOf('"closed"'), 8), false);   // behind a closed string
  assert.equal(insideString(stateOf('(: open'), 7), false);   // a comment: a nested one is valid
});
