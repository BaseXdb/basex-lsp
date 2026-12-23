import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.ts';
import { hoverAt, signatureHelpAt } from '../src/help.ts';

/** The hover at the `|` of a text. */
function hover(marked: string, imported?: Parameters<typeof hoverAt>[2]) {
  const offset = marked.indexOf('|'), text = marked.replace('|', '');
  return hoverAt(analyze(text), offset, imported);
}

/** The signature help at the `|` of a text. */
function help(marked: string, options?: Parameters<typeof signatureHelpAt>[3]) {
  const offset = marked.indexOf('|'), text = marked.replace('|', '');
  return signatureHelpAt(text, analyze(text), offset, options);
}

test('hover: the signature of a declared or built-in function, and the documentation of a built-in one', () => {
  const declared = hover('declare function local:f($a as xs:integer) as xs:string { "" };\nlocal:|f(1)')!;
  assert.equal(declared.signature, 'local:f($a as xs:integer) as xs:string');
  assert.equal(declared.documentation, undefined);   // a declared function has its definition instead of a documentation page
  assert.deepEqual(declared.definition, { begin: 17, end: 24 });   // the name in the declaration
  const builtin = hover('ab|s(1)')!;
  assert.equal(builtin.signature, 'fn:abs($value as xs:numeric?) as xs:numeric?');
  assert.match(builtin.documentation!, /^https:\/\/docs\.basex\.org\/.*#fn:abs$/);
  assert.deepEqual([builtin.begin, builtin.end], [0, 3]);
  assert.equal(builtin.definition, undefined);
  assert.equal(hover('let $x := 1 return $|x'), undefined);   // no function
  assert.equal(hover('unknown|(1)'), undefined);
});

test('hover: a function that is declared in another module is found by the callback', () => {
  const found = hover('lib:|f(1)', () => ({ declaration: analyze('declare function lib:f($a) { $a };').declarations[0], module: 'lib.xqm', line: 3 }));
  assert.equal(found!.signature, 'lib:f($a)');
  assert.deepEqual(found!.definition, { module: 'lib.xqm', line: 3 });   // where it is defined, in the other module
});

test('signature help: in an incomplete call, with the active parameter', () => {
  const found = help('declare function local:f($a, $b) { 1 };\nlocal:f(1, |')!;
  assert.equal(found.label, 'local:f($a, $b)');
  assert.equal(found.active, 1);
  assert.deepEqual(found.definition, { begin: 'declare function '.length, end: 'declare function local:f'.length });
  assert.deepEqual(found.parameters.map(([b, e]) => found.label.slice(b, e)), ['$a', '$b']);
  assert.equal(help('1 + 2|'), undefined);
});

test('signature help: built-in functions, a repeated parameter, and the layout of a long signature', () => {
  const concat = help('concat(1, 2, 3, |')!;
  assert.equal(concat.active, 0);   // the repeated parameter stays the active one
  assert.match(concat.documentation!, /#fn:concat$/);
  assert.equal(concat.definition, undefined);
  const round = help('round(1, |')!;
  assert.ok(round.label.includes('\n'));   // wrapped by default
  const flat = help('round(1, |', { wrap: false })!;
  assert.ok(!flat.label.includes('\n'));
  assert.deepEqual(flat.parameters.map(([b, e]) => flat.label.slice(b, e)), ['$value as xs:numeric?', '$precision as xs:integer? := …', '$mode as xs:string? := …']);
});

test('no signature help for the arguments of a QName literal, which calls no function', () => {
  for (const code of ['#fn:abs(|1)', '# fn:abs(|1)', '#Q{http://www.w3.org/2005/xpath-functions}abs(|1', 'declare function local:f($a) { $a }; #local:f(|1)',
    '# (: note :) fn:abs(|1)', '#(: a (: nested :) note :)(::)\n fn:abs(|1)']) {
    assert.equal(help(code), undefined, code);
  }
  for (const code of ['fn:count(#fn:abs(|1))', 'fn:count(# (: note :) fn:abs(|1))']) {
    assert.match(help(code)!.label, /^fn:count\(/, code);   // the call around it
  }
  assert.equal(help('1 => (: note :) fn:round(|2)')!.active, 1);   // a comment does not hide the arrow either
});

test('signature help skips a string whatever the line breaks of the document are', () => {
  for (const lineBreak of ['\n', '\r', '\r\n']) {
    const text = `1,${lineBreak}"abs("`;
    assert.equal(signatureHelpAt(text, analyze(text), text.length - 1), undefined, JSON.stringify(lineBreak));   // inside the string
    const code = `1,${lineBreak}abs(`;
    assert.match(signatureHelpAt(code, analyze(code), code.length)!.label, /^fn:abs\(/, JSON.stringify(lineBreak));   // and the same code outside
  }
});

test('a record declaration: hover and signature help of its function, which is declared at the name of the record', () => {
  const record = 'declare record local:c(r as xs:double, %fixed k := 1, i as xs:double := 0); ';
  assert.equal(hover(record + 'local:|c(1)')!.signature, 'local:c($r as xs:double, $i as xs:double := 0) as local:c');
  assert.equal(help(record + 'local:c(1, |)')!.active, 1);
  assert.equal(hover('declare record local:c(a (: note :) as xs:integer); local:|c(1)')!.signature, 'local:c($a as xs:integer) as local:c');   // no comments
  const text = record + 'local:c(1)', analysis = analyze(text);
  assert.deepEqual(analysis.declarations.filter(d => d.implicit).map(d => d.name), ['local:c']);
});

test('no signature help inside a construct that is not closed', () => {
  assert.equal(help('concat("unfinished|'), undefined);
  assert.equal(help('concat("a\n|b'), undefined);
  assert.equal(help('concat((: open\n|'), undefined);
  assert.ok(help('concat("closed|")'));   // inside a closed string argument, it is still shown
});

test('no signature help at the end of an unfinished CDATA section, processing instruction or string', () => {
  for (const text of ['concat(<a><![CDATA[ unfinished|', 'concat(<a><?pi unfinished|', "concat('a''|", 'concat((:|'])
    assert.equal(help(text), undefined, text);
});
