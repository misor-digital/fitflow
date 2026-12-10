import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import slots from '../scripts/worktree-slot.cjs';

const { assertLocalOnlyArgs, assertSlotArgs, slotInfo, writeSlotEnv, removeSlotEnv } = slots;

test('slot selectors are refused without revealing their values', () => {
  for (const flag of ['--all', '--project-id', '--db-url', '--workdir']) {
    for (const args of [[flag, 'private-value'], [`${flag}=private-value`]]) {
      assert.throws(() => assertSlotArgs(args, 1), (error) =>
        error.message.includes(flag) && !error.message.includes('private-value'));
      assert.doesNotThrow(() => assertSlotArgs(args, 0));
    }
  }
  assert.throws(() => assertLocalOnlyArgs(['--linked=private-value']), (error) =>
    error.message.includes('--linked') && !error.message.includes('private-value'));
});

test('a slot derives separate development, test and database addresses', () => {
  const info = slotInfo(2);
  assert.equal(info.projectId, 'fitflow-s2');
  assert.equal(info.urls.api, 'http://127.0.0.1:54521');
  assert.equal(info.devUrl, 'http://s2.localhost:3020');
  assert.equal(info.testUrl, 'http://localhost:3120');
  assert.equal(info.siteUrl, info.devUrl);
});

test('foreign local overrides are neither overwritten nor removed', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fitflow-slot-test-'));
  try {
    fs.mkdirSync(path.join(root, 'supabase'));
    const file = path.join(root, 'supabase', '.env.local');
    fs.writeFileSync(file, 'user-owned fixture\n');
    assert.throws(() => writeSlotEnv(slotInfo(2), root), /not generated/);
    removeSlotEnv(root);
    assert.equal(fs.readFileSync(file, 'utf8'), 'user-owned fixture\n');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
