import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/** The packages keep to what they may import: the platform-specific code stays apart, and the core depends on nothing. */
const rules: { folder: string; description: string; allowed: (specifier: string) => boolean; shared?: string[] }[] = [
  {
    folder: 'packages/core/src', description: 'the core imports only its own files (no Node, no DOM, no other package)',
    allowed: s => s.startsWith('.'),
  },
  {
    folder: 'packages/server/src', description: 'the server imports its own files, the core, Node, and the LSP libraries',
    allowed: s => s.startsWith('.') || s === '@basex/core' || s.startsWith('node:') || s.startsWith('vscode-languageserver'),
  },
  {
    folder: 'editors/vscode/src', description: 'the VS Code client imports its own files, Node, and the VS Code libraries',
    allowed: s => s.startsWith('.') || s.startsWith('node:') || s === 'vscode' || s.startsWith('vscode-languageclient'),
  },
  {
    folder: 'editors/codemirror/src', description: 'the CodeMirror package imports its own files, the core, CodeMirror and Lezer',
    allowed: s => s.startsWith('.') || s === '@basex/core' || s.startsWith('@codemirror/') || s.startsWith('@lezer/'),
  },
  {
    folder: 'editors/monaco/src', description: 'the Monaco package imports its own files, the core, Monaco, and the shared language configuration',
    allowed: s => s.startsWith('.') || s === '@basex/core' || s === 'monaco-editor',
    shared: ['../../../assets/language-configuration.json'],
  },
  {
    folder: 'editors/basex-cm6/src', description: 'the DBA editor imports its own files, the CodeMirror package, CodeMirror, Lezer, and its theme',
    allowed: s => s.startsWith('.') || s === '@basex/codemirror-lang-xquery' || s === '@fsegurai/codemirror-theme-bundle' || s.startsWith('@codemirror/') || s.startsWith('@lezer/'),
  },
  {
    folder: 'apps/web', description: 'the playgrounds import their own files, the core, the CodeMirror and Monaco packages, the two editors, and themes',
    allowed: s => s.startsWith('.') || s === '@basex/core' || s === '@basex/codemirror-lang-xquery' || s === 'basex-cm6/xml-markdown' || s === 'codemirror' || s === '@basex/monaco-xquery' || s === 'monaco-editor' || s.startsWith('monaco-themes/themes/') || s === '@fsegurai/codemirror-theme-bundle' || s.startsWith('@codemirror/') || s.startsWith('@lezer/'),
  },
];

const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (e.name === 'out' || e.name === 'node_modules' ? [] : files(join(folder, e.name))) : /\.(ts|mts)$/.test(e.name) ? [join(folder, e.name)] : []);

/** The modules that a file imports or re-exports from, at the start of a line (not what looks like one inside a string). */
const specifiers = (file: string) => [...readFileSync(file, 'utf8').matchAll(/^(?:import|export)\b[^;'"]*?\bfrom\s+'([^']+)'|^import\s+'([^']+)'|\bimport\(\s*'([^']+)'/gm)]
  .map(m => m[1] ?? m[2] ?? m[3]);

for (const { folder, description, allowed, shared = [] } of rules) {
  test(description, () => {
    const violations = files(folder).flatMap(file => specifiers(file).flatMap(specifier => {
      if (shared.includes(specifier)) return [];
      if (!allowed(specifier)) return [`${file}: ${specifier}`];
      // a relative import stays inside the folder
      if (specifier.startsWith('.') && relative(folder, resolve(join(file, '..'), specifier)).startsWith('..')) return [`${file}: ${specifier} leaves ${folder}`];
      return [];
    }));
    assert.deepEqual(violations, []);
  });
}
