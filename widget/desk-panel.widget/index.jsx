import { React, run } from 'uebersicht';
import { Tawar } from './lib/mascot.jsx';
import * as L from './lib/logic.js';
import { tr } from './lib/i18n.js';
import { Prayers, Settings } from './lib/prayers.jsx';
import { Activity } from './lib/activity.jsx';
import { Today } from './lib/agenda.jsx';
import { CI, CiSetup } from './lib/ci.jsx';
import { PhoneSetup } from './lib/phone.jsx';

// ---- Settings: change, save, and Übersicht reloads the widget ----
const MODE = 'minimal'; // 'minimal' = pill that grows to the full panel on hover, 'penuh' = always the full panel
const FLOAT = true; // true = shown only by the floating window (floater/), always above other windows
const TOP = 8; // px below the menu bar, unless the panel joins the notch (Settings tab)
const MENUBAR = 38; // menu bar height for the notch look, until the floating window gives the real one (--dp-bar)
const WIDGET_ID = 'desk-panel-widget-index-jsx'; // the id Übersicht gives this widget
const MAX_ANSWER = 2000; // same as bridge/server.js
const COLLAPSE_MS = 1500; // minimal mode shrinks this long after the mouse leaves
const DIFF_ROWS = 6; // diff lines shown before "Lihat semua"
const PRAYER_SOON_MS = 30 * 60_000; // the pill shows the next prayer this long before it

// With FLOAT the bridge holds permission requests only while the floating window says it shows the panel.
export const command = `desk-panel.widget/panel.sh${FLOAT ? ' float' : ''}`;
export const refreshFrequency = 1000;
export const className = `top:${TOP}px;left:50%;transform:translateX(-50%);`;

export const initialState = {
  data: null, error: false, hover: false, leftAt: 0, min: false, look: [0, 0], open: false, pokes: [],
  mood: { shown: 'santai', cand: 'santai', since: 0 }, reaction: null, net: null, rates: null, lastDoneAt: 0,
  tab: 'main', ciAll: false, hist: { cpu: [], mem: [], rx: [], tx: [] }, // activity tab charts
  picks: { id: null, sel: [], texts: [] }, // options picked and answers typed for the question on screen
  notch: false,
  lang: 'id', langAt: 0, // langAt: when the user picked a language here; the bridge may not have it for a moment
  pill: L.PILL_DEFAULT, pillAt: 0, // what the minimal pill shows; pillAt works like langAt
};

const react = (mood, ms) => ({ mood, at: Date.now(), until: Date.now() + ms });

function onData(ev, prev, now) {
  let data;
  try {
    if (ev.error) throw new Error(String(ev.error));
    data = JSON.parse(ev.output);
  } catch (e) {
    return { ...prev, error: true };
  }
  const { sample, rates } = L.netRates(prev.net, data.net, now);
  const bridge = data.bridge;
  const cand = L.baseMood({ cpu: data.cpu, batt: data.batt, music: data.music, bridge, hour: new Date(now).getHours() });
  const doneAt = bridge ? bridge.lastDoneAt : prev.lastDoneAt;
  const reaction = prev.lastDoneAt && doneAt > prev.lastDoneAt ? react('senang', 1500) : prev.reaction;
  const lang = bridge && bridge.lang && now - prev.langAt > 3000 ? bridge.lang : prev.lang;
  const pill = bridge && Array.isArray(bridge.pill) && now - prev.pillAt > 3000 ? bridge.pill : prev.pill;
  const h = prev.hist;
  const hist = {
    cpu: L.pushHist(h.cpu, data.cpu || 0),
    mem: L.pushHist(h.mem, data.mem.used ? (data.mem.used / data.mem.total) * 100 : 0),
    rx: L.pushHist(h.rx, rates ? rates[0] : 0),
    tx: L.pushHist(h.tx, rates ? rates[1] : 0),
  };
  const min = L.stayMin(prev.min, prev.data ? prev.data.bridge : null, bridge);
  return { ...prev, data, error: false, min, net: sample, rates, hist, mood: L.nextMood(prev.mood, cand, now), lastDoneAt: doneAt, reaction, lang, pill,
    notch: bridge ? bridge.notch === true : prev.notch };
}

export function updateState(ev, prev) {
  const now = Date.now();
  const reacting = prev.reaction && prev.reaction.until > now;
  switch (ev.type) {
    case 'UB/COMMAND_RAN':
      return onData(ev, prev, now);
    case 'HOVER':
      return prev.hover ? prev : { ...prev, hover: true, min: false, reaction: reacting ? prev.reaction : react('lambai', 1200) };
    case 'LEAVE':
      // The floater repeats mouseout every second as a safety net, so only the first one starts the countdown.
      return prev.hover ? { ...prev, hover: false, leftAt: now, look: [0, 0] } : prev;
    case 'MINIMIZE': // the corner button, or a click outside the panel (floater)
      return { ...prev, hover: false, leftAt: 0, min: true, look: [0, 0] };
    case 'LOOK':
      return { ...prev, look: ev.look };
    case 'POKE': {
      const pokes = [...prev.pokes.filter(t => now - t < 1000), now];
      return pokes.length >= 3 ? { ...prev, pokes: [], reaction: react('pusing', 2500) } : { ...prev, pokes, reaction: react('kesal', 900) };
    }
    case 'ANSWER': // the picks stay: they belong to this request's id, and are needed again when sending fails
      return { ...prev, open: false, reaction: { allow: react('angguk', 1400), answer: react('angguk', 1400), deny: react('geleng', 1400) }[ev.decision] || prev.reaction };
    // A single-choice question takes one answer: picking an option drops the typed one, and typing drops the pick.
    case 'PICK': {
      const { sel, texts } = prev.picks.id === ev.id ? prev.picks : initialState.picks;
      return { ...prev, picks: { id: ev.id, sel: L.pick(sel, ev.q, ev.i, ev.multi), texts: ev.multi ? texts : { ...texts, [ev.q]: '' } } };
    }
    case 'TYPE': {
      const { sel, texts } = prev.picks.id === ev.id ? prev.picks : initialState.picks;
      const keep = ev.multi || !ev.text.trim();
      return { ...prev, picks: { id: ev.id, sel: keep ? sel : Object.assign([...sel], { [ev.q]: [] }), texts: { ...texts, [ev.q]: ev.text } } };
    }
    case 'LANG':
      return { ...prev, lang: ev.lang, langAt: now };
    case 'PILL':
      return { ...prev, pill: ev.pill, pillAt: now };
    case 'TAB':
      return { ...prev, tab: ev.tab };
    case 'CI_ALL':
      return { ...prev, ciAll: !prev.ciAll };
    case 'TOGGLE_OPEN':
      return { ...prev, open: !prev.open };
    default:
      return prev;
  }
}

const gib = b => (b / 2 ** 30).toFixed(1);
const gb = b => Math.round(b / 1e9);

const REQ_ID = /^[a-f0-9]{16}$/;

export function Question({ req, count, now, picks, dispatch, t }) {
  const { sel, texts } = picks.id === req.id ? picks : initialState.picks;
  const answers = L.answersFrom(sel, texts, req.questions);
  const send = decision => {
    if (!REQ_ID.test(req.id)) return;
    if (decision === 'answer' && !L.answered(answers)) return;
    run(`desk-panel.widget/decide.sh ${req.id} ${decision === 'answer' ? `answer ${L.packAnswers(answers)}` : decision}`).catch(() => {});
    dispatch({ type: 'ANSWER', decision });
  };
  return (
    <div className="ask" role="alert">
      <div className="top">
        <span className="who"><span className={`badge b-${req.agent}`}>{req.agent}</span><b>{req.project}</b></span>
        <span className="mute">{count > 1 ? t('nOfM', 1, count) : ''}</span>
      </div>
      <div className="what">{t('a_AskUserQuestion')}</div>
      {req.questions.map((q, qi) => (
        <div className="qq" key={qi} role={q.multiSelect ? 'group' : 'radiogroup'} aria-labelledby={`qq-${req.id}-${qi}`}>
          <div className="qt" id={`qq-${req.id}-${qi}`}>{q.header && <span className="chip">{q.header}</span>}{q.question}</div>
          {q.multiSelect && <div className="hint">{t('pickMany')}</div>}
          {q.options.map((o, i) => {
            const on = (sel[qi] || []).includes(i);
            return (
              <button key={i} className={`opt${on ? ' on' : ''}${q.multiSelect ? ' multi' : ''}`} role={q.multiSelect ? 'checkbox' : 'radio'} aria-checked={on}
                onClick={e => {
                  if (!q.multiSelect) e.currentTarget.closest('.qq').querySelector('input').value = ''; // not controlled: a redraw each second must not touch the text being typed
                  dispatch({ type: 'PICK', id: req.id, q: qi, i, multi: q.multiSelect });
                }}>
                <i className="mark" aria-hidden="true">{on ? '✓' : ''}</i>
                <span><b>{o.label}</b>{o.description && <small>{o.description}</small>}</span>
              </button>
            );
          })}
          <input className="own" key={req.id} type="text" maxLength={MAX_ANSWER} autoComplete="off" aria-label={`${t('ownAnswer')}: ${q.question}`} placeholder={t('ownAnswer')}
            onInput={e => dispatch({ type: 'TYPE', id: req.id, q: qi, text: e.currentTarget.value, multi: q.multiSelect })}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send('answer'); }} />
        </div>
      ))}
      <div className="meta"><span /><span>{t('waitingFor', L.dur(now - req.createdAt, t))}</span></div>
      <button className="btn yes send" disabled={!L.answered(answers)} onClick={() => send('answer')}>{t('sendAnswer')}</button>
      <button className="term" onClick={() => send('terminal')}>{t('answerInTerminal')}</button>
    </div>
  );
}

export function Quota({ quota, now, lang, t }) {
  if (!Array.isArray(quota) || !quota.length) return null;
  return (
    <div className="sec">
      <h2>{t('quota')}</h2>
      {quota.map(q => (
        <div className={`qa${q.active === false ? ' off' : ''}`} key={q.agent}>
          <div className="qh">
            <span className={`badge b-${q.agent}`}>{q.agent}</span>
            {q.account && <span className="mute">{q.account}</span>}
          </div>
          {q.active === false && <div className="empty note">{t('otherAccount')}</div>}
          {q.windows.map(w => {
            const span = L.spanLabel(w.span, t);
            const when = L.resetText(w.resetsAt, now, lang, t);
            return (
              <div className="stat q" key={w.span}>
                <span className="l">{span}</span>
                <div className="bar"><i className={L.level(w.pct)} style={{ width: `${Math.min(100, w.pct)}%` }} /></div>
                <span className="v" title={t('resetsAt', span, when)}>{L.pct(w.pct)} <span className="mute">· ↻ {when}</span></span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function Ask({ req, count, now, open, dispatch, t }) {
  const answer = decision => {
    if (!REQ_ID.test(req.id)) return;
    run(`desk-panel.widget/decide.sh ${req.id} ${decision}`).catch(() => {});
    dispatch({ type: 'ANSWER', decision });
  };
  const diff = Array.isArray(req.diff) ? req.diff : null;
  // about two wrapped lines at 340 px, or more diff lines than fit collapsed
  const long = req.detail.length > 60 || req.detail.includes('\n') || (diff && diff.length > DIFF_ROWS);
  return (
    <div className="ask" role="alert">
      <div className="top">
        <span className="who"><span className={`badge b-${req.agent}`}>{req.agent}</span><b>{req.project}</b></span>
        <span className="mute">{count > 1 ? t('nOfM', 1, count) : ''}</span>
      </div>
      <div className="what">{L.askTitle(req.tool, t)}</div>
      <pre className={open ? 'open' : ''}><code>{req.detail}</code></pre>
      {diff && (
        <pre className="diff" aria-label={t('changes')}>
          {(open ? diff : diff.slice(0, DIFF_ROWS)).map(([sign, text], i) => (
            <div key={i} className={`dl ${L.DIFF_CLASS[sign] || ''}`}><b>{sign}</b>{text || ' '}</div>
          ))}
        </pre>
      )}
      <div className="meta">
        {long ? <button className="more" onClick={() => dispatch({ type: 'TOGGLE_OPEN' })}>{open ? t('collapse') : t('showAll')}</button> : <span />}
        <span>{t('waitingFor', L.dur(now - req.createdAt, t))}</span>
      </div>
      <div className="btns">
        <button className="btn" onClick={() => answer('deny')}>{t('deny')}</button>
        <button className="btn yes" onClick={() => answer('allow')}>{t('allow')}</button>
      </div>
      <button className="term" onClick={() => answer('terminal')}>{t('answerInTerminal')}</button>
    </div>
  );
}

export function Sessions({ bridge, t }) {
  if (!bridge) return <div className="sec"><h2>{t('sessions')}</h2><div className="empty warn">{t('bridgeNotRunning')}</div></div>;
  const list = L.sortSessions(bridge.sessions);
  if (!list.length) return <div className="sec"><h2>{t('sessions')}</h2><div className="empty">{t('noSessions')}</div></div>;
  const extra = list.length - 4;
  return (
    <div className="sec">
      <h2><span>{t('sessions')}</span><span>{t('active', list.length)}</span></h2>
      {list.slice(0, 4).map(s => {
        const [label, color] = L.STATUS[s.status] || L.STATUS.you;
        const cells = [
          <span key="b" className={`badge b-${s.agent}`}>{s.agent}</span>,
          <div key="t"><div className="p">{s.project}</div><div className="a" title={s.activity}>{s.activity}</div></div>,
          <div key="s" className="s"><span><i className="dot" style={{ background: color }} />{t(label)}</span><div className="d">{L.dur(bridge.now - s.since, t)}</div></div>,
        ];
        const where = L.focusArgs(s);
        if (!where) return <div className="row" key={s.id}>{cells}</div>;
        const open = () => run(`desk-panel.widget/focus.sh ${where}`).catch(() => {});
        return <button className="row go" key={s.id} onClick={open} title={t('openTerminal')} aria-label={t('openTerminalOf', s.agent, s.project)}>{cells}</button>;
      })}
      {extra > 0 && <div className="empty">{t('moreSessions', extra)}</div>}
    </div>
  );
}

function Bar({ label, pct, value }) {
  return (
    <div className="stat">
      <span className="l">{label}</span>
      <div className="bar"><i className={L.level(pct)} style={{ width: `${Math.min(100, pct)}%` }} /></div>
      <span className="v">{value}</span>
    </div>
  );
}

const ICONS = {
  prev: 'M2 1.5h1.6v9H2zM10.5 1.5v9L4.4 6z',
  play: 'M3 1.5v9L10.5 6z',
  pause: 'M2.5 1.5h2.6v9H2.5zM6.9 1.5h2.6v9H6.9z',
  next: 'M8.4 1.5H10v9H8.4zM1.5 1.5v9L7.6 6z',
};

export function Music({ music, t }) {
  return (
    <div className="np">♪ <div><b>{music.title}</b>{music.artist && ` · ${music.artist}`} <span className="mute">({music.app})</span></div>
      <span className="ctl">
        {[['prev', ICONS.prev], [music.playing ? 'pause' : 'play', music.playing ? ICONS.pause : ICONS.play], ['next', ICONS.next]].map(([act, d]) => (
          <button key={act} aria-label={t(act)} title={t(act)}
            onClick={() => run(`desk-panel.widget/media.sh '${music.ctl}' ${act === 'play' || act === 'pause' ? 'playpause' : act}`).catch(() => {})}>
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d={d} /></svg>
          </button>
        ))}
      </span>
    </div>
  );
}

export function Stats({ data, rates, title, t }) {
  const { cpu, mem, disk, batt, music } = data;
  const used = disk.total - disk.free;
  return (
    <div className="sec">
      <h2>{title || t('thisMac')}</h2>
      {cpu !== null && <Bar label="CPU" pct={cpu} value={`${cpu}%`} />}
      {mem.used !== null && <Bar label="RAM" pct={(mem.used / mem.total) * 100} value={`${gib(mem.used)} / ${gib(mem.total)} GB`} />}
      {disk.total !== null && <Bar label="Disk" pct={(used / disk.total) * 100} value={`${gb(used)} / ${gb(disk.total)} GB`} />}
      <div className="kv"><span className="l">{t('network')}</span><span>{rates ? `↓ ${L.rate(rates[0], t)} · ↑ ${L.rate(rates[1], t)}` : t('offline')}</span></div>
      {batt && (
        <div className="kv">
          <span className="l">{t('battery')}</span>
          <span className={batt.pct < 20 && !batt.ac ? 'warn' : ''}>{batt.pct}% · {t(batt.charging ? 'charging' : batt.ac ? 'pluggedIn' : 'onBattery')}</span>
        </div>
      )}
      {!music && data.mediaHint === 'dia' && (
        <div className="np">♪ <div className="mute">{t('diaHint')}</div>
          <button className="fix" onClick={() => run('open "$HOME/Applications/Dia Panel.app"').catch(() => {})}>{t('diaReopen')}</button>
        </div>
      )}
      {music && <Music music={music} t={t} />}
    </div>
  );
}

// The pill's items, each drawn only when the user picked it (Settings) and its data is there.
// Up to three lines: the session status beside the clock, then the limit and the day, then the Mac's numbers.
// Empty lines are left out; the first line there is takes the place beside the clock.
function Summary({ data, rates, pill, now, lang, t }) {
  if (!data) return null;
  const on = key => pill.includes(key);
  const [text, color] = L.summary(data.bridge, t);
  const { cpu, mem, disk, batt, music } = data;
  const next = data.bridge && data.bridge.prayer ? data.bridge.prayer.next : null;
  const top = L.topQuota(data.bridge);
  const ci = L.ciPill(data.bridge && data.bridge.ci);
  const ev = data.bridge && data.bridge.calendar ? data.bridge.calendar.next : null;
  const focus = data.bridge ? data.bridge.focus : null;
  const pct = (a, b) => Math.round((a / b) * 100);
  const lines = [
    [
      on('status') && <span key="status"><i className="dot" style={{ background: color }} />{text}</span>,
    ],
    [
      on('quota') && top && <span key="quota" className={`q ${L.quotaClass(top.pct) || 'mute'}`}>{t('quotaPill', top.agent, Math.round(top.pct))}</span>,
      on('ci') && ci && <span key="ci" className={{ failed: 'hot', running: 'cirun', success: 'mute' }[ci.kind]}>
        {ci.kind === 'running' && <i className="spin" aria-hidden="true" />}
        {ci.kind === 'failed' ? t('ciPillFailed', ci.repo) : ci.kind === 'running' ? t('ciPillRunning', ci.n) : t('ciPillOk')}</span>,
      on('prayer') && next && <span key="prayer" className={next.at - now <= PRAYER_SOON_MS ? 'warn' : 'mute'}>{t(next.name)} {L.clock(L.minuteOfDay(next.at), lang)}</span>,
      on('meeting') && ev && <span key="meeting" className={L.eventSoon(ev, now) ? 'warn' : 'mute'}><span className="song">{ev.title}</span>{L.clock(L.minuteOfDay(ev.start), lang)}</span>,
      on('focus') && focus && <span key="focus" className={focus.phase === 'focus' ? '' : 'mute'}>{t(focus.phase === 'focus' ? 'focusPill' : 'breakPill', Math.max(1, Math.ceil((focus.endsAt - now) / 60_000)))}</span>,
      on('music') && music && music.playing && <span key="music" className="mute song">♪ {music.title}</span>,
    ],
    [
      on('cpu') && cpu !== null && <span key="cpu">CPU {cpu}%</span>,
      on('ram') && mem.used !== null && <span key="ram">RAM {pct(mem.used, mem.total)}%</span>,
      on('disk') && disk.total !== null && <span key="disk">Disk {pct(disk.total - disk.free, disk.total)}%</span>,
      on('net') && rates && <span key="net">↓ {L.rate(rates[0], t)} ↑ {L.rate(rates[1], t)}</span>,
      on('batt') && batt && <span key="batt" className={batt.pct < 20 && !batt.ac ? 'warn' : ''}>{batt.charging ? '⚡' : ''}{batt.pct}%</span>,
    ],
  ].map(items => items.filter(Boolean));
  return (
    <div className="sums">
      {lines.map((items, i) => items.length > 0 && <div key={i} className="sum">{items}</div>)}
    </div>
  );
}

function Tabs({ tab, dispatch, t }) {
  return (
    <div className="tabs" role="tablist" aria-label={t('view')}>
      {[['main', t('tabMain')], ['activity', t('tabActivity')], ['settings', t('settings')]].map(([key, text]) => (
        <button key={key} role="tab" aria-selected={tab === key} onClick={() => dispatch({ type: 'TAB', tab: key })}>{text}</button>
      ))}
    </div>
  );
}

const isFloatingCopy = typeof navigator !== 'undefined' && navigator.userAgent.includes('DeskPanelFloat');

export function render(state, dispatch) {
  if (FLOAT && !isFloatingCopy) return null; // the floating window draws it; skip the copy behind other windows
  const now = Date.now();
  const { data } = state;
  const bridge = data ? data.bridge : null;
  const pending = bridge ? bridge.pending : [];
  const prayer = bridge ? bridge.prayer : null;
  const { lang, notch } = state;
  const t = tr(lang);
  // Stays full while a permission waits or an adzan plays, so their buttons are always in reach.
  // Shrinking by hand wins until the pointer comes back or a new permission request arrives.
  // `hold` also tells the floating window not to shrink the panel on a click elsewhere; the – button still does.
  const pairing = Boolean(bridge && bridge.phone && bridge.phone.pairing); // both hands are on the phone: keep the QR code up
  const hold = pending.length > 0 || pairing || Boolean(prayer && prayer.playing);
  const full = MODE !== 'minimal' || (!state.min && (state.hover || now - state.leftAt < COLLAPSE_MS || hold));
  const tab = prayer && prayer.playing ? 'main' : state.tab; // the adzan stop button lives on the main tab
  const reaction = state.reaction && state.reaction.until > now ? state.reaction : null;
  const mood = state.error ? 'pusing' : reaction ? reaction.mood : state.mood.shown;
  const time = new Date(now);
  const hijri = bridge && !prayer ? null : L.hijri(now, lang); // prayer times are off
  const onMove = e => {
    const svg = e.currentTarget.querySelector('.tawar');
    if (!svg) return;
    const r = svg.getBoundingClientRect();
    const step = v => Math.max(-1, Math.min(1, Math.round((v / 60) * 2) / 2)); // half steps keep re-renders rare
    const look = [step(e.clientX - r.left - r.width / 2), step(e.clientY - r.top - r.height / 2)];
    if (look[0] !== state.look[0] || look[1] !== state.look[1]) dispatch({ type: 'LOOK', look });
  };
  return (
    <div className="dp">
      <style>{CSS}</style>
      {notch && <style>{`#${WIDGET_ID}{top:0!important}`}</style>}
      <section className={`panel${full ? '' : ' min'}${hold ? ' hold' : ''}${notch ? ' notch' : ''}`} aria-label="Desk panel"
        onMouseEnter={() => dispatch({ type: 'HOVER' })} onMouseLeave={() => dispatch({ type: 'LEAVE' })} onMouseMove={onMove}>
        {full && MODE === 'minimal' && (
          <button className="shrink" onClick={() => dispatch({ type: 'MINIMIZE' })} title={t('minimize')} aria-label={t('minimize')}>
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 6h7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          </button>
        )}
        <div className="head">
          <Tawar key={reaction ? reaction.at : 'base'} mood={mood} look={state.look} onClick={() => dispatch({ type: 'POKE' })} />
          <div>
            <div className="time">{L.clock(L.minuteOfDay(now), lang)}</div>
            <div className="date">{time.toLocaleDateString(t('locale'), { weekday: 'long', day: 'numeric', month: 'long' })}</div>
            {hijri && <div className="date hijri">{hijri.text}</div>}
            <div className="cap" aria-live="polite">
              <i className="dot" style={{ background: L.captionColor(mood) }} />
              {state.error ? t('unreadable') : data ? L.caption(mood, { bridge, batt: data.batt }, t) : t('loading')}
            </div>
            {!full && <Summary data={data} rates={state.rates} pill={state.pill} now={now} lang={lang} t={t} />}
          </div>
        </div>
        {full && pending[0] && (Array.isArray(pending[0].questions)
          ? <Question req={pending[0]} count={pending.length} now={bridge.now} picks={state.picks} dispatch={dispatch} t={t} />
          : <Ask req={pending[0]} count={pending.length} now={bridge.now} open={state.open} dispatch={dispatch} t={t} />)}
        {full && data && <Tabs tab={tab} dispatch={dispatch} t={t} />}
        {full && data && tab === 'activity' && <Activity data={data} hist={state.hist} rates={state.rates} t={t} />}
        {full && tab === 'main' && data && <Sessions bridge={bridge} t={t} />}
        {full && tab === 'main' && bridge && <CI ci={bridge.ci} now={now} all={state.ciAll} dispatch={dispatch} t={t} />}
        {full && tab === 'main' && bridge && <Quota quota={bridge.quota} now={now} lang={lang} t={t} />}
        {full && tab === 'main' && <Today bridge={bridge} now={now} lang={lang} t={t} />}
        {full && tab === 'main' && <Prayers prayer={prayer} now={now} lang={lang} t={t} />}
        {full && tab === 'main' && data && <Stats data={data} rates={state.rates} t={t} />}
        {full && tab === 'settings' && data && <Settings lang={lang} prayer={prayer} known={Boolean(bridge)} notch={bridge ? bridge.notch : null} pill={state.pill} t={t} dispatch={dispatch} />}
        {full && tab === 'settings' && bridge && <PhoneSetup phone={bridge.phone} now={now} t={t} />}
        {full && tab === 'settings' && bridge && <CiSetup setup={bridge.ciSetup} t={t} />}
      </section>
    </div>
  );
}

export const CSS = `
.dp{--ink:#F5EFE6;--mute:rgba(245,239,230,.62);--line:rgba(255,255,255,.09);--crust:#C98A4B;--crumb:#F6E3C1;--face:#3B2A20;--blush:#F2A5A0;
  --wait:#F5B54A;--work:#7CC4FF;--done:#8BD17C;--you:#D9CFC2;--hot:#FF6B5E;
  color:var(--ink);font:13px/1.4 -apple-system,BlinkMacSystemFont,"SF Pro Text",sans-serif;-webkit-font-smoothing:antialiased}
.dp *{box-sizing:border-box;min-width:0}
.dp .mute{color:var(--mute)}.dp .warn{color:var(--wait)}.dp .hot{color:var(--hot)}
.panel{width:340px;max-height:40vh;overflow:auto;background:rgba(26,22,20,.82);-webkit-backdrop-filter:blur(26px) saturate(1.4);backdrop-filter:blur(26px) saturate(1.4);
  border:1px solid var(--line);border-radius:20px;padding:14px;transition:border-radius .25s ease,padding .25s ease}
.panel::-webkit-scrollbar{display:none}
.panel{position:relative}
.shrink{position:absolute;top:10px;right:10px;z-index:2;width:24px;height:24px;display:grid;place-items:center;padding:0;border:0;border-radius:50%;
  background:rgba(255,255,255,.06);color:var(--mute);cursor:pointer}
.shrink:hover{background:rgba(255,255,255,.12);color:var(--ink)}
.shrink:focus-visible{outline:2px solid var(--work);outline-offset:1px}
.panel:not(.min){animation:grow .22s ease-out}
@keyframes grow{from{opacity:.6;transform:scale(.96)}}
.head{display:grid;grid-template-columns:76px 1fr;gap:10px;align-items:center}
.time{font-size:30px;font-weight:650;line-height:1;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.date{color:var(--mute);margin-top:3px}
.date.hijri{margin-top:0;font-size:12px}
.cap{margin-top:6px;display:flex;gap:6px;align-items:center;font-weight:550}
.dot{width:7px;height:7px;border-radius:50%;background:var(--you);flex:none;display:inline-block}
/* The pill: the clock and the first line side by side, the other lines under both, all on one left edge. */
.sum{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 12px;white-space:nowrap;font-size:12px;font-weight:500;color:var(--mute);font-variant-numeric:tabular-nums}
.sum:first-child{font-size:13px;font-weight:550;color:var(--ink)}
.sum span{display:inline-flex;align-items:baseline;gap:5px}
.sum .dot{align-self:center}
.sum .song{max-width:150px;overflow:hidden;text-overflow:ellipsis;display:inline-block}
.panel.min{width:max-content;max-width:380px;padding:6px 18px 6px 8px;border-radius:26px;overflow:visible}
.panel.min .head{grid-template-columns:40px minmax(0,1fr);gap:10px}
.panel.min .head>div{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:10px;row-gap:2px;align-items:baseline}
.panel.min .sums{display:contents}
.panel.min .sum{grid-column:1 / -1}
.panel.min .sum:first-child{grid-column:2}
.panel.min .tawar{width:40px;height:40px}
.panel.min .time{font-size:17px}
.panel.min .date,.panel.min .cap{display:none}
.panel.notch{background:#000;-webkit-backdrop-filter:none;backdrop-filter:none;border:0;border-radius:0 0 24px 24px;padding-top:calc(var(--dp-bar,${MENUBAR}px) + 4px);min-width:230px}
.panel.notch.min{padding:var(--dp-bar,${MENUBAR}px) 18px 6px 8px;border-radius:0 0 24px 24px}
.sec{margin-top:12px;padding-top:12px;border-top:1px solid var(--line)}
.sec h2{font-size:13px;font-weight:600;color:var(--mute);margin:0 0 8px;display:flex;justify-content:space-between}
.ask{margin-top:12px;background:rgba(245,181,74,.11);border:1px solid rgba(245,181,74,.5);border-radius:14px;padding:12px}
.ask .top{display:flex;align-items:center;gap:6px;justify-content:space-between}
.ask .who{display:flex;align-items:center;gap:6px}
.ask .what{font-size:14px;font-weight:650;margin:8px 0 6px}
.ask pre{margin:0;background:rgba(0,0,0,.38);border-radius:9px;padding:8px 10px;font:13px/1.45 ui-monospace,"SF Mono",Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
.ask pre code{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;font:inherit}
.ask pre.open code{display:block}
.ask .meta{color:var(--mute);display:flex;justify-content:space-between;align-items:center;margin-top:2px}
.more{background:none;border:0;color:var(--wait);font:inherit;padding:4px 0;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.ask pre.diff{margin-top:6px;padding:6px 0;font-size:12px}
.dl{padding:0 10px;white-space:pre-wrap;overflow-wrap:anywhere}
.dl b{display:inline-block;width:1.4em;font-weight:400;color:var(--mute)}
.dl.add{background:rgba(139,209,124,.17);color:#D5F2CD}.dl.add b{color:var(--done)}
.dl.del{background:rgba(255,107,94,.17);color:#FFD3CE}.dl.del b{color:var(--hot)}
.dl.gap{color:var(--mute)}
.qq{margin-top:10px}
.qt{font-weight:600;margin-bottom:6px;display:flex;gap:6px;align-items:baseline;flex-wrap:wrap}
.chip{font-size:12px;font-weight:600;padding:1px 7px;border-radius:6px;background:rgba(255,255,255,.1);color:var(--mute)}
.hint{color:var(--mute);font-size:12px;margin:-2px 0 6px}
.opt{display:grid;grid-template-columns:18px minmax(0,1fr);gap:8px;align-items:start;width:100%;margin-top:6px;padding:8px 10px;border-radius:10px;
  border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.05);color:var(--ink);font:inherit;text-align:left;cursor:pointer}
.opt:hover{background:rgba(255,255,255,.09)}
.opt.on{border-color:var(--crumb);background:rgba(246,227,193,.13)}
.opt b{font-weight:600;display:block}
.opt small{display:block;color:var(--mute);font-size:12px;line-height:1.4;margin-top:1px}
.own{display:block;width:100%;height:36px;margin-top:6px;padding:0 10px;border:1px solid rgba(255,255,255,.16);border-radius:10px;background:rgba(0,0,0,.18);color:var(--ink);font:inherit}
.own::placeholder{color:var(--mute)}
.own:focus-visible{outline:2px solid var(--work);outline-offset:-1px}
.own:not(:placeholder-shown){border-color:var(--crumb)}
.mark{width:16px;height:16px;margin-top:1px;border-radius:50%;border:1.5px solid rgba(255,255,255,.4);display:grid;place-items:center;
  font:700 11px/1 -apple-system,sans-serif;font-style:normal;color:#2a1d14}
.opt.multi .mark{border-radius:4px}
.opt.on .mark{background:var(--crumb);border-color:var(--crumb)}
.opt:focus-visible,.send:focus-visible{outline:2px solid var(--work);outline-offset:2px}
.send{display:block;width:100%;margin-top:10px}
.btn.send:disabled{opacity:.45;cursor:default;filter:none}
.qa{padding:2px 0 4px}.qa+.qa{margin-top:6px}
.qh{display:flex;align-items:center;gap:8px;margin-bottom:2px}
.qa.off .stat{opacity:.5}
.sums{display:flex;flex-direction:column;gap:1px}
.stat.q{grid-template-columns:54px minmax(0,1fr) auto}
.btns{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}
.btn{height:36px;border-radius:10px;font:600 14px/1 -apple-system,sans-serif;cursor:pointer;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:var(--ink)}
.btn.yes{background:var(--crumb);color:#2a1d14;border-color:var(--crumb)}
.btn:hover{filter:brightness(1.08)}
.btn:focus-visible,.more:focus-visible,.term:focus-visible{outline:2px solid var(--work);outline-offset:2px}
.term{display:block;margin:8px auto 0;background:none;border:0;color:var(--mute);font:inherit;cursor:pointer;text-decoration:underline;text-underline-offset:2px;padding:4px}
.badge{font-size:12px;font-weight:700;padding:2px 7px;border-radius:6px;line-height:1.35;flex:none}
.b-Claude{background:#D97757;color:#1b0f0a}.b-Gemini{background:#8AB4F8;color:#0b1a33}.b-Codex{background:#E8E6E3;color:#151515}
.b-GitHub{background:rgba(255,255,255,.12);color:var(--ink)}.b-GitLab{background:#FCA326;color:#2a1a05}
/* A running CI run turns blue with a turning ring; passed stays quiet in grey, failed is red. */
.spin{display:inline-block;flex:none;align-self:center;width:9px;height:9px;border:1.6px solid currentColor;border-right-color:transparent;border-radius:50%;animation:spin .9s linear infinite}
.cist{color:var(--mute)}.cist.running,.sum .cirun,.jobs li.running{color:var(--work)}.cist.failed{color:var(--hot)}
.cist.running,.cist.failed{font-weight:600}
.row.ci{align-items:start}.row.ci .badge{margin-top:1px}
.jobs{list-style:none;margin:3px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:2px 12px;font-size:12px;color:var(--mute)}
.jobs li{display:inline-flex;gap:5px;align-items:baseline;white-space:nowrap}
.jobs i{font-style:normal;font-weight:700;width:1em;text-align:center}
.jobs i.spin{width:9px;margin:0 1.5px}
.row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:8px;align-items:center;padding:6px 0}
button.row{width:calc(100% + 12px);margin:0 -6px;padding:6px;background:none;border:0;border-radius:9px;color:inherit;font:inherit;text-align:left;cursor:pointer}
button.row:hover{background:rgba(255,255,255,.06)}
button.row:focus-visible{outline:2px solid var(--work);outline-offset:-2px}
.row .p{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.row .a{color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.row .s{text-align:right;white-space:nowrap}
.row .s span{display:inline-flex;align-items:center;gap:5px}
.row .d{color:var(--mute);font-variant-numeric:tabular-nums}
.empty{color:var(--mute);padding:4px 0}
.empty.note{font-size:12px;line-height:1.45}
.pray{display:grid;grid-template-columns:repeat(5,1fr);gap:4px}
.pt{display:flex;flex-direction:column;align-items:center;gap:1px;padding:6px 2px;border-radius:9px;border:1px solid transparent}
.pt span{color:var(--mute);font-size:12px}
.pt b{font-size:14px;font-weight:600;font-variant-numeric:tabular-nums}
.pt.past{opacity:.45}
.pt.next{background:rgba(246,227,193,.1);border-color:rgba(246,227,193,.45)}
.pt.next span{color:var(--crumb)}
.azan{margin-top:8px;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 8px 8px 12px;border-radius:12px;background:rgba(246,227,193,.1);border:1px solid rgba(246,227,193,.45);font-weight:550}
.azan .btn{height:32px;padding:0 14px}
.seg{display:inline-flex;border:1px solid rgba(255,255,255,.18);border-radius:9px;overflow:hidden}
.seg button{height:28px;padding:0 10px;background:none;border:0;color:var(--mute);font:550 12px/1 -apple-system,sans-serif;cursor:pointer}
.seg button+button{border-left:1px solid rgba(255,255,255,.18)}
.seg button[aria-pressed="true"]{background:var(--crumb);color:#2a1d14}
.seg button:focus-visible{outline:2px solid var(--work);outline-offset:-2px}
.row-end{display:inline-flex;flex:none;align-items:center;gap:10px;white-space:nowrap}
.pg{display:grid;grid-template-columns:64px 1fr;gap:8px;align-items:start;padding:3px 0}
.pg .l{color:var(--mute);font-size:12px;line-height:26px}
.pair{display:grid;grid-template-columns:168px minmax(0,1fr);gap:12px;align-items:center;margin-top:8px;line-height:1.45}
.pair svg{display:block;width:100%;border-radius:8px}
.ell{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.cred+.cred{margin-top:6px}
.cred .ok{color:var(--done);font-size:12px}
.field{display:flex;gap:6px}
.field input{flex:1;min-width:0;height:28px;padding:0 9px;border:1px solid rgba(255,255,255,.18);border-radius:9px;background:rgba(0,0,0,.18);color:var(--ink);font:12px/1 ui-monospace,SFMono-Regular,Menlo,monospace}
.field input::placeholder{color:var(--mute)}
.field input:focus-visible{outline:2px solid var(--work);outline-offset:-1px;border-color:transparent}
.field input:user-invalid{border-color:var(--hot)}
.field button{height:28px;padding:0 12px;border:0;border-radius:9px;background:var(--crumb);color:#2a1d14;font:550 12px/1 -apple-system,sans-serif;cursor:pointer}
.field button:focus-visible{outline:2px solid var(--work);outline-offset:2px}
.chips button{height:26px;padding:0 10px;border:1px solid rgba(255,255,255,.18);border-radius:13px;background:none;color:var(--mute);font:inherit;font-size:12px;cursor:pointer}
.chips button[aria-pressed="true"]{background:var(--crumb);border-color:var(--crumb);color:#2a1d14}
.chips button:disabled{opacity:.35;cursor:default}
.chips button:focus-visible{outline:2px solid var(--work);outline-offset:1px}
.stat{display:grid;grid-template-columns:54px minmax(0,1fr) 96px;gap:10px;align-items:center;padding:4px 0}
.stat .l,.kv .l{color:var(--mute)}
.stat .v{text-align:right;font-variant-numeric:tabular-nums}
.bar{height:6px;border-radius:3px;background:rgba(255,255,255,.1);overflow:hidden}
.bar i{display:block;height:100%;border-radius:3px;background:var(--crumb);transition:width .6s ease}
.bar i.mid{background:var(--wait)}.bar i.hi{background:var(--hot)}.bar i.rest{background:var(--done)}
.kv+.bar{margin:2px 0 4px}
.ev{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:8px;align-items:baseline;padding:4px 0;font-variant-numeric:tabular-nums}
.ev .n{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kv .more{padding:0;flex:none;white-space:nowrap}
.fast b{font-weight:600;font-variant-numeric:tabular-nums}
.kv{display:flex;justify-content:space-between;gap:10px;padding:4px 0;font-variant-numeric:tabular-nums}
.np{display:flex;gap:8px;align-items:center;padding:6px 0 0;color:var(--crumb)}
.np div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--ink)}
.np .ctl{margin-left:auto;display:flex;flex:none;gap:2px}
.np .fix{margin-left:auto;flex:none;padding:4px;background:none;border:0;color:var(--crumb);font:inherit;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.np .fix:focus-visible{outline:2px solid var(--work);outline-offset:2px;border-radius:4px}
.np .ctl button{width:26px;height:26px;display:grid;place-items:center;padding:0;background:none;border:0;border-radius:8px;color:var(--ink);cursor:pointer}
.np .ctl button:hover{background:rgba(255,255,255,.08)}
.np .ctl button:focus-visible{outline:2px solid var(--work);outline-offset:-2px}
.np .ctl svg{width:12px;height:12px;fill:currentColor}
.tabs{display:grid;grid-template-columns:repeat(3,1fr);gap:2px;margin-top:12px;padding:3px;border-radius:11px;background:rgba(255,255,255,.06)}
.tabs button{height:28px;border:0;border-radius:8px;background:none;color:var(--mute);font:600 12px/1 -apple-system,sans-serif;cursor:pointer}
.tabs button:hover{color:var(--ink)}
.tabs button[aria-selected="true"]{background:rgba(255,255,255,.14);color:var(--ink)}
.tabs button:focus-visible{outline:2px solid var(--work);outline-offset:-2px}
.charts{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.chart{background:rgba(255,255,255,.04);border:1px solid var(--line);border-radius:12px;padding:8px 10px}
.chart.wide{grid-column:1/-1}
.ch{display:flex;justify-content:space-between;gap:8px;font-variant-numeric:tabular-nums;white-space:nowrap}
.ch .l{color:var(--mute)}.ch .v{font-weight:600;overflow:hidden;text-overflow:ellipsis}
.ch .dn{color:var(--done)}.ch .up{color:var(--wait)}
.spark{display:block;width:100%;height:34px;margin-top:6px;overflow:visible}
.spark .ln{fill:none;stroke:currentColor;stroke-width:1.5;stroke-linejoin:round}
.spark .area{fill:currentColor;opacity:.16}
.app{display:grid;grid-template-columns:minmax(0,1fr) 52px 64px;gap:8px;padding:4px 0;font-variant-numeric:tabular-nums}
.app span+span{text-align:right}
.app .n{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:550}
.app.hd{color:var(--mute);font-size:12px;border-bottom:1px solid var(--line);padding-bottom:6px;margin-bottom:2px}
.tawar{width:76px;height:76px;cursor:pointer;display:block;overflow:visible}
.tawar .crust{fill:var(--crust);transition:fill .6s}.tawar .crumb{fill:var(--crumb);transition:fill .6s}
.tawar.burnt{--crust:#6E3F1D;--crumb:#E3C08E}
.tawar .ink{stroke:var(--face);stroke-width:2.4;stroke-linecap:round;fill:none}
.tawar .fill{fill:var(--face)}
.tb,.eg,.steam path,.notes text,.zzz text,.stars,.paw{transform-box:fill-box}
.tb{transform-origin:50% 100%}
.eg{transform-origin:50% 50%;animation:blink 5.3s infinite}
.a-breathe .tb{animation:breathe 3.6s ease-in-out infinite}
.a-hop .tb{animation:hop .6s ease-in-out infinite}
.a-shake .tb{animation:shake .12s linear infinite}
.a-droop .tb{transform:scale(.9,.94) skewX(-5deg)}
.a-type .tb{animation:typing .3s ease-in-out infinite}
.a-dance .tb{animation:dance .5s ease-in-out infinite alternate}
.a-slump .tb{transform:rotate(-11deg) translateX(-3px)}
.a-squash .tb{animation:squash .45s ease-out}
.a-wobble .tb{animation:wobble .35s ease-in-out infinite alternate}
.a-nod .tb{animation:nod .45s ease-in-out 2}
.a-headshake .tb{animation:hshake .14s linear 5}
.a-jump .tb{animation:jump .5s ease-out 2}
.steam path{animation:rise 1.6s ease-out infinite}.steam path:nth-child(2){animation-delay:.5s}.steam path:nth-child(3){animation-delay:1s}
.notes text,.zzz text{animation:rise 2.2s ease-out infinite}.notes text:nth-child(2),.zzz text:nth-child(2){animation-delay:.7s}.zzz text:nth-child(3){animation-delay:1.4s}
.stars{transform-origin:50% 50%;animation:spin 1.6s linear infinite}
.paw{transform-origin:20% 90%;animation:wave .3s ease-in-out infinite alternate}
@keyframes blink{0%,95%,100%{transform:scaleY(1)}97.5%{transform:scaleY(.12)}}
@keyframes breathe{50%{transform:scale(1.025,.975)}}
@keyframes hop{50%{transform:translateY(-5px)}}
@keyframes shake{0%,100%{transform:translateX(-1.4px)}50%{transform:translateX(1.4px)}}
@keyframes typing{50%{transform:translateY(-1.2px)}}
@keyframes dance{from{transform:rotate(-7deg) translateY(0)}to{transform:rotate(7deg) translateY(-4px)}}
@keyframes squash{30%{transform:scale(1.18,.76)}}
@keyframes wobble{from{transform:rotate(-5deg)}to{transform:rotate(5deg)}}
@keyframes nod{50%{transform:translateY(4px) scaleY(.96)}}
@keyframes hshake{0%,100%{transform:translateX(-3px)}50%{transform:translateX(3px)}}
@keyframes jump{40%{transform:translateY(-14px) scale(.97,1.04)}80%{transform:translateY(0) scale(1.06,.94)}}
@keyframes rise{from{transform:translateY(0);opacity:0}25%{opacity:1}to{transform:translateY(-10px);opacity:0}}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes wave{from{transform:rotate(-18deg)}to{transform:rotate(18deg)}}
@media (prefers-reduced-motion:reduce){.dp *{animation:none!important;transition:none!important}}
`;
