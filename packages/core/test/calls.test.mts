import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.ts';
import { callsAt } from '../src/calls.ts';

/** The calls at the `|` of a text. */
function calls(marked: string) {
  const offset = marked.indexOf('|'), text = marked.replace('|', '');
  const analysis = analyze(text);
  const masked = [...analysis.text, ...analysis.tokens.filter(t => t.type === 'string' || t.type === 'comment').map(t => {
    const lines = text.split('\n'), begin = lines.slice(0, t.line).reduce((n, l) => n + l.length + 1, 0) + t.start;
    return [begin, begin + t.length] as [number, number];
  })].sort((a, b) => a[0] - b[0]);
  return callsAt(text, masked, offset).map(c => [c.name, c.active, c.arguments]);
}

test('the calls around an offset, innermost first', () => {
  assert.deepEqual(calls('f(|'), [['f', 0, 1]]);
  assert.deepEqual(calls('f(1, |'), [['f', 1, 2]]);
  assert.deepEqual(calls('f(1, g(2, 3), h(|'), [['h', 0, 1], ['f', 2, 3]]);
  assert.deepEqual(calls('f((1, 2), [3, 4], {5, 6}, |'), [['f', 3, 4]]);   // commas of nested brackets do not count
  assert.deepEqual(calls('f(1, (2, |'), [['f', 1, 2]]);   // parentheses without a name are passed over
  assert.deepEqual(calls('f(1), g(|'), [['g', 0, 1]]);
  assert.deepEqual(calls('f(1, 2)|'), []);
  assert.deepEqual(calls('local:f(1, |'), [['local:f', 1, 2]]);
  assert.deepEqual(calls('Q{urn:x}f(|'), [['Q{urn:x}f', 0, 1]]);
  assert.deepEqual(calls('f (|'), [['f', 0, 1]]);
});

test('strings and comments are skipped', () => {
  assert.deepEqual(calls('f("a,b(", |'), [['f', 1, 2]]);
  assert.deepEqual(calls('f(1 (: , ( :), |'), [['f', 1, 2]]);
});

test('an arrow operand counts as the first argument', () => {
  assert.deepEqual(calls('x => f(|'), [['f', 1, 2]]);
  assert.deepEqual(calls('x => f(1, |'), [['f', 2, 3]]);
});

test('declarations, annotations and dynamic calls are no calls', () => {
  assert.deepEqual(calls('declare function local:f(|'), []);
  assert.deepEqual(calls('declare %private function local:f($a, |'), []);
  assert.deepEqual(calls('declare %rest:path(|'), []);
  assert.deepEqual(calls('$f(|'), []);
});

test('the character data of direct constructors is skipped', () => {
  assert.deepEqual(calls('fn:concat(<a>)</a>, |'), [['fn:concat', 1, 2]]);
  assert.deepEqual(calls('f(<a>abs(, "</a>, |'), [['f', 1, 2]]);
  assert.deepEqual(calls('f(<a b="(,">(, {1, 2}</a>, |'), [['f', 1, 2]]);
});

test('the parameters of a declaration', () => {
  const parameters = (text: string) => {
    const d = analyze(text).declarations.find(d => d.kind === 'function')!;
    return d.parameters!.map(([b, e]) => d.detail!.slice(b, e));
  };
  assert.deepEqual(parameters('declare function f($a as xs:integer, $b) as item()* { 1 };'), ['$a as xs:integer', '$b']);
  assert.deepEqual(parameters('declare function f($m as map(*), $s := "a,b)", $n := (1, 2)) { 1 };'), ['$m as map(*)', '$s := "a,b)"', '$n := (1, 2)']);
  assert.deepEqual(parameters('declare function f($a := <x>one,two</x>, $b := 1) { 1 };'), ['$a := <x>one,two</x>', '$b := 1']);
  assert.deepEqual(parameters('declare function f() { 1 };'), []);
});

test('the parameters of a declaration end with its parameter list', () => {
  const d = analyze('declare function local:f($x) as function(xs:string, xs:string) as xs:string external; 1').declarations.find(d => d.kind === 'function')!;
  assert.deepEqual(d.parameters!.map(([b, e]) => d.detail!.slice(b, e)), ['$x']);
  assert.equal(d.detail, '($x) as function(xs:string, xs:string) as xs:string');
});

test('a braced URI name may have a prefix, which belongs to the name', () => {
  const text = 'Q{urn:a}p:f(1, ';
  assert.deepEqual(callsAt(text, [], text.length).map(c => [c.name, c.begin, c.active]), [['Q{urn:a}p:f', 0, 1]]);
});
