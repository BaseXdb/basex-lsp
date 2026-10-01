import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { tokenTypes } from '../src/tokenizer.ts';

/** Minimal JSON-RPC client over stdio, talking to the bundled server (run `npm run build` first). */
function start() {
  const p = spawn(process.execPath, ['out/server.js', '--stdio']);
  const pending = new Map<number, (result: any) => void>();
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
  return { send, request, stop: () => p.kill() };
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
