import { React, run } from 'uebersicht';
import * as L from './logic.js';

// settings.sh checks its arguments again before anything reaches the bridge.
const send = args => run(`desk-panel.widget/settings.sh ${args}`).catch(() => {});

export function Prayers({ prayer, now, lang, t }) {
  if (!prayer) return null;
  const { next } = prayer;
  const nowMin = L.minuteOfDay(now);
  const nextToday = new Date(next.at).toDateString() === new Date(now).toDateString();
  // Ramadan: imsak, then iftar, counted down from the same times (the Hijri day by the Umm al-Qura calendar).
  const isRamadan = at => { const h = L.hijri(at, lang); return Boolean(h && h.month === 9); };
  const d = new Date(now);
  const fast = L.fastCountdown(prayer.times, d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60, isRamadan(now), isRamadan(now + 86_400_000));
  return (
    <div className="sec">
      <h2><span>{t('prayers')} · <span title={prayer.auto ? t('locationAuto') : undefined}>{prayer.city}</span></span><span>{t('nextIn', t(next.name), L.dur(next.at - now, t))}</span></h2>
      <div className="pray">
        {Object.entries(prayer.times).map(([name, min]) => {
          const isNext = nextToday && name === next.name;
          const cls = isNext ? ' next' : min <= nowMin ? ' past' : '';
          return (
            <div key={name} className={`pt${cls}`} aria-current={isNext ? 'time' : undefined}>
              <span>{t(name)}</span><b>{L.clock(min, lang)}</b>
            </div>
          );
        })}
      </div>
      {fast && (
        <div className="kv fast">
          <span>{t(fast.kind)} <b>{L.clock(Math.floor(fast.at), lang)}</b></span>
          <span className={fast.left <= 15 ? 'warn' : 'mute'}>{t('inDur', L.dur(fast.left * 60_000, t))}</span>
        </div>
      )}
      {prayer.auto && prayer.location === 'denied' && <div className="empty note warn">{t('locationDenied')}</div>}
      {prayer.playing && (
        <div className="azan" role="status">
          <span>{t('adzanPlaying', t(prayer.playing))}</span>
          <button className="btn" onClick={() => send('stop')}>{t('stop')}</button>
        </div>
      )}
    </div>
  );
}

function Seg({ label, options, value, onPick }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([key, text]) => (
        <button key={key} aria-pressed={value === key} onClick={() => value !== key && onPick(key)}>{text}</button>
      ))}
    </div>
  );
}

// Toggle chips for what the minimal pill shows, by category; past PILL_MAX the others are greyed out.
function PillPicker({ pill: saved, prayers, t, dispatch }) {
  const pill = prayers ? saved : saved.filter(k => k !== 'prayer');
  const full = pill.length >= L.PILL_MAX;
  const toggle = key => {
    const next = L.togglePill(pill, key);
    if (next === pill) return;
    dispatch({ type: 'PILL', pill: next }); // shows at once; the bridge confirms on the next poll
    send(`pill ${next.join(',')}`);
  };
  return (
    <div className="pillpick">
      <div className="kv"><span className="l">{t('pillShows')}</span><span className={full ? 'warn' : 'mute'}>{t('pillCount', pill.length, L.PILL_MAX)}</span></div>
      {L.PILL_GROUPS.map(([group, items]) => (
        <div className="pg" key={group}>
          <span className="l" id={`pg-${group}`}>{t(`pg_${group}`)}</span>
          <div className="chips" role="group" aria-labelledby={`pg-${group}`}>
            {items.filter(k => prayers || k !== 'prayer').map(key => {
              const picked = pill.includes(key);
              return <button key={key} aria-pressed={picked} disabled={!picked && full} onClick={() => toggle(key)}>{t(`pi_${key}`)}</button>;
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

// known: the bridge answers, so no prayer data means that the prayer times are off.
export function Settings({ lang, prayer, known, notch, pill, t, dispatch }) {
  const pickLang = next => {
    dispatch({ type: 'LANG', lang: next }); // shows at once; the bridge confirms on the next poll
    send(`lang ${next}`);
  };
  return (
    <div className="sec">
      <h2>{t('settings')}</h2>
      <div className="kv">
        <span className="l">{t('language')}</span>
        <Seg label={t('language')} options={[['id', 'Indonesia'], ['en', 'English']]} value={lang} onPick={pickLang} />
      </div>
      {known && (
        <div className="kv">
          <span className="l">{t('prayers')}</span>
          <Seg label={t('prayers')} options={[['on', t('on')], ['off', t('off')]]} value={prayer ? 'on' : 'off'} onPick={v => send(`prayer ${v}`)} />
        </div>
      )}
      {prayer && (
        <div className="kv">
          <span className="l">{t('adzan')}</span>
          <span className="row-end">
            {prayer.adzan && prayer.hasFile && !prayer.playing && <button className="more" onClick={() => send('test')}>{t('testAdzan')}</button>}
            {prayer.adzan && prayer.hasSubuhFile && !prayer.playing && <button className="more" onClick={() => send('test fajr')}>{t('testSubuh')}</button>}
            <Seg label={t('adzan')} options={[['on', t('on')], ['off', t('off')]]} value={prayer.adzan ? 'on' : 'off'} onPick={v => send(`adzan ${v}`)} />
          </span>
        </div>
      )}
      {prayer && prayer.adzan && !prayer.hasFile && <div className="empty note">{t('noAdzanFile')}</div>}
      {typeof notch === 'boolean' && ( // null off the Mac, where there is no notch to join
        <div className="kv">
          <span className="l">{t('notch')}</span>
          <Seg label={t('notch')} options={[['on', t('on')], ['off', t('off')]]} value={notch ? 'on' : 'off'} onPick={v => send(`notch ${v}`)} />
        </div>
      )}
      <PillPicker pill={pill} prayers={Boolean(prayer) || !known} t={t} dispatch={dispatch} />
    </div>
  );
}
