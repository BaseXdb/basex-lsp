import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mayBeJavaClass } from '../src/java.ts';
import { uriToPath } from '../src/uri.ts';

test('the path of a namespace in the repository follows the rule of BaseX', () => {
  assert.equal(uriToPath('http://basex.org/modules/foo'), 'org/basex/modules/foo');
  assert.equal(uriToPath('http://example.com/a.b/c'), 'com/example/a/b/c');   // dots of the path become slashes
  assert.equal(uriToPath('http://example.com/'), 'com/example/index');
  assert.equal(uriToPath('http://example.com'), 'com/example/index');
  assert.equal(uriToPath('http://host:8080/m'), 'host-8080/m');               // special characters become dashes
  assert.equal(uriToPath('urn:x:y'), 'urn/x/y');                              // opaque URIs
  assert.equal(uriToPath('urn:isbn:0-12'), 'urn/isbn/0-12');
  assert.equal(uriToPath('http://example.com/a b'), 'http-/example.com/a-b'); // not a valid URI: used as it is
  assert.equal(uriToPath('http://example.com/ü'), 'com/example/-');
  assert.equal(uriToPath(''), 'index');
});

test('uriToPath gives what BaseX gives, for the URIs in uri2path.json (produced by running Strings.uri2path in Java)', () => {
  const cases: [string, string][] = JSON.parse(readFileSync(new URL('./uri2path.json', import.meta.url), 'utf8'));
  const differences = cases.filter(([uri, path]) => uriToPath(uri) !== path).map(([uri, path]) => `${JSON.stringify(uri)}: ${uriToPath(uri)} instead of ${path}`);
  assert.deepEqual(differences, []);
  assert.ok(cases.length > 50);
});

test('whether a namespace may be a Java class follows from the path that BaseX makes of it (the data of uri2path.json)', () => {
  const cases: [string, string][] = JSON.parse(readFileSync(new URL('./uri2path.json', import.meta.url), 'utf8'));
  /** The class name that `Strings.uriToClasspath` makes of the path, as far as it is a valid name: periods of the path are separators as well. */
  const validClass = (path: string) => {
    const parts = path.replaceAll('/', '.').split('.');
    const last = parts.pop()!.replace(/-+(.?)/g, (_, c: string) => c.toUpperCase());
    return parts.every(p => /^[A-Za-z_][A-Za-z0-9_]*$/.test(p)) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(last);
  };
  const differences = cases.filter(([uri, path]) => uri !== '' && !uri.startsWith('java:') && mayBeJavaClass(uri) !== validClass(path))
    .map(([uri, path]) => `${JSON.stringify(uri)} (${path}): ${mayBeJavaClass(uri)}`);
  assert.deepEqual(differences, []);
  assert.ok(cases.filter(([uri, path]) => validClass(path) && uri !== '').length > 5 && cases.filter(([, path]) => !validClass(path)).length > 5, 'both kinds');
});
