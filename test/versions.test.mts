import { test } from 'node:test';
import assert from 'node:assert/strict';
import { problems } from '../scripts/version.mjs';

test('all manifests have the version of the root package.json (change it with `npm run version set <version>`)', () => {
  assert.deepEqual(problems(), []);
});
