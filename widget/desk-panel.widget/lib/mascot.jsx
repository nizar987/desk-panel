import { React } from 'uebersicht';

// Tawar the bread cat. Each mood lists the face parts it shows and the body animation it plays.
export const MOODS = {
  santai: { p: ['eyes', 'smile'], a: 'breathe', name: 'santai' },
  izin: { p: ['eyes', 'o', 'sign'], a: 'hop', name: 'menunggu izin' },
  panik: { p: ['eyesWide', 'o', 'sweat', 'steam'], a: 'shake', burnt: true, name: 'panik' },
  lapar: { p: ['eyesHalf', 'wavy'], a: 'droop', name: 'lapar' },
  fokus: { p: ['eyes', 'flat', 'glasses', 'laptop'], a: 'type', name: 'fokus' },
  joget: { p: ['eyesHappy', 'smile', 'notes'], a: 'dance', name: 'joget' },
  ngantuk: { p: ['eyesSleep', 'flat', 'zzz'], a: 'slump', name: 'ngantuk' },
  sibuk: { p: ['eyes', 'flat', 'brows'], a: 'breathe', name: 'sibuk' },
  kesal: { p: ['eyes', 'frown', 'angry'], a: 'squash', name: 'kesal' },
  pusing: { p: ['eyesX', 'wavy', 'stars'], a: 'wobble', name: 'pusing' },
  lambai: { p: ['eyes', 'smile', 'paw'], a: 'breathe', name: 'melambai' },
  angguk: { p: ['eyesHappy', 'smile'], a: 'nod', name: 'mengangguk' },
  geleng: { p: ['eyes', 'frown'], a: 'headshake', name: 'menggeleng' },
  senang: { p: ['eyesHappy', 'smile'], a: 'jump', name: 'senang' },
};

const BODY = 'M20 94 L20 50 C9 47 7 24 25 20 C32 7 68 7 75 20 C93 24 91 47 80 50 L80 94 Q80 98 76 98 L24 98 Q20 98 20 94 Z';
const steam = { stroke: 'rgba(255,255,255,.75)', strokeWidth: 2, fill: 'none', strokeLinecap: 'round' };
const eyeRing = { fill: '#fff', stroke: 'var(--face)', strokeWidth: 1.8 };
const lens = { fill: 'rgba(255,255,255,.25)', stroke: 'var(--face)', strokeWidth: 2 };

// children: things drawn in front of Tawar (the phone app's tea, book, ...).
export function Tawar({ mood, look = [0, 0], onClick, children }) {
  const m = MOODS[mood] || MOODS.santai;
  const on = part => m.p.includes(part);
  const [lx, ly] = look;
  return (
    <svg className={`tawar a-${m.a}${m.burnt ? ' burnt' : ''}`} viewBox="-12 -16 124 120" role="img"
      aria-label={`Tawar si kucing roti: ${m.name}`} onClick={onClick}>
      <g className="tb">
        {on('sign') && (
          <g>
            <path d="M8 76 V36" stroke="#8a5a2b" strokeWidth="3" strokeLinecap="round" />
            <rect x="-4" y="18" width="24" height="20" rx="3" fill="#F5B54A" stroke="#3B2A20" strokeWidth="1.5" />
            <text x="8" y="34" textAnchor="middle" fontSize="16" fontWeight="800" fill="#3B2A20">!</text>
            <ellipse cx="14" cy="70" rx="5" ry="5.5" className="crust" />
          </g>
        )}
        <path d="M80 86 C95 88 99 71 90 67" stroke="var(--crust)" strokeWidth="5" strokeLinecap="round" fill="none" />
        <path className="crust" d="M27 19 L23 3 L40 12 Z M73 19 L77 3 L60 12 Z" />
        <path d="M28 15 L26 8 L34 12 Z M72 15 L74 8 L66 12 Z" fill="var(--blush)" />
        <path className="crust" d={BODY} />
        <path className="crumb" transform="translate(50 58) scale(.84) translate(-50 -58)" d={BODY} />
        <ellipse cx="31" cy="62" rx="5" ry="3" fill="var(--blush)" opacity=".85" />
        <ellipse cx="69" cy="62" rx="5" ry="3" fill="var(--blush)" opacity=".85" />
        <g className="eg">
          {on('eyes') && (
            <g transform={`translate(${lx * 2.5} ${ly * 2})`}>
              <circle className="fill" cx="39" cy="54" r="3.4" />
              <circle className="fill" cx="61" cy="54" r="3.4" />
            </g>
          )}
          {on('eyesHappy') && <path className="ink" d="M34 56 q5 -6 10 0 M56 56 q5 -6 10 0" />}
          {on('eyesSleep') && <path className="ink" d="M34 53 q5 5 10 0 M56 53 q5 5 10 0" />}
          {on('eyesHalf') && (
            <g>
              <path className="ink" d="M34 53 h10 M56 53 h10" />
              <path className="fill" d="M35 53 a4 4 0 0 0 8 0Z M57 53 a4 4 0 0 0 8 0Z" />
            </g>
          )}
          {on('eyesWide') && (
            <g>
              <circle cx="39" cy="54" r="5.6" {...eyeRing} />
              <circle cx="61" cy="54" r="5.6" {...eyeRing} />
              <circle className="fill" cx="39" cy="54" r="2" />
              <circle className="fill" cx="61" cy="54" r="2" />
            </g>
          )}
          {on('eyesX') && <path className="ink" d="M35 50 l8 8 M43 50 l-8 8 M57 50 l8 8 M65 50 l-8 8" />}
        </g>
        {on('brows') && <path className="ink" d="M34 45 L44 48 M66 45 L56 48" />}
        {on('angry') && <path className="ink" d="M33 42 L44 49 M67 42 L56 49" />}
        {on('smile') && <path className="ink" d="M44 63 q3 4 6 0 q3 4 6 0" />}
        {on('flat') && <path className="ink" d="M45 64 h10" />}
        {on('o') && <ellipse className="fill" cx="50" cy="65" rx="3" ry="3.6" />}
        {on('frown') && <path className="ink" d="M45 67 q5 -5 10 0" />}
        {on('wavy') && <path className="ink" d="M43 65 q2.3 -2.4 4.6 0 t4.6 0 t4.6 0" />}
        {on('glasses') && (
          <g>
            <circle cx="39" cy="54" r="7.5" {...lens} />
            <circle cx="61" cy="54" r="7.5" {...lens} />
            <path className="ink" d="M46.5 54 h7" />
          </g>
        )}
        {on('laptop') && (
          <g>
            <rect x="33" y="69" width="34" height="15" rx="2" fill="#8e98a3" />
            <circle cx="50" cy="76.5" r="2.2" fill="#c9d1d9" />
            <rect x="28" y="84" width="44" height="4" rx="1.5" fill="#6b7580" />
          </g>
        )}
        {on('sweat') && <path d="M80 34 q-5 7 0 10 q5 -3 0 -10Z" fill="#8fd3ff" />}
        {on('paw') && <ellipse className="paw crust" cx="88" cy="56" rx="5" ry="6" />}
      </g>
      {on('steam') && (
        <g className="steam">
          <path d="M38 0 q-3 -4 0 -8 t0 -8" {...steam} />
          <path d="M50 -2 q-3 -4 0 -8 t0 -8" {...steam} />
          <path d="M62 0 q-3 -4 0 -8 t0 -8" {...steam} />
        </g>
      )}
      {on('notes') && (
        <g className="notes">
          <text x="92" y="22" fontSize="16" fill="var(--crumb)">♪</text>
          <text x="0" y="14" fontSize="14" fill="var(--crumb)">♫</text>
        </g>
      )}
      {on('zzz') && (
        <g className="zzz">
          <text x="80" y="22" fontSize="9" fill="var(--crumb)" fontWeight="700">z</text>
          <text x="88" y="12" fontSize="11" fill="var(--crumb)" fontWeight="700">z</text>
          <text x="97" y="0" fontSize="13" fill="var(--crumb)" fontWeight="700">z</text>
        </g>
      )}
      {on('stars') && (
        <g className="stars">
          <text x="30" y="2" fontSize="12" fill="#F5B54A">✦</text>
          <text x="62" y="-4" fontSize="10" fill="#F5B54A">✦</text>
          <text x="46" y="-12" fontSize="9" fill="#F5B54A">✦</text>
        </g>
      )}
      {children}
    </svg>
  );
}
