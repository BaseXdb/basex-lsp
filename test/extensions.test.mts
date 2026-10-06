import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { XQUERY_SUFFIXES } from '../packages/server/src/repository.ts';
import { tokenTypes } from '../packages/core/src/model.ts';

test('the extensions that the editors associate with XQuery are the suffixes of BaseX', () => {
  const expected = XQUERY_SUFFIXES.map(suffix => suffix.slice(1));
  const manifest = JSON.parse(readFileSync('editors/vscode/package.json', 'utf8'));
  assert.deepEqual(manifest.contributes.languages[0].extensions.map((e: string) => e.slice(1)), expected);   // VS Code
  const plugin = readFileSync('editors/eclipse/plugin.xml', 'utf8');
  assert.deepEqual(/file-extensions="([^"]*)"/.exec(plugin)![1].split(','), expected);                         // Eclipse: the content type
  assert.deepEqual(/(?<![-\w])extensions="([^"]*)"/.exec(plugin)![1].split(','), expected);                     // Eclipse: the editor
  const readme = readFileSync('README.md', 'utf8');
  assert.ok(readme.includes(`the extensions \`${XQUERY_SUFFIXES.join(' ')}\``), 'README lists the suffixes');
});

test('what the build copies into the VS Code extension equals its source', () => {
  for (const [source, copy] of [
    ['assets/language-configuration.json', 'editors/vscode/language-configuration.json'],
    ['assets/media/basex.png', 'editors/vscode/media/basex.png'],
    ['LICENSE', 'editors/vscode/LICENSE'],
    ['LICENSES', 'editors/vscode/LICENSES'],
  ]) {
    assert.ok(existsSync(copy), `${copy} is missing: run npm run build`);
    assert.ok(readFileSync(source).equals(readFileSync(copy)), `${copy} differs from ${source}`);
  }
});

test('the VS Code extension maps token types of the server to the scopes of tags, and only to those that the server has', () => {
  const manifest = JSON.parse(readFileSync('editors/vscode/package.json', 'utf8'));
  const [{ language, scopes }] = manifest.contributes.semanticTokenScopes;
  assert.equal(language, 'xquery');
  assert.deepEqual(scopes, { macro: ['punctuation.definition.tag'], class: ['entity.name.tag'] });
  for (const type of Object.keys(scopes)) assert.ok((tokenTypes as readonly string[]).includes(type), type);
});
