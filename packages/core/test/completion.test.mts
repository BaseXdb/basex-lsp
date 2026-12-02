import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.ts';
import { maskedOf } from '../src/calls.ts';
import { completionsAt } from '../src/completion.ts';

/** The proposals at the `|` of a text, with the begin of the word they replace. */
function complete(marked: string) {
  const offset = marked.indexOf('|'), text = marked.replace('|', '');
  const analysis = analyze(text);
  const masked = maskedOf(analysis);
  const found = completionsAt(text, analysis, masked, offset);
  return found && { begin: found.begin, items: found.items, labels: found.items.map(i => i.label) };
}

test('variables in scope are proposed after $', () => {
  const found = complete('declare variable $global := 1;\nfor $x in (1, 2) let $y := 3 return $|');
  assert.deepEqual(found?.labels.sort(), ['$global', '$x', '$y']);
  assert.equal(found?.begin, 'declare variable $global := 1;\nfor $x in (1, 2) let $y := 3 return '.length);
  assert.deepEqual(complete('let $a := 1 return $a, $|')?.labels, []);   // out of scope: not yet bound
  assert.deepEqual(complete('declare function local:f($p) { $p }; $|')?.labels, []);   // parameters are in the body only
  assert.deepEqual(complete('declare function local:f($p) { $| };')?.labels, ['$p']);
});

test('built-in functions: unprefixed for fn, prefixed for the modules of BaseX', () => {
  const labels = complete('abs|')!.labels;
  assert.ok(labels.includes('abs') && !labels.includes('fn:abs'));
  const get = complete('get|')!.items.find(i => i.label === 'db:get')!;   // found by its local name
  assert.equal(get.kind, 'function');
  assert.match(get.signature!, /^db:get\(/);   // the signature, as in the hover
  assert.match(get.documentation!, /^https:\/\/docs\.basex\.org\/.*#db:get$/);   // the link to the documentation
  assert.equal(get.insert, 'db:get');
  assert.deepEqual(get.parameters, ['database']);   // the required parameters
  assert.deepEqual(complete('pi|')!.items.find(i => i.label === 'math:pi')!.parameters, []);
});

test('after a prefix, the functions of its namespace', () => {
  const found = complete('math:s|')!;
  assert.deepEqual(found.labels.sort(), ['math:sin', 'math:sinh', 'math:sqrt']);
  assert.equal(found.begin, 0);
  const declared = complete('declare namespace m = "http://www.w3.org/2005/xpath-functions/math"; m:sq|')!;
  assert.deepEqual(declared.labels, ['m:sqrt']);   // by namespace, with the prefix of the module
  assert.ok(complete('db:|')!.labels.includes('db:get'));   // BaseX binds its prefixes
  assert.equal(complete('unknown:|'), undefined);
});

test('functions of the module', () => {
  const found = complete('declare function local:f($a, $b := 1) { 1 };\nlocal:|')!;
  assert.deepEqual(found.labels, ['local:f']);
  assert.deepEqual(found.items[0].parameters, ['a']);   // only the required parameters
  assert.equal(found.items[0].signature, 'local:f($a, $b := 1)');
  assert.equal(found.items[0].documentation, undefined);   // no documentation page for a declared function
  assert.ok(complete('declare function local:g() { 1 };\ng|')!.labels.includes('local:g'));
});

test('a default function namespace changes what unprefixed names are', () => {
  const found = complete('declare default function namespace "http://www.w3.org/2005/xpath-functions/math"; sq|')!;
  assert.ok(found.labels.includes('sqrt') && !found.labels.includes('math:sqrt'));   // unprefixed now, instead of prefixed
  assert.ok(!complete('declare default function namespace "http://www.w3.org/2005/xpath-functions/math"; abs|')!.labels.includes('abs'));
  assert.ok(!complete('declare default function namespace ""; abs|')!.labels.includes('abs'));
});

test('keywords', () => {
  assert.ok(complete('ret|')!.labels.includes('return'));
  assert.equal(complete('ret|')!.items.find(i => i.label === 'return')!.kind, 'keyword');
});

test('keywords: only those that the parser accepts at the offset, if it can tell', () => {
  const keywords = (marked: string) => complete(marked)!.items.filter(i => i.kind === 'keyword').map(i => i.label);
  assert.deepEqual(keywords('if (1) |'), ['then']);
  assert.deepEqual(keywords('1 instance |'), ['of']);
  const quantified = keywords('some $x in 1 |');
  assert.ok(quantified.includes('satisfies') && quantified.includes('and') && !quantified.includes('then') && !quantified.includes('catch'));
  const clause = keywords('for $x in 1 |');
  assert.ok(clause.includes('return') && clause.includes('where') && clause.includes('and') && !clause.includes('then'), 'what follows an expression in a clause');
  assert.ok(keywords('1 + |').length > 150, 'where an expression starts, nearly every keyword is a name as well');
  // a word that is a keyword and a name is read as a name, so that the parser cannot tell what follows; and an error before the offset spoils it too
  assert.ok(keywords('declare |').includes('variable') && keywords('import |').includes('module'));
  assert.ok(keywords(') ) |').includes('return'));
  // only the declaration of the cursor, or the body of a main module, is parsed
  assert.deepEqual(keywords(['declare variable $v := 1;', 'declare function local:g() { 1 };', 'if (1) |'].join(String.fromCharCode(10))), ['then']);
  assert.deepEqual(keywords(['declare variable $v := 1;', '', '  1 instance |'].join(String.fromCharCode(10))), ['of']);
  assert.ok(keywords(`declare function local:f() { ${'1, '.repeat(30000)}if (1) | };`).length > 150, 'too long to be parsed: everything is proposed');
});

test('no functions and variables where the parser accepts no name or $', () => {
  const kinds = (marked: string) => [...new Set(complete(marked)?.items.map(i => i.kind))];
  assert.deepEqual(kinds('if (1) |'), ['keyword']);
  assert.deepEqual(kinds('1 instance |'), ['keyword']);
  assert.deepEqual(kinds('for $x in 1 |'), ['keyword']);   // after an expression: operators and clauses
  assert.equal(complete('declare variable $v := 1; if (1) $|'), undefined);   // no variable can start here
  assert.equal(complete('if (1) math:|'), undefined);   // nor a prefixed function
  assert.ok(kinds('1 + |').includes('function') && kinds('1 + |').includes('keyword'));
  assert.deepEqual(complete('let $x := 1 return $|')?.labels, ['$x']);   // where one can
  assert.ok(kinds('declare |').includes('function'), 'where the parser cannot tell, everything is proposed');
});

test('nothing is proposed where there is no code or no function', () => {
  assert.equal(complete('"ab|c"'), undefined);
  assert.equal(complete('(: ab| :)'), undefined);
  assert.equal(complete('<a>ab|c</a>'), undefined);
  assert.equal(complete('//ab|'), undefined);   // a name test
  assert.equal(complete('@ab|'), undefined);
  assert.equal(complete('<ab|'), undefined);
  assert.equal(complete('child::ab|')?.labels.length ?? 0, 0);
  assert.equal(complete('let $x :|'), undefined);
});

test('qualified names in parameters, functions and variables', () => {
  // a parameter with a prefixed name keeps it whole in the snippet
  const prefixed = complete('declare namespace p = "urn:p"; declare function local:f($p:name, $q := 1) { 1 };\nlocal:|')!;
  assert.deepEqual(prefixed.items[0].parameters, ['p:name']);
  const qualified = complete('declare function local:g($Q{urn:p}name) { 1 };\nlocal:|')!;
  assert.deepEqual(qualified.items[0].parameters, ['Q{urn:p}name']);
  // a function named by URI is offered under the prefix of its namespace
  const named = complete('declare namespace p = "urn:p"; declare function Q{urn:p}f($a) { 1 };\np:|')!;
  assert.deepEqual(named.labels, ['p:f']);
  assert.deepEqual(named.items[0].parameters, ['a']);
  // variables with prefixed names are proposed after the colon
  const variables = complete('declare variable $p:name := 1;\ndeclare variable $other := 2;\n$p:|')!;
  assert.deepEqual(variables.labels, ['$p:name']);
  assert.equal(variables.begin, 'declare variable $p:name := 1;\ndeclare variable $other := 2;\n'.length);
  assert.deepEqual(complete('declare variable $p:name := 1;\n$p:na|')!.labels, ['$p:name']);
});

test('a variable is not proposed within its own binding', () => {
  assert.deepEqual(complete('let $x := $|')?.labels, []);
  assert.deepEqual(complete('let $x := 1 return $x\nlet $x := $|')?.labels, []);   // not the earlier one either
  assert.deepEqual(complete('for $a in 1 let $x := $|')?.labels, ['$a']);   // an earlier clause is in scope
  assert.deepEqual(complete('for $a in $|')?.labels, []);
  assert.deepEqual(complete('some $s in (1, 2) satisfies $|')?.labels, ['$s']);
  assert.deepEqual(complete('let $x := 1 return $|')?.labels, ['$x']);
});

test('names of elements and attributes that the module writes are proposed in steps of paths, each in its place', () => {
  const doc = 'let $b := <book id="1" lang="en"><title>T</title><author name="x"/></book> return $b';
  assert.deepEqual(complete(`${doc}/ti|`)!.labels, ['title']);
  assert.deepEqual(complete(`${doc}/|`)!.labels, ['author', 'book', 'title']);   // elements only
  assert.deepEqual(complete(`${doc}//|`)!.labels, ['author', 'book', 'title']);
  assert.deepEqual(complete(`${doc}/@|`)!.labels, ['id', 'lang', 'name']);   // attributes only
  assert.deepEqual(complete(`${doc}/@na|`)!.labels, ['name']);
  assert.deepEqual(complete(`${doc}/@na|`)!.items.map(i => i.kind), ['property']);
  assert.deepEqual(complete(`${doc}/ti|`)!.items.map(i => i.kind), ['class']);
  assert.equal(complete(`${doc}/title|`), undefined);   // what is typed is all there is
  assert.equal(complete(`${doc}/zzz|`), undefined);   // nothing fits
  // the names of the steps of paths, of tests and of computed constructors are taken as well, by what they are
  const steps = '$x/aa/child::bb/@cc/attribute::dd, element ee { attribute ff { 1 } }, $y instance of element(gg), $y instance of attribute(hh), $x/*/text()';
  assert.deepEqual(complete(`${steps}, $z/|`)!.labels, ['aa', 'bb', 'ee', 'gg']);
  assert.deepEqual(complete(`${steps}, $z/@|`)!.labels, ['cc', 'dd', 'ff', 'hh']);
  assert.equal(complete(`${doc}/ti|`)!.begin, `${doc}/`.length);
});

test('names of nodes are not proposed in closing tags, after axes, in strings, or where no name may start', () => {
  const doc = 'let $b := <book id="1"><title>T</title></book> return $b';
  assert.equal(complete(`${doc}, <a>1</|`), undefined);   // a closing tag
  assert.equal(complete(`${doc}/child::ti|`), undefined);
  assert.equal(complete(`<a x="{ 1 }/ti|"/>`), undefined);   // in a string
  assert.equal(complete(`<a/|>`), undefined);   // no name may start in the end of a tag
});

test('names of attributes that only begin like a namespace declaration are names, and the names of union tests are taken one by one', () => {
  /** The labels at the end of a text (the cursor marker `|` of `complete` is also the operator of a union). */
  const atEnd = (text: string) => {
    const analysis = analyze(text);   // one line
    return completionsAt(text, analysis, maskedOf(analysis), text.length)?.items.map(i => i.label);
  };
  assert.deepEqual(atEnd('<a xmlnsfoo="v" xmlns:p="urn:p" xmlns="urn:d" p:x="1"/>/@'), ['p:x', 'xmlnsfoo']);   // no declaration is a name
  const unions = '$x/child::(aa | bb), $x/@(cc | dd), $y instance of element(ee | ff), $z/';
  assert.deepEqual(atEnd(unions + '@'), ['cc', 'dd']);
  assert.deepEqual(atEnd(unions), ['aa', 'bb', 'ee', 'ff']);
  assert.deepEqual(atEnd('$x/@(cc|dd), $x/@'), ['cc', 'dd']);   // without spaces
  // the first slice is for names without a URI in braces: they are not proposed
  assert.equal(atEnd('$x/Q{urn:t}part, element Q{urn:t}other { 1 }, $x/'), undefined);
});

test('a test inside of a union is no name, and the parentheses of the union are not those of the test', () => {
  const atEnd = (text: string) => {
    const analysis = analyze(text);
    return completionsAt(text, analysis, maskedOf(analysis), text.length)?.items.map(i => i.label);
  };
  assert.deepEqual(atEnd('$x/child::(element(foo) | bb), $y/'), ['bb', 'foo']);   // `foo` as the name that the element test names, and not `elementfoo`
  assert.deepEqual(atEnd('$x/child::(text() | comment() | node() | *), $y/'), undefined);   // no names at all
  assert.deepEqual(atEnd('$x/child::(aa | bb | cc), $y/'), ['aa', 'bb', 'cc']);
});

test('names of elements are proposed after the < of a constructor, and not after a < that compares', () => {
  const doc = 'let $b := <book id="1" lang="en"><title>T</title><author name="x"/></book> return';
  assert.deepEqual(complete(`${doc} <|`)!.labels, ['author', 'book', 'title']);
  assert.deepEqual(complete(`${doc} <ti|`)!.labels, ['title']);
  assert.deepEqual(complete(`${doc} <ti|`)!.items.map(i => i.kind), ['class']);
  assert.deepEqual(complete(`${doc} ($b, <|`)!.labels, ['author', 'book', 'title']);   // an argument
  assert.deepEqual(complete(`${doc} <a>text <|`)!.labels, ['author', 'book', 'title']);   // in the content of an element, where < is the start of another
  assert.deepEqual(complete(`${doc} <a>{ 1 }<|`)!.labels, ['author', 'book', 'title']);
  assert.equal(complete(`${doc} 1 <|`), undefined);   // a comparison
  assert.equal(complete(`${doc} $b <|`), undefined);
  assert.equal(complete(`${doc} $b <ti|`), undefined);
  assert.equal(complete(`${doc} <a>1</|`), undefined);   // a closing tag
});

test('names of attributes are proposed in a start tag, and nothing else is', () => {
  const doc = 'let $b := <book id="1" lang="en"><title>T</title><author name="x"/></book> return';
  assert.deepEqual(complete(`${doc} <book |`)!.labels, ['id', 'lang', 'name']);
  assert.deepEqual(complete(`${doc} <book i|`)!.labels, ['id']);
  assert.deepEqual(complete(`${doc} <book i|`)!.items.map(i => i.kind), ['property']);
  assert.deepEqual(complete(`${doc} <book id="1" la|`)!.labels, ['lang']);   // a second attribute
  assert.deepEqual(complete(`${doc} <book lang="en" |`)!.labels, ['id', 'lang', 'name']);
  assert.equal(complete(`${doc} <book id="x|"`), undefined);   // in a value
  assert.equal(complete(`${doc} <book id="{ abs|"`)?.items.some(i => i.kind === 'property') ?? false, false);   // in an expression of a value
  assert.deepEqual(complete(`${doc} <book>|`)?.labels ?? [], []);   // in the content: nothing is proposed
});

test('nothing is proposed inside a construct that is not closed, at its end or at the start of a later line', () => {
  assert.equal(complete('"unfinished|'), undefined);
  assert.equal(complete('(: open comment\nfor|'), undefined);
  assert.equal(complete('"a\n|b'), undefined);
  assert.equal(complete('(: a\n|b'), undefined);
  assert.notEqual(complete('"closed" ||'), undefined);   // behind a closed string, the text is code again
});

test('nothing is proposed at the end of an unfinished CDATA section, processing instruction, pragma or string', () => {
  for (const text of ['<a><![CDATA[ unfinished|', '<a><?pi unfinished|', "'a''|", "'a'' b|", '(# p unfinished|', '(: open|', '(:|'])
    assert.equal(complete(text), undefined, text);
  assert.notEqual(complete("'a''b' ||"), undefined);
});
