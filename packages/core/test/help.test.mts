import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.ts';
import { hoverAt, signatureHelpAt } from '../src/help.ts';
import { definitionTargetAt, importedOccurrence, importedProblems } from '../src/imports.ts';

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
  const { use, ...where } = found!.definition as { use: { name: string } };
  assert.deepEqual(where, { module: 'lib.xqm', line: 3, nameBegin: 17, nameEnd: 22 });   // where it is defined, in the other module
  assert.equal(use.name, 'lib:f');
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
  assert.deepEqual(flat.parameters.map(([b, e]) => flat.label.slice(b, e)), ['$value as xs:numeric?', '$precision as xs:integer? := …', '$mode as enum("floor", "ceiling", "toward-zero", "away-from-zero", "half-to-floor", "half-to-ceiling", "half-toward-zero", "half-away-from-zero", "half-to-even")? := …']);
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

test('a constructor function exists beside the functions of its name: no arity error, and no way to a function that does not fit', () => {
  const messages = (code: string) => analyze(code).problems.map(p => p.message);
  const functions = 'declare type local:t as xs:integer; declare function local:t($a, $b) { 1 }; ';
  assert.deepEqual(messages(functions + 'local:t(), local:t(1), local:t(1, 2)'), []);
  assert.deepEqual(messages(functions + 'local:t(1, 2, 3)'), ['local:t: 3 arguments supplied, 0-2 expected.']);
  assert.deepEqual(messages('declare type local:t as xs:integer; local:t(1, 2)'), ['local:t: 2 arguments supplied, 0 or 1 expected.']);
  const inherited = 'declare namespace b = "base"; declare record local:r extends b:p(); declare function local:r($a, $b) { 1 }; ';
  assert.deepEqual(messages(inherited + 'local:r(), local:r(1), local:r(1, 2, 3)'), []);
  const constructor = 'local:t($value as xs:anyAtomicType? := .) as local:t?';
  for (const [code, signature] of [[functions + 'local:t(|1)', constructor], ['declare type local:t as xs:integer; local:t(|', constructor],
    ['declare type local:t as enum("1"); local:t(|1)', constructor], [inherited + 'local:r(|1)', 'local:r(…) as local:r']]) {
    const offset = code.indexOf('|'), text = code.replace('|', '');
    assert.equal(help(code)?.label, signature, code);
    if (text.endsWith(')')) assert.equal(hoverAt(analyze(text), offset - 2)?.signature, signature, code);
  }
  // BaseX has no constructor function for these types
  // (also in parentheses, in a choice and through aliases)
  for (const type of ['record(a)', 'map(*)', 'array(*)', 'fn(*)', 'item()', 'element()', '(map(*))', '((node()))', '(xs:integer | map(*))',
    'xs:anyAtomicType', '(xs:anyAtomicType)', 'xs:NOTATION', 'local:m', 'local:r', 'local:o', 'local:t']) {
    const others = 'declare type local:m as map(*); declare type local:o as (xs:string | local:m); declare record local:r(a); ';
    const text = `${type.startsWith('local:') && type !== 'local:t' ? others : ''}declare type local:t as ${type}; local:t(1)`;
    assert.equal(hoverAt(analyze(text), text.length - 3), undefined, type);
    assert.equal(help(text.slice(0, -1) + '|)'), undefined, type);
    assert.deepEqual(messages(text), ['Unknown function: local:t.'], type);
    assert.equal(definitionTargetAt(text, analyze(text), text.length - 3)?.kind, 'imported', type);   // not the type
  }
  for (const type of ['(xs:integer)', '((xs:integer))', '(xs:integer | (xs:string | enum("a")))', 'xs:numeric', 'xs:untypedAtomic',
    '(xs:anyAtomicType | xs:string)', 'local:i', '(local:i | local:e)']) {
    const text = `declare type local:t as ${type}; declare type local:i as (local:e); declare type local:e as enum("a"); local:t("a")`;
    assert.deepEqual(messages(text), [], type);
    assert.equal(hoverAt(analyze(text), text.length - 5)?.signature, constructor, type);
  }
  assert.ok(hover(functions + 'local:|t(1, 2)')?.definition);
  // go to definition leads to the type, with and without the function
  for (const declarations of [functions, 'declare type local:t as xs:integer; ', 'declare namespace b = "base"; declare record local:t extends b:p(); ']) {
    for (const call of ['local:t(1)', 'local:t(']) {
      if (declarations === functions && call.endsWith('(')) continue;   // being typed: the function may be meant
      const code = declarations + call, analysis = analyze(code);
      const target = definitionTargetAt(code, analysis, declarations.length + 2);
      assert.equal(target?.kind === 'local' && target.occurrence.kind, 'type', code);
    }
  }
  assert.equal(help(functions + 'local:t(1|')?.label, 'local:t($a, $b)');   // still being typed
});

test('long chains of aliases and of records are resolved without running out of stack', () => {
  const range = [...Array(20000).keys()];
  const aliases = range.map(i => `declare type local:t${i} as local:t${i + 1};`).join('') + 'declare type local:t20000 as map(*); local:t0(1)';
  assert.deepEqual(analyze(aliases).problems.map(d => d.message), ['Unknown function: local:t0.']);
  const chain = [...Array(3000).keys()].reverse();
  const records = chain.map(i => `declare record local:r${i + 1} extends local:r${i}();`).join('') + 'declare record local:r0(a); local:r3000(1)';
  assert.deepEqual(analyze(records).problems.map(d => d.message), []);
});

test('a module that imports its own namespace has its own constructor functions', () => {
  const main = analyze(`module namespace m = 'm'; import module namespace m = 'm' at 'sib.xqm';
    declare type m:t as xs:string; declare function m:t($a, $b) { 0 }; declare function m:go() { m:t('a'), m:other() };`);
  const sibling = analyze(`module namespace m = 'm'; declare function m:other() { 1 };`);
  assert.deepEqual(importedProblems(main, () => [{ analysis: sibling }]), []);
});

test('a private type wins over a private function that does not fit', () => {
  const main = analyze(`import module namespace m = 'm' at 'lib.xqm'; m:s('a')`);
  const module = analyze(`module namespace m = 'm'; declare %private type m:s as xs:string; declare %private function m:s($a, $b) { 1 };`);
  const use = main.occurrences.find(o => o.kind === 'function')!;
  assert.equal(importedOccurrence(use, main, () => [{ analysis: module }])?.occurrence.kind, 'type');
});
