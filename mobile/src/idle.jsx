// What Tawar has at hand while there is nothing to do. Drawn in the coordinates of the mascot (lib/mascot.jsx).
import React from 'react';

const Tea = () => (
  <g className="sip">
    <g className="steam" stroke="#fff" strokeWidth="2" strokeLinecap="round" fill="none"><path d="M46 72q-3 -4 0 -8" /><path d="M54 72q-3 -4 0 -8" /></g>
    <path d="M62 80h4a5 5 0 0 1 0 10h-4" fill="none" stroke="#E4572E" strokeWidth="3" />
    <path d="M38 76h24v12a7 7 0 0 1-7 7H45a7 7 0 0 1-7-7z" fill="#E4572E" />
    <ellipse cx="50" cy="76.5" rx="12" ry="2.5" fill="#8A4B22" />
    <ellipse className="crust" cx="36" cy="86" rx="5" ry="5.5" /><ellipse className="crust" cx="64" cy="86" rx="5" ry="5.5" />
  </g>
);

const Yarn = () => (
  <>
    <path d="M90 97q10 5 18 -1" fill="none" stroke="#C6405F" strokeWidth="1.8" strokeLinecap="round" />
    <g className="roll">
      <path d="M32 97q10 3 20 0" fill="none" stroke="#C6405F" strokeWidth="1.8" strokeLinecap="round" />
      <g className="ball"><circle cx="32" cy="86" r="12" fill="#E2607C" /><path d="M22 81q10 -5 19 2M20 87q11 -5 23 1M24 94q8 -7 17 -3M28 75q-3 11 3 22M36 75q3 10 -2 22" fill="none" stroke="#B5304F" strokeWidth="1.6" strokeLinecap="round" /></g>
    </g>
    <ellipse className="bat crust" cx="17" cy="80" rx="6" ry="5.5" />
    <ellipse className="bat right crust" cx="83" cy="80" rx="6" ry="5.5" />
  </>
);

const Book = () => (
  <g>
    <path d="M50 78q-12 -6 -25 -2v20q13 -4 25 2q12 -6 25 -2v-20q-13 -4 -25 2z" fill="#2F76BD" />
    <path d="M50 80q-11 -5 -22 -2v15q11 -3 22 2q11 -5 22 -2v-15q-11 -3 -22 2z" fill="#FFFDF5" />
    <path d="M50 80v15M33 82q6 -1 12 1M33 87q6 -1 12 1M55 83q6 -2 12 -1M55 88q6 -2 12 -1" fill="none" stroke="#B9C7C9" strokeWidth="1.5" strokeLinecap="round" />
    <path className="page" d="M50 80q11 -5 22 -2v15q-11 -3 -22 2z" fill="#F1EADB" />
    <ellipse className="crust" cx="26" cy="90" rx="5" ry="5.5" /><ellipse className="crust" cx="74" cy="90" rx="5" ry="5.5" />
  </g>
);

const Nap = () => (
  <>
    <rect x="-6" y="86" width="46" height="13" rx="6.5" fill="#F4F9F5" />
    <path className="blanket" d="M70 26h20q9 0 9 9v63H70q5 -36 0 -72z" fill="#E4572E" />
    <path className="blanket" d="M80 26h6q4 36 0 72h-6q5 -36 0 -72z" fill="#FFC845" />
  </>
);

// For each act: Tawar's mood, where it looks, and its things.
export const IDLE = {
  tea: { mood: 'santai', look: [0, 0.5], Props: Tea },
  yarn: { mood: 'santai', look: [0, 1], Props: Yarn },
  book: { mood: 'santai', look: [0, 1], Props: Book },
  nap: { mood: 'ngantuk', look: [0, 0], Props: Nap },
};
