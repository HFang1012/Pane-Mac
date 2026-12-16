// Pointer’s own pictures, for its demo: a copy of tools/mouse/art.js, wrapped for the page. Copy it again if that changes.
(function () {
// The three pointer sets Pointer comes with. Each has a picture for every state, drawn here as SVG so they stay sharp
// at any size. `hot` is the spot that clicks, in the picture's own units; `box` is how many units wide and tall the
// picture is, and `size` how many points that is on screen.
//
// Every one carries a dark line with a light edge (or the other way round), so it can be seen on any background.
const svg = (box, body, extra = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${box * 4}" height="${box * 4}" viewBox="0 0 ${box} ${box}"${extra}>${body}</svg>`;

// ---------- Pip: a field mouse, nose first ----------
const FUR = '#C9A27A', FUR_DARK = '#A67C54', EAR = '#F5B8C4', INK = '#33261D', TAIL = '#E893A5';
// A white edge outside the dark line: the shape is painted twice, fat and white first.
const sticker = (shape, fill, w = 2.4) => `<g fill="#FFF" stroke="#FFF" stroke-width="${w + 3.2}" stroke-linejoin="round" stroke-linecap="round">${shape}</g><g fill="${fill}" stroke="${INK}" stroke-width="${w}" stroke-linejoin="round">${shape}</g>`;
const line = (d, color, w) => `<path d="${d}" fill="none" stroke="#FFF" stroke-width="${w + 5}" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="${INK}" stroke-width="${w + 2.4}" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const ears = (x, y, r) => `<circle cx="${-x}" cy="${y}" r="${r}"/><circle cx="${x}" cy="${y}" r="${r}"/>`;
// Pip from above: nose at 0,0, body straight down from it.
const pip = ({ tail = 'M0 43 C1 54 14 49 15 59', eyes = 'open', front = '' } = {}) =>
  line(tail, TAIL, 2.6) +
  sticker('<path d="M0 0 C3 2 6 7 9 14 C12 19 14 24 14 30 C14 40 8 45 0 45 C-8 45 -14 40 -14 30 C-14 24 -12 19 -9 14 C-6 7 -3 2 0 0 Z"/>' + ears(11, 19, 6.8), FUR) +
  `<path d="M0 45 C8 45 14 39 14 28 C14 25 13.7 22.5 13 20 C12 33 6 39 -6 43.5 C-4 44.6 -2 45 0 45 Z" fill="${FUR_DARK}" opacity="0.55"/>` +
  `<g fill="${EAR}">${ears(11.4, 19, 3.8)}</g>` +
  (eyes === 'happy'
    ? `<path d="M-6.2 12 q1.9 -2.6 3.8 0 M2.4 12 q1.9 -2.6 3.8 0" fill="none" stroke="${INK}" stroke-width="1.7" stroke-linecap="round"/>`
    : `<g fill="${INK}"><circle cx="-4" cy="11.5" r="1.8"/><circle cx="4" cy="11.5" r="1.8"/></g><g fill="#FFF"><circle cx="-3.5" cy="10.8" r="0.6"/><circle cx="4.5" cy="10.8" r="0.6"/></g>`) +
  `<circle cx="0" cy="1.5" r="2.5" fill="${TAIL}" stroke="${INK}" stroke-width="1.2"/>` + front;
const CHEESE = '<path d="M0 -13 L11 1 Q0 6 -11 1 Z"/>';
const PIP = {
  id: 'pip', name: 'Pip', blurb: 'A field mouse. The nose does the clicking.',
  states: {
    normal: { box: 64, hot: [7, 6], size: 48, svg: svg(64, `<g transform="translate(7 6) rotate(-42) scale(0.94)">${pip()}</g>`) },
    // Found something: a wedge of cheese, its tip on the link.
    select: { box: 64, hot: [8, 7], size: 48, svg: svg(64, `<g transform="translate(16.2 17.5) rotate(-38) scale(0.82)">${pip({ eyes: 'happy', tail: 'M0 43 C-2 54 12 54 9 45', front: sticker(CHEESE, '#FFD452', 2.2) + '<g fill="#E5A91F"><circle cx="-2.5" cy="-1.5" r="1.9"/><circle cx="3.6" cy="0.3" r="1.4"/><circle cx="0.7" cy="-6.5" r="1.1"/></g>' })}</g>`) },
    // Pip's tail is the text cursor, and Pip is holding on to it.
    text: { box: 64, hot: [26, 32], size: 46, svg: svg(64,
      line('M17 7 Q25 7 26 13 L26 51 Q25 57 17 57 M35 7 Q27 7 26 13 M26 51 Q27 57 35 57', TAIL, 2.6) +
      `<g transform="translate(39 34) scale(0.72)">${sticker('<path d="M-13 13 C-13 5 -9 1 0 1 C9 1 13 5 13 13 C13 21 8 24 0 24 C-8 24 -13 21 -13 13 Z"/>' + ears(10.5, 1, 6.6), FUR, 3)}<g fill="${EAR}">${ears(10.8, 1, 3.6)}</g><g fill="${INK}"><circle cx="-5" cy="11" r="2.1"/><circle cx="5" cy="11" r="2.1"/></g><circle cx="0" cy="15.5" r="2.4" fill="${TAIL}" stroke="${INK}" stroke-width="1.2"/>${sticker('<circle cx="-16" cy="13" r="3.6"/><circle cx="-16" cy="21" r="3.6"/>', EAR, 2.4)}</g>`) },
    // Carrying a parcel.
    drag: { box: 64, hot: [16, 16], size: 52, svg: svg(64, `<g transform="translate(22.5 23.5) rotate(-38) scale(0.78)">${pip({ tail: 'M0 43 C0 53 6 55 13 51' })}${sticker('<rect x="-12" y="-18" width="24" height="20" rx="3.5"/>', '#8FC7E8', 2.6)}<path d="M0 -17 V1 M-11 -8 H11" stroke="#FFF" stroke-width="3" opacity="0.9"/>${sticker('<circle cx="-13.5" cy="2" r="3.5"/><circle cx="13.5" cy="2" r="3.5"/>', EAR, 2.2)}</g>`) },
    // Two of them, pulling a rope of tail each way.
    resize: { box: 64, hot: [32, 32], size: 54, svg: svg(64, line('M19 32 C25 26 28 38 32 32 C36 26 39 38 45 32', TAIL, 2.8) +
      ['translate(3 32) rotate(-90)', 'translate(61 32) rotate(90)'].map((t) => `<g transform="${t} scale(0.6)">${sticker('<path d="M0 0 C7 2 14 12 14 21 C14 29 8 32 0 32 C-8 32 -14 29 -14 21 C-14 12 -7 2 0 0 Z"/>' + ears(12, 17, 7), FUR, 3)}<g fill="${EAR}">${ears(12.5, 17, 3.8)}</g><g fill="${INK}"><circle cx="-4.6" cy="10" r="2.1"/><circle cx="4.6" cy="10" r="2.1"/></g><circle cx="0" cy="1.5" r="2.8" fill="${TAIL}" stroke="${INK}" stroke-width="1.3"/></g>`).join('')) },
  },
};

// ---------- Comet: a falling star and what it trails ----------
const NIGHT = '#1C1550', GOLD = '#FFD84F', PALE = '#FFF7D9';
const fade = (id, x1, y1, x2, y2) => `<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#FF8AD8"/><stop offset="0.5" stop-color="#8A6BFF"/><stop offset="1" stop-color="#45C8FF"/></linearGradient>`;
const cut = (shape, fill, w = 2.6) => `<g fill="#FFF" stroke="#FFF" stroke-width="${w + 2.8}" stroke-linejoin="round">${shape}</g><g fill="${fill}" stroke="${NIGHT}" stroke-width="${w}" stroke-linejoin="round">${shape}</g>`;
const spark = (x, y, r, k = 0.22) => `<path d="M${x} ${y - r} Q${x + r * k} ${y - r * k} ${x + r} ${y} Q${x + r * k} ${y + r * k} ${x} ${y + r} Q${x - r * k} ${y + r * k} ${x - r} ${y} Q${x - r * k} ${y - r * k} ${x} ${y - r} Z"/>`;
// Tip at 5,5: a head you can aim with, and three streams behind it.
const TRAIL = '<path d="M5 5 C20 9 33 13 56 21 C48 23 43 24 40 26 C46 31 51 37 55 46 C47 42 41 39 36 38 C36 44 34 50 29 58 C23 40 11 24 5 5 Z"/>';
const COMET = {
  id: 'comet', name: 'Comet', blurb: 'A falling star, sharp at the tip.',
  states: {
    normal: { box: 64, hot: [5, 5], size: 42, svg: svg(64, `<defs>${fade('a', 6, 6, 50, 50)}</defs>${cut(TRAIL, 'url(#a)')}<path d="M11 11 C18 14 24 17 29 21 M13 18 C18 24 22 29 25 36" stroke="#FFF" stroke-width="2.2" stroke-linecap="round" fill="none" opacity="0.55"/><g fill="${PALE}">${spark(19, 19, 8)}</g>`) },
    // It lands: the star bursts where it touches.
    select: { box: 64, hot: [17, 17], size: 50, svg: svg(64, `<defs>${fade('b', 18, 18, 56, 56)}</defs><g transform="translate(13 13) scale(0.82)">${cut(TRAIL, 'url(#b)', 3)}</g>${cut(spark(17, 17, 15, 0.26), GOLD, 2.4)}<g fill="${PALE}">${spark(17, 17, 7)}</g>`) },
    // Dropping straight down the line you're writing on.
    text: { box: 64, hot: [32, 32], size: 46, svg: svg(64, `<defs>${fade('c', 32, 4, 32, 60)}</defs>${cut('<path d="M29.4 12 H34.6 V52 H29.4 Z"/>', 'url(#c)', 2.2)}${cut(spark(32, 9, 8, 0.28) + spark(32, 55, 8, 0.28), GOLD, 2.2)}`) },
    // Caught in orbit.
    drag: { box: 64, hot: [32, 32], size: 48, svg: svg(64, `<defs>${fade('d', 18, 14, 46, 50)}</defs><g transform="rotate(-22 32 32)"><path d="M8 32 A24 8.5 0 0 1 56 32" fill="none" stroke="#FFF" stroke-width="9"/><path d="M8 32 A24 8.5 0 0 1 56 32" fill="none" stroke="${NIGHT}" stroke-width="6.4"/><path d="M8 32 A24 8.5 0 0 1 56 32" fill="none" stroke="${GOLD}" stroke-width="2.8"/></g>${cut('<circle cx="32" cy="32" r="15"/>', 'url(#d)')}<path d="M22 27 a11 11 0 0 1 8 -6" stroke="#FFF" stroke-width="2.8" stroke-linecap="round" fill="none" opacity="0.7"/><g transform="rotate(-22 32 32)"><path d="M8 32 A24 8.5 0 0 0 56 32" fill="none" stroke="${NIGHT}" stroke-width="6.4" stroke-linecap="round"/><path d="M8 32 A24 8.5 0 0 0 56 32" fill="none" stroke="${GOLD}" stroke-width="2.8" stroke-linecap="round"/></g>`) },
    resize: { box: 64, hot: [32, 32], size: 50, svg: svg(64, `<defs>${fade('e', 6, 32, 58, 32)}</defs>${cut('<path d="M4 32 L19 18 V28.5 H45 V18 L60 32 L45 46 V35.5 H19 V46 Z"/>', 'url(#e)')}<g fill="${PALE}">${spark(32, 32, 6.5, 0.2)}</g>`) },
  },
};

// ---------- Arcade: drawn a pixel at a time ----------
const PIXEL = { K: '#1B1830', W: '#FFFFFF', M: '#3FE0B0', D: '#17A37C', H: '#B9FFE9', P: '#FF5C93' };
// Rows of letters to runs of color. `at` is where the picture's top left goes on a 22 x 22 board.
function pixels(rows, [ax, ay]) {
  let out = '';
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      const c = row[x];
      let n = 1;
      while (row[x + n] === c) n++;
      if (PIXEL[c]) out += `<rect x="${ax + x}" y="${ay + y}" width="${n}" height="1" fill="${PIXEL[c]}"/>`;
      x += n;
    }
  });
  return svg(22, out, ' shape-rendering="crispEdges"');
}
const ARCADE = {
  id: 'arcade', name: 'Arcade', blurb: 'Chunky pixels, easy to spot.',
  states: {
    normal: { box: 22, hot: [2, 1], size: 44, svg: pixels([
      'KK..........',
      'KHK.........',
      'KHHK........',
      'KHMHK.......',
      'KHMMHK......',
      'KHMMMHK.....',
      'KHMMMMHK....',
      'KHMMMMMHK...',
      'KHMMMMMMHK..',
      'KHMMMMMMMHK.',
      'KHMMMMMDDDDK',
      'KHMMDMMKKKKK',
      'KHMDKHMDK...',
      'KHDK.KMMDK..',
      'KDK..KHMDK..',
      'KK....KMMDK.',
      '......KDDDK.',
      '.......KKK..',
    ], [1, 1]) },
    select: { box: 22, hot: [8, 2], size: 44, svg: pixels([
      '....KK.........',
      '...KWWK........',
      '...KWWK........',
      '...KWWK........',
      '...KWWKKK......',
      '...KWWKWWKKK...',
      '...KWWKWWKWWKK.',
      '.KKKWWKWWKWWKWK',
      'KWWKWWWWWWWWKWK',
      'KWWWWWWWWWWWWWK',
      '.KWWWWWWWWWWWWK',
      '..KWWWWWWWWWWWK',
      '..KWWWWWWWWWWK.',
      '...KWWWWWWWWWK.',
      '...KPPPPPPPPPK.',
      '...KMMMMMMMMMK.',
      '...KKKKKKKKKKK.',
    ], [3, 1]) },
    text: { box: 22, hot: [11, 11], size: 44, svg: pixels([
      'KKKK.KKKK',
      'KHMMKMMMK',
      'KKKDMDKKK',
      '...KMK...',
      '...KMK...',
      '...KMK...',
      '...KMK...',
      '...KMK...',
      '...KPK...',
      '...KMK...',
      '...KMK...',
      '...KMK...',
      '...KMK...',
      '...KMK...',
      'KKKDMDKKK',
      'KHMMKMMMK',
      'KKKK.KKKK',
    ], [7, 3]) },
    drag: { box: 22, hot: [11, 8], size: 44, svg: pixels([
      '...KKKKKKKK....',
      '..KWWKWWKWWKKK.',
      '..KWWKWWKWWKWWK',
      '.KKWWKWWKWWKWWK',
      'KWKWWWWWWWWWWWK',
      'KWWWWWWWWWWWWWK',
      'KWWWWWWWWWWWWWK',
      '.KWWWWWWWWWWWK.',
      '..KWWWWWWWWWWK.',
      '...KPPPPPPPPPK.',
      '...KMMMMMMMMMK.',
      '...KKKKKKKKKKK.',
    ], [3, 5]) },
    resize: { box: 22, hot: [11, 11], size: 46, svg: pixels([
      '.....KK.....KK.....',
      '....KHK.....KMK....',
      '...KHMK.....KMMK...',
      '..KHMMKKKKKKKMMMK..',
      '.KHMMMHHHHHHHMMMMK.',
      'KHMMMMMMMPMMMMMMMDK',
      '.KDMMMDDDDDDDMMMDK.',
      '..KDMMKKKKKKKMMDK..',
      '...KDMK.....KMDK...',
      '....KDK.....KDK....',
      '.....KK.....KK.....',
    ], [1.5, 5.5]) },
  },
};

window.Pointers = { SETS: [PIP, COMET, ARCADE] };
})();
