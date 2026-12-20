import test from 'node:test';
import assert from 'node:assert/strict';
import cfg from '../bridge/agent-config.js';

const HOOK = '/Users/x/.desk-panel/desk-hook';
const existing = {
  model: 'opus',
  hooks: {
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'my-linter' }] }],
    PostToolUse: [{ hooks: [{ type: 'command', command: 'fmt' }] }],
  },
};

test('add keeps other hooks and adds one entry per event', () => {
  const out = cfg.addHooks(existing, HOOK);
  assert.equal(out.model, 'opus');
  assert.equal(out.hooks.PreToolUse.length, 2);
  assert.equal(out.hooks.PreToolUse[0].hooks[0].command, 'my-linter');
  assert.equal(out.hooks.PermissionRequest[0].hooks[0].command, `"${HOOK}" PermissionRequest claude`);
  assert.equal(out.hooks.PermissionRequest[0].hooks[0].timeout, 86400);
  assert.deepEqual(existing.hooks.PreToolUse.length, 1, 'input is not changed');
});

test('add twice does not duplicate', () => {
  const once = cfg.addHooks(existing, HOOK);
  assert.deepEqual(cfg.addHooks(once, HOOK), once);
});

test('remove after add gives back the original exactly', () => {
  assert.equal(JSON.stringify(cfg.removeHooks(cfg.addHooks(existing, HOOK), HOOK)), JSON.stringify(existing));
  assert.equal(JSON.stringify(cfg.removeHooks(cfg.addHooks({}, HOOK), HOOK)), '{}');
});

test('codex uses its own events and an empty matcher, gemini uses milliseconds and no PermissionRequest', () => {
  const codex = cfg.addHooks({}, HOOK, 'codex');
  assert.equal(codex.hooks.PermissionRequest[0].matcher, '');
  assert.equal(codex.hooks.PermissionRequest[0].hooks[0].command, `"${HOOK}" PermissionRequest codex`);
  assert.equal(codex.hooks.Notification, undefined);
  const gemini = cfg.addHooks({ ui: { theme: 'x' } }, HOOK, 'gemini');
  assert.equal(gemini.ui.theme, 'x');
  assert.equal(gemini.hooks.PermissionRequest, undefined);
  assert.equal(gemini.hooks.BeforeTool[0].matcher, '.*');
  assert.equal(gemini.hooks.BeforeTool[0].hooks[0].timeout, 5000);
  assert.equal(JSON.stringify(cfg.removeHooks(gemini, HOOK)), JSON.stringify({ ui: { theme: 'x' } }));
});

test('claude gets desk-hook as its status line, unless it already has one; remove takes only ours away', () => {
  const out = cfg.addHooks({}, HOOK);
  assert.deepEqual(out.statusLine, { type: 'command', command: `"${HOOK}" StatusLine claude` });
  const mine = { statusLine: { type: 'command', command: '~/my-status.sh' } };
  assert.deepEqual(cfg.addHooks(mine, HOOK).statusLine, mine.statusLine);
  assert.deepEqual(cfg.removeHooks(cfg.addHooks(mine, HOOK), HOOK), mine);
  assert.equal(cfg.addHooks({}, HOOK, 'codex').statusLine, undefined);
});

test('desk-hook.js runs with node, and remove still finds it', () => {
  const js = 'C:/Users/x/.desk-panel/desk-hook.js';
  const node = 'C:/Program Files/nodejs/node.exe';
  const out = cfg.addHooks(existing, js, 'claude', node);
  assert.equal(out.hooks.Stop[0].hooks[0].command, `"${node}" "${js}" Stop claude`);
  assert.equal(out.statusLine.command, `"${node}" "${js}" StatusLine claude`);
  assert.equal(JSON.stringify(cfg.removeHooks(out, js)), JSON.stringify(existing));
});
