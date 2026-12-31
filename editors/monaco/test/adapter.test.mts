// The adapter against a stand-in for Monaco, which needs a DOM: what is registered, and what the providers make of the analysis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type * as M from 'monaco-editor';
import { tokenTypes } from '@basex/core';
import { XQUERY_SUFFIXES } from '../../../packages/server/src/repository.ts';
import { registerXQuery } from '../src/index.ts';

/** A text model, as far as the adapter uses one; its line breaks are one character. */
function model(text: string, language = 'xquery') {
  let version = 1;
  const listeners = { content: [] as (() => void)[], language: [] as (() => void)[] };
  const listen = (list: (() => void)[]) => (listener: () => void) => {
    list.push(listener);
    return { dispose: () => { list.splice(list.indexOf(listener), 1); } };
  };
  const m = {
    uri: 'inmemory://model',
    getValue: () => text,
    getValueLength: () => text.length,
    getVersionId: () => version,
    getLanguageId: () => language,
    getPositionAt(offset: number) {
      const lines = text.slice(0, offset).split('\n');
      return { lineNumber: lines.length, column: lines.at(-1)!.length + 1 };
    },
    getOffsetAt: (p: { lineNumber: number; column: number }) =>
      text.split('\n').slice(0, p.lineNumber - 1).reduce((n, line) => n + line.length + 1, 0) + p.column - 1,
    listeners,
    onDidChangeContent: listen(listeners.content),
    onDidChangeLanguage: listen(listeners.language),
    setValue(value: string) { text = value; version++; listeners.content.forEach(l => l()); },
    setLanguage(value: string) { language = value; listeners.language.forEach(l => l()); },
  };
  return m;
}

/** Monaco, as far as the adapter uses it: it records what is registered, and the markers of each model. */
function fakeMonaco(...models: ReturnType<typeof model>[]) {
  const registered: Record<string, any> = {}, markers = new Map<unknown, any[]>(), created: ((m: any) => void)[] = [], disposed: ((m: any) => void)[] = [];
  const kinds = new Proxy({}, { get: (_, name) => name });
  const languages = new Proxy({ CompletionItemKind: kinds, SymbolKind: kinds, FoldingRangeKind: kinds, CompletionItemInsertTextRule: kinds } as Record<string, any>, {
    get: (target, name: string) => target[name] ?? ((...args: any[]) => {
      registered[name] = args.at(-1);
      return { dispose: () => { delete registered[name]; } };
    }),
  });
  class Emitter {
    listeners: (() => void)[] = [];
    event = (listener: () => void) => { this.listeners.push(listener); return { dispose() {} }; };
    fire() { this.listeners.forEach(l => l()); }
    dispose() { this.listeners.length = 0; }
  }
  const monaco = {
    languages, Emitter,
    Range: {
      fromPositions: (a: { lineNumber: number; column: number }, b: { lineNumber: number; column: number }) =>
        ({ startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column }),
    },
    MarkerSeverity: kinds, MarkerTag: kinds,
    editor: {
      setModelMarkers: (m: unknown, _: string, list: any[]) => markers.set(m, list),
      getModels: () => models,
      onWillDisposeModel: (listener: (m: any) => void) => { disposed.push(listener); return { dispose: () => { disposed.length = 0; } }; },
      onDidCreateModel: (listener: (m: any) => void) => { created.push(listener); return { dispose: () => { created.length = 0; } }; },
    },
  } as unknown as typeof M;
  return { monaco, registered, create: (m: ReturnType<typeof model>) => { models.push(m); created.forEach(l => l(m)); }, close: (m: ReturnType<typeof model>) => { disposed.forEach(l => l(m)); }, messages: (m: unknown) => (markers.get(m) ?? []).map(x => x.message) };
}

test('the language has the suffixes of BaseX', () => {
  const { monaco, registered } = fakeMonaco();
  registerXQuery(monaco);
  assert.deepEqual([...registered.register.extensions].sort(), [...XQUERY_SUFFIXES].sort());
});

test('models are marked, when they are there and when they are created and changed', () => {
  const before = model('$a'), { monaco, create, messages } = fakeMonaco(before);
  registerXQuery(monaco);
  assert.deepEqual(messages(before), ['Undeclared variable: $a.']);
  const after = model('$b');
  create(after);
  assert.deepEqual(messages(after), ['Undeclared variable: $b.']);
  after.setValue('1');
  assert.deepEqual(messages(after), []);
});

test('the marks go away with the language, and with the registration', () => {
  const m = model('$a'), { monaco, messages } = fakeMonaco(m);
  const registration = registerXQuery(monaco);
  m.setLanguage('plaintext');
  assert.deepEqual(messages(m), []);
  m.setValue('$b');
  assert.deepEqual(messages(m), []);
  m.setLanguage('xquery');
  assert.deepEqual(messages(m), ['Undeclared variable: $b.']);
  registration.dispose();
  assert.deepEqual(messages(m), []);
});

test('a document that is too long is not analyzed, and that is said', () => {
  const m = model('$undeclared'), { monaco, registered, messages } = fakeMonaco(m);
  const registration = registerXQuery(monaco, { maxAnalysisLength: 5 });
  assert.match(messages(m).join(), /more than the 5 that are analyzed/);
  assert.equal(registered.registerDocumentSemanticTokensProvider.provideDocumentSemanticTokens(m).data.length, 0);
  assert.deepEqual(registered.registerCompletionItemProvider.provideCompletionItems(m, { lineNumber: 1, column: 3 }).suggestions, []);
  m.setValue('$a');
  assert.deepEqual(messages(m), ['Undeclared variable: $a.']);
  registration.dispose();
});

test('the outline has the declarations of the prolog', () => {
  const { monaco } = fakeMonaco();
  const outline = registerXQuery(monaco).outline(model('declare variable $v := 1; $v') as unknown as M.editor.ITextModel);
  assert.deepEqual(outline.map(d => [d.kind, d.name]), [['variable', '$v']]);
});

test('the semantic tokens are relative to each other, by the legend of the core', () => {
  const { monaco, registered } = fakeMonaco();
  registerXQuery(monaco);
  const { data } = registered.registerDocumentSemanticTokensProvider.provideDocumentSemanticTokens(model('let $a := 1\nreturn $a'));
  const tokens: [number, number, string][] = [];
  for (let i = 0, line = 0, start = 0; i < data.length; i += 5) {
    start = data[i] ? data[i + 1] : start + data[i + 1];
    line += data[i];
    tokens.push([line, start, tokenTypes[data[i + 3]]]);
  }
  assert.deepEqual(tokens.filter(t => t[2] === 'variable'), [[0, 4, 'variable'], [1, 7, 'variable']]);
});

test('a function is proposed with placeholders for its parameters', () => {
  const { monaco, registered } = fakeMonaco();
  registerXQuery(monaco);
  const { suggestions } = registered.registerCompletionItemProvider.provideCompletionItems(model('upper-c'), { lineNumber: 1, column: 8 });
  const upper = suggestions.find((s: any) => s.label === 'upper-case');
  assert.equal(upper.insertText, 'upper-case(${1:\\$value})$0');
  assert.equal(upper.insertTextRules, 'InsertAsSnippet');
  assert.equal(upper.range.startColumn, 1);
});

test('rename changes the declaration and the uses', () => {
  const { monaco, registered } = fakeMonaco();
  registerXQuery(monaco);
  const { edits } = registered.registerRenameProvider.provideRenameEdits(model('let $a := 1\nreturn $a'), { lineNumber: 2, column: 9 }, 'b');
  assert.deepEqual(edits.map((e: any) => [e.textEdit.range.startLineNumber, e.textEdit.range.startColumn, e.textEdit.text]), [[1, 6, 'b'], [2, 9, 'b']]);
});

test('recolor tells Monaco that the colours have changed', () => {
  const { monaco, registered } = fakeMonaco();
  const xquery = registerXQuery(monaco);
  let told = 0;
  registered.registerDocumentSemanticTokensProvider.onDidChange(() => told++);
  xquery.recolor();
  assert.equal(told, 1);
});

test('the surrounding pairs are given in the form of Monaco, which wraps a selection with them', () => {
  const { monaco, registered } = fakeMonaco();
  registerXQuery(monaco);
  const pairs = registered.setLanguageConfiguration.surroundingPairs;
  assert.deepEqual(pairs.map((p: { open: string; close: string }) => p.open + p.close), ['()', '[]', '{}', '""', "''"]);
});

test('a model that is closed, and every model once the registration is disposed, is no longer listened to', () => {
  const first = model('$a'), second = model('$b');
  const { monaco, close } = fakeMonaco(first, second);
  const xquery = registerXQuery(monaco);
  const listening = (m: ReturnType<typeof model>) => m.listeners.content.length + m.listeners.language.length;
  assert.equal(listening(first), 2);
  close(first);
  assert.deepEqual([listening(first), listening(second)], [0, 2]);
  xquery.dispose();
  assert.equal(listening(second), 0);
});

test('a declared function has the line of its definition, where a built-in one has the link to its documentation', () => {
  const { monaco, registered } = fakeMonaco();
  registerXQuery(monaco);
  const m = model('(: a\n   comment :)\ndeclare function local:f($a) { $a };\nlocal:f(upper-case("a"))') as unknown as M.editor.ITextModel;
  const at = (column: number) => ({ lineNumber: 4, column }) as M.Position;
  const hover = (column: number) => registered.registerHoverProvider.provideHover(m, at(column)).contents[0].value;
  const help = (column: number) => registered.registerSignatureHelpProvider.provideSignatureHelp(m, at(column)).value.signatures[0].documentation.value;
  assert.match(hover(3), /\nDefinition: line 3$/);
  assert.match(hover(10), /\n\[Documentation\]\(https:/);
  assert.equal(help(9), 'Definition: line 3');
  assert.match(help(21), /^\[Documentation\]\(https:/);
  const completion = registered.registerCompletionItemProvider.provideCompletionItems(m, at(6)).suggestions
    .find((s: { label: string }) => s.label.startsWith('local:f'));
  assert.match(completion.documentation.value, /\nDefinition: line 3$/);
  assert.equal(registered.registerFoldingRangeProvider.provideFoldingRanges(m)[0].kind, 'Comment');
});

test('the marks of a model go with it, as Monaco keeps them for a model that is not one in memory', () => {
  const m = model('$nope');
  const { monaco, close, messages } = fakeMonaco(m);
  registerXQuery(monaco);
  assert.equal(messages(m).length, 1);
  close(m);
  assert.deepEqual(messages(m), []);
});
