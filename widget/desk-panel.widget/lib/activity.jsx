import { React } from 'uebersicht';
import * as L from './logic.js';

const NET_FLOOR = 64 * 1024; // the network chart never scales below 64 KB/s, so an idle line stays flat

// One minute of samples as lines; the first series also gets a soft area under it.
function Spark({ series, max, label }) {
  const pts = vals => vals.map((v, i) => `${L.HIST - vals.length + i},${(1 - Math.min(v, max) / max).toFixed(3)}`).join(' ');
  return (
    <svg className="spark" viewBox={`0 -0.06 ${L.HIST - 1} 1.12`} preserveAspectRatio="none" role="img" aria-label={label}>
      {series.map(([vals, color], i) => vals.length > 1 && (
        <g key={i} style={{ color }}>
          {i === 0 && <polygon className="area" points={`${L.HIST - vals.length},1 ${pts(vals)} ${L.HIST - 1},1`} />}
          <polyline className="ln" points={pts(vals)} vectorEffect="non-scaling-stroke" />
        </g>
      ))}
    </svg>
  );
}

function Chart({ label, value, wide, children }) {
  return (
    <div className={`chart${wide ? ' wide' : ''}`}>
      <div className="ch"><span className="l">{label}</span><span className="v">{value}</span></div>
      {children}
    </div>
  );
}

function Apps({ apps, t }) {
  if (!apps.length) return <div className="empty">{t('noApps')}</div>;
  return (
    <div role="table" aria-label={t('runningApps')}>
      <div className="app hd" role="row"><span role="columnheader">{t('app')}</span><span role="columnheader">CPU</span><span role="columnheader">RAM</span></div>
      {apps.map(a => (
        <div className="app" role="row" key={a.name}>
          <span role="cell" className="n" title={a.name}>{a.name}</span>
          <span role="cell" className={a.cpu >= 50 ? 'warn' : ''}>{L.pct(a.cpu)}</span>
          <span role="cell">{L.bytes(a.mem)}</span>
        </div>
      ))}
    </div>
  );
}

export function Activity({ data, hist, rates, t }) {
  const { cpu, mem } = data;
  const apps = L.sortApps(data.apps);
  const netMax = Math.max(NET_FLOOR, ...hist.rx, ...hist.tx);
  const down = rates ? L.rate(rates[0], t) : null;
  const up = rates ? L.rate(rates[1], t) : null;
  return (
    <>
      <div className="sec">
        <h2><span>{t('usage')}</span><span>{t('lastMinute')}</span></h2>
        <div className="charts">
          <Chart label="CPU" value={cpu === null ? '–' : `${cpu}%`}>
            <Spark series={[[hist.cpu, 'var(--work)']]} max={100} label={`CPU ${cpu}%`} />
          </Chart>
          <Chart label="RAM" value={mem.used === null ? '–' : `${(mem.used / 2 ** 30).toFixed(1)} / ${Math.round(mem.total / 2 ** 30)} GB`}>
            <Spark series={[[hist.mem, 'var(--crumb)']]} max={100} label={`RAM ${Math.round(hist.mem.at(-1) || 0)}%`} />
          </Chart>
          <Chart wide label={t('network')} value={rates ? <><b className="dn">↓</b> {down} · <b className="up">↑</b> {up}</> : t('offline')}>
            <Spark series={[[hist.rx, 'var(--done)'], [hist.tx, 'var(--wait)']]} max={netMax} label={rates ? `${t('network')} ↓ ${down}, ↑ ${up}` : t('offline')} />
          </Chart>
        </div>
      </div>
      <div className="sec">
        <h2><span>{t('runningApps')}</span><span>{t('nApps', apps.length)}</span></h2>
        <Apps apps={apps} t={t} />
      </div>
    </>
  );
}
