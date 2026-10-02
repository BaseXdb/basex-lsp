import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tokenTypes } from '../src/tokenizer.ts';

/** Minimal JSON-RPC client over stdio, talking to the bundled server (run `npm run build` first). */
function start() {
  const p = spawn(process.execPath, ['out/server.js', '--stdio']);
  const pending = new Map<number, (result: any) => void>();
  const notifications: { method: string; params: any }[] = [];
  const waiting: (() => void)[] = [];
  let buf = Buffer.alloc(0);
  p.stdout.on('data', d => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const sep = buf.indexOf('\r\n\r\n');
      if (sep < 0) return;
      const len = Number(/Content-Length: (\d+)/i.exec(buf.subarray(0, sep).toString())![1]);
      if (buf.length < sep + 4 + len) return;
      const msg = JSON.parse(buf.subarray(sep + 4, sep + 4 + len).toString());
      buf = buf.subarray(sep + 4 + len);
      if (msg.id !== undefined) pending.get(msg.id)?.(msg.result);
      else { notifications.push(msg); waiting.splice(0).forEach(w => w()); }
    }
  });
  const send = (m: object) => {
    const s = JSON.stringify({ jsonrpc: '2.0', ...m });
    p.stdin.write(`Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`);
  };
  let id = 0;
  const request = (method: string, params: object) =>
    new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no response to ${method}`)), 5000);
      pending.set(++id, r => { clearTimeout(timer); resolve(r); });
      send({ id, method, params });
    });
  /** The next not yet consumed notification of the given method. */
  const notification = (method: string) => new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${method}`)), 5000);
    const check = () => {
      const i = notifications.findIndex(n => n.method === method);
      if (i < 0) return false;
      clearTimeout(timer);
      resolve(notifications.splice(i, 1)[0].params);
      return true;
    };
    if (!check()) waiting.push(function retry() { if (!check()) waiting.push(retry); });
  });
  return { send, request, notification, stop: () => p.kill() };
}

test('initialize advertises semantic tokens; full request returns tokens', async () => {
  const s = start();
  try {
    const init = await s.request('initialize', { processId: null, rootUri: null, capabilities: {} });
    assert.deepEqual(init.capabilities.semanticTokensProvider.legend.tokenTypes, tokenTypes);

    s.send({ method: 'initialized', params: {} });
    const uri = 'file:///a.xq';
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text: 'let $x := 1 return $x' } } });
    const tokens = await s.request('textDocument/semanticTokens/full', { textDocument: { uri } });
    // delta-encoded [line, start, length, type, modifiers]: `let`, `$x`, `:=`, `1`, `return`, `$x`
    const [k, v, o, n] = ['keyword', 'variable', 'operator', 'number'].map(t => tokenTypes.indexOf(t as never));
    assert.deepEqual(tokens.data, [0, 0, 3, k, 0, 0, 4, 2, v, 0, 0, 3, 2, o, 0, 0, 3, 1, n, 0, 0, 2, 6, k, 0, 0, 7, 2, v, 0]);
  } finally {
    s.stop();
  }
});

test('diagnostics are published on open and change, and cleared on fix and close', async () => {
  const s = start();
  try {
    await s.request('initialize', { processId: null, rootUri: null, capabilities: {} });
    s.send({ method: 'initialized', params: {} });
    const uri = 'file:///b.xq', textDocument = { uri, version: 2 };
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text: 'let $x :=\n' } } });
    const opened = await s.notification('textDocument/publishDiagnostics');
    assert.equal(opened.diagnostics.length, 1);
    assert.deepEqual(opened.diagnostics[0].range, { start: { line: 0, character: 8 }, end: { line: 0, character: 9 } });
    assert.equal(opened.diagnostics[0].code, 'XPST0003');
    assert.equal(opened.diagnostics[0].message, 'Unexpected end of query');

    s.send({ method: 'textDocument/didChange', params: { textDocument, contentChanges: [{ text: 'let $x := 1 return $x' }] } });
    assert.deepEqual((await s.notification('textDocument/publishDiagnostics')).diagnostics, []);

    s.send({ method: 'textDocument/didChange', params: { textDocument: { uri, version: 3 }, contentChanges: [{ text: '1 2' }] } });
    assert.equal((await s.notification('textDocument/publishDiagnostics')).diagnostics.length, 1);
    s.send({ method: 'textDocument/didClose', params: { textDocument: { uri } } });
    assert.deepEqual((await s.notification('textDocument/publishDiagnostics')).diagnostics, []);
  } finally {
    s.stop();
  }
});

test('document symbols list the declarations', async () => {
  const s = start();
  try {
    await s.request('initialize', { processId: null, rootUri: null, capabilities: {} });
    s.send({ method: 'initialized', params: {} });
    const uri = 'file:///c.xq';
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text: 'declare variable $v := 1;\ndeclare function local:f() { $v };\nlocal:f()' } } });
    const symbols = await s.request('textDocument/documentSymbol', { textDocument: { uri } });
    assert.deepEqual(symbols.map((d: any) => [d.name, d.kind, d.selectionRange.start.line, d.selectionRange.start.character]),
      [['$v', 13, 0, 17], ['local:f', 12, 1, 17]]);   // SymbolKind.Variable, SymbolKind.Function
  } finally {
    s.stop();
  }
});

test('folding ranges are served', async () => {
  const s = start();
  try {
    await s.request('initialize', { processId: null, rootUri: null, capabilities: {} });
    s.send({ method: 'initialized', params: {} });
    const uri = 'file:///d.xq';
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text: '(: a\n b :)\nlet $x := (\n  1\n)\nreturn $x' } } });
    const ranges = await s.request('textDocument/foldingRange', { textDocument: { uri } });
    assert.deepEqual(ranges, [{ startLine: 0, endLine: 1, kind: 'comment' }, { startLine: 2, endLine: 3 }]);
  } finally {
    s.stop();
  }
});

test('definition and references', async () => {
  const s = start();
  try {
    await s.request('initialize', { processId: null, rootUri: null, capabilities: {} });
    s.send({ method: 'initialized', params: {} });
    const uri = 'file:///e.xq', textDocument = { uri };
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text: 'declare function local:f($a) { $a };\nlocal:f(1)' } } });
    const definition = await s.request('textDocument/definition', { textDocument, position: { line: 1, character: 3 } });   // on local:f
    assert.deepEqual(definition, { uri, range: { start: { line: 0, character: 17 }, end: { line: 0, character: 24 } } });
    const refs = await s.request('textDocument/references', { textDocument, position: { line: 0, character: 26 }, context: { includeDeclaration: false } });   // on $a
    assert.deepEqual(refs.map((r: any) => [r.range.start.line, r.range.start.character]), [[0, 31]]);
    const all = await s.request('textDocument/references', { textDocument, position: { line: 1, character: 7 }, context: { includeDeclaration: true } });   // right behind local:f
    assert.deepEqual(all.map((r: any) => [r.range.start.line, r.range.start.character]), [[0, 17], [1, 0]]);
    assert.equal(await s.request('textDocument/definition', { textDocument, position: { line: 1, character: 9 } }), null);   // on `1`
  } finally {
    s.stop();
  }
});

test('a location hint of a module import is a link, and Go to Definition opens the module', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'basex-lsp-'));
  const s = start();
  try {
    mkdirSync(join(dir, 'lib'));
    writeFileSync(join(dir, 'lib', 'm.xqm'), 'module namespace m = "urn:m";\n');
    const uri = pathToFileURL(join(dir, 'main.xq')).href, module = pathToFileURL(join(dir, 'lib', 'm.xqm')).href;
    await s.request('initialize', { processId: null, rootUri: null, capabilities: {} });
    s.send({ method: 'initialized', params: {} });
    const text = 'import module namespace m = "urn:m" at "lib/m.xqm", "lib/missing.xqm";\n1';
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text } } });

    const from = text.indexOf('lib/m.xqm');   // columns, as the text is on one line
    const links = await s.request('textDocument/documentLink', { textDocument: { uri } });
    assert.deepEqual(links, [{ range: { start: { line: 0, character: from }, end: { line: 0, character: from + 9 } }, target: module, tooltip: 'Open module' }]);

    const at = (character: number) => s.request('textDocument/definition', { textDocument: { uri }, position: { line: 0, character } });
    const zero = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
    assert.deepEqual(await at(from + 3), { uri: module, range: zero });
    assert.equal(await at(text.indexOf('lib/missing.xqm') + 3), null);   // no such file
    assert.equal(await at(text.indexOf('"urn:m"') + 3), null);          // the namespace URI is not a location
  } finally {
    s.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Go to Definition finds names in modules imported with a location hint, using the open version of a module', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'basex-lsp-'));
  const s = start();
  try {
    mkdirSync(join(dir, 'lib'));
    writeFileSync(join(dir, 'lib', 'm.xqm'), 'module namespace mod = "urn:m";\ndeclare function mod:f() { 1 };\n');
    const uri = pathToFileURL(join(dir, 'main.xq')).href, module = pathToFileURL(join(dir, 'lib', 'm.xqm')).href;
    await s.request('initialize', { processId: null, rootUri: null, capabilities: {} });
    s.send({ method: 'initialized', params: {} });
    const text = 'import module namespace x = "urn:m" at "lib/m.xqm";\nx:f(), x:added()';
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text } } });
    const at = (character: number) => s.request('textDocument/definition', { textDocument: { uri }, position: { line: 1, character } });
    const range = (line: number, from: number, to: number) => ({ start: { line, character: from }, end: { line, character: to } });

    assert.deepEqual(await at(1), { uri: module, range: range(1, 17, 22) });   // x:f() is declared as mod:f in the file
    assert.equal(await at(9), null);                                            // x:added() is not declared there

    // the module is opened in the editor, with a change that has not been saved
    const changed = 'module namespace mod = "urn:m";\ndeclare function mod:f() { 1 };\ndeclare function mod:added() { 2 };\n';
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri: module, languageId: 'xquery', version: 1, text: changed } } });
    assert.deepEqual(await at(9), { uri: module, range: range(2, 17, 26) });
  } finally {
    s.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
