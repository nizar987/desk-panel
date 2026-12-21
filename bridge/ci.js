// CI runs for the desk panel: GitHub Actions and GitLab pipelines of the repos open in AI sessions, the ones listed in
// settings.json (ciRepos), and every repo of the user's own pushed to in the last six months (default branch, one row each). Read-only: nothing here can start, stop or re-run a job.
// Tokens: GitHub from settings.json githubToken, GH_TOKEN / GITHUB_TOKEN or `gh auth token`; GitLab from settings.json
// gitlabToken or GITLAB_TOKEN. Both can be saved from the panel's Settings tab.
// A token only ever goes to its own API host, and is never logged or put in /state.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const SEG = '[A-Za-z0-9_.-]+';
const GITHUB_PATH = new RegExp(`^${SEG}/${SEG}$`);
const GITLAB_PATH = new RegExp(`^${SEG}(/${SEG}){1,9}$`);
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const BRANCH = /^[A-Za-z0-9._/-]{1,200}$/;
// Token characters: what GitHub and GitLab use (GitLab 19 fine-grained and custom prefixes included). None needs
// quoting in a shell command or JSON, which the panel's settings.sh relies on.
const TOKEN = /^[A-Za-z0-9_.+=:\/-]{8,512}$/;
const TIMEOUT_MS = 10_000;
const TOKEN_EVERY_MS = 10 * 60_000; // `gh auth token` is asked again after this, or at once after a 401
const NO_TOKEN_EVERY_MS = 60_000; // gh gave nothing (not logged in yet, keychain slow after wake): ask again soon
const RECENT_MS = 183 * 24 * 3600_000; // six months: repos pushed since then are followed, older finished runs left out
const LIST_EVERY_MS = 30 * 60_000; // how often the user's repo list is read again
const MAX_REPOS = 40; // shortcut: the most recently pushed repos only; page through /user/repos if someone needs more
const MAX_RUNS = 60;
const MAX_JOBS = 6;
const MAX_CACHE = 300;
// gh sits outside the LaunchAgent's PATH on the Mac, so its usual homes are tried too.
const GH_BINS = ['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh'];
const ORDER = { failed: 0, running: 1, queued: 2, cancelled: 3, success: 4 };

const clip = (s, n = 80) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const ms = v => { const n = Date.parse(v); return Number.isFinite(n) ? n : null; };
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

// A git remote -> { host, path }, or null. Takes https://host/a/b(.git), git@host:a/b.git, ssh://git@host:22/a/b.git
// and host/a/b. Credentials in the URL are dropped.
function parseRemote(url) {
  const s = String(url || '').trim();
  const m = s.match(/^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/)
    || s.match(/^(?:[^@/\s]+@)?([^/:\s]+):(?!\/)(.+?)(?:\.git)?\/?$/)
    || s.match(/^([^/:@\s]+)\/(.+?)(?:\.git)?\/?$/);
  if (!m) return null;
  const host = m[1].toLowerCase();
  const dots = m[2].split('/').some(p => p === '.' || p === '..'); // would climb out of the API path
  return HOST.test(host) && GITLAB_PATH.test(m[2]) && !dots ? { host, path: m[2] } : null;
}

// What to read for one repo: { provider, host, path, branch }, or null for a host that is neither GitHub nor GitLab.
// branch null means every branch.
// gitlabHost may carry a port ("gitlab.example.com:8443"): remotes match on the name, the API is called with the port.
function targetOf(remote, branch, gitlabHost = '') {
  const r = parseRemote(remote);
  if (!r) return null;
  const b = typeof branch === 'string' && BRANCH.test(branch) && branch !== 'HEAD' ? branch : null;
  if (r.host === 'github.com') return GITHUB_PATH.test(r.path) ? { provider: 'GitHub', host: r.host, path: r.path, branch: b } : null;
  if (r.host === 'gitlab.com') return { provider: 'GitLab', host: r.host, path: r.path, branch: b };
  if (gitlabHost && r.host === gitlabHost.split(':')[0]) return { provider: 'GitLab', host: gitlabHost, path: r.path, branch: b };
  return null;
}

// url = "..." of [remote "origin"] in a git config file.
function originUrl(config) {
  let inOrigin = false;
  for (const line of config.split(/\r?\n/)) {
    const sec = line.match(/^\s*\[(.+)\]\s*$/);
    if (sec) { inOrigin = /^remote\s+"origin"$/.test(sec[1].trim()); continue; }
    const kv = inOrigin && line.match(/^\s*url\s*=\s*(.+?)\s*$/);
    if (kv) return kv[1];
  }
  return null;
}

// { remote, branch } of the git repo holding dir, read from its files: running git could pop up the Mac's
// "install developer tools" dialog, or not be on the bridge's PATH. Worktrees (.git as a file) are followed.
function gitInfo(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || dir.length > 4096) return null;
  for (let d = path.resolve(dir), i = 0; i < 64; i++) {
    const dotgit = path.join(d, '.git');
    let st = null;
    try { st = fs.statSync(dotgit); } catch { /* not here: look one folder up */ }
    if (st) {
      let gitdir = dotgit;
      if (st.isFile()) {
        const m = read(dotgit).match(/^gitdir:\s*(.+)$/m);
        if (!m) return null;
        gitdir = path.resolve(d, m[1].trim());
      }
      const common = read(path.join(gitdir, 'commondir')).trim();
      const remote = originUrl(read(path.join(common ? path.resolve(gitdir, common) : gitdir, 'config')));
      const head = read(path.join(gitdir, 'HEAD')).match(/^ref:\s*refs\/heads\/(.+?)\s*$/m);
      return remote ? { remote, branch: head ? head[1] : null } : null;
    }
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
  return null;
}

// settings.json ciRepos entry: "<remote>" or "<remote>#<branch>".
function targetOfEntry(entry, gitlabHost) {
  const s = String(entry);
  const at = s.lastIndexOf('#');
  return at > 0 ? targetOf(s.slice(0, at), s.slice(at + 1), gitlabHost) : targetOf(s, null, gitlabHost);
}

const GH_LIVE = { queued: 'queued', waiting: 'queued', requested: 'queued', pending: 'queued', in_progress: 'running' };
const GH_DONE = {
  success: 'success', neutral: 'success', failure: 'failed', timed_out: 'failed', startup_failure: 'failed',
  cancelled: 'cancelled', skipped: 'cancelled', stale: 'cancelled', action_required: 'queued',
};
const ghStatus = (status, conclusion) => (status === 'completed' ? GH_DONE[conclusion] : GH_LIVE[status]) || null;
const GL = {
  created: 'queued', waiting_for_resource: 'queued', preparing: 'queued', pending: 'queued', scheduled: 'queued', manual: 'queued',
  running: 'running', success: 'success', failed: 'failed', canceled: 'cancelled', canceling: 'cancelled', skipped: 'cancelled',
};
const glStatus = status => GL[status] || null;

// Jobs worth naming, worst first: { name, status }.
const jobList = list => list.filter(j => j.status && j.name)
  .sort((a, b) => ORDER[a.status] - ORDER[b.status]).slice(0, MAX_JOBS);

const byOrder = (a, b) => ORDER[a.status] - ORDER[b.status] || b.updatedAt - a.updatedAt;

const webUrl = (url, host) => (typeof url === 'string' && url.startsWith(`https://${host}/`) ? url : null);

function execText(bin, args) {
  return new Promise(resolve => execFile(bin, args, { timeout: 5000, windowsHide: true }, (err, out) => resolve(err ? null : String(out).trim())));
}

// http://127.0.0.1 stands in for an API in tests; anything else must be the real https host.
function apiBase(override, real) {
  if (!override) return real;
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(override)) throw new Error(`CI API override must be http://127.0.0.1:<port>: ${override}`);
  return override;
}

function createCi({ env = process.env, fetchImpl = fetch, findGhToken = null } = {}) {
  const githubApi = apiBase(env.DESK_PANEL_GITHUB_API, 'https://api.github.com');
  const gitlabApi = host => apiBase(env.DESK_PANEL_GITLAB_API, `https://${host}`);
  const cache = new Map(); // url -> { etag, body }: an unchanged answer (304) does not count against GitHub's rate limit
  let gh = { token: null, at: 0 };
  // lists: [GitHub, GitLab] as last read; denied: own repos the token may not read
  let mine = { lists: [[], []], targets: [], at: 0, key: '', denied: new Set() };
  let seen = new Map(); // run id -> status at the last refresh, every run read (not only the rows shown)
  let done = []; // runs that were going at the last refresh and have finished now
  let auth = { github: '', gitlab: '' }; // where the last refresh got each token: 'settings', 'env', 'gh' or ''

  async function get(url, headers) {
    const hit = cache.get(url);
    const r = await fetchImpl(url, {
      headers: { 'User-Agent': 'desk-panel', ...headers, ...(hit ? { 'If-None-Match': hit.etag } : {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (r.status === 304 && hit) return hit.body;
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
    const body = await r.json();
    const etag = r.headers.get('etag');
    if (etag) {
      if (cache.size >= MAX_CACHE) cache.clear();
      cache.set(url, { etag, body });
    }
    return body;
  }

  const ghHeaders = token => ({ Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' });

  async function githubToken(now) {
    const fromEnv = env.GH_TOKEN || env.GITHUB_TOKEN;
    if (fromEnv) return TOKEN.test(fromEnv.trim()) ? fromEnv.trim() : null;
    if (gh.at && now - gh.at < (gh.token ? TOKEN_EVERY_MS : NO_TOKEN_EVERY_MS)) return gh.token;
    let token = null;
    if (findGhToken) token = await findGhToken();
    else for (const bin of GH_BINS) if ((token = await execText(bin, ['auth', 'token', '--hostname', 'github.com']))) break;
    gh = { token: token && TOKEN.test(token) ? token : null, at: now };
    return gh.token;
  }

  // The newest run of each workflow (on the branch, when there is one), with the jobs of runs that are not green.
  async function github(t, token) {
    const headers = ghHeaders(token);
    const q = `per_page=20${t.branch ? `&branch=${encodeURIComponent(t.branch)}` : ''}`;
    const body = await get(`${githubApi}/repos/${t.path}/actions/runs?${q}`, headers);
    const seen = new Set();
    const runs = (Array.isArray(body && body.workflow_runs) ? body.workflow_runs : []).flatMap(r => {
      const status = r && ghStatus(r.status, r.conclusion);
      const updatedAt = r && ms(r.updated_at);
      const key = r && `${r.workflow_id}@${r.head_branch}`;
      if (!status || !Number.isInteger(r.id) || updatedAt === null || seen.has(key)) return [];
      seen.add(key);
      return [{
        id: `gh-${r.id}`, provider: 'GitHub', repo: t.path.split('/').pop(), full: t.path, branch: clip(r.head_branch || t.branch),
        name: clip(r.name || 'workflow'), status, startedAt: ms(r.run_started_at) ?? ms(r.created_at) ?? updatedAt, updatedAt,
        url: webUrl(r.html_url, 'github.com'), jobs: [], runId: r.id,
      }];
    });
    return Promise.all(runs.map(async ({ runId, ...run }) => {
      if (run.status === 'success' || run.status === 'cancelled') return run;
      const jb = await get(`${githubApi}/repos/${t.path}/actions/runs/${runId}/jobs?per_page=30`, headers).catch(() => null);
      const jobs = (Array.isArray(jb && jb.jobs) ? jb.jobs : []).map(j => ({ name: clip(j.name, 40), status: ghStatus(j.status, j.conclusion) }));
      return { ...run, jobs: jobList(jobs) };
    }));
  }

  // The user's own repos pushed to in the last six months, each on its default branch. A provider whose list fails keeps
  // its last list, without holding back the other's, and is tried again at the next refresh.
  async function myRepos(now, ghTok, glTok, s) {
    const glHost = s.gitlabHost || 'gitlab.com';
    const key = [ghTok, glTok, glHost].join(' '); // a token saved or changed in Settings reads the list again at once
    if (mine.at && mine.key === key && now - mine.at < LIST_EVERY_MS) return mine.targets;
    const since = now - RECENT_MS;
    const day = new Date(since).toISOString().slice(0, 10); // a day, not a moment, so the URL (and its ETag) holds all day
    const lists = await Promise.all([
      ghTok && get(`${githubApi}/user/repos?affiliation=owner,collaborator&sort=pushed&direction=desc&per_page=100`, ghHeaders(ghTok))
        .then(b => (Array.isArray(b) ? b : []).filter(r => r && !r.archived && ms(r.pushed_at) >= since)
          .map(r => targetOf(`github.com/${r.full_name}`, r.default_branch))),
      glTok && get(`${gitlabApi(glHost)}/api/v4/projects?membership=true&archived=false&order_by=last_activity_at&last_activity_after=${day}&per_page=100`, { 'PRIVATE-TOKEN': glTok })
        .then(b => (Array.isArray(b) ? b : []).map(p => p && targetOf(`https://${glHost}/${p.path_with_namespace}`, p.default_branch, s.gitlabHost))),
    ].map(p => Promise.resolve(p || []).catch(e => { console.error(`ci: repo list: ${e.message}`); return null; })));
    const failed = lists.includes(null);
    const kept = lists.map((l, i) => l || mine.lists[i]);
    mine = {
      lists: kept,
      targets: kept.flat().filter(Boolean).slice(0, MAX_REPOS).map(t => ({ ...t, mine: true })),
      // after a failure: at and key stay, so the next refresh reads the lists again
      at: failed ? mine.at : now, key: failed ? mine.key : key, denied: failed ? mine.denied : new Set(),
    };
    return mine.targets;
  }

  // GitLab pipelines have no workflow names: the newest pipeline, with its jobs when it is not green. For an own project,
  // the newest on any ref that was not skipped: many teams run pipelines only on tags and merge requests.
  async function gitlab(t, token) {
    const headers = { 'PRIVATE-TOKEN': token };
    const base = `${gitlabApi(t.host)}/api/v4/projects/${encodeURIComponent(t.path)}`;
    const q = t.mine ? 'per_page=5' : `per_page=1${t.branch ? `&ref=${encodeURIComponent(t.branch)}` : ''}`;
    const body = await get(`${base}/pipelines?${q}`, headers);
    const p = Array.isArray(body) ? (t.mine ? body.find(x => x && x.status !== 'skipped') : body[0]) : null;
    const status = p && glStatus(p.status);
    const updatedAt = p && ms(p.updated_at);
    if (!status || !Number.isInteger(p.id) || updatedAt === null) return [];
    const run = {
      id: `gl-${t.host}-${p.id}`, provider: 'GitLab', repo: t.path.split('/').pop(), full: t.path, branch: clip(String(p.ref || t.branch).replace(/^refs\/merge-requests\/(\d+)\/head$/, '!$1')),
      // name: merge_request_event -> merge request
      name: clip(p.name || String(p.source || 'pipeline').replace(/_event$/, '').replace(/_/g, ' ')), status, startedAt: ms(p.started_at) ?? ms(p.created_at) ?? updatedAt, updatedAt,
      url: webUrl(p.web_url, t.host), jobs: [],
    };
    if (status === 'success' || status === 'cancelled') return [run];
    const jb = await get(`${base}/pipelines/${p.id}/jobs?per_page=50`, headers).catch(() => null);
    const jobs = (Array.isArray(jb) ? jb : []).map(j => ({ name: clip(j.name, 40), status: glStatus(j.status) }));
    return [{ ...run, jobs: jobList(jobs) }];
  }

  // cwds: folders of the open AI sessions. -> { status: 'ok' | 'no-token' | 'error', runs } or null when there is no
  // GitHub or GitLab repo to follow (the panel then shows no CI section).
  async function refresh(cwds, s, now = Date.now()) {
    const ghSaved = TOKEN.test(s.githubToken || '');
    const ghTok = ghSaved ? s.githubToken : await githubToken(now);
    const glSaved = TOKEN.test(s.gitlabToken || '');
    const glTok = [s.gitlabToken, env.GITLAB_TOKEN].map(v => String(v || '').trim()).find(v => TOKEN.test(v)) || null;
    auth = {
      github: !ghTok ? '' : ghSaved ? 'settings' : env.GH_TOKEN || env.GITHUB_TOKEN ? 'env' : 'gh',
      gitlab: !glTok ? '' : glSaved ? 'settings' : 'env',
    };
    const all = [
      ...await myRepos(now, ghTok, glTok, s), // first, so a session or settings entry on the same branch replaces it
      ...cwds.map(c => { const g = gitInfo(c); return g && targetOf(g.remote, g.branch, s.gitlabHost); }),
      ...(s.ciRepos || []).map(e => targetOfEntry(e, s.gitlabHost)),
    ].filter(Boolean);
    const targets = [...new Map(all.map(t => [`${t.provider} ${t.host} ${t.path} ${t.branch}`, t])).values()]
      .filter(t => !(t.mine && mine.denied.has(`${t.host} ${t.path}`)));
    if (!targets.length) {
      seen = new Map();
      done = [];
      return null;
    }
    let missing = 0;
    let failed = 0;
    // Per target: [every run read, the rows shown]. Notifications go by every run, so a run hidden behind its repo's
    // worst row still counts.
    const found = await Promise.all(targets.map(async t => {
      const token = t.provider === 'GitHub' ? ghTok : glTok;
      if (!token) { missing++; return [[], []]; }
      try {
        const runs = await (t.provider === 'GitHub' ? github(t, token) : gitlab(t, token));
        return [runs, t.mine ? [...runs].sort(byOrder).slice(0, 1) : runs]; // one row per own repo: its worst workflow
      } catch (e) {
        // An own repo the token may not read (a fine-grained token limited to some projects): left out until the list is
        // read again, and not an error.
        if (t.mine && (e.status === 403 || e.status === 404)) {
          mine.denied.add(`${t.host} ${t.path}`);
          return [[], []];
        }
        failed++;
        if (e.status === 401 && t.provider === 'GitHub') gh = { token: null, at: 0 }; // gh may have a new one by now
        console.error(`ci: ${t.provider} ${t.path}: ${e.message}`);
        return [[], []];
      }
    }));
    const every = found.flatMap(([all]) => all);
    done = finished(seen, every);
    seen = new Map(every.map(r => [r.id, r.status]));
    const runs = found.flatMap(([, shown]) => shown)
      .filter(r => r.status === 'running' || r.status === 'queued' || now - r.updatedAt < RECENT_MS)
      .sort(byOrder).slice(0, MAX_RUNS); // worst first before the cut, so no failure is dropped
    const status = runs.length || (!missing && !failed) ? 'ok' : missing === targets.length ? 'no-token' : 'error';
    return { status, runs };
  }

  return { refresh, auth: () => auth, done: () => done };
}

// Runs that were running or queued at the last read and have finished now: what deserves a notification.
function finished(prev, runs) {
  return runs.filter(r => (r.status === 'failed' || r.status === 'success') && ['running', 'queued'].includes(prev.get(r.id)));
}

module.exports = { parseRemote, targetOf, targetOfEntry, gitInfo, originUrl, ghStatus, glStatus, createCi, finished };
