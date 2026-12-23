import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

/** Download bytes with bounded retries for rate limits, temporary server errors and interrupted transfers. */
export async function download(url, { request = fetch, sleep = setTimeout, now = Date.now, warn = console.warn } = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    let response, failure;
    try {
      response = await request(url, { redirect: 'follow', signal: AbortSignal.timeout(30_000) });
      if (response.ok) return Buffer.from(await response.arrayBuffer());
    } catch (cause) {
      failure = new Error(`${url}: ${cause.message}`, { cause });
    }
    if (response && !response.ok) {
      failure = new Error(`${url}: ${response.status}${response.status === 404 ? ' (has the file been removed? see scripts/eclipse-libs.mjs)' : ''}`);
      await response.body?.cancel().catch(() => {});
      if (!RETRYABLE.has(response.status)) throw failure;
    }
    if (attempt === 3) throw failure;

    let delay = 2_000 * 2 ** attempt;
    const retryAfter = response?.headers.get('retry-after');
    if (retryAfter !== null && retryAfter !== undefined) {
      const requested = /^\d+(?:\.\d+)?$/.test(retryAfter)
        ? Number(retryAfter) * 1_000 : Date.parse(retryAfter) - now();
      if (Number.isFinite(requested)) delay = Math.max(0, requested);
    }
    // Never retry earlier than the server permits; fail rather than wait indefinitely.
    if (delay > 60_000) throw new Error(`${failure.message}; Retry-After exceeds the 60-second retry budget. Try again later.`, { cause: failure });
    warn(`${failure.message}; retrying in ${Math.ceil(delay / 1_000)}s (${attempt + 2}/4).`);
    await sleep(delay);
  }
}

function check(url, bytes, expected) {
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expected.toLowerCase()) throw new Error(`${url}: sha256 ${actual} instead of ${expected}`);
}

/** Revalidate every cached or downloaded JAR against its repository-pinned SHA-256. */
export async function cachedJar({ url, file, sha256 }, get = download, warn = console.warn) {
  if (!/^[a-f0-9]{64}$/i.test(sha256 ?? '')) throw new Error(`${url}: a valid pinned SHA-256 is required`);
  try {
    const bytes = await readFile(file);
    check(url, bytes, sha256);
    return { bytes, cached: true };
  } catch (error) {
    if (error.code !== 'ENOENT') warn(`Cached ${file} failed verification; downloading again.`);
  }
  const bytes = await get(url);
  check(url, bytes, sha256);
  return { bytes, cached: false };
}
