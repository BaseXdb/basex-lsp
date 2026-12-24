import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, tokenize } from '../src/analysis.ts';
import { matchingTagsAt } from '../src/tags.ts';

/** "type:text" for each token, with the text taken from the source. */
function show(text: string) {
  const lines = text.split(/\r\n|\r|\n/);
  return tokenize(text).map(t => `${t.type}:${lines[t.line].substr(t.start, t.length)}`);
}

test('names get their role from context', () => {
  assert.deepEqual(show('declare function local:f($a as xs:integer) { fn:count($a) + 1 }'), [
    'keyword:declare', 'keyword:function', 'function:local:f', 'variable:$a', 'keyword:as',
    'type:xs:integer', 'function:fn:count', 'variable:$a', 'operator:+', 'number:1',
  ]);
});

test('a function name is known before its call or body is complete', () => {
  assert.deepEqual(show('declare function local:f($a) { fn:count(').slice(2, 3), ['function:local:f']);
  assert.deepEqual(show('fn:count('), ['function:fn:count']);
});

test('keywords in the role of names are names', () => {
  assert.deepEqual(show('let $for := <return a="1"/> return $for'), [
    'keyword:let', 'variable:$for', 'operator::=', 'macro:<', 'class:return', 'property:a', 'operator:=',
    'string:"1"', 'macro:/>', 'keyword:return', 'variable:$for',
  ]);
});

test('function assertions retain annotation roles, including annotations with empty arguments', () => {
  for (const annotation of ['%a:marker', '%a:marker()', '%a:marker("value")']) {
    for (const expression of [
      `declare ${annotation} function local:f() { 1 }; local:f()`,
      `1 instance of ${annotation} function(*)`,
      `1 instance of ${annotation} function(xs:integer) as xs:integer`,
    ]) {
      const text = `declare namespace a = "urn:a"; ${expression}`;
      const analysis = analyze(text);
      assert.deepEqual(analysis.errors, [], text);
      assert.deepEqual(analysis.problems, [], text);
      assert.deepEqual(analysis.warnings, [], text);
      assert.deepEqual(show(text).filter(t => t.startsWith('decorator:')), ['decorator:%a:marker'], text);
      assert.deepEqual(show(text).filter(t => t.startsWith('type:')),
        expression.includes('xs:integer') ? ['type:xs:integer', 'type:xs:integer'] : [], text);
    }
  }
  const unbound = analyze('1 instance of %unknown:marker() function(*)');
  assert.deepEqual(unbound.errors, []);
  assert.deepEqual(unbound.problems.map(p => p.code), ['XPST0081']);
});

test('comments are nested, and split at line ends', () => {
  assert.deepEqual(tokenize('(1, (: a (: b :)\r\n c :) 2)'), [
    { line: 0, start: 1, length: 1, type: 'number' },
    { line: 0, start: 4, length: 12, type: 'comment' },
    { line: 1, start: 0, length: 5, type: 'comment' },
    { line: 1, start: 6, length: 1, type: 'number' },
  ]);
});

test('a syntax error restarts at the error, or behind the offending token', () => {
  assert.deepEqual(show('let $x := (1, 2 return $x ; for $y in 3 return $y').slice(-6),
    ['keyword:for', 'variable:$y', 'keyword:in', 'number:3', 'keyword:return', 'variable:$y']);
});

test('splits at line ends (LF, CRLF, CR)', () => {
  for (const eol of ['\n', '\r\n', '\r'])
    assert.deepEqual(tokenize(`(1,${eol}2)`).map(t => [t.line, t.start]), [[0, 1], [1, 0]]);
});

test('errors: message and range', () => {
  const errors = (text: string) => analyze(text).errors;
  assert.deepEqual(errors('for $x in (1,2 return $x'), [{ begin: 15, end: 21, message: "Expecting ')', found 'return'." }]);
  assert.deepEqual(errors('1 2'), [{ begin: 2, end: 3, message: "Unexpected '2'." }]);
  assert.deepEqual(errors('(: open'), [{ begin: 0, end: 7, message: 'Unclosed XQuery comment (: ...' }]);
  // at the end of the text, the error points at the last character
  assert.deepEqual(errors('let $x := '), [{ begin: 8, end: 9, message: "Expecting expression after ':='." }]);
});

test('errors: no errors for valid, empty or comment-only text', () => {
  for (const text of ['1 + 1', '', ' \n ', '(: just a comment :)']) assert.deepEqual(analyze(text).errors, []);
});

test('errors: follow-on errors are suppressed until some lines were parsed after a restart', () => {
  assert.equal(analyze('1 2\n3 4\n5 6\n7 8').errors.length, 1);
  const text = '(1,\n2,\n3,\n4,\n5,\n6 7\n8,\n9,\n10, 11 12';
  for (const eol of ['\n', '\r\n', '\r']) assert.equal(analyze(text.replaceAll('\n', eol)).errors.length, 2);
});

test('errors: characters the parser rejects, and ends after a surrogate pair', () => {
  assert.deepEqual(analyze(' 1').errors, [{ begin: 0, end: 1, message: "Syntax error, found 'NO-BREAK SPACE'." }]);
  assert.deepEqual(analyze('1 + 2').errors[0], { begin: 3, end: 4, message: "Syntax error, found 'NO-BREAK SPACE'." });
  assert.deepEqual(analyze('<a>\u{1F600}').errors[0], { begin: 3, end: 5, message: 'Incomplete expression.' });
});

test('declarations of the prolog, with the range of their names', () => {
  const text = 'module namespace p = "http://p";\ndeclare %public variable $v as xs:integer := 1;\n'
    + 'declare function local:f($a) { 1 };\nimport module "http://r";\ndeclare option db:chop "no";';
  assert.deepEqual(analyze(text).declarations.map(d => [d.kind, d.name, d.detail, text.slice(d.nameBegin, d.nameEnd)]), [
    ['module', 'p', 'http://p', 'p'],
    ['variable', '$v', undefined, '$v'],
    ['function', 'local:f', '($a)', 'local:f'],
    ['module', 'http://r', undefined, '"http://r"'],
    ['option', 'db:chop', undefined, 'db:chop'],
  ]);
});

test('declarations: only complete ones, and none for nested expressions', () => {
  assert.deepEqual(analyze('declare function local:f($a) { let $x := 1 return $x };\ndeclare function local:g(').declarations
    .map(d => d.name), ['local:f']);
});

test('URIQualifiedName function names are declared and coloured', () => {
  const text = 'declare function Q{}map() { Q{http://x}f() };';
  const result = analyze(text);
  assert.deepEqual(result.declarations.map(d => [d.kind, d.name]), [['function', 'Q{}map']]);
  assert.deepEqual(show(text).filter(t => t.startsWith('function:')), ['function:Q{}map', 'function:Q{http://x}f']);
});

test('folding ranges: closing delimiters stay visible, comments fold inclusively, one range per start line', () => {
  const text = [
    'declare function local:f($a) {',   // 0
    '  let $m := map {',                // 1
    '    "a": 1',                       // 2
    '  }',                              // 3
    '  return (: multi',                // 4
    '     line :) foo(function() {',    // 5
    '      $a',                         // 6
    '    }, <a>',                       // 7
    '      <b/>',                       // 8
    '    </a>)',                        // 9
    '};',                               // 10
  ].join('\n');
  assert.deepEqual(analyze(text).folds, [
    { startLine: 0, endLine: 9 },
    { startLine: 1, endLine: 2 },
    { startLine: 4, endLine: 5, kind: 'comment' },
    { startLine: 5, endLine: 6 },   // the function body wins over the enclosing argument list
    { startLine: 7, endLine: 8 },
  ]);
});

test('folding ranges: parameter lists (with their parentheses), pragmas and processing instructions', () => {
  const folds = (text: string) => analyze(text).folds;
  assert.deepEqual(folds('declare function local:f(\n  $a,\n  $b\n) { 1 };'), [{ startLine: 0, endLine: 2 }]);   // the closing parenthesis stays visible
  assert.deepEqual(folds('declare function local:f(\n  $a := 1,\n  $b := 2\n) { 1 };'), [{ startLine: 0, endLine: 2 }]);   // with defaults
  assert.deepEqual(folds('let $f := function(\n  $a,\n  $b\n) { 1 } return $f'), [{ startLine: 0, endLine: 2 }]);   // an inline function
  assert.deepEqual(folds('declare function local:f($a,\n  $b) {\n  1\n};'), [{ startLine: 0, endLine: 1 }, { startLine: 1, endLine: 2 }]);   // and the body
  // comments between a parenthesis and the list, nested ones too, do not move the start of the fold
  assert.deepEqual(folds('declare function local:f(\n(: note :)\n  $a,\n  $b\n) { 1 };'), [{ startLine: 0, endLine: 3 }]);
  assert.deepEqual(folds('declare function local:f( (: a (: nested :) b :)\n  $a,\n  $b (: tail :)\n) { 1 };'), [{ startLine: 0, endLine: 2 }]);
  assert.deepEqual(folds('$m =?> f(\n  1,\n  2\n)'), [{ startLine: 0, endLine: 2 }]);   // the arguments of a method call
  assert.deepEqual(folds('(# db:chop true\n   false #) 1'), [{ startLine: 0, endLine: 1 }]);
  assert.deepEqual(folds('<?target\n  data\n?>'), [{ startLine: 0, endLine: 1 }]);
  assert.deepEqual(folds('declare function local:f($a, $b) { 1 };'), []);   // one line: nothing to fold
});

test('function declarations carry their signature as detail', () => {
  const text = 'declare function local:f($a as xs:integer,\n    $b := fn() { 1 }) as xs:string { let $g := function($x) { $x } return "x" };\n'
    + 'declare %private function local:g($a := function() { 2 }) as item()* external;\n'
    + 'declare function local:h() { 1 };';
  assert.deepEqual(analyze(text).declarations.map(d => [d.name, d.detail]), [
    ['local:f', '($a as xs:integer, $b := fn() { 1 }) as xs:string'],
    ['local:g', '($a := function() { 2 }) as item()*'],
    ['local:h', '()'],
  ]);
});

test('function signature details omit comments without stripping comment-like text in literals', () => {
  const text = 'declare function local:f(: name :)($a as xs:string (: outer (: inner :) end :), '
    + '$b := "(: literal :)") (: result :) as xs:string (: body :) { $a };\n'
    + 'declare function local:g() (: before external :) external;';
  assert.deepEqual(analyze(text).declarations.map(d => [d.name, d.detail]), [
    ['local:f', '($a as xs:string, $b := "(: literal :)") as xs:string'],
    ['local:g', '()'],
  ]);
});

/** For each use of the given kind, the text of its declaration (or null), with the position of that declaration. */
function resolved(text: string, kind: 'variable' | 'function' | 'type') {
  const { occurrences } = analyze(text);
  return occurrences.filter(o => o.kind === kind && !o.declaration).map(o =>
    [text.slice(o.begin, o.end), o.target < 0 ? null : occurrences[o.target].begin] as const);
}

test('variables: scopes, shadowing, and bindings that are not visible in their own expression', () => {
  const text = 'declare variable $g := 1;\nlet $x := 1 let $x := $x + 1\nfor $i at $p in (1, 2) where $i > $x\n'
    + 'return ($x, $p, $g, $none, some $s in (1) satisfies $s > $i)';
  const at = (s: string, n = 0) => { let i = -1; for (let k = 0; k <= n; k++) i = text.indexOf(s, i + 1); return i; };
  assert.deepEqual(resolved(text, 'variable'), [
    ['$x', at('$x')],           // in `$x + 1`: the first $x
    ['$i', at('$i')],           // in `where $i`
    ['$x', at('$x', 1)],        // in `where ... > $x`: the second $x
    ['$x', at('$x', 1)],
    ['$p', at('$p')],
    ['$g', at('$g')],
    ['$none', null],
    ['$s', at('$s')],
    ['$i', at('$i')],
  ]);
});

test('variables: parameters are local to their function, and a typeswitch default variable too', () => {
  const text = 'declare function local:f($a) { $a };\ndeclare function local:g($a) { $a };\n$a,\n'
    + 'typeswitch (1) case $c as xs:integer return $c default $d return $d';
  const { occurrences } = analyze(text);
  const targets = occurrences.filter(o => o.kind === 'variable' && !o.declaration).map(o => o.target < 0 ? null : occurrences[o.target].begin);
  assert.deepEqual(targets, [text.indexOf('$a'), text.indexOf('$a', text.indexOf('local:g')), null,
    text.indexOf('$c'), text.indexOf('$d')]);
});

test('functions are resolved by name and arity, honouring defaults; types by name', () => {
  const text = 'declare function local:f($a, $b := 2) { 1 };\ndeclare function local:f($a, $b, $c) { 2 };\n'
    + 'declare type my:t as xs:integer;\nlocal:f(1), local:f(1, 2), local:f(1, 2, 3), local:f#3, local:g(), 1 instance of my:t';
  const second = text.indexOf('local:f', 5 + text.indexOf('local:f'));
  assert.deepEqual(resolved(text, 'function'), [
    ['local:f', 17], ['local:f', 17], ['local:f', second], ['local:f', second], ['local:g', null],
  ]);
  assert.deepEqual(resolved(text, 'type'), [['xs:integer', null], ['my:t', text.indexOf('my:t')]]);
});

test('functions: the target of an arrow gets the left-hand side as its first argument', () => {
  const text = 'declare function local:f($a) { 1 };\ndeclare function local:f($a, $b) { 2 };\n'
    + 'declare function local:d($a, $b := 0) { 3 };\n1 => local:f(2), 1 =!> local:f(), local:f(1), 1 => local:d(), local:d(1, 2)';
  const first = text.indexOf('local:f'), second = text.indexOf('local:f', first + 1), d = text.indexOf('local:d');
  assert.deepEqual(resolved(text, 'function'), [
    ['local:f', second],   // 1 => local:f(2): two arguments
    ['local:f', first],    // 1 =!> local:f(): one argument
    ['local:f', first],    // local:f(1): not an arrow target
    ['local:d', d],        // 1 => local:d(): one argument, the second parameter has a default
    ['local:d', d],
  ]);
});

test('variables: a copy variable is visible behind its own source expression', () => {
  const text = 'declare variable $x := <a/>;\ncopy $x := $x modify delete node $x/b return $x';
  const global = text.indexOf('$x'), copy = text.indexOf('copy $x') + 5;
  assert.deepEqual(resolved(text, 'variable'), [['$x', global], ['$x', copy], ['$x', copy]]);
  const two = 'copy $a := 1, $b := $a modify () return $b';
  assert.deepEqual(resolved(two, 'variable'), [['$a', two.indexOf('$a')], ['$b', two.indexOf('$b')]]);
});

test('names are resolved by namespace URI, so equivalent prefixes find the same declaration', () => {
  const text = 'declare namespace a = "urn:x";\ndeclare namespace b = "urn:x";\ndeclare variable $a:v := 1;\n'
    + 'declare function a:f() { 1 };\ndeclare type a:t as xs:integer;\n'
    + 'b:f(), $b:v, Q{urn:x}f(), $Q{urn:x}v, 1 instance of b:t, $c:v';
  const f = text.indexOf('a:f'), v = text.indexOf('$a:v'), t = text.indexOf('a:t');
  assert.deepEqual(resolved(text, 'function'), [['b:f', f], ['Q{urn:x}f', f]]);
  assert.deepEqual(resolved(text, 'variable'), [['$b:v', v], ['$Q{urn:x}v', v], ['$c:v', null]]);
  assert.deepEqual(resolved(text, 'type'), [['xs:integer', null], ['b:t', t]]);
});

test('unprefixed names are expanded with the default function and element namespaces', () => {
  const text = 'declare default function namespace "urn:x";\ndeclare default element namespace "urn:t";\n'
    + 'declare function f() { 1 };\ndeclare type t as xs:integer;\nQ{urn:x}f(), f(), 1 instance of Q{urn:t}t, 1 instance of t, Q{urn:y}f()';
  const f = text.indexOf('f()'), t = text.indexOf('declare type t') + 13;
  assert.deepEqual(resolved(text, 'function'), [['Q{urn:x}f', f], ['f', f], ['Q{urn:y}f', null]]);
  assert.deepEqual(resolved(text, 'type'), [['xs:integer', null], ['Q{urn:t}t', t], ['t', t]]);
  // without a default function namespace, unprefixed names are in no namespace (a call falls back to fn, which cannot be declared)
  const plain = 'declare function f() { 1 };\nf(), fn:f(), local:f()';
  assert.deepEqual(resolved(plain, 'function'), [['f', plain.indexOf('f()')], ['fn:f', null], ['local:f', null]]);
});

test('module imports record their location hints, and the base URI is recorded', () => {
  const text = 'declare base-uri "sub/";\nimport module namespace a = "urn:a" at "a.xqm", \'b\'\'x\'\'.xqm\';\n'
    + 'import module "urn:c";\nimport module namespace d = "urn:d" at "d.xqm";\n1';
  const { imports, baseUri } = analyze(text);
  const hints = imports.flatMap(i => i.hints);
  assert.equal(baseUri, 'sub/');
  assert.deepEqual(hints.map(h => [h.text, text.slice(h.begin, h.end)]), [['a.xqm', 'a.xqm'], ["b'x'.xqm", "b''x''.xqm"], ['d.xqm', 'd.xqm']]);
  assert.deepEqual(analyze('import module namespace a = "urn:a";\n1').imports.flatMap(i => i.hints), []);
});

test('hint values have their character references decoded, but keep the source range; hints know their namespace', () => {
  const text = 'import module namespace a = "urn:a&amp;b" at "x&amp;y.xqm", "c&#x26;d&#38;e&lt;&quot;.xqm", "a&#x20;b&apos;.xqm";\n1';
  const hints = analyze(text).imports.flatMap(i => i.hints);
  assert.deepEqual(hints.map(h => h.text), ['x&y.xqm', 'c&d&e<".xqm', "a b'.xqm"]);
  assert.deepEqual(hints.map(h => text.slice(h.begin, h.end)), ['x&amp;y.xqm', 'c&#x26;d&#38;e&lt;&quot;.xqm', 'a&#x20;b&apos;.xqm']);
  assert.deepEqual(hints.map(h => h.namespace), ['urn:a&b', 'urn:a&b', 'urn:a&b']);
});

test('what the grammar leaves ambiguous is resolved, and no error', () => {
  assert.equal(analyze('element div { 1 }').errors.length, 0);
  assert.deepEqual(show('element div { 1 }'), ['keyword:element', 'class:div', 'number:1']);   // the name, not the operator
  assert.equal(analyze('(element div { 1 }, 2 3)').errors.length, 1);
});

test('the delimiters of tags, CDATA sections and processing instructions are macros, and an operator that is spelled so is not', () => {
  assert.deepEqual(show('<a b="1">x</a>'), ['macro:<', 'class:a', 'property:b', 'operator:=', 'string:"1"', 'macro:>', 'macro:</', 'class:a', 'macro:>']);
  assert.deepEqual(show('1 < 2'), ['number:1', 'operator:<', 'number:2']);
  assert.deepEqual(show('<a><![CDATA[x]]><?p q?></a>').filter(t => t.startsWith('macro')), ['macro:<', 'macro:><![CDATA[', 'macro:]]><?', 'macro:?></', 'macro:>']);   // neighbours of a type are one token here
});

test('the names in the start tag and the end tag of an element belong together', () => {
  const text = '<a><b:c x="1"/><d>t</d></a>';
  assert.deepEqual(analyze(text).tags.map(t => [text.slice(...t.open), t.close && text.slice(...t.close)]), [['b:c', undefined], ['d', 'd'], ['a', 'a']]);
  assert.deepEqual(matchingTagsAt(analyze(text), text.lastIndexOf('a') + 1).map(([b, e]) => [b, e]), [[1, 2], [text.lastIndexOf('a'), text.lastIndexOf('a') + 1]]);   // behind the name in the end tag
  assert.deepEqual(matchingTagsAt(analyze(text), text.indexOf('b:c') + 1), []);   // an empty element has no other tag
  assert.deepEqual(matchingTagsAt(analyze(text), text.indexOf('t<')), []);   // in the content
});

test('variables: a use belongs to the visible declaration that started last, wherever the global one is written', () => {
  /** For each use of a variable: the text up to its declaration, as a position. */
  const targets = (text: string) => {
    const { occurrences } = analyze(text);
    return occurrences.filter(o => o.kind === 'variable' && !o.declaration).map(o => o.target < 0 ? null : occurrences[o.target].begin);
  };
  const forward = 'declare function local:f() { $x };\ndeclare variable $x := 1;\nlocal:f()';
  assert.deepEqual(targets(forward), [forward.indexOf('$x := 1')]);   // a global is visible before it is declared
  const shadow = 'declare variable $x := 1;\ndeclare function local:f($x) { $x };\nlet $x := 2 return ($x, let $x := 3 return $x), $x';
  assert.deepEqual(targets(shadow), [shadow.indexOf('$x)'), shadow.indexOf('$x := 2'), shadow.indexOf('$x := 3'), shadow.indexOf('$x := 1')]);
  // many functions with a parameter of the same name: each use finds its own
  const many = Array.from({ length: 50 }, (_, i) => `declare function local:f${i}($a) { $a };`).join('\n') + '\n$a';
  const found = targets(many);
  assert.deepEqual(found.slice(0, 50), Array.from({ length: 50 }, (_, i) => many.indexOf(`$a`, many.indexOf(`local:f${i}(`))));
  assert.equal(found[50], null);   // behind them all: no scope
});

test('tokenize is the tokens of analyze, from the parse alone', () => {
  for (const text of [
    'let $x := 1 return $x', '(: a\nmulti-line comment :) 1', '"a\nb", <a b="{ $x }">text &amp; { 1 }</a>', 'declare namespace p = "urn:p";\np:f(), Q{urn:x}g(1)', 'for $x in (1, 2 return', '', '  \n ',
  ]) assert.deepEqual(tokenize(text), analyze(text).tokens, JSON.stringify(text));
});

test('many faulty strings behind a long valid section are analyzed in linear time', () => {
  const text = [...Array(2500).fill('"valid", 1 + 2,'), ...Array(500).fill('"a & b",'), '1'].join('\n');
  const start = performance.now();
  assert.equal(analyze(text).errors.length, 1);
  // takes well below 0.1 s; more than 5 s if the text before each of the strings is parsed again
  assert.ok(performance.now() - start < 2000);
});

test('computed element and attribute names are coloured like the direct ones', () => {
  const roles = (text: string) => show(text).filter(t => /^(class|property):/.test(t));
  assert.deepEqual(roles("element a:b {1}, attribute a:b {2}"), ['class:a:b', 'property:a:b']);
  assert.deepEqual(roles("<a:b c:d='1'/>"), ['class:a:b', 'property:c:d']);
});

test('a construct that is not closed is coloured to the end of the text, and its content is not code', () => {
  const all = (text: string) => show(text).join(' ');
  // a comment, nested ones too, and its opener without a space
  assert.equal(all('(: open comment for $x in 1'), 'comment:(: open comment for $x in 1');
  assert.equal(all('1 (: a (: b :) c for $x'), 'number:1 comment:(: a (: b :) c for $x');
  assert.equal(all('(:)1'), 'comment:(:)1');
  // a string, whose doubled quotes belong to it
  assert.equal(all('"unterminated string return 1'), 'string:"unterminated string return 1');
  assert.equal(all("'a''b return 1"), "string:'a''b return 1");
  assert.equal(all('"unfinished (: text $x'), 'string:"unfinished (: text $x');
  // the quote that ends an attribute value is no string, when its enclosed expression is not closed
  assert.equal(all('<e a="{"/>'), 'operator:< operator:= string:" operator:/>');   // the closing quote is not in a string that runs to the end
  // the content of a CDATA section, of a processing instruction and of a pragma
  assert.ok(all('<a><![CDATA[ for $x in 1 return').endsWith('string: for $x in 1 return'));
  assert.ok(all('<a><?pi open for $x in 1').endsWith('string:open for $x in 1'));
  assert.ok(all('(# open pragma for $x in 1').endsWith('string:pragma for $x in 1'));
  // over lines
  assert.deepEqual(show('1 (: open\nfor $x\nreturn'), ['number:1', 'comment:(: open', 'comment:for $x', 'comment:return']);
  // CRLF and UTF-16: the line ends are not part of the tokens, and the offsets count code units
  assert.deepEqual(show('1 (: open\r\nfor \u{1F600}'), ['number:1', 'comment:(: open', 'comment:for \u{1F600}']);
  assert.deepEqual(tokenize('"\u{1F600} open').map(t => [t.start, t.length]), [[0, 8]]);
  // they are still reported
  assert.equal(analyze('(: open for').errors.length, 1);
  assert.equal(analyze('<a><![CDATA[ x').errors.length, 1);
  // a closed string or comment is no such case
  assert.equal(all('"a" (: b :) 1'), 'string:"a" comment:(: b :) number:1');
});
