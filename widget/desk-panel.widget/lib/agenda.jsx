import { React, run } from 'uebersicht';
import * as L from './logic.js';

// settings.sh checks its arguments again before anything reaches the bridge.
const focusCmd = action => run(`desk-panel.widget/settings.sh focus ${action}`).catch(() => {});

// The next calendar event from the floating window: its time, title, and how long until it starts.
function NextEvent({ calendar, now, lang, t }) {
  if (calendar.status === 'denied') return <div className="empty note warn">{t('calendarDenied')}</div>;
  if (calendar.status !== 'ok') return null; // still asking for access, or the floating window is not running
  const ev = calendar.next;
  if (!ev) return <div className="empty">{t('noEvents')}</div>;
  return (
    <div className="ev">
      <b>{L.clock(L.minuteOfDay(ev.start), lang)}</b>
      <span className="n" title={ev.title}>{ev.title}</span>
      <span className={L.eventSoon(ev, now) ? 'warn' : 'mute'}>{t('inDur', L.dur(ev.start - now, t))}</span>
    </div>
  );
}

// Focus, then a break; the bridge keeps the time and sends the notifications, so a reloaded widget loses nothing.
function FocusTimer({ focus, plan, now, t }) {
  if (!focus) {
    const [work, rest] = (plan || [25 * 60_000, 5 * 60_000]).map(ms => Math.round(ms / 60_000));
    return (
      <div className="kv"><span className="mute">{t('focusIdle', work, rest)}</span>
        <button className="more" onClick={() => focusCmd('start')}>{t('focusStart')}</button></div>
    );
  }
  const left = Math.max(0, focus.endsAt - now);
  const done = Math.round(100 - (left / focus.length) * 100);
  const label = t(focus.phase === 'focus' ? 'focusOn' : 'breakOn', L.dur(left, t));
  return (
    <>
      <div className="kv"><span>{label}</span><button className="more" onClick={() => focusCmd('stop')}>{t('stop')}</button></div>
      <div className="bar" role="progressbar" aria-label={label} aria-valuenow={done} aria-valuemin={0} aria-valuemax={100}>
        <i className={focus.phase === 'break' ? 'rest' : ''} style={{ width: `${done}%` }} />
      </div>
    </>
  );
}

export function Today({ bridge, now, lang, t }) {
  if (!bridge) return null;
  return (
    <div className="sec">
      <h2>{t('today')}</h2>
      <NextEvent calendar={bridge.calendar || { status: 'waiting' }} now={now} lang={lang} t={t} />
      <FocusTimer focus={bridge.focus} plan={bridge.focusPlan} now={now} t={t} />
    </div>
  );
}
