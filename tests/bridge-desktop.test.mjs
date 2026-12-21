// The bridge as it runs on Windows and Linux beside the desktop app: notifications and the adzan go to the app,
// and the Claude sign-in comes from ~/.claude/.credentials.json instead of the Keychain.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 48100 + Math.floor(Math.random() * 90);
const USAGE_PORT = PORT + 100;
const GITHUB_PORT = PORT + 200;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-panel-desktop-'));
const TOKEN = 'c'.repeat(64);
fs.writeFileSync(path.join(DIR, 'token'), TOKEN, { mode: 0o600 });
fs.writeFileSync(path.join(DIR, 'adzan.mp3'), 'x');
fs.mkdirSync(path.join(DIR, '.claude'));
fs.writeFileSync(path.join(DIR, '.claude', '.credentials.json'),
  JSON.stringify({ claudeAiOauth: { accessToken: 'file-tok', expiresAt: Date.now() + 3600e3 } }));
const env = { ...process.env, DESK_PANEL_DIR: DIR, DESK_PANEL_PORT: String(PORT), DESK_PANEL_PLATFORM: 'linux', HOME: DIR,
  USERPROFILE: DIR, // os.homedir() reads this on Windows, HOME elsewhere
  CLAUDE_CONFIG_DIR: '', DESK_PANEL_FOCUS_MS: '300', DESK_PANEL_BREAK_MS: '60000',
  DESK_PANEL_USAGE_URL: `http://127.0.0.1:${USAGE_PORT}/api/oauth/usage`,
  DESK_PANEL_GITHUB_API: `http://127.0.0.1:${GITHUB_PORT}`, GH_TOKEN: 'gho_testtoken123', DESK_PANEL_CI_EVERY_MS: '200' };
delete env.DESK_PANEL_PLAYER;
delete env.DESK_PANEL_NOTIFY;
delete env.CLAUDE_CONFIG_DIR;

const auths = [];
const usageServer = http.createServer((req, res) => { auths.push(req.headers.authorization); res.end('{}'); });

// A repo the AI session works in, and a GitHub API whose one run can be switched from running to failed.
const REPO = path.join(DIR, 'code', 'app');
fs.mkdirSync(path.join(REPO, '.git'), { recursive: true });
fs.writeFileSync(path.join(REPO, '.git', 'config'), '[remote "origin"]\n\turl = git@github.com:acme/app.git\n');
fs.writeFileSync(path.join(REPO, '.git', 'HEAD'), 'ref: refs/heads/main\n');
let ghRun = { status: 'in_progress', conclusion: null };
const ghAuths = new Set();
const githubServer = http.createServer((req, res) => {
  ghAuths.add(req.headers.authorization);
  const at = new Date().toISOString();
  if (req.url.startsWith('/repos/acme/app/actions/runs?')) {
    return res.end(JSON.stringify({ workflow_runs: [{ id: 9, workflow_id: 1, name: 'test', head_branch: 'main', ...ghRun, run_started_at: at, updated_at: at }] }));
  }
  if (req.url.startsWith('/repos/acme/app/actions/runs/9/jobs')) return res.end(JSON.stringify({ jobs: [{ name: 'linux', ...ghRun }] }));
  res.statusCode = 404;
  res.end('{}');
});

function call(method, url, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: url, headers: { 'x-desk-token': TOKEN } }, res => {
      let text = '';
      res.on('data', c => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const state = async () => JSON.parse((await call('GET', '/state')).text);

let server;
test.before(async () => {
  await new Promise(r => usageServer.listen(USAGE_PORT, '127.0.0.1', r));
  await new Promise(r => githubServer.listen(GITHUB_PORT, '127.0.0.1', r));
  server = spawn(process.execPath, [path.join(ROOT, 'bridge/server.js')], { env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await call('GET', '/state'); return; } catch { await sleep(50); } }
  throw new Error('bridge did not start');
});
test.after(() => { server.kill(); usageServer.close(); githubServer.close(); });

test('the adzan is handed to the app window, and stop takes it back', async () => {
  assert.equal((await call('POST', '/adzan', { action: 'test' })).status, 200);
  const { prayer } = await state();
  assert.equal(prayer.playing, 'dhuhr');
  assert.equal(prayer.sound.file, 'adzan.mp3', 'a file name only, never a path');
  assert.ok(prayer.sound.at > 0);
  assert.equal(JSON.parse((await call('POST', '/adzan', { action: 'stop' })).text).ok, true);
  const after = (await state()).prayer;
  assert.equal(after.playing, null);
  assert.equal(after.sound, null);
});

test('notifications become notices for the app, newest last', async () => {
  assert.deepEqual((await state()).notices, []);
  await call('POST', '/focus', { action: 'start' });
  let notices = [];
  for (let i = 0; i < 40 && !notices.length; i++) { await sleep(100); notices = (await state()).notices; }
  assert.equal(notices.length, 1, 'the focus timer ends in a break, with a notice');
  assert.equal(notices[0].id, 1);
  assert.ok(notices[0].title && notices[0].msg);
  await call('POST', '/focus', { action: 'stop' });
});

test('Claude usage is read with the token from the credentials file', async () => {
  for (let i = 0; i < 40 && !auths.length; i++) await sleep(50);
  assert.equal(auths[0], 'Bearer file-tok');
});

test('CI of the repo an AI session works in; the folder stays out of /state; a finished run is announced', async () => {
  const hook = { hook_event_name: 'UserPromptSubmit', session_id: 'ci1', cwd: path.join(REPO, 'src') };
  await call('POST', '/hook?agent=claude', hook);
  let st = await state();
  for (let i = 0; i < 40 && !(st.ci && st.ci.runs.length); i++) { await sleep(100); st = await state(); }
  assert.equal(st.ci.status, 'ok');
  const [run] = st.ci.runs;
  assert.deepEqual([run.provider, run.full, run.branch, run.status], ['GitHub', 'acme/app', 'main', 'running']);
  assert.deepEqual(run.jobs, [{ name: 'linux', status: 'running' }]);
  assert.ok(!('cwd' in st.sessions.find(s => s.id === 'ci1')), 'the session folder is not sent to the panel');
  assert.deepEqual([...ghAuths], ['Bearer gho_testtoken123']);
  const before = st.notices.length;
  ghRun = { status: 'completed', conclusion: 'failure' };
  for (let i = 0; i < 40 && st.ci.runs[0].status !== 'failed'; i++) { await sleep(100); st = await state(); }
  assert.equal(st.ci.runs[0].status, 'failed');
  const notice = st.notices.slice(before).find(n => /CI/.test(n.title));
  assert.ok(notice, 'a run that was going and failed gets a notification');
  assert.match(notice.title, /app/);
  assert.equal(notice.msg, 'test · main');
});
