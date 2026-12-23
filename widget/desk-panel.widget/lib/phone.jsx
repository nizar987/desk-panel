import { React, run } from 'uebersicht';
import * as L from './logic.js';

const SEEN_NOW_MS = 10_000; // a phone with the app open asks every second
const QUIET = 4; // modules of white around the QR code, as scanners need
// settings.sh checks its arguments again before anything reaches the bridge.
const send = args => run(`desk-panel.widget/settings.sh phone ${args}`).catch(() => {});

// Runs once when the code appears (a stable ref): it may sit below the part of the panel in view.
const reveal = el => el && el.scrollIntoView({ block: 'nearest' });

function Pairing({ pairing, now, t }) {
  const side = pairing.size + QUIET * 2;
  return (
    <div className="pair" ref={reveal}>
      <svg viewBox={`${-QUIET} ${-QUIET} ${side} ${side}`} shapeRendering="crispEdges" role="img" aria-label={t('phoneQr')}>
        <rect x={-QUIET} y={-QUIET} width={side} height={side} fill="#fff" />
        <path d={pairing.path} fill="#000" />
      </svg>
      <div>
        <div>{t('phoneScan')}</div>
        <div className="mute">{t('phoneValid', L.dur(Math.max(0, pairing.until - now), t))}</div>
        <button className="more" onClick={() => send('cancel')}>{t('cancel')}</button>
      </div>
    </div>
  );
}

// Settings tab: lets phones on the same WiFi in, shows the QR code to pair one, and lists the paired ones.
export function PhoneSetup({ phone, now, t }) {
  if (!phone) return null;
  const { on, problem, pairing, phones } = phone;
  return (
    <div className="sec">
      <h2>{t('phone')}</h2>
      <div className="kv">
        <span className="l">{t('phoneAccess')}</span>
        <div className="seg" role="group" aria-label={t('phoneAccess')}>
          {[[true, t('on')], [false, t('off')]].map(([v, text]) => (
            <button key={text} aria-pressed={on === v} onClick={() => on !== v && send(v ? 'on' : 'off')}>{text}</button>
          ))}
        </div>
      </div>
      {!on && <div className="empty note">{t('phoneHint')}</div>}
      {on && problem && <div className="empty note warn" role="status">{t(`phone_${problem}`)}</div>}
      {phones.map(p => (
        <div className="kv" key={p.id}>
          <span className="ell">{p.name}</span>
          <span className="row-end">
            {on && <span className="mute">{p.seen ? now - p.seen <= SEEN_NOW_MS ? t('phoneActive') : t('ago', L.dur(now - p.seen, t)) : ''}</span>}
            <button className="more" aria-label={`${t('phoneRevoke')}: ${p.name}`} onClick={() => send(`revoke ${p.id}`)}>{t('phoneRevoke')}</button>
          </span>
        </div>
      ))}
      {on && (pairing ? <Pairing pairing={pairing} now={now} t={t} /> : <button className="btn send" onClick={() => send('pair')}>{t('phonePair')}</button>)}
    </div>
  );
}
