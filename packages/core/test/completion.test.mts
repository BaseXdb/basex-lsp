import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.ts';
import { maskedOf } from '../src/calls.ts';
import { completionsAt } from '../src/completion.ts';

/** The proposals at the `|` of a text, with the begin of the word they replace. */
function complete(marked: string) {
  const offset = marked.indexOf('|'), text = marked.replace('|', '');
  const lines = text.split('\n'), analysis = analyze(text);
  const masked = maskedOf(analysis, (line, character) => lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0) + character);
  const found = completionsAt(text, analysis, masked, offset);
  return found && { begin: found.begin, items: found.items, labels: found.items.map(i => i.label) };
}

/** What an editor inserts for a snippet: placeholders show their default, `$0` is the cursor, a backslash escapes. */
function expand(snippet: string): string {
  let out = '', depth = 0;
  for (let i = 0; i < snippet.length; i++) {
    const c = snippet[i];
    if (c === '\\') out += snippet[++i];
    else if (c === '$' && snippet[i + 1] === '{') { depth++; i += snippet.indexOf(':', i) - i; }   // `${n:`
    else if (c === '$') i++;   // `$0`
    else if (c === '}' && depth > 0) depth--;
    else out += c;
  }
  return out;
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
  assert.match(get.documentation!, /^```xquery\ndb:get\(/);   // the signature as in the hover
  assert.match(get.documentation!, /Documentation/);
  assert.equal(get.insert, 'db:get(${1:\\$database})$0');   // the required parameters
  assert.equal(complete('pi|')!.items.find(i => i.label === 'math:pi')!.insert, 'math:pi($0)');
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
  assert.equal(found.items[0].insert, 'local:f(${1:\\$a})$0');   // only the required parameters
  assert.equal(found.items[0].documentation, '```xquery\nlocal:f($a, $b := 1)\n```');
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
  assert.equal(prefixed.items[0].insert, 'local:f(${1:\\$p:name})$0');
  const qualified = complete('declare function local:g($Q{urn:p}name) { 1 };\nlocal:|')!;
  assert.equal(qualified.items[0].insert, 'local:g(${1:\\$Q{urn:p\\}name})$0');   // `}` is escaped in the placeholder
  assert.equal(expand(qualified.items[0].insert), 'local:g($Q{urn:p}name)');
  // a function named by URI is offered under the prefix of its namespace
  const named = complete('declare namespace p = "urn:p"; declare function Q{urn:p}f($a) { 1 };\np:|')!;
  assert.deepEqual(named.labels, ['p:f']);
  assert.equal(named.items[0].insert, 'p:f(${1:\\$a})$0');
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
