import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { prepareStage } from '../build-production.mjs';

test('release staging excludes local settings alongside backend code and public assets', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'appachas-input-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = [
    'app.py', 'pyproject.toml', 'uv.lock', '.python-version', 'backend/pyproject.toml',
    '.vercel/project.json', 'vercel.json', 'public/index.html', 'backend/src/appachas/main.py',
  ];
  const privateFiles = [
    '.env', '.env.local', 'backend/src/appachas/.env', 'backend/src/appachas/settings.local',
    'backend/src/appachas/__pycache__/cached.pyc', 'public/assets/.env.production',
  ];
  for (const name of [...files, ...privateFiles]) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), '{}');
  }

  const stage = prepareStage(root);
  t.after(() => rmSync(stage, { recursive: true, force: true }));
  for (const name of files) assert.ok(existsSync(join(stage, name)), name);
  for (const name of privateFiles) assert.ok(!existsSync(join(stage, name)), name);
  const config = JSON.parse(readFileSync(join(stage, 'vercel.json'), 'utf8'));
  assert.ok(config.buildCommand.includes('public/index.html'));
});
