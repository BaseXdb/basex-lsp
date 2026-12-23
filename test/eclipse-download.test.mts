import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cachedJar, download } from '../scripts/eclipse-download.mjs';

const url = 'https://example.com/library.jar';
const bytes = Buffer.from('test library');
const digest = () => createHash('sha256').update(bytes).digest('hex');
const warn = () => {};

async function cacheFile(t: TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), 'basex-eclipse-download-'));
  assert.ok(path.resolve(dir).startsWith(path.resolve(tmpdir()) + path.sep));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return path.join(dir, 'library.jar');
}

test('Eclipse downloads respect Retry-After seconds on a rate limit', async () => {
  let requests = 0;
  const waits: number[] = [];
  const result = await download(url, {
    request: async () => ++requests === 1 ? new Response('', { status: 429, headers: { 'Retry-After': '3' } }) : new Response(bytes),
    sleep: async (ms: number) => { waits.push(ms); }, warn,
  });
  assert.deepEqual(result, bytes);
  assert.equal(requests, 2);
  assert.deepEqual(waits, [3_000]);
});

test('Eclipse downloads respect HTTP-date Retry-After headers', async () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  const waits: number[] = [];
  let requests = 0;
  await download(url, {
    request: async () => ++requests === 1
      ? new Response('', { status: 503, headers: { 'Retry-After': new Date(now + 5_000).toUTCString() } }) : new Response(bytes),
    sleep: async (ms: number) => { waits.push(ms); }, now: () => now, warn,
  });
  assert.deepEqual(waits, [5_000]);
});

test('Eclipse download retries are bounded and use exponential backoff', async () => {
  let requests = 0;
  const waits: number[] = [];
  await assert.rejects(download(url, {
    request: async () => { requests++; return new Response('', { status: 502 }); },
    sleep: async (ms: number) => { waits.push(ms); }, warn,
  }), /502/);
  assert.equal(requests, 4);
  assert.deepEqual(waits, [2_000, 4_000, 8_000]);
});

test('Eclipse downloads do not retry permanent HTTP errors', async () => {
  let requests = 0;
  await assert.rejects(download(url, {
    request: async () => { requests++; return new Response('', { status: 404 }); },
    sleep: async () => { assert.fail('must not sleep'); }, warn,
  }), /404.*has the file been removed/);
  assert.equal(requests, 1);
});

test('Eclipse downloads retry network failures and interrupted response bodies', async () => {
  let requests = 0;
  const waits: number[] = [];
  const result = await download(url, {
    request: async () => {
      if (++requests === 1) throw new TypeError('fetch failed');
      if (requests === 2) return new Response(new ReadableStream({ start(c) { c.error(new Error('connection interrupted')); } }));
      return new Response(bytes);
    },
    sleep: async (ms: number) => { waits.push(ms); }, warn,
  });
  assert.deepEqual(result, bytes);
  assert.deepEqual(waits, [2_000, 4_000]);
});

test('Eclipse downloads stop rather than retry earlier than a long Retry-After', async () => {
  let requests = 0;
  await assert.rejects(download(url, {
    request: async () => { requests++; return new Response('', { status: 429, headers: { 'Retry-After': '120' } }); },
    sleep: async () => { assert.fail('must not sleep'); }, warn,
  }), /Retry-After exceeds/);
  assert.equal(requests, 1);
});

test('a cached Eclipse JAR is checked against its pinned digest without a request', async t => {
  const file = await cacheFile(t);
  await writeFile(file, bytes);
  const result = await cachedJar({ url, file, sha256: digest() }, async () => {
    assert.fail('must not download a verified cached JAR');
  });
  assert.equal(result.cached, true);
  assert.deepEqual(result.bytes, bytes);
});

test('a Maven JAR needs one download and no checksum sidecar for offline cache verification', async t => {
  const file = await cacheFile(t);
  const requests: string[] = [];
  const result = await cachedJar({ url, file, sha256: digest() }, async (requested: string) => {
    requests.push(requested);
    return bytes;
  });
  assert.equal(result.cached, false);
  assert.deepEqual(requests, [url]);
  await writeFile(file, result.bytes);
  const cached = await cachedJar({ url, file, sha256: digest() }, async () => { assert.fail('must not download'); });
  assert.equal(cached.cached, true);
  assert.deepEqual(cached.bytes, bytes);
});

test('a corrupt cached Eclipse JAR is downloaded again and rechecked', async t => {
  const file = await cacheFile(t);
  await writeFile(file, 'corrupt cache');
  let requests = 0;
  const warnings: string[] = [];
  const result = await cachedJar({ url, file, sha256: digest() }, async () => {
    requests++; return bytes;
  }, (message: string) => { warnings.push(message); });
  assert.equal(requests, 1);
  assert.match(warnings.join(), /failed verification/);
  assert.equal(result.cached, false);
  assert.deepEqual(result.bytes, bytes);
});

test('an Eclipse download with the wrong checksum is rejected without replacing the cache', async t => {
  const file = await cacheFile(t);
  await writeFile(file, 'corrupt cache');
  await assert.rejects(cachedJar({ url, file, sha256: digest() }, async () => Buffer.from('bad download'), warn), /sha256.*instead of/);
  assert.equal(await readFile(file, 'utf8'), 'corrupt cache');
});

test('a JAR cannot be downloaded or reused without a repository-pinned checksum', async t => {
  const file = await cacheFile(t);
  await writeFile(file, bytes);
  await assert.rejects(cachedJar({ url, file, sha256: undefined }, async () => { assert.fail('must not download'); }), /pinned SHA-256 is required/);
});
