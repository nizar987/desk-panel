// Starts the real bridge on a spare port with a temporary token, then talks to it over HTTP.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 47900 + Math.floor(Math.random() * 90);
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-panel-'));
const TOKEN = 'a'.repeat(64);
fs.writeFileSync(path.join(DIR, 'token'), TOKEN, { mode: 0o600 });
// Stand-ins for the Keychain (never the real one) and for Anthropic's usage endpoint.
const USAGE_PORT = PORT + 100;
const env = { ...process.env, DESK_PANEL_DIR: DIR, DESK_PANEL_PORT: String(PORT), DESK_PANEL_NOTIFY: '0', DESK_PANEL_IDLE_MS: '1500', HOME: DIR, DESK_PANEL_FOCUS_MS: '500', DESK_PANEL_BREAK_MS: '2500',
  DESK_PANEL_PLAYER: path.join(DIR, 'player.sh'), DESK_PANEL_SECURITY: path.join(DIR, 'security.sh'),
  DESK_PANEL_USAGE_URL: `http://127.0.0.1:${USAGE_PORT}/api/oauth/usage`,
  GH_TOKEN: '', GITHUB_TOKEN: '', GITLAB_TOKEN: '', DESK_PANEL_GITHUB_API: 'http://127.0.0.1:9' }; // CI never reaches GitHub here
fs.writeFileSync(path.join(DIR, 'security.sh'), `#!/bin/sh\necho "$@" > "${path.join(DIR, 'security-args')}"\n`
  + `echo '{"claudeAiOauth":{"accessToken":"tok-123","expiresAt":${Date.now() + 3600e3}}}'\n`, { mode: 0o755 });
// The Keychain sign-in belongs to this account (Claude Code writes it to ~/.claude.json on login).
const CLI_ACCOUNT = '11111111-2222-3333-4444-555555555555';
fs.writeFileSync(path.join(DIR, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: CLI_ACCOUNT, organizationName: 'Praktis', emailAddress: 'a@b.c' } }));
const usageCalls = [];
const usageServer = http.createServer((req, res) => {
  usageCalls.push({ url: req.url, auth: req.headers.authorization, beta: req.headers['anthropic-beta'] });
  res.end(JSON.stringify({ five_hour: { utilization: 41, resets_at: new Date(Date.now() + 7200e3).toISOString() }, seven_day: null }));
});
// Stands in for afplay: records the file it was asked to play, then plays for a while.
// A Codex session file with usage limits, read by the bridge at its first sweep. One window has already reset.
const SOON = Math.floor(Date.now() / 1000) + 3600;
const codexDay = path.join(DIR, '.codex', 'sessions', '2026', '12', '18');
fs.mkdirSync(codexDay, { recursive: true });
fs.writeFileSync(path.join(codexDay, 'rollout-a.jsonl'), [
  '{"type":"session_meta","payload":{}}',
  JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', rate_limits: {
    primary: { used_percent: 78, window_minutes: 300, resets_at: SOON }, secondary: { used_percent: 40, window_minutes: 10080, resets_at: 1000 } } } }),
  JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', rate_limits: { primary: null, secondary: null } } }),
].join('\n'));
fs.writeFileSync(path.join(DIR, 'player.sh'), `#!/bin/sh\necho "$1" > "${path.join(DIR, 'played')}"\nexec sleep 30\n`, { mode: 0o755 });

function call(method, url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: url, headers: { 'x-desk-token': TOKEN, ...headers } }, res => {
      let text = '';
      res.on('data', c => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
    return req;
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const state = async () => JSON.parse((await call('GET', '/state')).text);
const hookEv = (name, extra = {}) => ({ session_id: 's1', cwd: '/Users/x/code/desk-panel', hook_event_name: name, ...extra });
const ask = cmd => hookEv('PermissionRequest', { tool_name: 'Bash', tool_input: { command: cmd } });

let server;
test.before(async () => {
  await new Promise(r => usageServer.listen(USAGE_PORT, '127.0.0.1', r));
  server = spawn(process.execPath, [path.join(ROOT, 'bridge/server.js')], { env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await call('GET', '/state'); return; } catch { await sleep(50); } }
  throw new Error('bridge did not start');
});
test.after(() => { server.kill(); usageServer.close(); });

test('rejects missing token, wrong token and any Origin header', async () => {
  assert.equal((await call('GET', '/state', undefined, { 'x-desk-token': '' })).status, 403);
  assert.equal((await call('GET', '/state', undefined, { 'x-desk-token': 'b'.repeat(64) })).status, 403);
  assert.equal((await call('GET', '/state', undefined, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('POST', '/hook', 'not json')).status, 400);
});

test('status events build the session list', async () => {
  await call('POST', '/hook', hookEv('UserPromptSubmit'));
  await call('POST', '/hook', hookEv('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: '/a/notes.md' } }));
  const s = (await state()).sessions[0];
  assert.equal(s.project, 'desk-panel');
  assert.equal(s.status, 'working');
  assert.equal(s.activity, 'Edit notes.md');
});

test('session start records the terminal tab; unsafe values are dropped', async () => {
  await call('POST', '/hook?tty=ttys003&app=com.apple.Terminal', hookEv('UserPromptSubmit', { session_id: 't1' }));
  await call('POST', '/hook?tty=..%2Fx&app=a%3Brm', hookEv('UserPromptSubmit', { session_id: 't2', tty: 'ttys009', app: 'ok.app' }));
  await call('POST', '/hook', hookEv('PreToolUse', { session_id: 't1', tool_name: 'Bash', tool_input: { command: 'ls' } }));
  const by = Object.fromEntries((await state()).sessions.map(s => [s.id, s]));
  assert.equal(by.t1.tty, 'ttys003', 'later events keep it');
  assert.equal(by.t1.app, 'com.apple.Terminal');
  assert.equal(by.t2.tty, undefined, 'only the query from desk-hook counts, and it must match the pattern');
  assert.equal(by.t2.app, undefined);
  for (const id of ['t1', 't2']) await call('POST', '/hook', hookEv('SessionEnd', { session_id: id }));
});

test('stop shows the first line of the last reply', async () => {
  const end = async extra => {
    await call('POST', '/hook', hookEv('Stop', { session_id: 'r1', ...extra }));
    return (await state()).sessions.find(s => s.id === 'r1').activity;
  };
  assert.equal(await end({ last_assistant_message: '\n## **Selesai.** Semua `test` lulus\nDetail lain' }), 'Selesai. Semua test lulus');
  assert.equal(await end({ prompt_response: '- 3 file diubah' }), '3 file diubah');
  const file = path.join(DIR, 't.jsonl');
  const line = (type, content) => JSON.stringify({ type, message: { content } });
  fs.writeFileSync(file, [line('assistant', [{ type: 'text', text: 'Lama' }]), line('assistant', [{ type: 'text', text: 'Baru dari transcript' }, { type: 'tool_use' }]),
    line('assistant', [{ type: 'tool_use' }]), '{broken'].join('\n'));
  assert.equal(await end({ transcript_path: file }), 'Baru dari transcript');
  assert.equal(await end({ transcript_path: '/etc/passwd.jsonl' }), 'Selesai menjawab', 'files outside home are never read');
  assert.equal(await end({}), 'Selesai menjawab');
  await call('POST', '/hook', hookEv('SessionEnd', { session_id: 'r1' }));
});

test('codex and gemini sessions carry their agent; gemini events map to the same statuses', async () => {
  await call('POST', '/hook?agent=gemini', hookEv('BeforeTool', { session_id: 'g1', tool_name: 'run_shell_command', tool_input: { command: 'ls' } }));
  await call('POST', '/hook?agent=codex', hookEv('UserPromptSubmit', { session_id: 'c1' }));
  await call('POST', '/hook?agent=nope', hookEv('SessionStart', { session_id: 'n1' }));
  const by = Object.fromEntries((await state()).sessions.map(s => [s.id, s]));
  assert.equal(by.g1.agent, 'Gemini');
  assert.equal(by.g1.status, 'working');
  assert.equal(by.g1.activity, 'run_shell_command: ls');
  assert.equal(by.c1.agent, 'Codex');
  assert.equal(by.n1.agent, 'Claude', 'unknown agent keys fall back to Claude');
  await call('POST', '/hook?agent=gemini', hookEv('AfterAgent', { session_id: 'g1' }));
  assert.equal((await state()).sessions.find(s => s.id === 'g1').status, 'done');
  for (const id of ['g1', 'c1', 'n1']) await call('POST', '/hook', hookEv('SessionEnd', { session_id: id }));
});

test('permission waits for the panel, then returns allow', async () => {
  await state(); // the panel is polling
  const hook = call('POST', '/hook', ask('npm test'));
  await sleep(100);
  const st = await state();
  assert.equal(st.pending.length, 1);
  assert.equal(st.pending[0].detail, 'npm test');
  assert.equal(st.sessions[0].status, 'permission');
  assert.equal((await call('POST', '/decide', { id: st.pending[0].id, decision: 'allow' })).status, 200);
  const out = JSON.parse((await hook).text);
  assert.deepEqual(out.hookSpecificOutput, { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } });
  assert.equal((await state()).pending.length, 0);
});

test('edit requests carry a diff with a little context', async () => {
  await state();
  const old = 'a\nb\nc\nd\nold\ne';
  const hook = call('POST', '/hook', hookEv('PermissionRequest', { tool_name: 'Edit', tool_input: { file_path: '/a/x.js', old_string: old, new_string: old.replace('old', 'new1\nnew2') } }));
  await sleep(100);
  const req = (await state()).pending[0];
  assert.equal(req.detail, '/a/x.js');
  assert.deepEqual(req.diff, [['…', ''], [' ', 'c'], [' ', 'd'], ['-', 'old'], ['+', 'new1'], ['+', 'new2'], [' ', 'e']]);
  await call('POST', '/decide', { id: req.id, decision: 'terminal' });
  await hook;
  const w = call('POST', '/hook', hookEv('PermissionRequest', { tool_name: 'Write', tool_input: { file_path: '/a/y', content: 'x\n'.repeat(400) } }));
  await sleep(100);
  const wr = (await state()).pending[0];
  assert.equal(wr.diff.length, 301);
  assert.deepEqual(wr.diff.at(-1), ['…', '101 baris lagi']);
  assert.equal((await state()).pending[0].diff[0][0], '+');
  await call('POST', '/decide', { id: wr.id, decision: 'terminal' });
  await w;
  const b = call('POST', '/hook', ask('ls'));
  await sleep(100);
  const br = (await state()).pending[0];
  assert.equal(br.diff, null, 'shell commands have no diff');
  await call('POST', '/decide', { id: br.id, decision: 'terminal' });
  await b;
});

test('deny and terminal answers', async () => {
  for (const [decision, expect] of [['deny', 'deny'], ['terminal', null]]) {
    const hook = call('POST', '/hook', ask('rm -rf build'));
    await sleep(100);
    const { id } = (await state()).pending[0];
    await call('POST', '/decide', { id, decision });
    const text = (await hook).text;
    if (expect) assert.equal(JSON.parse(text).hookSpecificOutput.decision.behavior, expect);
    else assert.equal(text, '', 'terminal means an empty answer, so the agent asks in the terminal');
  }
  assert.equal((await call('POST', '/decide', { id: 'ffffffffffffffff', decision: 'allow' })).status, 404);
  assert.equal((await call('POST', '/decide', { id: 'x', decision: 'yes' })).status, 400);
});

test('malformed questions and plan approval go straight to the terminal', async () => {
  await state();
  for (const [tool, input] of [['AskUserQuestion', {}], ['AskUserQuestion', { questions: [{ question: 'Q?', options: [] }] }], ['ExitPlanMode', { plan: 'x' }]]) {
    const r = await call('POST', '/hook', hookEv('PermissionRequest', { tool_name: tool, tool_input: input }));
    assert.equal(r.text, '', tool);
  }
});

const QUESTIONS = [
  { question: 'Which framework?', header: 'Stack', multiSelect: false, options: [{ label: 'React', description: 'UI library' }, { label: 'Vue' }] },
  { question: 'Which checks?', multiSelect: true, options: [{ label: 'Lint' }, { label: 'Tests' }, { label: 'Types' }] },
];

test('a question is answered from the panel with the picked labels', async () => {
  await state();
  const hook = call('POST', '/hook', hookEv('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: { questions: QUESTIONS } }));
  await sleep(100);
  const st = await state();
  const req = st.pending[0];
  assert.equal(req.questions.length, 2);
  assert.deepEqual(req.questions[1].options.map(o => o.label), ['Lint', 'Tests', 'Types']);
  assert.equal(req.input, undefined, 'the raw input stays in the bridge');
  assert.equal(st.sessions.find(s => s.id === 's1').activity, 'Which framework?');
  const decide = body => call('POST', '/decide', { id: req.id, ...body });
  assert.equal((await decide({ decision: 'allow' })).status, 400, 'a bare allow would leave the agent without an answer');
  assert.equal((await decide({ decision: 'deny' })).status, 400);
  for (const answers of [[[0]], [[0, 1], [0]], [[2], [0]], [[0], []], [[0], [1, 1]], 'x'])
    assert.equal((await decide({ decision: 'answer', answers })).status, 400, JSON.stringify(answers));
  assert.equal((await decide({ decision: 'answer', answers: [[1], [0, 2]] })).status, 200);
  const out = JSON.parse((await hook).text).hookSpecificOutput;
  assert.deepEqual(out.decision, {
    behavior: 'allow',
    updatedInput: { questions: QUESTIONS, answers: { 'Which framework?': 'Vue', 'Which checks?': 'Lint, Types' } },
  });
  assert.equal((await state()).sessions.find(s => s.id === 's1').activity, 'Dijawab dari panel');
});

test('typed answers: alone, beside picks, and packed by decide.sh', async () => {
  const pack = v => Buffer.from(JSON.stringify(v)).toString('base64url');
  const askQ = async () => {
    await state();
    const hook = call('POST', '/hook', hookEv('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: { questions: QUESTIONS } }));
    await sleep(100);
    return { hook, id: (await state()).pending[0].id };
  };
  const { hook, id } = await askQ();
  for (const answers of [[['a', 'b'], [0]], [[0, 'a'], [0]], [['  '], [0]], [['x'.repeat(2001)], [0]], [['a'], ['b', 'c']]])
    assert.equal((await call('POST', '/decide', { id, decision: 'answer', answers: pack(answers) })).status, 400, JSON.stringify(answers).slice(0, 40));
  fs.mkdirSync(path.join(DIR, '.desk-panel'), { recursive: true });
  fs.writeFileSync(path.join(DIR, '.desk-panel', 'token'), TOKEN); // decide.sh reads it under HOME
  const said = `it's "$(id)" é ✓`;
  const child = spawn(path.join(ROOT, 'widget/desk-panel.widget/decide.sh'), [id, 'answer', pack([[said], [1, 'E2E']])], { env, stdio: 'ignore' });
  assert.equal(await new Promise(r => child.on('close', r)), 0);
  assert.deepEqual(JSON.parse((await hook).text).hookSpecificOutput.decision.updatedInput.answers, { 'Which framework?': said, 'Which checks?': 'Tests, E2E' });
});

test('the notch look is off until picked; sessions keep valid process ids', async () => {
  if (process.platform === 'darwin') assert.equal((await state()).notch, false);
  assert.equal((await call('POST', '/settings', { notch: 'yes' })).status, 400);
  assert.equal((await call('POST', '/settings', { notch: true })).status, 200);
  if (process.platform === 'darwin') assert.equal((await state()).notch, true);
  await call('POST', '/settings', { notch: false });
  await call('POST', '/hook?pids=412,88', hookEv('SessionStart', { session_id: 'p1' }));
  await call('POST', '/hook?pids=1;id', hookEv('SessionStart', { session_id: 'p2' }));
  const by = Object.fromEntries((await state()).sessions.map(s => [s.id, s.pids]));
  assert.deepEqual([by.p1, by.p2], ['412,88', undefined]);
  for (const id of ['p1', 'p2']) await call('POST', '/hook', hookEv('SessionEnd', { session_id: id }));
});

test('a plain permission request cannot be answered like a question', async () => {
  const hook = call('POST', '/hook', ask('ls'));
  await sleep(100);
  const { id } = (await state()).pending[0];
  assert.equal((await call('POST', '/decide', { id, decision: 'answer', answers: [[0]] })).status, 400);
  await call('POST', '/decide', { id, decision: 'terminal' });
  await hook;
});

test('Claude usage comes from Anthropic with the Keychain token', async () => {
  let st;
  for (let i = 0; i < 40 && !(st = await state()).quota.some(q => q.agent === 'Claude'); i++) await sleep(50);
  assert.deepEqual(st.quota.find(q => q.agent === 'Claude').windows.map(w => [w.span, w.pct]), [[300, 41]]);
  assert.deepEqual(usageCalls, [{ url: '/api/oauth/usage', auth: 'Bearer tok-123', beta: 'oauth-2025-04-20' }], 'asked once, not on every poll');
  assert.match(fs.readFileSync(path.join(DIR, 'security-args'), 'utf8').trim(), /^find-generic-password -s Claude Code-credentials -a \S+ -w$/);
  assert.equal(JSON.stringify(st).includes('tok-123'), false, 'the token never reaches the panel');
  const claude = () => state().then(x => x.quota.find(q => q.agent === 'Claude'));
  assert.deepEqual([(await claude()).account, (await claude()).active], ['Praktis', true]);
  await call('POST', '/hook?acct=99999999-8888-7777-6666-555555555555', hookEv('UserPromptSubmit', { session_id: 'd1' }));
  assert.equal((await claude()).active, false, 'a session on another account: these limits are not its limits');
  await call('POST', `/hook?acct=${CLI_ACCOUNT}`, hookEv('UserPromptSubmit', { session_id: 'd1' }));
  assert.equal((await claude()).active, true);
  await call('POST', '/hook?acct=not-an-id', hookEv('SessionEnd', { session_id: 'd1' }));
  assert.equal((await claude()).active, true, 'bad ids are ignored');
});

test('the bridge refuses to send the token anywhere but Anthropic', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bridge/server.js')],
    { env: { ...env, DESK_PANEL_PORT: String(PORT + 200), DESK_PANEL_USAGE_URL: 'https://api.anthropic.com.evil.example/x' }, timeout: 3000 });
  assert.notEqual(r.status, 0);
  assert.match(String(r.stderr), /must be on api\.anthropic\.com/);
});

test('usage limits: Claude from the status line through desk-hook, Codex from its session files', async () => {
  const statusLine = { session_id: 'x', rate_limits: { five_hour: { used_percentage: 23.5, resets_at: SOON }, seven_day: { used_percentage: 95, resets_at: SOON + 60 } } };
  execFileSync(path.join(ROOT, 'bridge/desk-hook'), ['StatusLine', 'claude'], { env, input: JSON.stringify(statusLine) });
  execFileSync(path.join(ROOT, 'bridge/desk-hook'), ['StatusLine', 'claude'], { env, input: JSON.stringify({ session_id: 'y' }) });
  const st = await state();
  assert.deepEqual(st.quota, [
    { agent: 'Claude', windows: [{ span: 300, pct: 23.5, resetsAt: SOON * 1000 }, { span: 10080, pct: 95, resetsAt: (SOON + 60) * 1000 }], account: 'Praktis', active: true },
    { agent: 'Codex', windows: [{ span: 300, pct: 78, resetsAt: SOON * 1000 }], account: '', active: true },
  ], 'a status line without limits keeps the last ones; a reset window is dropped');
  assert.equal(st.sessions.some(s => s.id === 'x'), false, 'the status line is not a session event');
  assert.equal((await call('POST', '/quota', 'nope')).status, 400);
});

test('a cancelled hook removes its request', async () => {
  await state();
  const req = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: '/hook', headers: { 'x-desk-token': TOKEN } });
  req.on('error', () => {});
  req.end(JSON.stringify(ask('sleep 1')));
  await sleep(100);
  assert.equal((await state()).pending.length, 1);
  req.destroy();
  await sleep(150);
  assert.equal((await state()).pending.length, 0);
});

test('no panel polling: request falls back to the terminal, never approves', async () => {
  await sleep(1700); // longer than DESK_PANEL_IDLE_MS
  const r = await call('POST', '/hook', ask('git push'));
  assert.equal(r.text, '');
  await state();
  const hook = call('POST', '/hook', ask('git push --force'));
  const t0 = Date.now();
  assert.equal((await hook).text, '', 'panel went quiet while waiting');
  assert.ok(Date.now() - t0 < 4000);
});

test('floating mode: requests wait only while the floating window shows the panel', async () => {
  const floatState = async () => JSON.parse((await call('GET', '/state?float=1')).text);
  await floatState();
  assert.equal((await call('POST', '/hook', ask('rm -rf build'))).text, '', 'no floating window: straight to the terminal');
  assert.equal((await call('POST', '/alive')).status, 200);
  await floatState();
  const hook = call('POST', '/hook', ask('rm -rf dist'));
  await sleep(100);
  const st = await floatState();
  assert.equal(st.pending.length, 1);
  await call('POST', '/decide', { id: st.pending[0].id, decision: 'deny' });
  assert.equal(JSON.parse((await hook).text).hookSpecificOutput.decision.behavior, 'deny');
  await state(); // back to the desktop widget for the other tests
});

test('focus timer: focus, then a break, and stop ends it', async () => {
  assert.equal((await call('POST', '/focus', { action: 'nap' })).status, 400);
  assert.equal((await call('POST', '/focus', { action: 'start' })).status, 200);
  let f = (await state()).focus;
  assert.equal(f.phase, 'focus');
  assert.equal(f.length, 500);
  await sleep(1600); // the 1 s sweep moves it on after 500 ms
  f = (await state()).focus;
  assert.equal(f.phase, 'break');
  assert.equal(f.length, 2500);
  await call('POST', '/focus', { action: 'stop' });
  assert.equal((await state()).focus, null);
});

test('calendar: the next event from the floating window, checked and clipped', async () => {
  assert.equal((await state()).calendar.status, 'waiting');
  assert.equal((await call('POST', '/calendar', { status: 'maybe' })).status, 400);
  assert.equal((await call('POST', '/calendar', { status: 'ok', next: { title: 'x', start: 'soon', end: 1 } })).status, 400);
  const start = Date.now() + 3600e3;
  await call('POST', '/calendar', { status: 'ok', next: { title: `  Standup\n${'tim '.repeat(30)}`, start, end: start + 900e3 } });
  const c = (await state()).calendar;
  assert.equal(c.status, 'ok');
  assert.equal(c.next.start, start);
  assert.ok(c.next.title.startsWith('Standup tim') && c.next.title.length <= 60);
  await call('POST', '/calendar', { status: 'ok', next: { title: 'Lewat', start: Date.now() - 1000, end: Date.now() + 1000 } });
  assert.equal((await state()).calendar.next, null, 'an event that has started is not next');
  await call('POST', '/calendar', { status: 'denied' });
  assert.deepEqual((await state()).calendar, { status: 'denied', next: null });
});

// desk-hook (bash and curl, the Mac) and desk-hook.js (Node, Windows and Linux) must behave the same.
const HOOKS = [['desk-hook', [path.join(ROOT, 'bridge/desk-hook')]], ['desk-hook.js', [process.execPath, path.join(ROOT, 'bridge/desk-hook.js')]]];
for (const [name, [cmd, ...pre]] of HOOKS) {
  test(`${name} passes the decision through`, async () => {
    await state();
    const p = spawn(cmd, [...pre, 'PermissionRequest'], { env });
    let out = '';
    p.stdout.on('data', c => (out += c));
    p.stdin.end(JSON.stringify(ask('ls')));
    let st;
    for (let i = 0; i < 40 && !(st = await state()).pending.length; i++) await sleep(50);
    const { id } = st.pending[0];
    await call('POST', '/decide', { id, decision: 'allow' });
    await new Promise(r => p.on('close', r));
    assert.equal(JSON.parse(out).hookSpecificOutput.decision.behavior, 'allow');
    const status = execFileSync(cmd, [...pre, 'Stop'], { env, input: JSON.stringify(hookEv('Stop')) }).toString();
    assert.equal(status, '');
    assert.equal((await state()).sessions[0].status, 'done');
  });

  test(`${name} exits cleanly when the bridge is down`, () => {
    const t0 = Date.now();
    const out = execFileSync(cmd, [...pre, 'PermissionRequest'],
      { env: { ...env, DESK_PANEL_PORT: '1' }, input: JSON.stringify(ask('ls')) }).toString();
    assert.equal(out, '');
    assert.ok(Date.now() - t0 < 1500);
  });
}

test('every decision is logged', () => {
  const log = fs.readFileSync(path.join(DIR, 'decisions.log'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual([...new Set(log.map(l => l.decision))].sort(), ['allow', 'answer', 'deny', 'terminal']);
  assert.equal(log.find(l => l.decision === 'answer').reason, '{"Which framework?":"Vue","Which checks?":"Lint, Types"}');
  assert.equal((fs.statSync(path.join(DIR, 'decisions.log')).mode & 0o777).toString(8), '600');
});

test('language setting changes the bridge texts and is saved to settings.json', async () => {
  assert.equal((await state()).lang, 'id');
  assert.equal((await call('POST', '/settings', { lang: 'xx' })).status, 400);
  assert.equal((await call('POST', '/settings', { adzan: 'yes' })).status, 400);
  assert.equal((await call('POST', '/settings', { lang: 'en' })).status, 200);
  await call('POST', '/hook', hookEv('UserPromptSubmit', { session_id: 'l1' }));
  const st = await state();
  assert.equal(st.lang, 'en');
  assert.equal(st.sessions.find(s => s.id === 'l1').activity, 'Working on the prompt');
  const saved = JSON.parse(fs.readFileSync(path.join(DIR, 'settings.json'), 'utf8'));
  assert.equal(saved.lang, 'en');
  assert.equal(saved.city, 'Jakarta', 'other fields keep their defaults');
  assert.equal((fs.statSync(path.join(DIR, 'settings.json')).mode & 0o777).toString(8), '600');
  await call('POST', '/settings', { lang: 'id' });
  await call('POST', '/hook', hookEv('SessionEnd', { session_id: 'l1' }));
});

test('CI tokens from the Settings tab: checked, saved, never sent back', async () => {
  assert.deepEqual((await state()).ciSetup, { github: '', gitlab: '', gitlabHost: '' });
  assert.equal((await call('POST', '/settings', { githubToken: 'short' })).status, 400);
  assert.equal((await call('POST', '/settings', { gitlabToken: 'glpat-"x' })).status, 400);
  assert.equal((await call('POST', '/settings', { gitlabHost: 'Evil/Host' })).status, 400);
  const res = await call('POST', '/settings', { githubToken: 'ghp_secret1234', gitlabToken: 'glpat-secret1234', gitlabHost: 'git.acme.io' });
  assert.equal(res.status, 200);
  assert.ok(!res.text.includes('secret1234'), 'the answer leaves the tokens out');
  const st = await state();
  assert.deepEqual(st.ciSetup, { github: 'settings', gitlab: 'settings', gitlabHost: 'git.acme.io' });
  assert.ok(!JSON.stringify(st).includes('secret1234'), '/state never carries a token');
  const saved = JSON.parse(fs.readFileSync(path.join(DIR, 'settings.json'), 'utf8'));
  assert.equal(saved.githubToken, 'ghp_secret1234');
  assert.equal((await call('POST', '/settings', { gitlabHost: 'https://GitLab.Example.com/' })).status, 200);
  assert.equal((await state()).ciSetup.gitlabHost, 'gitlab.example.com', 'a pasted link is kept as its host');
  assert.equal((await call('POST', '/settings', { githubToken: '', gitlabToken: '', gitlabHost: '' })).status, 200);
  assert.deepEqual((await state()).ciSetup, { github: '', gitlab: '', gitlabHost: '' });
});

test('the minimal pill items: known ones only, each once, at most 7, saved in a fixed order', async () => {
  assert.deepEqual((await state()).pill, ['status', 'quota', 'prayer', 'music', 'cpu', 'batt']);
  assert.equal((await call('POST', '/settings', { pill: ['cpu', 'hack'] })).status, 400);
  assert.equal((await call('POST', '/settings', { pill: ['cpu', 'cpu'] })).status, 400);
  assert.equal((await call('POST', '/settings', { pill: ['status', 'cpu', 'ram', 'disk', 'net', 'batt', 'prayer', 'music'] })).status, 400);
  assert.equal((await call('POST', '/settings', { pill: 'cpu' })).status, 400);
  assert.equal((await call('POST', '/settings', { pill: ['music', 'ram'] })).status, 200);
  assert.deepEqual((await state()).pill, ['music', 'ram']);
  assert.equal((await call('POST', '/settings', { pill: ['focus', 'cpu', 'meeting', 'prayer'] })).status, 200);
  assert.deepEqual((await state()).pill, ['prayer', 'meeting', 'focus', 'cpu']);
  assert.equal((await call('POST', '/settings', { pill: [] })).status, 200);
  assert.deepEqual((await state()).pill, []);
  fs.rmSync(path.join(DIR, 'settings.json'));
});

test('a hand-edited settings.json is picked up, and bad fields fall back', async () => {
  fs.writeFileSync(path.join(DIR, 'settings.json'), JSON.stringify({ lang: 'id', city: 'Makassar', lat: -5.14, lon: 119.42, adzan: 'nope' }));
  await sleep(20); // a new mtime
  const { prayer } = await state();
  assert.equal(prayer.city, 'Makassar');
  assert.equal(prayer.adzan, true);
  assert.deepEqual(Object.keys(prayer.times), ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']);
  assert.ok(prayer.next.at > Date.now());
  fs.rmSync(path.join(DIR, 'settings.json'));
  assert.equal((await state()).prayer.city, 'Jakarta', 'no file means the defaults');
});

test('adzan plays the file, and stop ends it', async () => {
  assert.equal((await call('POST', '/adzan', { action: 'test' })).status, 404, 'no file yet');
  assert.equal((await state()).prayer.hasFile, false);
  fs.writeFileSync(path.join(DIR, 'adzan.mp3'), 'x');
  assert.equal((await call('POST', '/adzan', { action: 'test' })).status, 200);
  for (let i = 0; i < 40 && !fs.existsSync(path.join(DIR, 'played')); i++) await sleep(50);
  assert.equal(fs.readFileSync(path.join(DIR, 'played'), 'utf8').trim(), path.join(DIR, 'adzan.mp3'));
  const { prayer } = await state();
  assert.equal(prayer.playing, 'dhuhr');
  assert.equal(prayer.hasFile, true);
  assert.equal(JSON.parse((await call('POST', '/adzan', { action: 'stop' })).text).ok, true);
  assert.equal((await state()).prayer.playing, null);
  assert.equal((await call('POST', '/adzan', { action: 'loud' })).status, 400);
});

test('subuh plays its own file when there is one', async () => {
  const played = path.join(DIR, 'played');
  const playFajr = async () => {
    fs.rmSync(played, { force: true });
    assert.equal((await call('POST', '/adzan', { action: 'test', prayer: 'fajr' })).status, 200);
    for (let i = 0; i < 40 && !fs.existsSync(played); i++) await sleep(50);
    return fs.readFileSync(played, 'utf8').trim();
  };
  assert.equal(await playFajr(), path.join(DIR, 'adzan.mp3'), 'falls back to adzan.mp3');
  assert.equal((await state()).prayer.hasSubuhFile, false);
  fs.writeFileSync(path.join(DIR, 'adzan-subuh.mp3'), 'x');
  assert.equal(await playFajr(), path.join(DIR, 'adzan-subuh.mp3'));
  const { prayer } = await state();
  assert.equal(prayer.playing, 'fajr');
  assert.equal(prayer.hasSubuhFile, true);
  await call('POST', '/adzan', { action: 'stop' });
});

test('the floating window moves the prayer place, unless auto location is off', async () => {
  assert.equal((await state()).prayer.location, 'waiting');
  assert.equal((await call('POST', '/location', { status: 'maybe' })).status, 400);
  assert.equal((await call('POST', '/location', { status: 'ok', lat: 200, lon: 0 })).status, 400);
  assert.equal(JSON.parse((await call('POST', '/location', { status: 'ok', lat: -6.91752, lon: 107.61912, city: 'Bandung' })).text).saved, true);
  let { prayer } = await state();
  assert.equal(prayer.city, 'Bandung');
  assert.equal(prayer.location, 'ok');
  const saved = JSON.parse(fs.readFileSync(path.join(DIR, 'settings.json'), 'utf8'));
  assert.deepEqual([saved.lat, saved.lon], [-6.92, 107.62], 'stored rounded to about 1 km');
  await call('POST', '/location', { status: 'ok', lat: -6.2, lon: 106.8 });
  assert.equal((await state()).prayer.city, '-6.2, 106.8', 'no city name: the coordinates stand in');
  await call('POST', '/location', { status: 'denied' });
  ({ prayer } = await state());
  assert.equal(prayer.location, 'denied');
  assert.equal(prayer.city, '-6.2, 106.8', 'the last place stays');
  fs.writeFileSync(path.join(DIR, 'settings.json'), JSON.stringify({ ...saved, city: 'Rumah', autoLocation: false }));
  await sleep(20);
  assert.equal(JSON.parse((await call('POST', '/location', { status: 'ok', lat: 1, lon: 1, city: 'X' })).text).saved, false);
  assert.equal((await state()).prayer.city, 'Rumah');
  fs.rmSync(path.join(DIR, 'settings.json'));
});
