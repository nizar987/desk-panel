// CI reading (bridge/ci.js): remotes, git files, status mapping, and GitHub / GitLab answers from a fake fetch.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../bridge/ci.js');

const NOW = Date.parse('2026-12-20T15:00:00Z');
const iso = minAgo => new Date(NOW - minAgo * 60_000).toISOString();

// A repo folder with only the git files ci.js reads: config with origin, and HEAD.
function repo(remote, branch = 'main') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-panel-ci-'));
  fs.mkdirSync(path.join(dir, '.git'));
  fs.writeFileSync(path.join(dir, '.git', 'config'), `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${remote}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);
  fs.writeFileSync(path.join(dir, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`);
  fs.mkdirSync(path.join(dir, 'src', 'deep'), { recursive: true });
  return dir;
}

// fetch stand-in: routes by URL path, records every call. A route is a body, or [status, body, etag].
function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, opts) => {
    calls.push({ url, headers: opts.headers });
    const u = new URL(url);
    const hit = routes[`${u.pathname}${u.search}`] ?? routes[u.pathname];
    if (hit === undefined) return new Response('{}', { status: 404 });
    const [status, body, etag] = Array.isArray(hit) && typeof hit[0] === 'number' ? hit : [200, hit, null];
    if (etag && opts.headers['If-None-Match'] === etag) return new Response(null, { status: 304 });
    return new Response(body === null ? null : JSON.stringify(body), { status, headers: etag ? { etag } : {} });
  };
  return { impl, calls };
}

test('remotes: https, scp and ssh forms, credentials dropped, bad ones refused', () => {
  assert.deepEqual(C.parseRemote('https://github.com/nizar987/desk-panel.git'), { host: 'github.com', path: 'nizar987/desk-panel' });
  assert.deepEqual(C.parseRemote('https://user:secret@github.com/a/b'), { host: 'github.com', path: 'a/b' });
  assert.deepEqual(C.parseRemote('git@github.com:a/b.git'), { host: 'github.com', path: 'a/b' });
  assert.deepEqual(C.parseRemote('ssh://git@gitlab.example.com:2222/group/sub/proj.git'), { host: 'gitlab.example.com', path: 'group/sub/proj' });
  assert.deepEqual(C.parseRemote('github.com/a/b'), { host: 'github.com', path: 'a/b' });
  for (const bad of ['', 'not a url', 'https://github.com/a', 'https://github.com/a/b c', 'file:///tmp/x', '/local/path', 'https://github.com/../x', 'git@gitlab.com:a/./b']) {
    assert.equal(C.parseRemote(bad), null, bad);
  }
});

test('targets: github.com and GitLab hosts only; HEAD and odd branches mean every branch', () => {
  assert.deepEqual(C.targetOf('git@github.com:a/b.git', 'main'), { provider: 'GitHub', host: 'github.com', path: 'a/b', branch: 'main' });
  assert.equal(C.targetOf('https://github.com/a/b/c', 'main'), null, 'GitHub paths are owner/repo');
  assert.equal(C.targetOf('https://bitbucket.org/a/b', 'main'), null);
  assert.equal(C.targetOf('https://git.acme.io/g/p', 'main'), null, 'a self-hosted GitLab only when set');
  assert.equal(C.targetOf('https://git.acme.io/g/p', 'main', 'git.acme.io').provider, 'GitLab');
  assert.equal(C.targetOf('git@git.acme.io:g/p.git', 'main', 'git.acme.io:8443').host, 'git.acme.io:8443', 'the API goes to the port set');
  assert.equal(C.targetOf('ssh://git@git.acme.io:2222/g/p.git', null, 'git.acme.io:8443').path, 'g/p');
  assert.equal(C.targetOf('https://gitlab.com/g/p', 'HEAD').branch, null);
  assert.equal(C.targetOf('https://gitlab.com/g/p', 'a b;c').branch, null);
  assert.equal(C.targetOfEntry('https://github.com/a/b#release/1.2').branch, 'release/1.2');
});

test('git files are read from any folder inside the repo, worktrees included', () => {
  const dir = repo('git@github.com:a/b.git', 'feat/x');
  assert.deepEqual(C.gitInfo(path.join(dir, 'src', 'deep')), { remote: 'git@github.com:a/b.git', branch: 'feat/x' });
  // A worktree: .git is a file pointing at its own git dir, whose commondir leads back to the shared config.
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-panel-wt-'));
  const own = path.join(dir, '.git', 'worktrees', 'w1');
  fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(path.join(own, 'HEAD'), 'ref: refs/heads/wt-branch\n');
  fs.writeFileSync(path.join(own, 'commondir'), '../..\n');
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${own}\n`);
  assert.deepEqual(C.gitInfo(wt), { remote: 'git@github.com:a/b.git', branch: 'wt-branch' });
  assert.equal(C.gitInfo(os.tmpdir() === '/' ? '/nonexistent' : fs.mkdtempSync(path.join(os.tmpdir(), 'desk-panel-nogit-'))), null);
  assert.equal(C.gitInfo('relative/path'), null);
});

test('status mapping for GitHub runs and jobs, and GitLab pipelines', () => {
  assert.equal(C.ghStatus('in_progress', null), 'running');
  assert.equal(C.ghStatus('queued', null), 'queued');
  assert.equal(C.ghStatus('completed', 'success'), 'success');
  assert.equal(C.ghStatus('completed', 'timed_out'), 'failed');
  assert.equal(C.ghStatus('completed', 'cancelled'), 'cancelled');
  assert.equal(C.ghStatus('completed', 'whatever'), null);
  assert.equal(C.glStatus('running'), 'running');
  assert.equal(C.glStatus('canceled'), 'cancelled');
  assert.equal(C.glStatus('manual'), 'queued');
  assert.equal(C.glStatus('nope'), null);
});

const ghRun = (id, workflow, status, conclusion, minAgo, extra = {}) => ({
  id, workflow_id: workflow, name: `wf${workflow}`, head_branch: 'main', status, conclusion,
  run_started_at: iso(minAgo + 5), updated_at: iso(minAgo), html_url: `https://github.com/a/b/actions/runs/${id}`, ...extra,
});

test('GitHub: newest run per workflow, jobs only for runs that are not green, token only to the API', async () => {
  const dir = repo('https://github.com/a/b.git');
  const { impl, calls } = fakeFetch({
    '/repos/a/b/actions/runs': { workflow_runs: [
      ghRun(30, 1, 'completed', 'failure', 2), ghRun(20, 1, 'completed', 'success', 60), // older run of workflow 1 is dropped
      ghRun(31, 2, 'in_progress', null, 0), ghRun(32, 3, 'completed', 'success', 10),
      ghRun(33, 4, 'completed', 'success', 200 * 24 * 60), // finished more than six months ago
      ghRun(34, 5, 'weird', null, 1),
    ] },
    '/repos/a/b/actions/runs/30/jobs': { jobs: [
      { name: 'ubuntu', status: 'completed', conclusion: 'success' }, { name: 'windows', status: 'completed', conclusion: 'failure' },
    ] },
    '/repos/a/b/actions/runs/31/jobs': { jobs: [{ name: 'build', status: 'in_progress', conclusion: null }] },
  });
  const ci = C.createCi({ env: {}, fetchImpl: impl, findGhToken: async () => 'gho_testtoken123' });
  const out = await ci.refresh([path.join(dir, 'src')], { ciRepos: [] }, NOW);
  assert.equal(out.status, 'ok');
  assert.deepEqual(out.runs.map(r => [r.id, r.status]), [['gh-30', 'failed'], ['gh-31', 'running'], ['gh-32', 'success']]);
  const failed = out.runs.find(r => r.id === 'gh-30');
  assert.deepEqual(failed.jobs, [{ name: 'windows', status: 'failed' }, { name: 'ubuntu', status: 'success' }], 'worst job first');
  assert.equal(failed.repo, 'b');
  assert.equal(failed.full, 'a/b');
  assert.equal(failed.url, 'https://github.com/a/b/actions/runs/30');
  assert.deepEqual(out.runs.find(r => r.id === 'gh-32').jobs, [], 'a green run needs no job list');
  assert.ok(calls.some(c => c.url.startsWith('https://api.github.com/repos/a/b/actions/runs?per_page=20&branch=main')));
  assert.ok(calls.every(c => c.url.startsWith('https://api.github.com/') && c.headers.Authorization === 'Bearer gho_testtoken123'));
  assert.ok(!JSON.stringify(out).includes('gho_testtoken123'), 'the token never reaches the result');
  assert.deepEqual(ci.auth(), { github: 'gh', gitlab: '' }, 'where the token came from, not the token');
});

test('GitHub: an unchanged answer (ETag) is reused; a 401 asks gh for the token again', async () => {
  const dir = repo('git@github.com:a/b.git');
  const runs = [200, { workflow_runs: [ghRun(40, 1, 'completed', 'success', 1)] }, '"v1"'];
  const routes = { '/repos/a/b/actions/runs': runs };
  const { impl, calls } = fakeFetch(routes);
  let asked = 0;
  const ci = C.createCi({ env: {}, fetchImpl: impl, findGhToken: async () => { asked++; return 'gho_testtoken123'; } });
  await ci.refresh([dir], {}, NOW);
  const again = await ci.refresh([dir], {}, NOW + 1000);
  assert.equal(calls.filter(c => c.url.includes('/actions/runs')).at(-1).headers['If-None-Match'], '"v1"');
  assert.deepEqual(again.runs.map(r => r.id), ['gh-40'], 'a 304 keeps the last answer');
  assert.equal(asked, 1, 'the gh token is kept for a while');
  routes['/repos/a/b/actions/runs'] = [401, { message: 'Bad credentials' }];
  assert.equal((await ci.refresh([dir], {}, NOW + 2000)).status, 'error');
  await ci.refresh([dir], {}, NOW + 3000);
  assert.equal(asked, 2, 'after a 401 gh is asked again');
});

test('no token: "no-token"; no GitHub or GitLab repo open: null', async () => {
  const dir = repo('https://github.com/a/b');
  const ci = C.createCi({ env: {}, fetchImpl: fakeFetch({}).impl, findGhToken: async () => null });
  assert.deepEqual(await ci.refresh([dir], {}, NOW), { status: 'no-token', runs: [] });
  assert.equal(await ci.refresh([repo('https://bitbucket.org/a/b')], {}, NOW), null);
  assert.equal(await ci.refresh([], { ciRepos: [] }, NOW), null);
});

test('GitLab: the newest pipeline of a repo from settings, with its jobs, token only to that host', async () => {
  const { impl, calls } = fakeFetch({
    '/api/v4/projects/group%2Fsub%2Fapp/pipelines': [{ id: 7, status: 'failed', ref: 'main', source: 'push',
      created_at: iso(12), updated_at: iso(3), web_url: 'https://git.acme.io/group/sub/app/-/pipelines/7' }],
    '/api/v4/projects/group%2Fsub%2Fapp/pipelines/7/jobs': [{ name: 'test', status: 'failed' }, { name: 'lint', status: 'success' }],
  });
  const ci = C.createCi({ env: {}, fetchImpl: impl, findGhToken: async () => null });
  const out = await ci.refresh([], { ciRepos: ['https://git.acme.io/group/sub/app#main'], gitlabHost: 'git.acme.io', gitlabToken: 'glpat-secret123' }, NOW);
  assert.equal(out.status, 'ok');
  const [run] = out.runs;
  assert.deepEqual(ci.auth(), { github: '', gitlab: 'settings' });
  assert.deepEqual([run.id, run.provider, run.repo, run.status, run.name], ['gl-git.acme.io-7', 'GitLab', 'app', 'failed', 'push']);
  assert.deepEqual(run.jobs, [{ name: 'test', status: 'failed' }, { name: 'lint', status: 'success' }]);
  assert.ok(calls.some(c => c.url.startsWith('https://git.acme.io/api/v4/projects/group%2Fsub%2Fapp/pipelines?per_page=1&ref=main')));
  assert.ok(calls.every(c => c.url.startsWith('https://git.acme.io/') && c.headers['PRIVATE-TOKEN'] === 'glpat-secret123'));
});

test('own repos pushed in the last six months: default branch, one row each, worst workflow; the list is kept 30 min', async () => {
  const repoRow = (full, pushedDaysAgo, extra = {}) => ({ full_name: full, default_branch: 'main', archived: false, pushed_at: iso(pushedDaysAgo * 1440), ...extra });
  const routes = {
    '/user/repos': [
      repoRow('me/new', 1), repoRow('me/old', 200), repoRow('me/gone', 2, { archived: true }),
      repoRow('me/dev', 3, { default_branch: 'develop' }),
    ],
    '/repos/me/new/actions/runs': { workflow_runs: [
      ghRun(50, 1, 'completed', 'success', 1), ghRun(51, 2, 'completed', 'failure', 90), ghRun(52, 3, 'in_progress', null, 0),
    ] },
    '/repos/me/dev/actions/runs': { workflow_runs: [ghRun(60, 1, 'completed', 'success', 5, { head_branch: 'develop' })] },
  };
  const { impl, calls } = fakeFetch(routes);
  const ci = C.createCi({ env: {}, fetchImpl: impl, findGhToken: async () => 'gho_testtoken123' });
  const out = await ci.refresh([], {}, NOW);
  assert.deepEqual(out.runs.map(r => [r.id, r.repo, r.status]), [['gh-51', 'new', 'failed'], ['gh-60', 'dev', 'success']],
    'old and archived repos are left out; a repo shows its worst workflow');
  assert.ok(calls.some(c => c.url.includes('/repos/me/dev/actions/runs?per_page=20&branch=develop')), 'read on its default branch');
  const listed = () => calls.filter(c => c.url.includes('/user/repos')).length;
  await ci.refresh([], {}, NOW + 60_000);
  assert.equal(listed(), 1, 'the repo list is not read every minute');
  await ci.refresh([], {}, NOW + 31 * 60_000);
  assert.equal(listed(), 2);
});

test('own GitLab projects: newest pipeline on any ref, skipped ones passed over; projects the token may not read are dropped quietly', async () => {
  const pl = (id, ref, status, daysAgo) => ({ id, ref, status, source: 'push', created_at: iso(daysAgo * 1440 + 5), updated_at: iso(daysAgo * 1440), web_url: `https://git.acme.io/g/x/-/pipelines/${id}` });
  const routes = {
    '/api/v4/projects': [
      { path_with_namespace: 'g/tags', default_branch: 'master' }, { path_with_namespace: 'g/mr', default_branch: 'master' },
      { path_with_namespace: 'g/locked', default_branch: 'main' }, { path_with_namespace: 'g/none', default_branch: 'main' },
    ],
    '/api/v4/projects/g%2Ftags/pipelines': [pl(1, 'master', 'skipped', 1), pl(2, 'v2.0.0', 'success', 2)],
    '/api/v4/projects/g%2Fmr/pipelines': [pl(3, 'refs/merge-requests/12/head', 'success', 1)],
    '/api/v4/projects/g%2Flocked/pipelines': [403, { message: 'insufficient_granular_scope' }],
    '/api/v4/projects/g%2Fnone/pipelines': [],
  };
  const { impl, calls } = fakeFetch(routes);
  const ci = C.createCi({ env: {}, fetchImpl: impl, findGhToken: async () => null });
  const s = { gitlabHost: 'git.acme.io', gitlabToken: 'glpat-secret123' };
  const out = await ci.refresh([], s, NOW);
  assert.equal(out.status, 'ok', 'a project the token may not read is no error');
  assert.deepEqual(out.runs.map(r => [r.repo, r.branch, r.status]), [['mr', '!12', 'success'], ['tags', 'v2.0.0', 'success']]);
  assert.ok(calls.some(c => c.url.includes('/projects/g%2Ftags/pipelines?per_page=5')), 'any ref, not only master');
  const locked = () => calls.filter(c => c.url.includes('g%2Flocked')).length;
  await ci.refresh([], s, NOW + 60_000);
  assert.equal(locked(), 1, 'not asked again every minute');
});

test('a GitLab token that fails leaves the own GitHub repos in place, and the GitLab list is asked again', async () => {
  const routes = {
    '/user/repos': [{ full_name: 'me/app', default_branch: 'main', archived: false, pushed_at: iso(60) }],
    '/repos/me/app/actions/runs': { workflow_runs: [ghRun(70, 1, 'completed', 'success', 5)] },
    '/api/v4/projects': [401, { message: '401 Unauthorized' }],
  };
  const { impl, calls } = fakeFetch(routes);
  const ci = C.createCi({ env: {}, fetchImpl: impl, findGhToken: async () => 'gho_testtoken123' });
  const s = { gitlabToken: 'glpat-expired123' };
  const out = await ci.refresh([], s, NOW);
  assert.deepEqual(out && out.runs.map(r => r.id), ['gh-70']);
  await ci.refresh([], s, NOW + 60_000);
  assert.equal(calls.filter(c => c.url.includes('/api/v4/projects?')).length, 2, 'the failed list is tried again');
});

test('own repos: a run of another workflow that fails behind an older failure still gets its notification', async () => {
  const runs = { workflow_runs: [ghRun(81, 2, 'in_progress', null, 0), ghRun(80, 1, 'completed', 'failure', 600)] };
  const { impl } = fakeFetch({
    '/user/repos': [{ full_name: 'me/app', default_branch: 'main', archived: false, pushed_at: iso(60) }],
    '/repos/me/app/actions/runs': runs,
  });
  const ci = C.createCi({ env: {}, fetchImpl: impl, findGhToken: async () => 'gho_testtoken123' });
  const first = await ci.refresh([], {}, NOW);
  assert.deepEqual(first.runs.map(r => r.id), ['gh-80'], 'one row per own repo: the older failure');
  assert.deepEqual(ci.done(), [], 'the first read only learns what is there');
  runs.workflow_runs = [ghRun(81, 2, 'completed', 'failure', 0), ghRun(80, 1, 'completed', 'failure', 600)];
  await ci.refresh([], {}, NOW + 60_000);
  assert.deepEqual(ci.done().map(r => [r.id, r.status]), [['gh-81', 'failed']]);
});

test('the run cap drops the greenest runs, never a failure', async () => {
  const many = Array.from({ length: 70 }, (_, i) => ghRun(100 + i, i, 'completed', 'success', i + 1));
  const { impl } = fakeFetch({ '/repos/a/b/actions/runs': { workflow_runs: [...many, ghRun(999, 999, 'completed', 'failure', 5000)] } });
  const ci = C.createCi({ env: {}, fetchImpl: impl, findGhToken: async () => 'gho_testtoken123' });
  const out = await ci.refresh([repo('https://github.com/a/b')], {}, NOW);
  assert.equal(out.runs.length, 60);
  assert.equal(out.runs[0].id, 'gh-999');
});

test('an API override must be a local test address', () => {
  assert.throws(() => C.createCi({ env: { DESK_PANEL_GITHUB_API: 'https://evil.example' } }), /127\.0\.0\.1/);
  assert.doesNotThrow(() => C.createCi({ env: { DESK_PANEL_GITHUB_API: 'http://127.0.0.1:9999' } }));
});

test('a notification is due only for runs that were going and have now finished', () => {
  const prev = new Map([['a', 'running'], ['b', 'queued'], ['c', 'success'], ['d', 'running']]);
  const now = [{ id: 'a', status: 'failed' }, { id: 'b', status: 'success' }, { id: 'c', status: 'success' }, { id: 'd', status: 'running' }, { id: 'e', status: 'failed' }];
  assert.deepEqual(C.finished(prev, now).map(r => r.id), ['a', 'b']);
});

test('tokens: GitLab 19 fine-grained and custom prefixes pass; anything a shell or JSON would read differently does not', () => {
  const { TOKEN } = require('../bridge/settings.js');
  for (const ok of ['glpat-abcDEF123_-xyz', 'glpat-abc.01.def123', 'mycorp-ab+cd/ef==', 'github_pat_11ABC_def']) assert.ok(TOKEN.test(ok), ok);
  for (const bad of ['short', 'has space1', 'quo"te1234', 'semi;colon1', '~/abcdefgh', 'a$(id)bcdef', 'x'.repeat(513)]) assert.ok(!TOKEN.test(bad), bad);
});

test('a self-hosted GitLab may be given as a link, with a port', () => {
  const { gitlabHostOf, clean } = require('../bridge/settings.js');
  assert.equal(gitlabHostOf('https://GitLab.Example.com/'), 'gitlab.example.com');
  assert.equal(gitlabHostOf('https://gitlab.example.com/users/sign_in'), 'gitlab.example.com');
  assert.equal(gitlabHostOf('gitlab.example.com:8443'), 'gitlab.example.com:8443');
  assert.equal(gitlabHostOf('http://git.acme.io:8080'), 'git.acme.io:8080');
  for (const bad of ['localhost', 'github.com', 'git.acme.io:port', 'a b.com', 'git.acme.io:1:2', '"x".com']) assert.equal(gitlabHostOf(bad), '', bad);
  assert.equal(clean({ gitlabHost: 'https://gitlab.example.com/' }).gitlabHost, 'gitlab.example.com', 'a hand-edited link is read too');
});
