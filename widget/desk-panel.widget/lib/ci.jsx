import { React, run } from 'uebersicht';
import * as L from './logic.js';

const SHOWN = 4; // runs listed before "n more"
// settings.sh checks its arguments again before anything reaches the bridge.
const send = args => run(`desk-panel.widget/settings.sh ${args}`).catch(() => {});
const TOKEN = '[A-Za-z0-9_.+=:\\/\\-]{8,512}'; // same as the bridge: nothing in it needs quoting in a shell command
// A host, host:port, or a whole link to it (https://gitlab.example.com/); sent as host[:port].
const HOST_LINK = '(https?://)?[A-Za-z0-9.\\-]{1,253}(:[0-9]{1,5})?(/.*)?';
const hostOf = v => v.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');

// The jobs of a run that failed or still runs, each as a glyph and its name; a passed run needs no breakdown.
function Jobs({ jobs, t }) {
  if (!Array.isArray(jobs) || !jobs.length) return null;
  return (
    <ul className="jobs">
      {jobs.map(j => {
        const [label, color, glyph] = L.CI_STATUS[j.status] || L.CI_STATUS.queued;
        const mark = j.status === 'running' ? <i className="spin" aria-hidden="true" /> : <i style={{ color }} aria-hidden="true">{glyph}</i>;
        return <li key={j.name} className={j.status} aria-label={`${j.name}: ${t(label)}`}>{mark}{j.name}</li>;
      })}
    </ul>
  );
}

function Run({ run, now, t }) {
  const [label, color] = L.CI_STATUS[run.status];
  const live = run.status === 'running' || run.status === 'queued';
  return (
    <div className="row ci">
      <span className={`badge b-${run.provider}`}>{run.provider}</span>
      <div>
        <div className="p" title={run.full}>{run.repo}<span className="mute"> · {run.branch}</span></div>
        <div className="a">{run.name}</div>
        {(run.status === 'failed' || live) && <Jobs jobs={run.jobs} t={t} />}
      </div>
      <div className="s">
        <span className={`cist ${run.status}`}>
          {run.status === 'running' ? <i className="spin" aria-hidden="true" /> : <i className="dot" style={{ background: color }} />}{t(label)}
        </span>
        <div className="d">{live ? L.dur(now - run.startedAt, t) : t('ago', L.dur(now - run.updatedAt, t))}</div>
      </div>
    </div>
  );
}

// CI of the projects open in the AI sessions (and any listed in settings), from GitHub Actions and GitLab pipelines.
// Nothing at all while the bridge sends no `ci`, so the panel looks as before until the bridge reads CI.
export function CI({ ci, now, all, dispatch, t }) {
  if (!ci) return null;
  const runs = L.sortRuns(ci.runs);
  const head = <h2><span>{t('ci')}</span>{runs.length > 0 && <span>{t('ciRuns', runs.length)}</span>}</h2>;
  if (ci.status === 'no-token') return <div className="sec">{head}<div className="empty note">{t('ciNoToken')}</div></div>;
  if (ci.status === 'error') return <div className="sec">{head}<div className="empty note warn">{t('ciError')}</div></div>;
  if (!runs.length) return <div className="sec">{head}<div className="empty">{t('ciNone')}</div></div>;
  return (
    <div className="sec">
      {head}
      {(all ? runs : runs.slice(0, SHOWN)).map(r => <Run key={r.id} run={r} now={now} t={t} />)}
      {runs.length > SHOWN && (
        <button className="more" aria-expanded={all} onClick={() => dispatch({ type: 'CI_ALL' })}>
          {all ? t('collapse') : t('ciMore', runs.length - SHOWN)}
        </button>
      )}
    </div>
  );
}

// One saved value of the CI setup: "Saved" with Remove once the bridge has it, else a field to fill in. The bridge
// only says where a token comes from, so a token is never put back on screen. `via`: connected some other way (gh).
function Field({ label, saved, shown, via, hint, type, pattern, placeholder, onSave, onRemove, t }) {
  const submit = e => {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem('v');
    const v = input.value.trim();
    if (!new RegExp(`^${pattern}$`).test(v)) return;
    onSave(v);
    input.value = '';
  };
  return (
    <div className="cred">
      <div className="kv">
        <span className="l">{label}</span>
        {saved && (
          <span className="row-end">
            <span className="ok">{shown || t('tokenSaved')}</span>
            <button className="more" onClick={onRemove}>{t('remove')}</button>
          </span>
        )}
        {!saved && via && <span className="ok">{via}</span>}
      </div>
      {!saved && (
        <form className="field" onSubmit={submit}>
          <input name="v" type={type} required pattern={pattern} title={type === 'password' ? t('tokenBad') : undefined}
            autoComplete="off" autoCapitalize="off" spellCheck={false} aria-label={label} placeholder={placeholder} />
          <button type="submit">{t('save')}</button>
        </form>
      )}
      {!saved && hint && <div className="empty note">{hint}</div>}
    </div>
  );
}

// Settings tab: tokens for GitHub and GitLab, and a self-hosted GitLab's address.
export function CiSetup({ setup, t }) {
  if (!setup) return null;
  const via = { gh: t('viaGh'), env: t('viaEnv') };
  return (
    <div className="sec">
      <h2>{t('ciSetup')}</h2>
      <Field label={t('ghToken')} saved={setup.github === 'settings'} via={via[setup.github]} hint={t(via[setup.github] ? 'ghTokenOverride' : 'ghTokenHint')} type="password" pattern={TOKEN} placeholder="ghp_… / github_pat_…"
        onSave={v => send(`token github ${v}`)} onRemove={() => send('token github clear')} t={t} />
      <Field label={t('glToken')} saved={setup.gitlab === 'settings'} via={via[setup.gitlab]} hint={t('glTokenHint')} type="password" pattern={TOKEN} placeholder="glpat-…"
        onSave={v => send(`token gitlab ${v}`)} onRemove={() => send('token gitlab clear')} t={t} />
      <Field label={t('glHost')} saved={!!setup.gitlabHost} shown={setup.gitlabHost} hint={t('glHostHint')} type="text" pattern={HOST_LINK}
        placeholder={t('glHostDefault')} onSave={v => send(`gitlabhost ${hostOf(v)}`)} onRemove={() => send('gitlabhost clear')} t={t} />
    </div>
  );
}
