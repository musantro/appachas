import assert from 'node:assert/strict';
import test from 'node:test';
import { productionConnections } from '../production-database.mjs';

const pooler = 'postgresql://postgres.example@aws-0-eu-west-1.pooler.supabase.com:6543/postgres';
const env = { SUPABASE_PROJECT_REF: 'example', SUPABASE_DB_PASSWORD: 'owner:@%', SUPABASE_RUNTIME_PASSWORD: 'runtime/!%' };

test('production separates runtime and migration users and enforces TLS on both', () => {
  const { runtimeUrl, migrationUrl } = productionConnections(pooler, env);
  for (const [url, user, password] of [
    [runtimeUrl, 'appachas_runtime.example', env.SUPABASE_RUNTIME_PASSWORD],
    [migrationUrl, 'postgres.example', env.SUPABASE_DB_PASSWORD],
  ]) {
    const parsed = new URL(url);
    assert.equal(parsed.username, user);
    assert.equal(decodeURIComponent(parsed.password), password);
    assert.equal(parsed.search, '?sslmode=require');
  }
});

test('refuses missing, shared or misdirected credentials before sending anything', () => {
  for (const password of ['', env.SUPABASE_DB_PASSWORD]) {
    assert.throws(() => productionConnections(pooler, { ...env, SUPABASE_RUNTIME_PASSWORD: password }));
  }
  for (const invalid of [pooler + '?host=other', pooler.replace('example', 'another'), pooler.replace('.com', '.com.invalid')]) {
    assert.throws(() => productionConnections(invalid, env));
  }
});
