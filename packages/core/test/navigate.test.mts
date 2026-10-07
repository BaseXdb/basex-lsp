import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.ts';
import { builtinFor } from '../src/functions.ts';
import type { ElementBinding } from '../src/model.ts';
import { keyOf, localName, namesOf, prefixOf } from '../src/navigate.ts';

test('the pieces of a name as written: prefixed, unprefixed, and with a URI in braces', () => {
  for (const [name, prefix, local] of [
    ['f', undefined, 'f'], ['p:f', 'p', 'f'], ['local:my-fn', 'local', 'my-fn'], ['Q{urn:x}f', undefined, 'f'], ['Q{}f', undefined, 'f'],
    ['Q{http://a.b/c:d}x.y', undefined, 'x.y'], ['xs:integer', 'xs', 'integer'],
  ] as const) {
    assert.equal(prefixOf(name), prefix, name);
    assert.equal(localName(name), local, name);
  }
});

test('the key of a name: kind, namespace URI if there is one, and local name', () => {
  assert.equal(keyOf('function', 'urn:x', 'f'), 'function {urn:x}f');
  assert.equal(keyOf('variable', undefined, 'v'), 'variable v');
  assert.equal(keyOf('type', '', 't'), 'type t');   // an empty URI is none
  // the key that the module's names give agrees: prefix, braces and default namespaces make the same key
  const { occurrences, names } = analyze('declare namespace p = "urn:x"; declare function p:f() { 1 }; p:f(), Q{urn:x}f()');
  const keys = occurrences.filter(o => o.kind === 'function').map(o => names.key(o));
  assert.deepEqual(keys.slice(0, 3), ['function {urn:x}f', 'function {urn:x}f', 'function {urn:x}f']);
});

test('names inside of a direct element: its own namespace declarations win, the innermost first', () => {
  const resolved = (text: string) => {
    const { occurrences, names } = analyze(text);
    return occurrences.filter(o => !o.declaration).map(o => [o.name, o.target < 0 ? null : occurrences[o.target].name, names.namespace(o), names.unknown(o)] as const);
  };
  const prolog = 'declare namespace a = "urn:1"; declare namespace b = "urn:2"; declare function a:f() { 1 }; declare function b:f() { 2 }; ';
  // a prefix of the element for the URI of a prolog prefix reaches that declaration; the inner element wins
  assert.deepEqual(resolved(prolog + '<e xmlns:p="urn:1">{ p:f(), <i xmlns:p="urn:2">{ p:f() }</i> }</e>'), [
    ['p:f', 'a:f', 'urn:1', false], ['p:f', 'b:f', 'urn:2', false],
  ]);
  // the prefix of the prolog is shadowed: the same text names another function inside
  assert.deepEqual(resolved(prolog + '(a:f(), <e xmlns:a="urn:2">{ a:f() }</e>)'), [['a:f', 'a:f', 'urn:1', false], ['a:f', 'b:f', 'urn:2', false]]);
  // a declaration in an attribute value belongs to the element inside of it, not to the one around
  const nested = '<a x="{<b xmlns:p=\'urn:p\'/>}"><p:c/></a>';
  assert.deepEqual(analyze(nested).problems.map(p => [p.code, nested.slice(p.begin, p.end)]), [['XPST0081', 'p']]);
  // unprefixed type names use the default namespace of the element, and an empty one is none
  const types = (text: string) => analyze(text).occurrences.filter(o => o.kind === 'type').map(o => analyze(text).names.namespace(o));
  assert.deepEqual(types('<a xmlns="urn:x">{ 1 instance of t }</a>'), ['urn:x']);
  assert.deepEqual(types('declare default element namespace "urn:d"; <a xmlns="">{ 1 instance of t }</a>'), [undefined]);
});

test('a namespace declaration with a computed value makes the namespace of the names inside of it unknown, and not any other one', () => {
  const text = 'declare namespace a = "urn:1"; declare function a:f() { 1 }; <e xmlns:p="{ \'urn:1\' }">{ p:f(), a:f() }</e>';
  const { occurrences, names, problems } = analyze(text);
  const [p, a] = occurrences.filter(o => !o.declaration);
  assert.deepEqual([p.name, names.unknown(p), names.namespace(p), p.target], ['p:f', true, undefined, -1]);
  assert.deepEqual([a.name, names.unknown(a), a.target >= 0], ['a:f', false, true]);
  assert.deepEqual(problems, []);   // nothing to say about what is not known
});

test('names of a computed namespace declaration reach no declaration and no built-in function, whatever the namespace is called', () => {
  // `?` would be the key of the unknown namespace, if it were taken as one
  const text = 'declare namespace q = "?"; declare function q:f() { 1 }; <e xmlns:p="{ 1 }" xmlns:math="{ 1 }">{ p:f(), math:sqrt(4) }</e>';
  const { occurrences, names } = analyze(text);
  const uses = occurrences.filter(o => !o.declaration);
  assert.deepEqual(uses.map(o => [o.name, o.target, names.unknown(o)]), [['p:f', -1, true], ['math:sqrt', -1, true]]);
  assert.equal(builtinFor(uses[1], names), undefined);
  assert.notEqual(names.key(uses[0]), names.key(occurrences.find(o => o.declaration && o.kind === 'function')!));
});

test('the innermost declaration of a prefix is found like a scan of all would find it, for many nested and separate elements', () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const bindings: ElementBinding[] = [];
  const place = (begin: number, end: number, depth: number) => {   // elements nest or are apart
    let at = begin;
    while (at + 4 < end && bindings.length < 400) {
      const size = 2 + random(Math.max(2, end - at - 2)), stop = Math.min(end, at + size);
      for (const prefix of ['p', 'q', '']) if (random(3) === 0) bindings.push({ prefix, uri: `urn:${bindings.length}`, computed: false, begin: at, end: stop });
      if (depth < 6) place(at + 1, stop - 1, depth + 1);
      at = stop + random(3);
    }
  };
  place(0, 5000, 0);
  const names = namesOf([], {}, bindings);
  for (let k = 0; k < 2000; k++) {
    const begin = random(5000), end = begin + random(4), prefix = ['p', 'q', ''][random(3)];
    const expected = bindings.filter(b => b.prefix === prefix && b.begin <= begin && end <= b.end).sort((a, b) => b.begin - a.begin || a.end - b.end)[0];
    const o = { kind: prefix === '' ? 'type' : 'variable', name: prefix === '' ? 't' : `${prefix}:v`, begin, end, declaration: false, target: -1, scopeBegin: 0, scopeEnd: Infinity } as const;
    assert.equal(names.namespace(o), expected?.uri, `${prefix} at ${begin}-${end}`);
  }
  assert.ok(bindings.length > 100, 'enough elements');
});
