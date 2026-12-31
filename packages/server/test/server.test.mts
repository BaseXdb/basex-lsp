import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tokenTypes } from '@basex/core';

/** Minimal JSON-RPC client over stdio, talking to the bundled server (run `npm run build` first). */
const emptyHome = mkdtempSync(join(tmpdir(), 'basex-lsp-home-'));   // so that the server does not see a real ~/basex
test.after(() => rmSync(emptyHome, { recursive: true, force: true }));

/** Starts the server; `settings` is what it gets when it asks for the configuration. */
function start(options: { settings?: object; env?: Record<string, string> } = {}) {
  const p = spawn(process.execPath, [fileURLToPath(new URL('../out/server.cjs', import.meta.url)), '--stdio'], { env: { ...process.env, HOME: emptyHome, USERPROFILE: emptyHome, ...options.env } });
  const pending = new Map<number, (result: any) => void>();
  const notifications: { method: string; params: any }[] = [];
  const serverRequests: string[] = [];   // the methods of the requests that the server made of the client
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
      if (msg.method === undefined) pending.get(msg.id)?.(msg.result);
      else if (msg.id !== undefined) { serverRequests.push(msg.method); send({ id: msg.id, result: msg.method === 'workspace/configuration' ? [options.settings ?? {}] : null }); }   // a request of the server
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
  return { send, request, notification, serverRequests, stop: () => p.kill() };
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
    assert.equal(opened.diagnostics[0].message, "Expecting expression after ':='.");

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

test('completion: names of elements and attributes after / and @, which are also trigger characters', async () => {
  const s = start();
  try {
    const init = await s.request('initialize', { processId: null, rootUri: null, capabilities: {} });
    assert.deepEqual(init.capabilities.completionProvider.triggerCharacters, ['$', ':', '/', '@', '<']);
    s.send({ method: 'initialized', params: {} });
    const uri = 'file:///n.xq', textDocument = { uri };
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text: '<a id="1"><b/></a>/' } } });
    const items = await s.request('textDocument/completion', { textDocument, position: { line: 0, character: 19 } });
    assert.deepEqual(items.map((i: any) => [i.label, i.kind]), [['a', 7], ['b', 7]]);   // classes: the elements
    assert.equal(items.every((i: any) => i.textEdit.range.start.character === 19), true);
  } finally {
    s.stop();
  }
});

test('unused code is reported as a hint, or as the severity that the setting basex.unusedCode.severity says', async () => {
  const uri = 'file:///u.xq';
  const unused = async (settings: object, severity: number) => {
    const s = start({ settings });
    try {
      await s.request('initialize', { processId: null, rootUri: null, capabilities: { workspace: { configuration: true } } });
      s.send({ method: 'initialized', params: {} });
      s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text: 'declare function local:f() { . }; let $x := 1 return 2' } } });
      // the document is validated when it is opened, and again when the settings have arrived
      for (let i = 0; i < 4; i++) {
        const { diagnostics } = await s.notification('textDocument/publishDiagnostics');
        const found = diagnostics.map((d: any) => [d.code, d.severity, d.tags ?? []]);
        if (found.some((d: any[]) => d[0] === 'unused-variable' && d[1] === severity)) return found;
      }
      return [];
    } finally {
      s.stop();
    }
  };
  const faded = [1];   // DiagnosticTag.Unnecessary
  assert.deepEqual(await unused({}, 4), [['unused-function', 4, faded], ['context-value', 2, []], ['unused-variable', 4, faded]]);
  assert.deepEqual(await unused({ unusedCode: { severity: 'information' } }, 3), [['unused-function', 3, faded], ['context-value', 2, []], ['unused-variable', 3, faded]]);
  assert.deepEqual(await unused({ unusedCode: { severity: 'warning' } }, 2), [['unused-function', 2, faded], ['context-value', 2, []], ['unused-variable', 2, faded]]);
  assert.deepEqual(await unused({ unusedCode: { severity: 'nonsense' } }, 4), [['unused-function', 4, faded], ['context-value', 2, []], ['unused-variable', 4, faded]]);   // not a severity: the default
});

test('a document that is longer than basex.maxAnalysisLength is not analyzed, and one information says so; the setting is read again', async () => {
  const settings: { maxAnalysisLength?: number } = { maxAnalysisLength: 30 };
  const s = start({ settings });
  const refreshes = () => s.serverRequests.filter(method => method === 'workspace/semanticTokens/refresh').length;
  const refreshed = async (count: number) => {   // the request follows the diagnostics, which it does not wait for
    for (let i = 0; i < 100 && refreshes() < count; i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(refreshes(), count);
  };
  try {
    await s.request('initialize', { processId: null, rootUri: null, capabilities: { workspace: { configuration: true, semanticTokens: { refreshSupport: true } } } });
    s.send({ method: 'initialized', params: {} });
    const uri = 'file:///big.xq', textDocument = { uri };
    const text = 'let $x := 1 return $undeclared + $x';   // 35 characters
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text } } });
    const big = await diagnosticsWhere(s, p => p.diagnostics.some((d: any) => d.code === 'size'));
    assert.deepEqual(big.diagnostics.map((d: any) => [d.code, d.severity, d.range.start.character, d.range.end.character]), [['size', 3, 0, 1]]);
    assert.match(big.diagnostics[0].message, /35 characters, more than the 30 that are analyzed/);
    // nothing else is offered: no tokens, no completion, no outline
    assert.deepEqual((await s.request('textDocument/semanticTokens/full', { textDocument })).data, []);
    assert.equal(await s.request('textDocument/completion', { textDocument, position: { line: 0, character: 5 } }), null);
    assert.deepEqual(await s.request('textDocument/documentSymbol', { textDocument }), []);
    // a larger limit, and 0 for no limit: analyzed again, without a change of the text, and the client is asked to fetch the colours again
    await refreshed(1);   // the limit of the setting is one that the server has not had: the colours are to be fetched again once it has it
    const first = 1;
    settings.maxAnalysisLength = 1000;
    s.send({ method: 'workspace/didChangeConfiguration', params: { settings: {} } });
    const analyzed = await diagnosticsWhere(s, p => p.diagnostics.some((d: any) => d.code === 'XPST0008'));
    await refreshed(first + 1);
    assert.deepEqual(analyzed.diagnostics.map((d: any) => d.code), ['XPST0008']);
    assert.ok((await s.request('textDocument/semanticTokens/full', { textDocument })).data.length > 0);
    settings.maxAnalysisLength = 0;
    s.send({ method: 'workspace/didChangeConfiguration', params: { settings: {} } });
    await diagnosticsWhere(s, p => p.diagnostics.some((d: any) => d.code === 'XPST0008'));
    await refreshed(first + 2);
    // and a smaller one takes it away again
    settings.maxAnalysisLength = 20;
    s.send({ method: 'workspace/didChangeConfiguration', params: { settings: {} } });
    await diagnosticsWhere(s, p => p.diagnostics.some((d: any) => d.code === 'size'));
    await refreshed(first + 3);
    // settings that arrive again with the same limit change no colours
    s.send({ method: 'workspace/didChangeConfiguration', params: { settings: {} } });
    await diagnosticsWhere(s, p => p.diagnostics.some((d: any) => d.code === 'size'));
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(refreshes(), first + 3);
  } finally {
    s.stop();
  }
});

test('a module that is too long to be analyzed is not read for the names of its imports', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'basex-lsp-'));
  const settings: { maxAnalysisLength?: number } = { maxAnalysisLength: 200 };
  const s = start({ settings });
  try {
    mkdirSync(join(dir, 'lib'));
    writeFileSync(join(dir, 'lib', 'm.xqm'), 'module namespace mod = "urn:m";\ndeclare function mod:f() { 1 };\n(: ' + 'padding '.repeat(30) + ' :)\n');   // over 200 characters
    const uri = pathToFileURL(join(dir, 'main.xq')).href;
    await s.request('initialize', { processId: null, rootUri: null, capabilities: { workspace: { configuration: true } } });
    s.send({ method: 'initialized', params: {} });
    const text = 'import module namespace x = "urn:m" at "lib/m.xqm";\nx:f(), x:nope()';   // under 200 characters
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text } } });
    // the module is not read: its names cannot be judged, and nothing is said about `x:nope` that might not be true
    // (the document is validated when it is opened, and again when the settings have arrived)
    const without = await diagnosticsWhere(s, p => p.diagnostics.length === 0);
    assert.deepEqual(without.diagnostics, []);
    settings.maxAnalysisLength = 0;
    s.send({ method: 'workspace/didChangeConfiguration', params: { settings: {} } });
    const judged = await diagnosticsWhere(s, p => p.diagnostics.length > 0);
    assert.deepEqual(judged.diagnostics.map((d: any) => [d.code, d.message]), [['XPST0017', 'Unknown function: x:nope.']]);
    assert.deepEqual(s.serverRequests.filter(method => method.includes('semanticTokens')), [], 'a client that cannot refresh is not asked to');
  } finally {
    s.stop();
    rmSync(dir, { recursive: true, force: true });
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

test('rename: the name at the cursor, its declaration and uses', async () => {
  const s = start();
  try {
    const init = await s.request('initialize', { processId: null, rootUri: null, capabilities: { textDocument: { rename: { prepareSupport: true } } } });
    assert.deepEqual(init.capabilities.renameProvider, { prepareProvider: true });
    s.send({ method: 'initialized', params: {} });
    const uri = 'file:///r.xq', textDocument = { uri };
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text: 'declare function local:f($a) { $a };\nlocal:f(1)' } } });
    const prepared = await s.request('textDocument/prepareRename', { textDocument, position: { line: 1, character: 3 } });   // in the prefix of local:f
    assert.deepEqual(prepared, { range: { start: { line: 1, character: 6 }, end: { line: 1, character: 7 } }, placeholder: 'f' });   // without the prefix
    const renamed = await s.request('textDocument/rename', { textDocument, position: { line: 1, character: 3 }, newName: 'g' });
    assert.deepEqual(renamed.changes[uri].map((e: any) => [e.range.start.line, e.range.start.character, e.newText]), [[0, 23, 'g'], [1, 6, 'g']]);
    assert.equal(await s.request('textDocument/rename', { textDocument, position: { line: 1, character: 3 }, newName: 'not a name' }), undefined);   // an error
    assert.equal(await s.request('textDocument/prepareRename', { textDocument, position: { line: 1, character: 8 } }), null);   // on `1`
  } finally {
    s.stop();
  }
});

test('document highlights: the names in the two tags of an element', async () => {
  const s = start();
  try {
    const init = await s.request('initialize', { processId: null, rootUri: null, capabilities: {} });
    assert.equal(init.capabilities.documentHighlightProvider, true);
    s.send({ method: 'initialized', params: {} });
    const uri = 'file:///h.xq', textDocument = { uri };
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text: '<a><b>1</b></a>' } } });
    const marks = await s.request('textDocument/documentHighlight', { textDocument, position: { line: 0, character: 5 } });   // in the name of the start tag of b
    assert.deepEqual(marks.map((m: any) => [m.range.start.character, m.range.end.character]), [[4, 5], [9, 10]]);
    assert.equal(await s.request('textDocument/documentHighlight', { textDocument, position: { line: 0, character: 6 } }), null);   // in the content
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

test('imports without location hints use the repo folder: diagnostics, links, and Go to Definition', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'basex-lsp-'));
  const s = start();
  try {
    mkdirSync(join(dir, 'repo', 'urn'), { recursive: true });
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'repo', 'urn', 'm.xqm'), 'module namespace mod = "urn:m";\ndeclare function mod:f() { 1 };\n');
    const uri = pathToFileURL(join(dir, 'src', 'main.xq')).href, module = pathToFileURL(join(dir, 'repo', 'urn', 'm.xqm')).href;
    await s.request('initialize', { processId: null, rootUri: null, capabilities: {} });
    s.send({ method: 'initialized', params: {} });
    const text = 'import module namespace x = "urn:m";\nimport module namespace y = "urn:gone";\nimport module namespace z = "urn:z" at "gone.xqm";\nx:f(), y:f(), z:f()';
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text } } });

    const { diagnostics } = await s.notification('textDocument/publishDiagnostics');
    assert.deepEqual(diagnostics.map((d: any) => [d.code, d.severity, d.message, d.range.start.line]),
      [['XQST0059', 2, `Module not found: urn:gone (searched: ${join(dir, 'repo')}).`, 1], ['XQST0059', 1, 'Cannot retrieve module: gone.xqm.', 2]]);   // warning, error

    const textDocument = { uri }, from = text.indexOf('urn:m');
    const links = await s.request('textDocument/documentLink', { textDocument });
    assert.deepEqual(links.map((l: any) => [l.target, l.range.start.line, l.range.start.character]), [[module, 0, from]]);
    const zero = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
    assert.deepEqual(await s.request('textDocument/definition', { textDocument, position: { line: 0, character: from + 2 } }), { uri: module, range: zero });
    const call = await s.request('textDocument/definition', { textDocument, position: { line: 3, character: 1 } });   // on x:f()
    assert.deepEqual(call, { uri: module, range: { start: { line: 1, character: 17 }, end: { line: 1, character: 22 } } });
  } finally {
    s.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

/** The next diagnostics of the server that satisfy the predicate; it may publish the same document several times. */
async function diagnosticsWhere(s: ReturnType<typeof start>, predicate: (p: any) => boolean) {
  for (let i = 0; i < 5; i++) {
    const published = await s.notification('textDocument/publishDiagnostics');
    if (predicate(published)) return published;
  }
  throw new Error('no such diagnostics');
}

test('the repository can be configured: by the client setting, which is read again when it changes, or by BASEX_REPOPATH', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'basex-lsp-'));
  try {
    mkdirSync(join(dir, 'configured', 'urn'), { recursive: true });
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'configured', 'urn', 'm.xqm'), 'module namespace mod = "urn:m";\ndeclare function mod:f() { 1 };\n');
    const uri = pathToFileURL(join(dir, 'src', 'main.xq')).href, module = pathToFileURL(join(dir, 'configured', 'urn', 'm.xqm')).href;
    const text = 'import module namespace x = "urn:m";\nx:f()';
    const open = (s: ReturnType<typeof start>) =>
      s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text } } });
    const definition = (s: ReturnType<typeof start>) =>
      s.request('textDocument/definition', { textDocument: { uri }, position: { line: 1, character: 1 } });

    // by the setting of the client, which is asked for it
    const settings: { repository?: string } = {};
    const s = start({ settings });
    try {
      await s.request('initialize', { processId: null, rootUri: null, capabilities: { workspace: { configuration: true } } });
      s.send({ method: 'initialized', params: {} });
      open(s);
      const missing = await diagnosticsWhere(s, p => p.diagnostics.length === 1);
      assert.equal(missing.diagnostics[0].message, 'Module not found: urn:m (no repository found, see the setting basex.repository).');
      assert.equal(await definition(s), null);

      settings.repository = join(dir, 'configured');
      s.send({ method: 'workspace/didChangeConfiguration', params: { settings: {} } });
      await diagnosticsWhere(s, p => p.diagnostics.length === 0);   // validated again with the new setting
      assert.deepEqual(await definition(s), { uri: module, range: { start: { line: 1, character: 17 }, end: { line: 1, character: 22 } } });
    } finally {
      s.stop();
    }

    // by the environment, for clients that have no settings
    const e = start({ env: { BASEX_REPOPATH: join(dir, 'configured') } });
    try {
      await e.request('initialize', { processId: null, rootUri: null, capabilities: {} });
      e.send({ method: 'initialized', params: {} });
      open(e);
      await diagnosticsWhere(e, p => p.diagnostics.length === 0);
      assert.equal((await definition(e)).uri, module);
    } finally {
      e.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a syntax error is shown as an error', async () => {
  const s = start();
  try {
    await s.request('initialize', { processId: null, rootUri: null, capabilities: {} });
    s.send({ method: 'initialized', params: {} });
    const uri = 'file:///h.xq';
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text: '1 2' } } });
    const error = await s.notification('textDocument/publishDiagnostics');
    assert.deepEqual(error.diagnostics.map((d: any) => [d.severity, d.code]), [[1, 'XPST0003']]);
  } finally {
    s.stop();
  }
});

test('hover on functions', async () => {
  const s = start();
  try {
    await s.request('initialize', { processId: null, rootUri: null, capabilities: {} });
    s.send({ method: 'initialized', params: {} });
    const uri = 'file:///h.xq', textDocument = { uri };
    const text = 'declare namespace m = "http://www.w3.org/2005/xpath-functions/math";\ndeclare function local:f($a as xs:integer) as xs:string { "" };\nlocal:f(1), abs(1), m:pi(), db:get("x"), foo(1), $x';
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text } } });
    const hover = async (character: number) => (await s.request('textDocument/hover', { textDocument, position: { line: 2, character } }))?.contents.value;
    assert.equal(await hover(2), '```xquery\nlocal:f($a as xs:integer) as xs:string\n```\nDefinition: line 2');   // declared in the module: where
    assert.match(await hover(14), /^```xquery\nfn:abs\(\$value as xs:numeric\?\) as xs:numeric\?\n```\n\[Documentation\]\(https:\/\/docs\.basex\.org\/\d+\/Standard_Functions#fn:abs\)$/);   // unprefixed: fn
    assert.match(await hover(21), /^```xquery\nmath:pi\(\) as xs:double/);   // the module's own prefix does not matter
    assert.match(await hover(28), /^```xquery\ndb:get\(/);   // BaseX binds its module prefixes
    assert.equal(await hover(41), undefined);   // unknown function
    assert.equal(await hover(49), undefined);   // a variable
    // a function in no namespace is taken only if its arity fits; otherwise the call is one of `fn`
    const other = 'file:///h2.xq';
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri: other, languageId: 'xquery', version: 1, text: 'declare function abs($a, $b) { 1 };\nabs(1), abs(1, 2)' } } });
    const at = async (character: number) => (await s.request('textDocument/hover', { textDocument: { uri: other }, position: { line: 1, character } }))?.contents.value;
    assert.match(await at(1), /^```xquery\nfn:abs\(/);
    assert.equal(await at(10), '```xquery\nabs($a, $b)\n```\nDefinition: line 1');
  } finally {
    s.stop();
  }
});

test('signature help', async () => {
  const s = start();
  try {
    await s.request('initialize', { processId: null, rootUri: null, capabilities: { textDocument: { signatureHelp: { signatureInformation: { documentationFormat: ['markdown', 'plaintext'] } } } }, clientInfo: { name: 'Visual Studio Code' } });
    s.send({ method: 'initialized', params: {} });
    const uri = 'file:///s.xq', textDocument = { uri };
    let version = 0;   // the server caches an analysis by version
    const open = (text: string) => s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: ++version, text } } });
    const help = (line: number, character: number) => s.request('textDocument/signatureHelp', { textDocument, position: { line, character } });
    open('declare function local:f($a as xs:integer, $b := "x,y") as xs:string { "" };\nlocal:f(1, \nconcat("a", "b", \nlocal:f(local:f(1), foo(1, ');
    const own = await help(1, 11);   // behind the comma of an incomplete call
    assert.equal(own.signatures[0].label, 'local:f($a as xs:integer, $b := "x,y") as xs:string');
    assert.deepEqual(own.signatures[0].parameters.map((p: any) => own.signatures[0].label.slice(...p.label)), ['$a as xs:integer', '$b := "x,y"']);
    assert.equal(own.activeParameter, 1);
    const builtin = await help(2, 17);
    assert.match(builtin.signatures[0].label, /^fn:concat\(\$values as xs:anyAtomicType\* \.\.\.\) as xs:string$/);
    assert.equal(builtin.activeParameter, 0);   // a repeated parameter stays the active one
    assert.match(builtin.signatures[0].documentation.value, /Documentation/);
    const nested = await help(3, 28);   // inside `foo(`, which is unknown: the enclosing call is shown
    assert.equal(nested.signatures[0].label.slice(0, 8), 'local:f(');
    assert.equal(nested.activeParameter, 1);
    // a complete call selects its overload by all of its arguments, not only by those before the cursor
    open('declare function local:g($a) { 1 };\ndeclare function local:g($a, $b) { 2 };\nlocal:g(1, 2)');
    const overload = await help(2, 8);
    assert.equal(overload.signatures[0].label, 'local:g($a, $b)');
    // a long signature stays on one line, as the label is shown without line breaks
    open('fn:round(1, ');
    const round = await help(0, 12);
    assert.ok(!round.signatures[0].label.includes('\n'));
    assert.deepEqual(round.signatures[0].parameters.map((p: any) => round.signatures[0].label.slice(...p.label)), ['$value as xs:numeric?', '$precision as xs:integer? := …', '$mode as enum("floor", "ceiling", "toward-zero", "away-from-zero", "half-to-floor", "half-to-ceiling", "half-toward-zero", "half-away-from-zero", "half-to-even")? := …']);
    open('1 + 2');
    assert.equal(await help(0, 3), null);
    // no link for a client that does not state a documentation format, or that prefers plain text, as Eclipse does
    for (const capabilities of [{}, { textDocument: { signatureHelp: { signatureInformation: { documentationFormat: ['plaintext', 'markdown'] } } } }]) {
      const plain = start();
      try {
        await plain.request('initialize', { processId: null, rootUri: null, capabilities });
        plain.send({ method: 'initialized', params: {} });
        plain.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text: 'abs(' } } });
        const [signature] = (await plain.request('textDocument/signatureHelp', { textDocument, position: { line: 0, character: 4 } })).signatures;
        assert.match(signature.label, /^fn:abs\(/);
        assert.equal(signature.documentation, undefined);
      } finally {
        plain.stop();
      }
    }
  } finally {
    s.stop();
  }
});

test('completion', async () => {
  const s = start();
  try {
    await s.request('initialize', { processId: null, rootUri: null, capabilities: {} });
    s.send({ method: 'initialized', params: {} });
    const uri = 'file:///c.xq', textDocument = { uri };
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text: 'let $total := 1 return math:s' } } });
    const items = await s.request('textDocument/completion', { textDocument, position: { line: 0, character: 29 } });
    assert.deepEqual(items.map((i: any) => i.label).sort(), ['math:sin', 'math:sinh', 'math:sqrt']);
    const sqrt = items.find((i: any) => i.label === 'math:sqrt');
    assert.deepEqual(sqrt.textEdit, { range: { start: { line: 0, character: 23 }, end: { line: 0, character: 29 } }, newText: 'math:sqrt(${1:\\$value})$0' });
    assert.equal(sqrt.insertTextFormat, 2);   // a snippet
    assert.equal(sqrt.kind, 3);   // a function
    s.send({ method: 'textDocument/didChange', params: { textDocument: { uri, version: 2 }, contentChanges: [{ text: 'let $total := 1 return $t' }] } });
    const variables = await s.request('textDocument/completion', { textDocument, position: { line: 0, character: 25 } });
    assert.deepEqual(variables.map((i: any) => i.label), ['$total']);
  } finally {
    s.stop();
  }
});

test('signature help: a long signature has one parameter per line, except for clients that show labels as plain text', async () => {
  for (const [name, multiline] of [['Eclipse IDE', true], [undefined, true], ['@codemirror/lsp-client', true], ['Visual Studio Code - Insiders', false], ['Code - OSS', false], ['VSCodium', false], ['Cursor', false]] as const) {
    const s = start();
    try {
      await s.request('initialize', { processId: null, rootUri: null, capabilities: {}, ...(name ? { clientInfo: { name } } : {}) });
      s.send({ method: 'initialized', params: {} });
      const uri = 'file:///l.xq';
      s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text: 'fn:round(1, ' } } });
      const { signatures: [signature] } = await s.request('textDocument/signatureHelp', { textDocument: { uri }, position: { line: 0, character: 12 } });
      assert.equal(signature.label.includes('\n'), multiline, String(name));
      assert.deepEqual(signature.parameters.map((p: any) => signature.label.slice(...p.label)), ['$value as xs:numeric?', '$precision as xs:integer? := …', '$mode as enum("floor", "ceiling", "toward-zero", "away-from-zero", "half-to-floor", "half-to-ceiling", "half-toward-zero", "half-away-from-zero", "half-to-even")? := …']);
    } finally {
      s.stop();
    }
  }
});

test('a declared function says where it is defined, where a built-in function has its documentation: hover, signature help, completion', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'basex-lsp-'));
  const markdown = { textDocument: { signatureHelp: { signatureInformation: { documentationFormat: ['markdown', 'plaintext'] } } } };
  const [s, plain] = [start(), start()];
  try {
    mkdirSync(join(dir, 'lib'));
    writeFileSync(join(dir, 'lib', 'm.xqm'), 'module namespace mod = "urn:m";\n\ndeclare function mod:f($a) { 1 };\n');
    const uri = pathToFileURL(join(dir, 'main.xq')).href, textDocument = { uri };
    const text = 'import module namespace x = "urn:m" at "lib/m.xqm";\ndeclare function local:g($a, $b) { 1 };\nlocal:g(1, 2), x:f(1), abs(1)\n';
    for (const [server, capabilities] of [[s, markdown], [plain, {}]] as const) {
      await server.request('initialize', { processId: null, rootUri: null, capabilities });
      server.send({ method: 'initialized', params: {} });
      server.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text } } });
    }
    const hover = async (character: number) => (await s.request('textDocument/hover', { textDocument, position: { line: 2, character } })).contents.value;
    assert.match(await hover(2), /\n```\nDefinition: line 2$/);   // in the document
    assert.match(await hover(15), /\n```\nDefinition: m\.xqm, line 3$/);   // in an imported module: its name, and the line there
    assert.match(await hover(24), /\n```\n\[Documentation\]\(https:/);   // built in: the documentation, and no definition
    // signature help: the same line as the documentation of the signature, as Markdown or as plain text
    const help = (server: typeof s, character: number) => server.request('textDocument/signatureHelp', { textDocument, position: { line: 2, character } });
    assert.deepEqual((await help(s, 8)).signatures[0].documentation, { kind: 'markdown', value: 'Definition: line 2' });
    assert.equal((await help(plain, 8)).signatures[0].documentation, 'Definition: line 2');
    assert.equal((await help(plain, 19)).signatures[0].documentation, 'Definition: m.xqm, line 3');
    // completion: the line follows the signature of a function of the document
    const items = await s.request('textDocument/completion', { textDocument, position: { line: 2, character: 7 } });
    assert.match(items.find((i: any) => i.label === 'local:g').documentation.value, /\n```\nDefinition: line 2$/);
  } finally {
    s.stop();
    plain.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the static errors of XQuery are published as errors with their codes, those of imported modules too', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'basex-lsp-'));
  const s = start();
  try {
    mkdirSync(join(dir, 'lib'));
    writeFileSync(join(dir, 'lib', 'm.xqm'), 'module namespace mod = "urn:m";\ndeclare function mod:f($a) { $a };\n');
    const uri = pathToFileURL(join(dir, 'main.xq')).href;
    await s.request('initialize', { processId: null, rootUri: null, capabilities: {} });
    s.send({ method: 'initialized', params: {} });
    const text = [
      'import module namespace x = "urn:m" at "lib/m.xqm";',   // 0
      'declare function local:g($a) { . };',   // 1: the context value
      'declare function local:g($b) { 1 };',   // 2: declared twice
      '$undeclared, x:f(1, 2), x:nope(), local:missing(), p:q(), x:f(1), local:g(1)',   // 3
    ].join('\n');
    s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'xquery', version: 1, text } } });
    const { diagnostics } = await s.notification('textDocument/publishDiagnostics');
    assert.deepEqual(diagnostics.map((d: any) => [d.code, d.severity, d.range.start.line, d.message]).sort((a: any[], b: any[]) => a[2] - b[2] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0) || (a[3] < b[3] ? -1 : 1)), [
      ['context-value', 2, 1, '.: The context value is undefined if the function is evaluated.'],   // a warning
      ['XQST0034', 1, 2, 'Duplicate declaration of function local:g.'],
      ['unused-function', 4, 2, 'Unused function: local:g#1.'],   // a hint, for the second declaration
      ['XPST0008', 1, 3, 'Undeclared variable: $undeclared.'],
      ['XPST0017', 1, 3, 'Unknown function: local:missing.'],
      ['XPST0017', 1, 3, 'Unknown function: x:nope.'],
      ['XPST0017', 1, 3, 'x:f: 2 arguments supplied, 1 expected.'],
      ['XPST0081', 1, 3, 'Namespace prefix not declared: p.'],
    ]);
    assert.ok(diagnostics.every((d: any) => d.source === 'xquery'));
  } finally {
    s.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
