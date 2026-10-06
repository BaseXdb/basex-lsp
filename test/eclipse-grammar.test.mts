import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ECLIPSE_SCOPE, eclipseGrammar } from '../scripts/eclipse-grammar.mjs';

const vscode = readFileSync('editors/vscode/syntaxes/xquery.tmLanguage.json', 'utf8');
const plugin = readFileSync('editors/eclipse/plugin.xml', 'utf8');

test('the grammar of the Eclipse plugin is the one of VS Code, under the scope name that plugin.xml registers', () => {
  const grammar = JSON.parse(eclipseGrammar(vscode));
  assert.equal(grammar.scopeName, ECLIPSE_SCOPE);
  assert.equal(/<grammar scopeName="([^"]+)"/.exec(plugin)![1], ECLIPSE_SCOPE);
  assert.equal(/<scopeNameContentTypeBinding scopeName="([^"]+)"/.exec(plugin)![1], ECLIPSE_SCOPE);
  assert.deepEqual({ ...grammar, scopeName: '' }, { ...JSON.parse(vscode), scopeName: '' });   // nothing else differs
});

test('the grammar marks strings and comments by the scope names from which TM4E derives token types', () => {
  // the language configuration does not close a delimiter inside a string or a comment, as the token type says: TM4E takes it from the scope name like this
  const standardTokenType = /\b(comment|string|regex|meta\.embedded)\b/;
  const scopes = new Set<string>();
  JSON.stringify(JSON.parse(vscode), (key, value) => { if (key === 'name' && typeof value === 'string') scopes.add(value); return value; });
  for (const scope of ['meta.string.xquery', 'meta.comment.xquery']) assert.ok(scopes.has(scope) && standardTokenType.test(scope), scope);
  // and no scope that a theme colours: these start with `meta`
  for (const scope of [...scopes].filter(s => s.includes('.'))) assert.ok(scope.startsWith('meta.'), scope);
});
