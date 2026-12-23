import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.ts';
import { renameAt, renameTarget } from '../src/rename.ts';

/** The text after renaming the name at the `|` to `name`, or the error. */
function rename(marked: string, name: string): string | undefined {
  const offset = marked.indexOf('|'), text = marked.replace('|', '');
  const renamed = renameAt(analyze(text), offset, name);
  if (!renamed) return undefined;
  if ('error' in renamed) return `error: ${renamed.error}`;
  return renamed.edits.sort((a, b) => b.begin - a.begin).reduce((t, e) => t.slice(0, e.begin) + name + t.slice(e.end), text);
}

test('variables: the declaration and its uses, within the scope', () => {
  assert.equal(rename('let $x := 1 return $|x + $x', 'y'), 'let $y := 1 return $y + $y');
  assert.equal(rename('let $|x := 1 return $x', 'y'), 'let $y := 1 return $y');
  assert.equal(rename('let $x := 1 return (let $x| := 2 return $x), $x', 'y'), 'let $x := 1 return (let $y := 2 return $y), $x');   // the inner one only
  assert.equal(rename('declare function local:f($|a) { $a + 1 }; 1', 'bb'), 'declare function local:f($bb) { $bb + 1 }; 1');   // a parameter
  assert.equal(rename('declare variable $g := 1; declare function local:f() { $g| }; $g', 'h'), 'declare variable $h := 1; declare function local:f() { $h }; $h');
});

test('functions: the name without its prefix, for the arity of the declaration', () => {
  assert.equal(rename('declare function local:|f($a) { local:f($a) }; local:f(1), local:f#1', 'g'), 'declare function local:g($a) { local:g($a) }; local:g(1), local:g#1');
  assert.equal(rename('declare function local:f($a) { 1 }; declare function local:f($a, $b) { 2 }; local:f(1), local:f|(1, 2)', 'g'),
    'declare function local:f($a) { 1 }; declare function local:g($a, $b) { 2 }; local:f(1), local:g(1, 2)');
  assert.equal(rename('declare namespace p = "urn:p"; declare function p:f() { 1 }; p:|f()', 'g'), 'declare namespace p = "urn:p"; declare function p:g() { 1 }; p:g()');
});

test('types: the uses of the name, and the calls of its constructor function', () => {
  assert.equal(rename('declare type local:t as xs:integer; 1 instance of local:|t, local:t(1)', 'u'), 'declare type local:u as xs:integer; 1 instance of local:u, local:u(1)');
});

test('a new name is refused if it is no name, or taken, or the text has syntax errors', () => {
  assert.match(rename('let $|x := 1 return $x', 'a b')!, /^error: Not a valid name/);
  assert.match(rename('let $|x := 1 return $x', '1a')!, /^error: Not a valid name/);
  assert.match(rename('let $|x := 1 return $x', 'p:y')!, /^error: Not a valid name/);
  assert.match(rename('declare function local:|f($a) { 1 }; declare function local:g($b) { 2 }; 1', 'g')!, /^error: A function with this name is declared already/);
  assert.equal(rename('declare function local:|f($a) { 1 }; declare function local:g($b, $c) { 2 }; 1', 'g')!.includes('error'), false);   // another arity
  assert.match(rename('declare variable $|g := 1; declare variable $h := 2; 1', 'h')!, /^error: A variable with this name is declared already/);
  assert.match(rename('let $|x := 1 return $x +', 'y')!, /^error: The module has syntax errors/);
});

test('a variable is not renamed so that it captures, or is captured', () => {
  assert.match(rename('let $x := 1 return (let $|y := 2 return $x + $y)', 'x')!, /^error: The new name is used in the scope/);   // $x would be bound to the inner variable
  assert.match(rename('let $|y := 1 return (let $x := 2 return $y)', 'x')!, /^error: Another variable with this name is in scope/);   // the use of $y would be bound to the inner $x
  assert.equal(rename('let $|y := 1 return (let $x := 2 return $x)', 'x'), 'let $x := 1 return (let $x := 2 return $x)');   // nothing is captured: the inner one wins as before
  assert.equal(rename('let $x := 1 return (let $|y := 2 return $y)', 'z'), 'let $x := 1 return (let $z := 2 return $z)');
  assert.match(rename('let $|y := 1 return $y + $undeclared', 'undeclared')!, /^error: The new name is used in the scope/);
});

test('the constructor function of a type is a function of its name', () => {
  const type = 'declare type local:t as xs:integer; ';
  assert.match(rename(type + 'declare function local:u($v) { 1 }; 1 instance of local:|t', 'u')!, /^error: A function with this name is declared already/);
  assert.match(rename(type + 'declare function local:|u($v) { 1 }; 1', 't')!, /^error: A type with this name is declared already/);
  assert.equal(rename(type + 'declare function local:|u($v) { 1 }; 1', 'w')!.includes('error'), false);
  assert.match(rename(type + 'declare type local:u as xs:string; 1 instance of local:|t', 'u')!, /^error: A type with this name is declared already./);
});

test('calls that stay as they are must not change what they call', () => {
  // abs(-2) is the built-in function now, and would be the renamed one
  assert.match(rename('declare function |f($x) { $x + 100 }; abs(-2), f(1)', 'abs')!, /^error: A call or reference of this name that stays as it is/);
  assert.equal(rename('declare function |f($x, $y) { 1 }; abs(-2), f(1, 2)', 'abs'), 'declare function abs($x, $y) { 1 }; abs(-2), abs(1, 2)');   // another arity: no built-in is called
  assert.match(rename('declare type local:|t as xs:integer; local:u(1)', 'u')!, /^error: A call or reference of this name that stays as it is/);   // it would call the constructor
  assert.equal(rename('declare type local:|t as xs:integer; local:u(1, 2)', 'u')!.includes('error'), false);   // a constructor takes no more than one argument
});

test('a type and a function may share a name where the arities of the constructor do not meet theirs', () => {
  const type = 'declare type local:t as xs:integer; ';
  assert.equal(rename(type + 'declare function local:|g($a, $b) { $a + $b }; 1', 't'), type + 'declare function local:t($a, $b) { $a + $b }; 1');
  assert.equal(rename('declare type local:|u as xs:integer; declare function local:t($a, $b) { 1 }; 1', 't'), 'declare type local:t as xs:integer; declare function local:t($a, $b) { 1 }; 1');
  assert.match(rename(type + 'declare function local:|g($a) { $a }; 1', 't')!, /^error: A type with this name/);   // one argument: the constructor
  assert.match(rename(type + 'declare function local:|g($a, $b := 1) { $a }; 1', 't')!, /^error: A type with this name/);   // may be called with one
});

test('a call of the constructor function renames the type', () => {
  assert.equal(rename('declare type local:t as xs:integer; local:|t(1), 1 instance of local:t', 'u'), 'declare type local:u as xs:integer; local:u(1), 1 instance of local:u');
  const text = 'declare type local:t as xs:integer; local:t(1)', target = renameTarget(analyze(text), text.lastIndexOf('local:t') + 7)!;
  assert.equal(text.slice(target.begin, target.end), 't');
});

test('the new name may be any NCName', () => {
  for (const name of ['a' + String.fromCharCode(0xB7) + 'b', 'a' + String.fromCharCode(0x301), String.fromCharCode(0xE1), '_a-b.c1', String.fromCodePoint(0x10400) + 'x'])
    assert.equal(rename('let $|x := 1 return $x', name), `let $${name} := 1 return $${name}`, name);
  for (const name of ['', '-a', '.a', '1a', 'a:b', 'a b', String.fromCharCode(0xB7) + 'a'])
    assert.match(rename('let $|x := 1 return $x', name)!, /^error: Not a valid name/, JSON.stringify(name));
});

test('only what the module declares can be renamed', () => {
  assert.equal(rename('|abs(1)', 'g'), undefined);   // built-in
  assert.equal(rename('$|undeclared', 'g'), undefined);
  assert.equal(rename('for $x in 1 return |1', 'g'), undefined);
  const text = 'let $total := 1 return $total';
  const target = renameTarget(analyze(text), text.lastIndexOf('$total') + 2)!;
  assert.deepEqual([text.slice(target.begin, target.end), target.name], ['total', 'total']);   // without the `$`
  const prefixed = 'declare function local:calc() { 1 }; local:calc()';
  const call = renameTarget(analyze(prefixed), prefixed.lastIndexOf('local:calc') + 1)!;
  assert.equal(prefixed.slice(call.begin, call.end), 'calc');   // without the prefix
  assert.equal(renameTarget(analyze('abs(1)'), 1), undefined);
});

test('names that an element writes with a prefix of its own are renamed with the others', () => {
  const prolog = 'declare namespace q = "urn:p"; declare function q:f() { 1 }; ';
  const element = '<a xmlns:p="urn:p">{ p:f() }</a>';
  assert.equal(rename(prolog + 'q:|f(), ' + element, 'g'), prolog.replace('q:f', 'q:g') + 'q:g(), ' + element.replace('p:f', 'p:g'));
  assert.equal(rename(prolog + 'q:f(), <a xmlns:p="urn:p">{ p:|f() }</a>', 'g'), prolog.replace('q:f', 'q:g') + 'q:g(), ' + element.replace('p:f', 'p:g'));   // from the use in the element
  // another URI for the prefix of the element: not a use
  assert.equal(rename(prolog + 'q:|f(), <a xmlns:p="urn:other">{ p:f() }</a>', 'g'), prolog.replace('q:f', 'q:g') + 'q:g(), <a xmlns:p="urn:other">{ p:f() }</a>');
  // a computed declaration: a name in it may be a use, which cannot be told
  assert.match(rename(prolog + 'q:|f(), <a xmlns:p="{ 1 }">{ p:f() }</a>', 'g')!, /^error: A name in an element that declares a namespace with a computed value/);
});

test('a type is not renamed where a call of a computed namespace may be its constructor', () => {
  const type = 'declare namespace q = "urn:p"; declare type q:t as xs:integer; ';
  assert.match(rename(type + '1 instance of q:|t, <a xmlns:p="{ 1 }">{ p:t(1) }</a>', 'u')!, /^error: A name in an element that declares a namespace with a computed value/);
  assert.equal(rename(type + '1 instance of q:|t, <a xmlns:p="{ 1 }">{ p:s(1) }</a>', 'u')!.includes('error'), false);   // another name
});

test('a record: the type and the calls of its function are renamed together, from either', () => {
  const declared = 'declare record local:c(r); ';
  assert.equal(rename(declared + 'declare variable $v as local:c := local:c(1); local:|c(2)', 'd'),
    'declare record local:d(r); declare variable $v as local:d := local:d(1); local:d(2)');
  assert.equal(rename(declared.replace('local:c', 'local:|c') + 'declare variable $v as local:c := local:c(1); local:c(2)', 'd'),
    'declare record local:d(r); declare variable $v as local:d := local:d(1); local:d(2)');
});

test('a record: the new name must not give its constructor function the arity of another function of that name', () => {
  const record = 'declare record local:a(x, y := 1); ';
  const error = (marked: string, name: string) => rename(marked, name)?.startsWith('error: ');
  assert.ok(error(record + 'declare function local:b($x, $y) { 1 }; local:|a(1, 2)', 'b'));   // overlaps 1-2
  assert.ok(error(record + 'declare function local:b($x) { 1 }; local:|a(1)', 'b'));
  assert.ok(!error(record + 'declare function local:b($x, $y, $z) { 1 }; local:|a(1)', 'b'));   // three arguments: apart
  // and the other way round: a function renamed to the name of a record
  assert.ok(error('declare record local:b(x, y); declare function local:|a($x, $y) { 1 }; 1', 'b'));
  assert.ok(!error('declare record local:b(x, y); declare function local:|a($x) { 1 }; 1', 'b'));
});

test('a type without a constructor function takes no arity from a function of its name', () => {
  const type = 'declare type local:t as map(*); ';
  assert.equal(rename(type + 'declare function local:|f($a := 1) { $a }; local:f()', 't'), type + 'declare function local:t($a := 1) { $a }; local:t()');
  assert.equal(rename('declare type local:|u as map(*); declare function local:t($a := 1) { $a }; local:t()', 't'),
    'declare type local:t as map(*); declare function local:t($a := 1) { $a }; local:t()');
  // nor its calls: a call of the name is not one of a constructor function
  assert.equal(rename('declare type local:|t as map(*); local:t(a := 1)', 'u'), 'declare type local:u as map(*); local:t(a := 1)');
});

test('a record with inherited fields that are not known may collide with a function of any arity', () => {
  const record = 'declare namespace b = "base"; declare record local:r extends b:p(); declare function local:f($a, $b) { 0 }; 1';
  assert.match(rename(record.replace('local:r', 'local:|r'), 'f')!, /^error: A function with this name is declared already/);
  assert.match(rename(record.replace('local:f', 'local:|f'), 'r')!, /^error: A type with this name is declared already/);
});
