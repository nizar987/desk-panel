import { React, run } from 'uebersicht';
import * as L from './logic.js';

// settings.sh checks its arguments again before anything reaches the bridge.
const send = args => run(`desk-panel.widget/settings.sh ${args}`).catch(() => {});

export function Prayers({ prayer, now, lang, t }) {
  if (!prayer) return null;
  const { next } = prayer;
  const nowMin = L.minuteOfDay(now);
  const nextToday = new Date(next.at).toDateString() === new Date(now).toDateString();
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

export function Settings({ lang, prayer, t, dispatch }) {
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
    </div>
  );
}
