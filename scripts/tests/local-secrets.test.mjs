import assert from 'node:assert/strict';
import { basename } from 'node:path';
import test from 'node:test';
import { checkLocalSecrets } from '../check-local-secrets.mjs';

const file = { isFile: () => true, nlink: 1, uid: 1000, mode: 0o100600 };

test('secret checks accept missing files and owner-only files', () => {
  checkLocalSecrets('.', () => undefined, 1000);
  checkLocalSecrets('.', () => file, 1000);
  checkLocalSecrets('.', () => ({ ...file, mode: 0o400 }), 1000);
});

test('rejects shared permissions, unexpected owners and links without reading any secrets', () => {
  for (const name of ['.env', '.env.local']) {
    for (const change of [{ mode: 0o664 }, { mode: 0o601 }, { uid: 0 }, { isFile: () => false }, { nlink: 2 }]) {
      const stat = path => basename(path) === name ? { ...file, ...change } : undefined;
      assert.throws(() => checkLocalSecrets('.', stat, 1000), error => error.message.startsWith(name));
    }
  }
});
