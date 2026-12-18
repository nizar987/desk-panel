import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import q from '../bridge/quota.js';

test('claude windows come from the status line rate_limits; bad entries are left out', () => {
  assert.deepEqual(q.claudeWindows({ rate_limits: { five_hour: { used_percentage: 12.34, resets_at: 100 }, seven_day: { used_percentage: 120, resets_at: 100 } } }),
    [{ span: 300, pct: 12.3, resetsAt: 100000 }]);
  assert.deepEqual(q.claudeWindows({}), []);
  assert.deepEqual(q.claudeWindows(null), []);
});

test('codex windows: the last rate_limits that has a window, skipping cut and empty lines', () => {
  const rl = (p, m) => JSON.stringify({ payload: { rate_limits: { primary: { used_percent: p, window_minutes: m, resets_at: 50 }, secondary: null } } });
  const text = ['{"cut', rl(10, 300), rl(20, 10080), JSON.stringify({ payload: { rate_limits: { primary: null } } }), ''].join('\n');
  assert.deepEqual(q.codexWindows(text), [{ span: 10080, pct: 20, resetsAt: 50000 }]);
  assert.deepEqual(q.codexWindows('nothing here'), []);
});

test('the newest codex file may sit in the day before; old windows are dropped', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-'));
  const put = (day, name, at) => {
    const dir = path.join(root, '2026', '12', day);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), '{}');
    fs.utimesSync(path.join(dir, name), at, at);
  };
  put('17', 'long-session.jsonl', 2000);
  put('18', 'new.jsonl', 1000);
  put('09', 'old.jsonl', 3000); // not one of the two newest days
  assert.equal(path.basename(q.newestCodexFile(root).file), 'long-session.jsonl');
  assert.equal(q.newestCodexFile(path.join(root, 'none')), null);
  assert.deepEqual(q.current([{ resetsAt: 5 }, { resetsAt: 15 }], 10), [{ resetsAt: 15 }]);
});

test('usage endpoint windows, and the token is used only while it is valid', () => {
  assert.deepEqual(q.usageWindows({ five_hour: { utilization: 12.5, resets_at: '1970-01-01T00:01:40Z' }, seven_day: { utilization: null }, extra: {} }),
    [{ span: 300, pct: 12.5, resetsAt: 100000 }]);
  assert.deepEqual(q.usageWindows('x'), []);
  assert.equal(q.accessTokenOf('{"claudeAiOauth":{"accessToken":"a","expiresAt":200}}', 100), 'a');
  assert.equal(q.accessTokenOf('{"claudeAiOauth":{"accessToken":"a","expiresAt":50}}', 100), '');
  assert.equal(q.accessTokenOf('not json', 100), '');
  assert.equal(q.accessTokenOf('{}', 100), '');
});
