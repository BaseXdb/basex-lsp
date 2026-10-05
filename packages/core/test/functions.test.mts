import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.ts';
import { builtinFor, declaredSignature, layout, signatureOf } from '../src/functions.ts';

const find = (text: string, name: string) => {
  const a = analyze(text);
  const o = a.occurrences.find(o => o.name === name && !o.declaration)!;
  return builtinFor(o, a.names);
};

test('built-in functions are found by namespace and arity', () => {
  assert.equal(find('abs(1)', 'abs')?.name, 'fn:abs');
  assert.equal(find('fn:abs(1)', 'fn:abs')?.name, 'fn:abs');
  assert.equal(find('declare namespace f = "http://www.w3.org/2005/xpath-functions"; f:abs(1)', 'f:abs')?.name, 'fn:abs');
  assert.equal(find('Q{http://www.w3.org/2005/xpath-functions}abs(1)', 'Q{http://www.w3.org/2005/xpath-functions}abs')?.name, 'fn:abs');
  assert.equal(find('db:get("x")', 'db:get')?.name, 'db:get');
  assert.equal(find('declare namespace db = "urn:other"; db:get("x")', 'db:get'), undefined);   // a declared prefix wins
  assert.equal(find('declare default function namespace "urn:other"; abs(1)', 'abs'), undefined);
  assert.equal(find('declare default function namespace ""; abs(1)', 'abs'), undefined);   // an empty default is no fallback
  assert.equal(find('foo(1)', 'foo'), undefined);
  assert.equal(find('Q{}abs(1)', 'Q{}abs'), undefined);
});

test('signatures show optional and repeated parameters', () => {
  assert.equal(signatureOf(find('abs(1)', 'abs')!).label, 'fn:abs($value as xs:numeric?) as xs:numeric?');
  assert.match(signatureOf(find('round(1)', 'round')!).label, /^fn:round\(\n  \$value as xs:numeric\?,\n  \$precision as xs:integer\? := …,/);
  assert.match(signatureOf(find('concat(1, 2)', 'concat')!).label, /\$values as xs:anyAtomicType\* \.\.\./);
});

test('signatures are laid out as one line or one parameter per line, with the extents of the parameters', () => {
  const short = layout('f', ['$a', '$bb'], ' as item()');
  assert.equal(short.label, 'f($a, $bb) as item()');
  assert.deepEqual(short.parameters.map(([b, e]) => short.label.slice(b, e)), ['$a', '$bb']);
  const long = layout('local:long', ['$first as xs:string', '$second as xs:string', '$third as xs:string*'], ' as xs:string');
  assert.equal(long.label, 'local:long(\n  $first as xs:string,\n  $second as xs:string,\n  $third as xs:string*\n) as xs:string');
  assert.deepEqual(long.parameters.map(([b, e]) => long.label.slice(b, e)), ['$first as xs:string', '$second as xs:string', '$third as xs:string*']);
  const d = analyze('declare function local:g($a as xs:integer, $b := (1, 2)) as item()* { 1 };').declarations.find(d => d.kind === 'function')!;
  const declared = declaredSignature(d);
  assert.equal(declared.label, 'local:g($a as xs:integer, $b := (1, 2)) as item()*');
  assert.deepEqual(declared.parameters.map(([b, e]) => declared.label.slice(b, e)), ['$a as xs:integer', '$b := (1, 2)']);
  assert.equal(declaredSignature(analyze('declare function local:h() { 1 };').declarations[0]).label, 'local:h()');
});

test('an unprefixed call without a fitting function in no namespace is not resolved to a lone function', () => {
  const targets = (text: string) => analyze(text).occurrences.filter(o => !o.declaration && o.kind === 'function').map(o => o.target >= 0);
  assert.deepEqual(targets('declare function abs($a, $b) { 1 }; abs(1), abs(1, 2)'), [false, true]);
  assert.deepEqual(targets('declare default function namespace ""; declare function abs($a, $b) { 1 }; abs(1)'), [true]);
  // lenient where the name is not subject to the fallback: prefixed, or in a declared default namespace
  assert.deepEqual(targets('declare function foo($a, $b) { 1 }; foo(1)'), [true]);   // there is no built-in `foo`
  assert.deepEqual(targets('declare function local:f($a, $b) { 1 }; local:f(1)'), [true]);
  assert.deepEqual(targets('declare default function namespace "urn:x"; declare function f($a, $b) { 1 }; f(1)'), [true]);
});
