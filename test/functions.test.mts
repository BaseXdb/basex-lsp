import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.ts';
import { builtinFor, signatureOf } from '../src/functions.ts';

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
  assert.equal(signatureOf(find('abs(1)', 'abs')!), 'fn:abs($value as xs:numeric?) as xs:numeric?');
  assert.match(signatureOf(find('round(1)', 'round')!), /^fn:round\(\n  \$value as xs:numeric\?,\n  \$precision as xs:integer\? := …,/);
  assert.match(signatureOf(find('concat(1, 2)', 'concat')!), /\$values as xs:anyAtomicType\* \.\.\./);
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
