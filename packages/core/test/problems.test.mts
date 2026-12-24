import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.ts';
import { RECORD_TYPES } from '../src/builtins.ts';
import { mayBeJavaClass } from '../src/java.ts';
import { arityText } from '../src/problems.ts';

/** The problems of a text, as `code message` and the text they mark. */
function problems(text: string) {
  return analyze(text).problems.map(p => `${p.code} ${p.message} [${text.slice(p.begin, p.end)}]`);
}

test('XPST0008: a variable that is not declared where it is used', () => {
  assert.deepEqual(problems('$x'), ['XPST0008 Undeclared variable: $x. [$x]']);
  assert.deepEqual(problems('(let $x := 1 return $x), $x'), ['XPST0008 Undeclared variable: $x. [$x]']);   // out of scope
  assert.deepEqual(problems('let $x := $x return 1'), ['XPST0008 Undeclared variable: $x. [$x]']);   // not in its own binding
  assert.deepEqual(problems('declare function local:f() { $p }; 1'), ['XPST0008 Undeclared variable: $p. [$p]']);
});

test('XPST0008: variables of every kind of declaration are known', () => {
  for (const text of [
    'let $x := 1 return $x', 'for $x at $p in (1, 2) return $x + $p', 'declare variable $g := 1; $g', 'declare variable $e external; $e',
    'declare function local:f($a, $b := $a) { $a + $b }; 1', 'declare variable $v := 1; declare function local:f() { $v }; 1',
    'some $x in (1, 2) satisfies $x', 'every $x in (1, 2) satisfies $x',
    'for $x in (1, 2) group by $k := $x return $k', 'for $x in (1, 2) count $c return $c',
    'for tumbling window $w in (1, 2, 3) start $s when true() end $e when true() return ($w, $s, $e)',
    'typeswitch (1) case $i as xs:integer return $i default $d return $d', 'copy $c := <a/> modify delete node $c/b return $c',
    'try { 1 } catch * { $err:code, $err:description }', 'for $a in 1 let $b := $a return $b', 'function($x) { $x }',
    'let $x := 1, $y := $x return $y', 'for member $m in [1, 2] return $m', 'let $f := function($n) { $n } return $f(1)',
  ]) assert.deepEqual(problems(text), [], text);
});

test('XPST0008: a variable of an imported module is not known here', () => {
  assert.deepEqual(problems('import module namespace m = "urn:m" at "m.xqm"; $m:x'), []);   // the language server looks it up
  assert.deepEqual(problems('import module namespace m = "urn:m" at "m.xqm"; $x'), ['XPST0008 Undeclared variable: $x. [$x]']);
});

test('XPST0017: a function that is not there, and one with another number of arguments', () => {
  assert.deepEqual(problems('foo()'), ['XPST0017 Unknown function: foo. [foo]']);
  assert.deepEqual(problems('fn:foo(1)'), ['XPST0017 Unknown function: fn:foo. [fn:foo]']);
  assert.deepEqual(problems('db:nope(1)'), ['XPST0017 Unknown function: db:nope. [db:nope]']);
  assert.deepEqual(problems('declare namespace p = "urn:x-y:p"; p:f()'), ['XPST0017 Unknown function: p:f. [p:f]']);
  assert.deepEqual(problems('Q{urn:x-y:x}f()'), ['XPST0017 Unknown function: Q{urn:x-y:x}f. [Q{urn:x-y:x}f]']);
  assert.deepEqual(problems('local:f()'), ['XPST0017 Unknown function: local:f. [local:f]']);
  assert.deepEqual(problems('abs()'), ['XPST0017 abs: 0 arguments supplied, 1 expected. [abs]']);
  assert.deepEqual(problems('deep-equal(1)'), ['XPST0017 deep-equal: 1 argument supplied, 2 or 3 expected. [deep-equal]']);
  assert.deepEqual(problems('declare function local:f($a) { $a }; local:f(1, 2)'), ['XPST0017 local:f: 2 arguments supplied, 1 expected. [local:f]']);
  assert.deepEqual(problems('abs#2'), ['XPST0017 abs: Arity 2 supplied, 1 expected. [abs]']);   // a reference has an arity, not arguments
  assert.deepEqual(problems('declare function local:f($a, $b := 1) { 1 }; local:f()'), ['XPST0017 local:f: 0 arguments supplied, 1 or 2 expected. [local:f]']);
  assert.deepEqual(problems('declare default function namespace "urn:x-y:d"; abs(1)'), ['XPST0017 Unknown function: abs. [abs]']);   // no fallback to fn
});

test('XPST0017: functions that exist are accepted, as are those that cannot be judged here', () => {
  for (const text of [
    'abs(1)', 'fn:abs(1)', 'xs:integer("1")', 'math:pi()', 'db:get("x")', 'concat(1, 2, 3)', 'string()', 'string(1)', 'abs#1', 'map:merge(())',
    'declare function local:f($a) { 1 }; local:f(1)', 'declare function local:f($a, $b := 1) { 1 }; local:f(1), local:f(1, 2)',
    'declare function abs($a, $b) { 1 }; abs(1, 2), abs(1)',   // a function in no namespace, and the built-in one
    'declare function local:f($a) { $a }; 1 => local:f()', '1 => abs()',
    'declare function local:f($a, $b) { 1 }; local:f(b := 1, a := 2)', 'declare function local:f($a, $b) { 1 }; local:f(?, 1)',
    'import module namespace m = "urn:m" at "m.xqm"; m:f(1)', 'declare namespace j = "java:java.lang.Math"; j:abs(1)',
    'declare namespace m = "java.lang.Math"; m:abs(1)', 'Q{java:java.lang.Math}abs(1)', 'declare namespace p = "de/bottlecaps/Parser"; p:parse(1)',
    'declare default function namespace "urn:d"; declare function f() { 1 }; f()', 'declare record local:t(a as xs:string); local:t(a := "x")',
    'import schema namespace s = "urn:s"; s:thing("x")', 'crypto:hmac("a", "b", "sha1")',
  ]) assert.deepEqual(problems(text), [], text);
});

test('XPST0017: a namespace that looks like the name of a Java class is still the one of the module itself', () => {
  const own = 'module namespace ui = "de/bottlecaps/x.xq"; declare function ui:f() { 1 }; declare function ui:g() { ui:f(), ui:nope(), ui:f(1) };';
  assert.deepEqual(problems(own), ['XPST0017 Unknown function: ui:nope. [ui:nope]', 'XPST0017 ui:f: 1 argument supplied, 0 expected. [ui:f]']);
  assert.deepEqual(problems('module namespace ui = "de/x"; declare type ui:t as xs:integer; declare function ui:g($a as ui:nope) { 1 };'), ['XPST0051 Unknown type: ui:nope. [ui:nope]']);
  // another namespace of this kind may be a Java class, and so may the one of an import, which the language server judges
  assert.deepEqual(problems('module namespace ui = "de/x"; declare namespace xf = "de/y"; declare function ui:g() { xf:anything() };'), []);
  assert.deepEqual(problems('import module namespace m = "de/m" at "m.xqm"; m:anything()'), []);
  assert.deepEqual(problems('declare namespace xf = "de/y"; xf:anything()'), []);   // a main module has no namespace of its own
});

test('a namespace is possibly Java if BaseX could make a class name of it', () => {
  for (const uri of ['java:java.util.Random', 'java.util.Random', 'de/bottlecaps/Parser', 'de/bottlecaps/parser', 'de.bottlecaps.parser-ext', 'Foo', 'a/b/', 'x/my-class'])
    assert.equal(mayBeJavaClass(uri), true, uri);   // the hyphen of the class itself only capitalizes
  // a scheme is no obstacle: the host is reversed to a package (java.lang.String), and an opaque URI is made a path
  for (const uri of ['http://lang.java/String', 'http://basex.org/modules/x', 'http://example.com/ns', 'urn:x', 'urn:x:y'])
    assert.equal(mayBeJavaClass(uri), true, uri);
  for (const uri of ['de/bottlecaps/railroad/xq/user-interface.xq', 'de/my-pkg/Foo', '1a/Foo', 'de/Foo/1x', 'de/bä/Foo', '', 'urn:x-y:p', 'http://example.com/a-b/c', 'http://host:8080/x', 'http://www.w3.org/2005/xpath-functions/math'])
    assert.equal(mayBeJavaClass(uri), false, uri);   // a hyphen in a package, a digit to start with, a character that becomes a hyphen
  assert.deepEqual(problems('declare namespace x = "de/bottlecaps/railroad/xq/user-interface.xq"; x:nope()'), ['XPST0017 Unknown function: x:nope. [x:nope]']);
  assert.deepEqual(problems('declare namespace x = "de/bottlecaps/railroad/core/ExtensionFunctions"; x:nope()'), []);   // may well be a class
  assert.deepEqual(problems('declare namespace j = "http://lang.java/String"; j:value-of(42)'), []);   // java.lang.String
  // but where the module declares functions in the namespace, a class is not what is meant; and the namespaces of BaseX are its own
  assert.deepEqual(problems('declare namespace j = "http://lang.java/String"; declare function j:f() { 1 }; j:nope()'), ['XPST0017 Unknown function: j:nope. [j:nope]']);
  assert.deepEqual(problems('db:nope()'), ['XPST0017 Unknown function: db:nope. [db:nope]']);
});

test('XPST0081: a prefix that is not bound', () => {
  assert.deepEqual(problems('$x/p:a'), ['XPST0008 Undeclared variable: $x. [$x]', 'XPST0081 Namespace prefix not declared: p. [p]']);
  assert.deepEqual(problems('let $x := 1 return $x/p:a'), ['XPST0081 Namespace prefix not declared: p. [p]']);
  assert.deepEqual(problems('<p:a/>'), ['XPST0081 Namespace prefix not declared: p. [p]']);
  assert.deepEqual(problems('1 instance of element(p:a)'), ['XPST0081 Namespace prefix not declared: p. [p]']);
  assert.deepEqual(problems('p:f(1)'), ['XPST0081 Namespace prefix not declared: p. [p]']);   // and no `Unknown function` as well
  assert.deepEqual(problems('declare variable $p:v := 1; $p:v'), ['XPST0081 Namespace prefix not declared: p. [p]', 'XPST0081 Namespace prefix not declared: p. [p]']);
  assert.deepEqual(problems('(1)/p:*'), ['XPST0081 Namespace prefix not declared: p. [p]']);
  assert.deepEqual(problems('declare function q:f() { 1 }; 1'), ['XPST0081 Namespace prefix not declared: q. [q]']);
});

test('XPST0081: prefixes that are bound are accepted', () => {
  for (const text of [
    'declare namespace p = "urn:p"; (1)/p:a', 'import module namespace p = "urn:p" at "p.xqm"; (1)/p:a', 'module namespace p = "urn:p"; declare function p:f() { 1 };',
    '<a xmlns:p="urn:p"><p:b/></a>', '<a xmlns:p="urn:p" p:x="1"/>', '<a xmlns:p="urn:p"><b><p:c/></b></a>', '(1)/xs:a', '(1)/xml:a', '(1)/*:a',
    '<a xmlns="urn:x"><b/></a>', 'declare option db:chop "false"; 1', 'declare %rest:path("/x") function local:f() { 1 }; 1', 'declare %input:json function local:f() { 1 }; 1',
    '(1)/Q{urn:p}a', 'import schema namespace s = "urn:s"; 1 instance of element(s:a)', 'try { 1 } catch err:XPTY0004 { 2 }',
  ]) assert.deepEqual(problems(text), [], text);
  assert.deepEqual(problems('<a><b xmlns:p="urn:p"/><p:c/></a>'), ['XPST0081 Namespace prefix not declared: p. [p]']);   // the declaration of a child is not the parent's
  assert.deepEqual(problems('<a xmlns:p="urn:x-y:p">{ p:f(), $p:v }</a>'), ['XPST0017 Unknown function: p:f. [p:f]', 'XPST0008 Undeclared variable: $p:v. [$p:v]']);   // bound, but the names are not there
  assert.deepEqual(problems('declare namespace q = "urn:p"; declare variable $q:v := 1; <a xmlns:p="urn:p">{ $p:v }</a>'), []);   // the same URI as in the prolog
  assert.deepEqual(problems('<a xmlns:math="urn:x-y:other">{ math:sqrt(1) }</a>'), ['XPST0017 Unknown function: math:sqrt. [math:sqrt]']);   // the element wins over the prolog
  assert.deepEqual(problems('<a xmlns:p="urn:p"/>, <p:b/>'), ['XPST0081 Namespace prefix not declared: p. [p]']);   // bound for the element only
});

test('XQST0034: a function that is declared twice', () => {
  assert.deepEqual(problems('declare function local:f($a) { 1 }; declare function local:f($b) { 2 }; 1'), ['XQST0034 Duplicate declaration of function local:f. [local:f]']);
  assert.deepEqual(problems('declare function local:f($a, $b := 1) { 1 }; declare function local:f($a) { 2 }; 1'), ['XQST0034 Duplicate declaration of function local:f. [local:f]']);
  assert.deepEqual(problems('declare namespace p = "urn:p"; declare function p:f() { 1 }; declare function p:f() { 2 }; 1'), ['XQST0034 Duplicate declaration of function p:f. [p:f]']);
  // another number of parameters, or another name, is no duplicate
  assert.deepEqual(problems('declare function local:f($a) { 1 }; declare function local:f($a, $b) { 2 }; declare function local:g($a) { 3 }; 1'), []);
  // the name is compared by its namespace, not its prefix
  assert.deepEqual(problems('declare namespace a = "urn:p"; declare namespace b = "urn:p"; declare function a:f() { 1 }; declare function b:f() { 2 }; 1'),
    ['XQST0034 Duplicate declaration of function b:f. [b:f]']);
});

test('a syntax error is all there is to report, as in BaseX', () => {
  assert.deepEqual(analyze('$undeclared +').problems, []);
  assert.ok(analyze('$undeclared +').errors.length > 0);
});

test('the text of the allowed arities is worded as in BaseX', () => {
  assert.equal(arityText([1]), '1');
  assert.equal(arityText([1, 2]), '1 or 2');
  assert.equal(arityText([2, 3, 4, 5]), '2-5');
  assert.equal(arityText([1, 3, 5]), '1, 3 or 5');
  assert.equal(arityText([-2]), 'at least 2');
});

test('XPST0051: none of the built-in record types is reported', () => {
  for (const type of RECORD_TYPES) assert.deepEqual(problems(`declare function local:f($a as Q${type}) { 1 }; 1`), [], type);
  // with the predeclared prefixes, too
  assert.deepEqual(problems('declare function local:f($a as archive:options-record, $b as fn:error-details-record) { 1 }; 1'), []);
  assert.deepEqual(problems('1 instance of fn:nope-record'), ['XPST0051 Unknown type: fn:nope-record. [fn:nope-record]']);
});

test('XPST0051: a type that is not known', () => {
  assert.deepEqual(problems('1 instance of xs:foo'), ['XPST0051 Unknown type: xs:foo. [xs:foo]']);
  assert.deepEqual(problems('"a" cast as xs:foo'), ['XPST0051 Unknown type: xs:foo. [xs:foo]']);
  assert.deepEqual(problems('"a" castable as foo'), ['XPST0051 Unknown type: foo. [foo]']);   // no default namespace: in no namespace
  assert.deepEqual(problems('declare function local:f($a as local:t) as local:u { 1 }; 1'), ['XPST0051 Unknown type: local:t. [local:t]', 'XPST0051 Unknown type: local:u. [local:u]']);
  assert.deepEqual(problems('declare variable $v as xs:integr := 1; $v'), ['XPST0051 Unknown type: xs:integr. [xs:integr]']);
  assert.deepEqual(problems('declare namespace p = "urn:x-y:p"; 1 instance of p:t'), ['XPST0051 Unknown type: p:t. [p:t]']);
  assert.deepEqual(problems('1 instance of Q{urn:x-y:x}t'), ['XPST0051 Unknown type: Q{urn:x-y:x}t. [Q{urn:x-y:x}t]']);
  assert.deepEqual(problems('1 instance of q:t'), ['XPST0081 Namespace prefix not declared: q. [q]']);   // the prefix first, and nothing more
});

test('XPST0051: types that are known are accepted', () => {
  for (const text of [
    'declare namespace s = "urn:s"; 1 instance of element(a, s:t), 1 instance of attribute(b, s:u), validate type s:v { <a/> }',   // type annotations: schema types
    '<e xmlns:p="http://www.w3.org/2001/XMLSchema" a="{ 1 instance of p:integer }"/>', '<a xmlns="http://www.w3.org/2001/XMLSchema">{ 1 cast as byte }</a>',   // names that an enclosing element gives a namespace
    '1 instance of xs:integer', '1 instance of xs:numeric', '1 instance of xs:anyAtomicType', '"a" cast as xs:NMTOKENS?', 'declare type local:t as (xs:int | xs:string); "1" cast as local:t', '1 instance of xs:integer?',
    '"a" cast as xs:string', '"1" castable as xs:unsignedByte', 'xs:integer("1") instance of xs:decimal', '1 instance of element(a, xs:untyped)',
    'declare type local:t as xs:integer; 1 instance of local:t', 'declare record local:r(a as xs:string); 1 instance of local:r',
    'declare function local:f($a as local:t) { 1 }; declare type local:t as xs:integer; 1',   // declared after its use
    'declare namespace p = "urn:p"; declare type p:t as xs:string; 1 instance of Q{urn:p}t',
    'declare function local:f($r as fn:captured-group-record, $s as http:response-record, $t as db:inspection-result-record) { 1 }; 1',
    'declare default element namespace "##any"; 1 instance of integer', 'declare default element namespace "urn:d"; declare type t as xs:integer; 1 instance of t',
    'import module namespace m = "urn:m" at "m.xqm"; 1 instance of m:t', 'declare namespace j = "java:java.util.Random"; 1 instance of j:Random',
    'import schema namespace s = "urn:s"; 1 instance of s:thing', '1 instance of item()', '1 instance of function(*)', '1 instance of map(*)',
  ]) assert.deepEqual(problems(text), [], text);
  assert.deepEqual(problems('declare default element namespace "##any"; 1 instance of foo'), ['XPST0051 Unknown type: foo. [foo]']);
});

test('types of XML Schema that are not item types, or not targets of casts', () => {
  for (const name of ['item', 'untyped', 'anyType', 'anySimpleType', 'precisionDecimal', 'NMTOKENS', 'ENTITIES', 'IDREFS']) {
    assert.deepEqual(problems(`() instance of xs:${name}?`), [`XPST0051 Unknown type: xs:${name}. [xs:${name}]`], name);
  }
  assert.deepEqual(problems('1 cast as xs:untyped'), ['XQST0052 Type is not a simple type: xs:untyped. [xs:untyped]']);
  assert.deepEqual(problems('1 castable as xs:anyAtomicType'), ['XPST0080 Invalid cast type: xs:anyAtomicType. [xs:anyAtomicType]']);
  assert.deepEqual(problems('1 cast as (xs:int | xs:NOTATION)'), ['XPST0080 Invalid cast type: xs:NOTATION. [xs:NOTATION]']);
  assert.deepEqual(problems('1 cast as (xs:int | xs:NMTOKENS)'), ['XPST0051 Unknown type: xs:NMTOKENS. [xs:NMTOKENS]']);   // no list type in a choice
  assert.deepEqual(problems('1 cast as (xs:int | (: c :) (xs:NOTATION))').map(p => p.slice(0, 8)), ['XPST0080']);
  // a map, an array or a record is a target on its own, but not as an alternative; other types that are not atomic are none at all
  const types = 'declare type local:m as map(*); declare type local:n as (xs:int | local:m); declare record local:r(a); declare type local:c as (xs:int | xs:string); ';
  assert.deepEqual(problems(types + 'map {} cast as (map(*)), map {} cast as local:m, map {} cast as local:r, 1 cast as local:c, 1 cast as (local:c | enum("a"))?, 1 cast as enum("a")?'), []);
  for (const [type, name] of [['(xs:int | array(xs:int))', 'array(xs:int)'], ['(xs:int | (map(*) | xs:string))', 'map(*)'], ['(element(a) | xs:int)', 'element(a)'],
    ['(element())', 'element()'], ['(xs:int | local:m)', 'local:m'], ['(local:r | xs:int)', 'local:r'], ['local:n', 'local:n']]) {
    assert.deepEqual(problems(`${types}1 castable as ${type}`), [`XPST0080 Invalid cast type: ${name}. [${name}]`], type);
  }
  // BaseX counts alternatives that are the same as one. They are not compared: nothing is reported for a choice of one kind
  const same = types + 'declare type local:o as map(*); declare type local:mm as (map(*) | local:o); ';
  for (const type of ['(map(*) | map ( * ))', '(local:m | local:o)', '(local:mm | map(*))', 'local:mm', '(local:r | record(a))', '(xs:error | map(*))',
    '(array(xs:int) | array(xs:integer))', '(element(a) | element(b))']) {
    assert.deepEqual(problems(`${same}map {} cast as ${type}`), [], type);
  }
  assert.equal(problems('map {} cast as (map(*) | array(*))').length, 2);
  // an imported type may be of any kind; a built-in record is one
  const imported = 'import module namespace m = "urn:m" at "m.xqm"; declare type local:i as m:t; ';
  assert.deepEqual(problems(`${imported}[] cast as (m:t | array(*)), [] cast as (local:i | array(*)), [] cast as (xs:int | map(*) | m:t)`), []);
  assert.deepEqual(problems('[] cast as (fn:division-record | record(quotient, remainder))'), []);
  // the types that a map, an array or a record is made of are no targets
  assert.deepEqual(problems('map {} cast as map(xs:NOTATION, xs:anyAtomicType), [] cast as array(xs:anyAtomicType)'), []);
  assert.deepEqual(problems('map {} cast as record(a as xs:anyAtomicType)'), []);
  for (const type of ['array(xs:NMTOKENS)', 'map(xs:string, xs:NMTOKENS)', 'record(a as xs:NMTOKENS)']) {
    assert.deepEqual(problems(`[] cast as ${type}`), ['XPST0051 Unknown type: xs:NMTOKENS. [xs:NMTOKENS]'], type);
  }
});

test('XPST0017: a record declaration declares a function for its non-fixed fields; the defaults make arguments optional', () => {
  const record = 'declare record local:c(r as xs:double, %fixed k as xs:string := "k", i as xs:double := 0, j := 1); ';
  assert.deepEqual(problems(record + 'local:c(1), local:c(1, 2), local:c(1, 2, 3)'), []);
  assert.deepEqual(problems(record + 'local:c()'), ['XPST0017 local:c: 0 arguments supplied, 1-3 expected. [local:c]']);
  assert.equal(problems(record + 'local:c(1, 2, 3, 4)').length, 1);
  assert.equal(problems(record + 'local:c#3').length, 0);
  // `%` and `fixed` are two tokens: whitespace and comments may separate them
  const spaced = 'declare record local:s(a, % (: c :) fixed k := 1, b := 0); ';
  assert.deepEqual(problems(spaced + 'local:s(1), local:s(1, 2)'), []);
  assert.equal(problems(spaced + 'local:s(1, 2, 3)').length, 1);
  // it must not overlap another function of the name
  assert.deepEqual(problems('declare record local:c(a, b); declare function local:c($x, $y) { 1 }; 1').map(p => p.slice(0, 8)), ['XQST0034']);
});

test('XPST0017: a record that extends another has the fields of that one first, the parameters without a default before the others', () => {
  const records = 'declare record local:p(x, y); declare record local:q extends local:p(z := 0); declare record local:r extends local:q(name, %fixed k := 1); ';
  assert.deepEqual(problems(records + 'local:q(1, 2), local:q(1, 2, 3), local:r(1, 2, "n"), local:r(1, 2, "n", 4)'), []);
  assert.deepEqual(problems(records + 'local:r(1, 2)'), ['XPST0017 local:r: 2 arguments supplied, 3 or 4 expected. [local:r]']);
  assert.deepEqual(problems(records + '1 instance of local:q'), []);
  // the fields of a record that is not declared here are not known: no arity is judged (the unknown type is reported)
  assert.deepEqual(problems('declare record local:q extends local:p(z := 0); local:q(1, 2, 3, 4)').map(p => p.slice(0, 8)), ['XPST0051']);
  // the extended record may be declared later, or be named by another prefix of its namespace
  const later = 'declare record local:b extends local:a(z); declare record local:a(x, y); ';
  assert.deepEqual(problems(later + 'local:b(1, 2, 3)'), []);
  assert.deepEqual(problems(later + 'local:b(1, 2)'), ['XPST0017 local:b: 2 arguments supplied, 3 expected. [local:b]']);
  const prefixes = 'declare namespace p = "urn:p"; declare namespace q = "urn:p"; declare record p:a(x, y); declare record p:b extends q:a(z); ';
  assert.deepEqual(problems(prefixes + 'p:b(1, 2, 3)'), []);
  assert.equal(problems(prefixes + 'p:b(1)').length, 1);
  // a cycle has no known fields
  assert.deepEqual(problems('declare record local:a extends local:b(x); declare record local:b extends local:a(y); local:a(1, 2, 3, 4)').map(p => p.slice(0, 8)), []);
  // the default values of the extended record do not make the fields of the declaration need one: XQST0148 looks at those only
  assert.deepEqual(problems('declare record local:p(x := 1); declare record local:q extends local:p(y); 1'), []);
});

test('XQST0148: a field of a record needs a default value if an earlier one has it, fixed fields included', () => {
  assert.deepEqual(problems('declare record local:r(a := 1, b); 1'), ['XQST0148 Field must have a default value, as an earlier field has one: b. [b]']);
  // a fixed field is no parameter: it does not start the defaults
  assert.deepEqual(problems('declare record local:r(a, b := 1, %fixed c := 2, d as xs:integer, e := 3); 1').map(p => p.slice(0, 7)), ['XQST014']);
  assert.deepEqual(problems('declare record local:r(%fixed a := 1, b); 1'), []);
  assert.deepEqual(problems('declare record local:r(a := 1, %fixed c := 2, d); 1').map(p => p.slice(0, 7)), ['XQST014']);
  assert.deepEqual(problems('declare record local:r(a, b := 1, c := 2); 1'), []);
  // field names are NCNames in the grammar: a string literal is a syntax error, and not a field name as it once was
  assert.ok(analyze('declare record local:r("a b" as xs:string, c := 1); 1').errors.length > 0);
});

test('XQST0090: character references must name characters of XML 1.1, in strings and in content', () => {
  const invalid = (query: string) => { assert.deepEqual(analyze(query).errors, [], query); return problems(query); };
  assert.deepEqual(invalid("'&#0;'"), ['XQST0090 Invalid XML character: &#0;. [&#0;]']);
  assert.equal(invalid('"&#xFFFE;"').length, 1);
  assert.equal(invalid("'&#xD800;'").length, 1);
  assert.equal(invalid("'&#x110000;'").length, 1);
  assert.equal(invalid('<a>&#0;</a>').length, 1);
  assert.equal(invalid("<a b='&#0;'/>").length, 1);
  assert.deepEqual(invalid("'&#12;&#x1;&#x7F;', <a b='&#xC;'>&#12;</a>"), []);
})

test('XQST0034: a function and the constructor function of a type of its name', () => {
  const duplicate = ['XQST0034 Duplicate declaration of function local:t. [local:t]'];
  for (const functions of ['declare function local:t($a) { 1 };', 'declare function local:t() { 1 };', 'declare function local:t($a, $b := 1) { 1 };']) {
    assert.deepEqual(problems(`declare type local:t as xs:string; ${functions} 1`), duplicate, functions);
    assert.deepEqual(problems(`${functions} declare type local:t as (xs:string | xs:integer); 1`), duplicate, functions);
  }
  // no constructor, no overlap, or one that is only assumed
  for (const text of [
    'declare type local:t as map(*); declare function local:t($a) { 1 }; 1',
    'declare type local:t as xs:string; declare function local:t($a, $b) { 1 }; 1',
    'import module namespace m = "m" at "m.xqm"; declare type local:t as m:u; declare function local:t($a) { 1 }; 1',
  ]) assert.deepEqual(problems(text), [], text);
});
