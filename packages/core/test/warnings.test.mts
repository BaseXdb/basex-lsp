import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.ts';

/** The warnings of a text, as `code message` and the text they mark; only those of the given code (that of the context value if omitted). */
function warnings(text: string, code = 'context-value') {
  return analyze(text).warnings.filter(w => w.code === code).map(w => `${w.code} ${w.message} [${text.slice(w.begin, w.end)}]`);
}

test('context value: the context value in the body of a function', () => {
  assert.deepEqual(warnings('declare function local:f() { . }; 1'), ['context-value .: The context value is undefined if the function is evaluated. [.]']);
  assert.deepEqual(warnings('declare function local:f() { a }; 1'), ['context-value a: The context value is undefined if the function is evaluated. [a]']);
  assert.deepEqual(warnings('declare function local:f() { a/b }; 1'), ['context-value a: The context value is undefined if the function is evaluated. [a]']);   // the first step only
  assert.deepEqual(warnings('declare function local:f() { /a }; 1'), ['context-value /a: The context value is undefined if the function is evaluated. [/a]']);
  assert.deepEqual(warnings('declare function local:f() { //a }; 1'), ['context-value //a: The context value is undefined if the function is evaluated. [//a]']);
  assert.deepEqual(warnings('declare function local:f() { <a>{ . }</a> }; 1'), ['context-value .: The context value is undefined if the function is evaluated. [.]']);
  assert.deepEqual(warnings('declare function local:f() { @a }; 1'), ['context-value @a: The context value is undefined if the function is evaluated. [@a]']);
  assert.deepEqual(warnings('declare function local:f() { .. }; 1'), ['context-value ..: The context value is undefined if the function is evaluated. [..]']);
  assert.deepEqual(warnings('function($x) { . }'), ['context-value .: The context value is undefined if the function is evaluated. [.]']);   // an inline function, wherever it is
  assert.deepEqual(warnings('fn($x) { a }'), ['context-value a: The context value is undefined if the function is evaluated. [a]']);
  assert.deepEqual(warnings('function($x as xs:integer) as item() { (1)[. = $x] }'), []);   // a predicate sets a focus
  assert.deepEqual(warnings('fn { . + 1 }, (1, 2) ! fn($x) { $x }'), []);   // a focus function has the focus of its call
  assert.deepEqual(warnings('declare function local:f() { for-each(1, function($x) { . }) }; 1'), ['context-value .: The context value is undefined if the function is evaluated. [.]']);   // an inline function has no focus either
  assert.deepEqual(warnings('declare function local:f($n) { ?name }; 1'), ['context-value ?name: The context value is undefined if the function is evaluated. [?name]']);
});

test('context value: the focus of a predicate does not reach into an inline function in it', () => {
  assert.deepEqual(warnings('declare function local:f($n) { $n[function() { . }()] }; 1'), ['context-value .: The context value is undefined if the function is evaluated. [.]']);
  assert.deepEqual(warnings('declare function local:f($n) { $n[function() { (1)[. = 1] }()] }; 1'), []);   // the inner predicate sets its own
  assert.deepEqual(warnings('declare function local:f($n) { $n[fn { . }(1)] }; 1'), []);   // a focus function takes the focus of its call
});

test('context value: a focus is set by a path, a predicate, a map, a pipeline, update, and a focus function', () => {
  for (const text of [
    'declare function local:f($n) { $n/a/b }; 1', 'declare function local:f($n) { $n//a }; 1', 'declare function local:f($n) { $n/(a | b) }; 1',
    'declare function local:f($n) { $n[. = 1] }; 1', 'declare function local:f($n) { $n[a][b/c] }; 1', 'declare function local:f($n) { $n/a[. > 1]/b }; 1',
    'declare function local:f($n) { $n ! (. + 1) }; 1', 'declare function local:f($n) { $n ! a ! b }; 1', 'declare function local:f($n) { (1, 2)[. > 1] }; 1',
    'declare function local:f($n) { $n -> (. + 1) }; 1', 'declare function local:f($n) { $n update { delete node ./a } }; 1',
    'declare function local:f($n) { fn { . + 1 } }; 1', 'declare function local:f($n) { $n/text() }; 1', 'declare function local:f($n) { $n/@a }; 1',
    'declare function local:f($n) { $n/.. }; 1', 'declare function local:f($n) { for $x in $n return $x/a }; 1', 'declare function local:f($n) { $n/element(a) }; 1',
    'declare function local:f($n) { local:f($n)/a }; 1', 'declare function local:f($n) { ($n)/a }; 1', 'declare function local:f($n) { $n?name }; 1',
    'declare function local:f($n as element(a)) { 1 }; 1', 'declare function local:f($n) { $n instance of element(a) }; 1',
  ]) assert.deepEqual(warnings(text), [], text);
});

test('context value: outside of the body of a function, the context may be given from outside', () => {
  for (const text of ['.', 'a/b', '/a', '//a', '<a>{ . }</a>', 'declare variable $v := .; 1', 'declare function local:f($a := .) { $a }; 1']) {
    assert.deepEqual(warnings(text), [], text);
  }
});

test('unused variables: bindings and variables of the prolog, but not parameters', () => {
  const unused = (text: string) => warnings(text, 'unused-variable');
  assert.deepEqual(unused('let $x := 1 return 2'), ['unused-variable Unused variable: $x. [$x]']);
  assert.deepEqual(unused('for $x at $i in 1 to 3 return $x'), ['unused-variable Unused variable: $i. [$i]']);
  assert.deepEqual(unused('declare variable $v := 1; 2'), ['unused-variable Unused variable: $v. [$v]']);
  for (const text of [
    'let $x := 1 return $x', 'let $_x := 1 return 2', 'declare function local:f($a, $b := 1) { 1 }; local:f(1)', 'declare variable $e external; 2',
    'declare variable $v := 1; declare function local:f() { $v }; local:f()', 'function($a) { 1 }(1)',
  ]) assert.deepEqual(unused(text), [], text);
  // in a library module, a variable may be used by other modules unless it is private
  assert.deepEqual(unused('module namespace m = "urn:m"; declare variable $m:v := 1; declare %private variable $m:w := 1;'), ['unused-variable Unused variable: $m:w. [$m:w]']);
});

test('unused variables: a use counts for the innermost variable of its name only', () => {
  const unused = (text: string) => warnings(text, 'unused-variable');
  assert.deepEqual(unused('declare variable $v := 1; let $v := 2 return $v'), ['unused-variable Unused variable: $v. [$v]']);   // the global is shadowed
  assert.deepEqual(unused('let $v := 1 return (let $v := 2 return $v)'), ['unused-variable Unused variable: $v. [$v]']);
  assert.deepEqual(unused('declare namespace q = "urn:p"; declare variable $q:v := 1; <a xmlns:p="urn:p">{ let $q:v := 2 return $p:v }</a>'), ['unused-variable Unused variable: $q:v. [$q:v]']);   // through the prefix of the element as well
  assert.deepEqual(unused('declare variable $v := 1; (let $v := 2 return $v), $v'), []);   // used outside of the shadowing
});

test('unused functions: the arity is part of the name, and a function that calls only itself is unused', () => {
  const unused = (text: string) => warnings(text, 'unused-function');
  assert.deepEqual(unused('declare function local:f($a) { 1 }; 2'), ['unused-function Unused function: local:f#1. [local:f]']);
  assert.deepEqual(unused('declare function local:f($a) { local:f($a) }; 2'), ['unused-function Unused function: local:f#1. [local:f]']);
  assert.deepEqual(unused('declare function local:f($a) { 1 }; declare function local:f() { 1 }; local:f()'), ['unused-function Unused function: local:f#1. [local:f]']);
  for (const text of [
    'declare function local:f() { 1 }; local:f()', 'declare function local:f() { 1 }; local:f#0', 'declare function local:f() { 1 }; declare function local:g() { local:f() }; local:g()',
    'declare %rest:path("/x") function local:f() { 1 }; 2',
  ]) assert.deepEqual(unused(text), [], text);
  const library = 'module namespace m = "urn:m"; declare function m:f() { 1 }; declare %private function m:g() { 1 };';
  assert.deepEqual(unused(library), ['unused-function Unused function: m:g#0. [m:g]']);   // the public one may be used elsewhere
});

test('unused types: a call of the constructor function is a use', () => {
  const unused = (text: string) => warnings(text, 'unused-type');
  assert.deepEqual(unused('declare type local:t as xs:integer; 1'), ['unused-type Unused type: local:t. [local:t]']);
  for (const text of ['declare type local:t as xs:integer; 1 instance of local:t', 'declare type local:t as xs:integer; local:t(1)']) assert.deepEqual(unused(text), [], text);
  assert.deepEqual(unused('module namespace m = "urn:m"; declare type m:t as xs:integer;'), []);
});

test('unused namespaces: declared or imported prefixes that no name uses', () => {
  const unused = (text: string) => warnings(text, 'unused-namespace');
  assert.deepEqual(unused('declare namespace p = "urn:p"; 1'), ['unused-namespace Unused namespace prefix: p. [p]']);
  assert.deepEqual(unused('import module namespace p = "urn:p"; 1'), ['unused-namespace Unused namespace prefix: p. [p]']);
  // an element that binds the prefix itself: the prolog declaration is not used by the names in it
  assert.deepEqual(unused('declare namespace p = "urn:a"; <a xmlns:p="urn:b"><p:b/></a>'), ['unused-namespace Unused namespace prefix: p. [p]']);
  assert.deepEqual(unused('declare namespace p = "urn:a"; <a xmlns:p="urn:b"><p:b/></a>, <p:c/>'), []);   // used outside of it
  assert.deepEqual(warnings('declare namespace p = "urn:a"; declare function p:f() { 1 }; <a xmlns:p="urn:b">{ p:f() }</a>', 'unused-function'), ['unused-function Unused function: p:f#0. [p:f]']);
  // ... but a prefix of the element for the same URI names the declaration of another prefix
  assert.deepEqual(warnings('declare namespace q = "urn:p"; declare variable $q:v := 1; <a xmlns:p="urn:p">{ $p:v }</a>', 'unused-variable'), []);
  assert.deepEqual(warnings('declare namespace q = "urn:p"; declare function q:f($a) { 1 }; <a xmlns:p="urn:p">{ p:f(1), p:f#1 }</a>', 'unused-function'), []);
  assert.deepEqual(warnings('declare namespace q = "urn:p"; declare type q:t as xs:integer; <a xmlns:p="urn:p">{ 1 instance of p:t }</a>', 'unused-type'), []);
  assert.deepEqual(warnings('declare namespace q = "urn:p"; declare variable $q:v := 1; <a xmlns:p="urn:other">{ $p:v }</a>', 'unused-variable'), ['unused-variable Unused variable: $q:v. [$q:v]']);
  for (const text of [
    'declare namespace p = "urn:p"; <p:a/>', 'declare namespace p = "urn:p"; declare option p:o "1"; 1', 'import module namespace p = "urn:p"; p:f()',
    'import module "urn:p"; 1', 'module namespace m = "urn:m"; 1', 'declare namespace p = "urn:p"; declare variable $p:v := 1; 1',
  ]) assert.deepEqual(unused(text), [], text);
});

test('unused things are hints that editors may fade out, the context value is a warning', () => {
  const found = analyze('declare function local:f() { . }; let $x := 1 return 2').warnings;
  assert.deepEqual(found.map(w => [w.code, w.severity, !!w.unnecessary]), [['unused-function', 'hint', true], ['context-value', 'warning', false], ['unused-variable', 'hint', true]]);
});

test('a syntax error is all there is to report', () => {
  assert.deepEqual(analyze('declare function local:f() { . } +').warnings, []);
});

test('a computed namespace declaration of an element: its names may use any declaration of the local name', () => {
  assert.deepEqual(warnings('declare namespace a = "urn:1"; declare function a:f() { 1 }; <e xmlns:p="{ 1 }">{ p:f() }</e>', 'unused-function'), []);
  assert.deepEqual(warnings('declare namespace a = "urn:1"; declare function a:f() { 1 }; <e xmlns:p="{ 1 }">{ p:g() }</e>', 'unused-function'), ['unused-function Unused function: a:f#0. [a:f]']);
});

test('a record: calling its function uses the type, and the function is no unused declaration of its own', () => {
  const record = 'declare record local:c(r); ';
  assert.deepEqual(warnings(record + 'local:c(1)', 'unused-type'), []);
  assert.deepEqual(warnings(record + '1', 'unused-function'), []);
  assert.deepEqual(warnings(record + '1', 'unused-type'), ['unused-type Unused type: local:c. [local:c]']);
});
