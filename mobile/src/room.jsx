// Tawar's room: the things in it are the menu, and the sheet below shows the one that was touched.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as W from '../../widget/desk-panel.widget/index.jsx';
import * as L from '../../widget/desk-panel.widget/lib/logic.js';
import { tr } from '../../widget/desk-panel.widget/lib/i18n.js';
import { Tawar } from '../../widget/desk-panel.widget/lib/mascot.jsx';
import { Prayers } from '../../widget/desk-panel.widget/lib/prayers.jsx';
import { Today } from '../../widget/desk-panel.widget/lib/agenda.jsx';
import { CI } from '../../widget/desk-panel.widget/lib/ci.jsx';
import { Activity } from '../../widget/desk-panel.widget/lib/activity.jsx';
import { IDLE } from './idle.jsx';
import { idleAct, labels, scene } from './room.js';
import { words } from './text.js';

const Clock = ({ minute }) => (
  <svg viewBox="0 0 80 80" aria-hidden="true">
    <circle cx="40" cy="40" r="34" fill="#FFFDF5" stroke="#173B42" strokeWidth="6" />
    <g stroke="#173B42" strokeLinecap="round">
      <path d="M40 40V23" strokeWidth="5" transform={`rotate(${minute / 2} 40 40)`} />
      <path d="M40 40V15" strokeWidth="3.5" transform={`rotate(${minute * 6} 40 40)`} />
    </g>
    <circle cx="40" cy="40" r="4" fill="#E4572E" />
  </svg>
);

const JAR = 52; // height of the flour when the jar is full
const Jar = ({ pct }) => (
  <svg viewBox="0 0 80 80" aria-hidden="true">
    <rect x="20" y="4" width="40" height="12" rx="4" fill="#E4572E" />
    <rect x="13" y="16" width="54" height="60" rx="13" fill="#DDF1EF" />
    <clipPath id="jar"><rect x="17" y="20" width="46" height={JAR} rx="10" /></clipPath>
    <rect clipPath="url(#jar)" x="13" y={72 - (JAR * Math.min(100, pct)) / 100} width="54" height="60" fill={pct >= L.QUOTA_HOT ? '#E4572E' : '#FFC845'} />
    <rect x="22" y="24" width="6" height="30" rx="3" fill="#fff" opacity=".7" />
  </svg>
);

const SCREENS = { failed: ['#D1431C', 'M32 26l16 16M48 26L32 42'], running: ['#2F76BD', 'M29 34h.1M40 34h.1M51 34h.1'], success: ['#2F8579', 'M29 34l8 8 14-15'] };
const Computer = ({ kind }) => {
  const [color, mark] = SCREENS[kind] || SCREENS.success;
  return (
    <svg viewBox="0 0 80 80" aria-hidden="true">
      <rect x="6" y="10" width="68" height="48" rx="7" fill="#173B42" />
      <rect x="12" y="16" width="56" height="36" rx="3" fill={color} />
      <path d={mark} stroke="#fff" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M30 58h20l4 14H26z" fill="#173B42" />
    </svg>
  );
};

const Thing = ({ id, open, onOpen, label, children }) => (
  <button className={`thing ${id}`} aria-pressed={open === id} onClick={() => onOpen(id)}>{children}<span>{label}</span></button>
);

// The room with a sheet under it. Without things on the desk it is the frame for the connect and searching screens.
export function Room({ say, mood, act, mascotKey, onPoke, times, dim, things, children, sheetRef, music }) {
  const { sky, low, hill, wall, sun, x, y, dark } = scene(L.minuteOfDay(Date.now()), times);
  const idle = IDLE[act];
  useEffect(() => { if (window.DeskPanelBars) window.DeskPanelBars.color(wall); }, [wall]); // Android's status bar (MainActivity.kt)
  return (
    <div className={`dp room-app${dim ? ' dim' : ''}`} style={{ '--sky': sky, '--low': low, '--hill': hill, '--wall': wall, '--dark': dark }}>
      <style>{W.CSS}</style>
      <div className="room">
        <div className="win" aria-hidden="true">
          <i className="stars-far" /><i className={`orb${sun ? '' : ' moon'}`} style={{ left: `${x}%`, top: `${y}%` }} /><i className="cloud" /><i className="hill" /><b />
        </div>
        <div className="glow" aria-hidden="true" />
        <div className="desk" aria-hidden="true" />
        {say && <div className="bubble" role="status">{say}</div>}
        <div className={`cat${idle ? ` ${act}` : ''}`}>
          <Tawar key={act || mascotKey} mood={idle ? idle.mood : mood} look={idle && idle.look} onClick={onPoke}>{idle && <idle.Props />}</Tawar>
        </div>
        {things}
      </div>
      <div className="below">
        <main className="sheet" ref={sheetRef}>{children}</main>
        {music}
      </div>
    </div>
  );
}

export function PanelRoom({ state, dispatch, note, foot }) {
  const [open, setOpen] = useState('sessions');
  const sheet = useRef(null);
  const now = Date.now();
  const { data, lang, rates } = state;
  const { bridge, music } = data;
  const t = tr(lang);
  const pending = bridge ? bridge.pending : [];
  const req = pending[0];
  const reqId = req ? req.id : null;
  const prayer = bridge ? bridge.prayer : null;
  const playing = prayer ? prayer.playing : null;
  // A request or an adzan that starts brings its buttons up, whatever was open; a request goes first.
  useEffect(() => { if (playing) setOpen('clock'); }, [playing]);
  useEffect(() => { if (reqId) setOpen('sessions'); }, [reqId]);
  useEffect(() => { if (sheet.current) sheet.current.scrollTop = 0; }, [open, reqId]);
  // The sheet is as tall as what it holds, so opening something slides it from the old height to the new one.
  const last = useRef({});
  useLayoutEffect(() => {
    const below = sheet.current.parentElement;
    const { key, height } = last.current;
    last.current = { key: `${open} ${reqId}`, height: below.offsetHeight };
    if (!height || key === last.current.key || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    below.animate([{ height: `${height}px` }, { height: `${last.current.height}px` }], { duration: 260, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  });

  const reaction = !note && state.reaction && state.reaction.until > now ? state.reaction : null; // no nod for an answer that was not sent
  const mood = state.error ? 'pusing' : reaction ? reaction.mood : state.mood.shown;
  const act = idleAct(mood, now, bridge && bridge.sessions);
  const free = act && mood === 'santai' && !(bridge && bridge.sessions.some(s => s.status === 'you')); // an AI waiting for you is not nothing to do
  const say = state.error ? t('unreadable') : playing && !req ? t('adzanPlaying', t(playing)) : free ? words(lang).idle[act] : L.caption(mood, { bridge, batt: data.batt }, t);
  const label = labels({ bridge, now, t });
  const quota = L.topQuota(bridge);
  const ci = L.ciPill(bridge && bridge.ci);
  const minute = L.minuteOfDay(now);
  const hijri = prayer && L.hijri(now, lang);
  const thing = { open, onOpen: setOpen };
  const RequestCard = req && (Array.isArray(req.questions) ? W.Question : W.Ask);
  return (
    <Room say={say} mood={mood} act={act} mascotKey={reaction ? reaction.at : 'base'} onPoke={() => dispatch({ type: 'POKE' })} times={prayer && prayer.times} sheetRef={sheet}
      music={music && !req && <div className="radio"><W.Music music={music} t={t} /></div>}
      things={<>
        <Thing id="clock" label={label.clock} {...thing}><Clock minute={minute} /></Thing>
        <Thing id="jar" label={label.jar} {...thing}><Jar pct={quota ? quota.pct : 0} /></Thing>
        <Thing id="computer" label={label.computer} {...thing}><Computer kind={ci && ci.kind} /></Thing>
      </>}>
      {note && <div className="note" role="alert">{note}</div>}
      {open !== 'sessions' && <button className={`back${req ? ' wait' : ''}`} onClick={() => setOpen('sessions')}>{req ? t('m_izinFrom', req.agent) : t('sessions')}</button>}
      {/* Kept while another thing is open: the answer being typed lives in its field. */}
      <div hidden={open !== 'sessions'}>
        {req && <RequestCard key={req.id} req={req} count={pending.length} now={bridge.now} picks={state.picks} open={state.open} dispatch={dispatch} t={t} />}
        <W.Sessions bridge={bridge} t={t} />
      </div>
      {open === 'clock' && (
        <>
          <div className="day"><b>{new Date(now).toLocaleDateString(t('locale'), { weekday: 'long', day: 'numeric', month: 'long' })}</b>{hijri && <span className="mute">{hijri.text}</span>}</div>
          <Prayers prayer={prayer} now={now} lang={lang} t={t} />
          <Today bridge={bridge} now={now} lang={lang} t={t} />
        </>
      )}
      {open === 'jar' && (quota || (bridge && Array.isArray(bridge.quota) && bridge.quota.length)
        ? <W.Quota quota={bridge.quota} now={now} lang={lang} t={t} />
        : <div className="sec"><h2>{t('quota')}</h2><div className="empty">{t('noQuota')}</div></div>)}
      {open === 'computer' && (
        <>
          {bridge && <CI ci={bridge.ci} now={now} all={state.ciAll} dispatch={dispatch} t={t} />}
          <W.Stats data={{ ...data, music: null, mediaHint: null }} rates={rates} title={t('computer')} t={t} />
          <Activity data={data} hist={state.hist} rates={rates} t={t} />
          <div className="sec">{foot}</div>
        </>
      )}
    </Room>
  );
}
