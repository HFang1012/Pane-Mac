// The tools Pane holds, and Away's moods. Shared by the settings window, the Away screen and the main
// process, so names, glyphs and colors come from one place.
(function () {
  const { say, shortcut, isWin } = typeof window !== 'undefined' ? window.Platform : require('./platform.js');
  // Each tool keeps its own colors: Scrawl's eraser pink on graphite, Away's lilac and apricot on plum.
  const C = { ink: '#2B2733', inkLip: '#16131C', accent: '#B9A5F4', accentLip: '#8E76DC', peach: '#FFC593', peachLip: '#E39C60' };
  const SC = { ink: '#262B36', inkLip: '#0F1218', pink: '#F49CB0', pinkLip: '#D96F8A' };
  // Spin: a green-black record with a mustard label, and a mint tone arm.
  const SP = { ink: '#1E2B27', inkLip: '#0B1210', mustard: '#FFC94D', mustardLip: '#DDA21F', mint: '#7ED3A8', mintLip: '#4DB283' };
  // Jot: airmail. A sky-blue note with deep teal lines, and a coral paper airplane taking off from it.
  const JT = { ink: '#17303A', inkLip: '#0A1A20', sky: '#9FD4EE', skyLip: '#68AFD3', coral: '#FF9B7A', coralLip: '#E26F4E' };
  // Tweak: a workbench. A cobalt page with its corner folded, and chartreuse crop marks laid over it.
  const TW = { ink: '#1B1D3A', inkLip: '#0C0D1F', cobalt: '#8192FF', cobaltLip: '#5567E3', lime: '#CDEB5A', limeLip: '#9CBD27' };
  // Debug: an outline bug in tomato red with near-black legs, and leaf green for "all good".
  const DB = { ink: '#2A1F24', inkLip: '#140E11', red: '#F25C54', redLip: '#C93A36', leaf: '#8CCB7E', leafLip: '#5FA552' };
  // Plugin: a power plug. A turquoise body (the current is on) and aubergine prongs; raspberry is boost and
  // overdrive everywhere in Plugin.
  const PL = { ink: '#241F2E', inkLip: '#110E17', teal: '#3FCDBF', tealLip: '#1FA295', rasp: '#F2668B', raspLip: '#CC4069' };
  // Grab: a claw. An orchid claw, an aubergine cap, and a butter-yellow file in its grip.
  const GR = { ink: '#2E1B33', inkLip: '#180B1C', orchid: '#D98BE8', orchidLip: '#AE58C2', butter: '#FFE08A', butterLip: '#DDB548' };
  // Hide: a letter with a line blacked out. Highlighter yellow and marker black.
  const HD = { ink: '#25262B', inkLip: '#0E0F12', yellow: '#FFD93B', yellowLip: '#D6A90F' };
  // More: a workshop. Tool-handle orange, and the enamel blue of the board the tools hang on.
  // Pointer: a computer mouse. A meadow-green body and an orchid scroll wheel.
  const SQ = { ink: '#28291B', green: '#6CC04A', greenLip: '#4B9A2D', orchid: '#D58BDB', orchidLip: '#AE5FB6' };
  // Pulse: a crimson pointer clicking on its own, amber sparks off its tip.
  const PU = { ink: '#2B2422', inkLip: '#140F0E', red: '#E2405F', redLip: '#B5253F', amber: '#F4C04E', amberLip: '#D39B1E' };
  // Cue: a loudspeaker. A clay cabinet with a bone tweeter and a dark cone.
  const CU = { ink: '#2A211D', inkLip: '#130E0B', clay: '#CB7350', clayLip: '#9C4F32', bone: '#EBDDC5', boneLip: '#C6B08C' };
  const MO = { ink: '#25303A', inkLip: '#10171D', orange: '#FF8F3A', orangeLip: '#D96C17', steel: '#DCE7EF', steelLip: '#8FAABD' };

  // Chunky glyphs: a flat shape over a darker copy of itself, nudged down (the "lip").
  const lip = (shape, fill, under, dy) => `<g transform="translate(0 ${dy})" fill="${under}" stroke="${under}">${shape}</g><g fill="${fill}" stroke="${fill}">${shape}</g>`;

  const GLYPHS = {
    // Scrawl's loop, ending where the pen touches down.
    scrawl: {
      viewBox: '200 270 640 470',
      body: () => {
        const loop = '<path d="M262 640 C372 640 480 590 506 470 C526 372 456 306 392 334 C318 366 326 492 424 566 C508 628 628 628 690 548 C716 514 734 474 746 436" fill="none" stroke-width="78" stroke-linecap="round" stroke-linejoin="round" class="scribble" stroke-dasharray="1400"/>';
        return lip(loop, SC.pink, SC.pinkLip, 30) + `<circle cx="752" cy="444" r="74" fill="${SC.inkLip}"/><circle cx="752" cy="414" r="74" fill="${SC.ink}"/>`;
      },
    },
    // Away: one of a few icons (a coffee cup by default), colored by the chosen mood.
    away: { viewBox: '0 0 60 44', body: (o = {}) => awayIcon(o.icon, mood(o.mood).icon) },
    // Spin: a record on the turntable, its arm resting on the groove.
    spin: {
      viewBox: '0 0 60 44',
      body: () => {
        const disc = '<circle cx="26" cy="22" r="18" stroke="none"/>';
        const label = '<circle cx="26" cy="22" r="7" stroke="none"/>';
        const arm = '<path d="M50 5 L50 16 Q50 24 40 28" fill="none" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="50" cy="6" r="4.5" stroke="none"/>';
        return lip(disc, SP.ink, SP.inkLip, 3) +
          `<circle cx="26" cy="22" r="12.5" fill="none" stroke="#FFFFFF" stroke-opacity="0.16" stroke-width="1.4"/>` +
          `<g class="label">${lip(label, SP.mustard, SP.mustardLip, 1.5)}<circle cx="26" cy="22" r="1.8" fill="${SP.ink}"/><circle cx="29" cy="19.5" r="1.4" fill="#FFFFFF" fill-opacity="0.5"/></g>` +
          lip(arm, SP.mint, SP.mintLip, 2.5);
      },
    },
    // Jot: a rounded note with two lines on it, and a paper airplane leaving it.
    jot: {
      viewBox: '0 0 60 44',
      body: () => {
        const note = '<rect x="5" y="9" width="32" height="30" rx="8" stroke="none"/>';
        const lines = `<g stroke="${JT.ink}" stroke-width="3.2" stroke-linecap="round" fill="none"><path d="M12 20h16"/><path d="M12 28h10"/></g>`;
        const plane = '<path d="M27 24 L56 7 L47 36 L40.5 28.5 Z" stroke="none"/>';
        const fold = `<path d="M40.5 28.5 L56 7 L37 31 Z" fill="${JT.coralLip}" stroke="none"/>`;
        return lip(note, JT.sky, JT.skyLip, 3) + lines +
          `<g class="plane">${lip(plane, JT.coral, JT.coralLip, 2.5)}${fold}</g>`;
      },
    },
    // Tweak: a page with a folded corner, and crop marks over it.
    tweak: {
      viewBox: '0 0 60 44',
      body: () => {
        const page = '<path d="M11 5 H27 L37 15 V36 Q37 40 33 40 H11 Q7 40 7 36 V9 Q7 5 11 5 Z" stroke="none"/>';
        const fold = `<path d="M27 5 V12 Q27 15 30 15 H37 Z" fill="${TW.cobaltLip}" stroke="none"/>`;
        const lines = `<g stroke="${TW.ink}" stroke-width="3" stroke-linecap="round" fill="none" opacity="0.85"><path d="M13 22h10"/><path d="M13 29h6"/></g>`;
        const crop = '<g class="crop" fill="none" stroke-width="4.6" stroke-linecap="round" stroke-linejoin="round"><path d="M30 13 H51 V31"/><path d="M24 19 V37 H45"/></g>';
        return lip(page, TW.cobalt, TW.cobaltLip, 3) + fold + lines +
          `<g transform="translate(0 2.2)">${crop.replace('class="crop"', `class="crop" stroke="${TW.limeLip}"`)}</g>` +
          crop.replace('class="crop"', `class="crop" stroke="${TW.lime}"`);
      },
    },
    // Debug: a bug, kept simple. A round tomato shell with a seam down it, a dark head, and two legs a side.
    // Flat shapes over their lips, like the other tools' glyphs.
    debug: {
      viewBox: '0 0 60 44',
      body: () => {
        const legs = '<g class="legs" fill="none" stroke-width="4" stroke-linecap="round"><path d="M19 22 L11 18"/><path d="M19 32 L11 36"/><path d="M41 22 L49 18"/><path d="M41 32 L49 36"/></g>';
        const head = '<circle cx="30" cy="11" r="7" stroke="none"/>';
        const shell = '<rect x="17" y="13" width="26" height="28" rx="13" stroke="none"/>';
        const seam = `<path d="M30 17 V37" stroke="${DB.redLip}" stroke-width="2.6" stroke-linecap="round" fill="none"/>`;
        return lip(legs, DB.ink, DB.inkLip, 1.6) + lip(head, DB.ink, DB.inkLip, 2) + lip(shell, DB.red, DB.redLip, 3) + seam;
      },
    },
  };
  // Plugin: a plug on its side, prongs out to the right.
  GLYPHS.plugin = {
    viewBox: '0 0 60 44',
    body: () => {
      const prongs = '<g class="prongs"><rect x="36" y="13" width="16" height="5" rx="2.5" stroke="none"/><rect x="36" y="26" width="16" height="5" rx="2.5" stroke="none"/></g>';
      const body = '<rect x="9" y="7" width="30" height="30" rx="10" stroke="none"/>';
      return lip(prongs, PL.ink, PL.inkLip, 1.8) + lip(body, PL.teal, PL.tealLip, 3);
    },
  };
  // Hide: a line of text with a bar over it, as on a letter with the private parts blacked out.
  GLYPHS.hide = {
    viewBox: '0 0 60 44',
    body: () => {
      const page = '<rect x="10" y="1" width="34" height="39" rx="8.5" stroke="none"/>';
      const lines = `<g fill="${HD.yellowLip}" stroke="none"><rect x="17" y="8" width="18" height="4.6" rx="2.3"/><rect x="17" y="30.5" width="12" height="4.6" rx="2.3"/></g>`;
      const bar = '<rect class="bar" x="16" y="15.5" width="38" height="11" rx="4.5" stroke="none"/>';
      return lip(page, HD.yellow, HD.yellowLip, 3) + lines + lip(bar, HD.ink, HD.inkLip, 2.2);
    },
  };
  // Grab: a claw closed around a file.
  GLYPHS.grab = {
    viewBox: '0 0 60 44',
    body: () => {
      const page = '<rect class="prize" x="21" y="18" width="18" height="22" rx="4.5" stroke="none"/>';
      const arms = '<g fill="none" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path class="arm l" d="M25 7 Q9 10 12 25 L20 33"/><path class="arm r" d="M35 7 Q51 10 48 25 L40 33"/></g>';
      const cap = '<rect x="23" y="1" width="14" height="9" rx="4.5" stroke="none"/>';
      return lip(page, GR.butter, GR.butterLip, 3) + lip(arms, GR.orchid, GR.orchidLip, 2.6) + lip(cap, GR.ink, GR.inkLip, 2.2);
    },
  };
  // Pointer: a computer mouse from above, and its scroll wheel.
  GLYPHS.mouse = {
    viewBox: '0 0 60 44',
    body: () => {
      const body = '<rect x="17" y="4" width="26" height="36" rx="13" stroke="none"/>';
      const wheel = '<rect class="tail" x="27.25" y="10" width="5.5" height="10" rx="2.75" stroke="none"/>';
      return lip(body, SQ.green, SQ.greenLip, 3) + lip(wheel, SQ.orchid, SQ.orchidLip, 1.4);
    },
  };
  // Pulse: a pointer clicking, sparks off its tip.
  GLYPHS.pulse = {
    viewBox: '0 0 60 44',
    body: () => {
      const sparks = '<g class="sparks" fill="none" stroke-width="3.4" stroke-linecap="round"><path d="M19 13 L13.5 14"/><path d="M20.5 7 L16.5 3"/><path d="M27 5 L27.5 0.5"/></g>';
      const arrow = '<path d="M26 10 L26 40 L32.6 33.8 L37.2 43 L42.6 40.6 L38 31.6 L47 31.2 Z" stroke-width="2" stroke-linejoin="round"/>';
      return lip(sparks, PU.amber, PU.amberLip, 1.4) + lip(arrow, PU.red, PU.redLip, 2.6);
    },
  };
  // Cue: a loudspeaker, its small driver over its big one.
  GLYPHS.cue = {
    viewBox: '0 0 60 44',
    body: () => {
      const box = '<rect x="15" y="1" width="30" height="39" rx="8.5" stroke="none"/>';
      const small = '<circle class="tweet" cx="30" cy="11" r="4.6" stroke="none"/>', big = '<circle class="woof" cx="30" cy="27" r="9" stroke="none"/>';
      return lip(box, CU.clay, CU.clayLip, 3) + lip(small, CU.bone, CU.boneLip, 1.4) + lip(big, CU.ink, CU.inkLip, 1.6);
    },
  };
  // More: a toolbox, shut, with its latch.
  GLYPHS.more = {
    viewBox: '0 0 60 44',
    body: () => {
      const grip = '<path class="grip-bar" d="M21 14 V9.5 Q21 5 25.5 5 H34.5 Q39 5 39 9.5 V14" fill="none" stroke-width="4.6" stroke-linecap="round"/>';
      const box = '<rect x="7" y="13" width="46" height="26" rx="7" stroke="none"/>';
      const latch = '<rect x="25" y="20" width="10" height="9" rx="3" stroke="none"/>';
      return lip(grip, MO.ink, MO.inkLip, 2) + lip(box, MO.orange, MO.orangeLip, 3) +
        `<path d="M7 24.5 H53" stroke="${MO.orangeLip}" stroke-width="2.6" fill="none"/>` + lip(latch, MO.steel, MO.steelLip, 2);
    },
  };
  // `opts` is only read by Away's glyph: { icon, mood }.
  function glyph(id, h = 22, opts) {
    const g = GLYPHS[id];
    const [, , vw, vh] = g.viewBox.split(' ').map(Number);
    return `<svg class="glyph-${id}" width="${((h * vw) / vh).toFixed(1)}" height="${h}" viewBox="${g.viewBox}" aria-hidden="true" overflow="visible">${g.body(opts)}</svg>`;
  }

  const TOOLS = [
    { id: 'scrawl', name: 'Scrawl', blurb: 'Draw on your screen.', theme: 'scrawl', bg: '#E3E8EF', builtin: true, source: 'overlay.js' },
    { id: 'away', name: 'Away', blurb: 'Blur your screen while you’re away.', theme: 'away', bg: '#ECE6DD', builtin: true, source: 'away-screen.js' },
    { id: 'spin', name: 'Spin', blurb: 'Run your music from a wheel.', theme: 'spin', bg: '#E4ECE3', builtin: true, source: 'spin.js' },
    { id: 'jot', name: 'Jot', blurb: 'Quick notes that remind you later.', theme: 'jot', bg: '#DFEDF0', builtin: true, source: 'jot.js' },
    { id: 'tweak', name: 'Tweak', blurb: 'Point at a file and edit it.', theme: 'tweak', bg: '#E4E5F3', builtin: true, source: 'edit.js' },
    { id: 'debug', name: 'Debug', blurb: say('See what’s slowing your Mac down.'), theme: 'debug', bg: '#F1E6E3', builtin: true, source: 'debug.js' },
    // Not `builtin`: these are downloaded from GitHub on the More page (toolbox.js). Their code is in tools/<id>/.
    // `keys` is what they open with to start, and shows in the demo you see before you have one. (Windows keeps
    // ⌃⌘M and ⌃⌘P for itself.)
    { id: 'plugin', name: 'Plugin', blurb: say('Give an app more of your Mac, or less.'), theme: 'plugin', bg: '#E9E4EA', source: 'tools/plugin/', keys: shortcut(isWin ? 'U' : 'P') },
    { id: 'mouse', name: 'Pointer', blurb: 'Change your pointer and mouse.', theme: 'mouse', bg: '#ECEBD6', source: 'tools/mouse/', keys: shortcut(isWin ? 'I' : 'M') },
    { id: 'grab', name: 'Grab', blurb: 'Your latest files, on your pointer.', theme: 'grab', bg: '#F0E6F0', source: 'tools/grab/', keys: shortcut('G') },
    { id: 'hide', name: 'Hide', blurb: 'Blur things for whoever’s watching.', theme: 'hide', bg: '#DFE2E0', source: 'tools/hide/', keys: shortcut('H') },
    { id: 'pulse', name: 'Pulse', blurb: 'Clicks and keys, on repeat.', theme: 'pulse', bg: '#F3E4D4', source: 'tools/pulse/', keys: { symbols: ['F6'], name: 'F6' } },
    // Windows would need an audio cable signed by Microsoft, so this one is only for a Mac.
    { id: 'cue', name: 'Cue', blurb: 'A soundboard for your calls.', theme: 'cue', bg: '#E8E2DB', source: 'tools/cue/', keys: shortcut('C'), macOnly: true },
  ].filter((t) => !(isWin && t.macOnly));
  // The last thing in the tool menu: where tools are added and taken out.
  const MORE = { id: 'more', name: 'More', blurb: 'Add or remove tools.', theme: 'more', bg: '#E7E5E0' };
  const find = (id) => TOOLS.find((t) => t.id === id) || null;

  // Away's moods: three soft colors that drift behind the blur, and the two the icon is painted in
  // (its main shape and its accent, each with a darker lip).
  const MOODS = [
    { id: 'dusk', name: 'Dusk', colors: ['#B9A5F4', '#FFB38A', '#F3A6CB'], icon: { main: C.peach, mainLip: C.peachLip, accent: C.accent, accentLip: C.accentLip } },
    { id: 'sea', name: 'Sea', colors: ['#7CC4E8', '#8EE0C6', '#A3A9F6'], icon: { main: '#8EE0C6', mainLip: '#52BC9B', accent: '#7CC4E8', accentLip: '#4C9DC8' } },
    { id: 'grove', name: 'Grove', colors: ['#A6D98C', '#F2DC86', '#7ACFB6'], icon: { main: '#F2DC86', mainLip: '#D2B44E', accent: '#A6D98C', accentLip: '#76B55A' } },
    { id: 'ember', name: 'Ember', colors: ['#FF9C78', '#FFD07A', '#F28CA6'], icon: { main: '#FF9C78', mainLip: '#DE6E4A', accent: '#FFD07A', accentLip: '#E0A63E' } },
    { id: 'mist', name: 'Mist', colors: ['#CFC6DE', '#E8DECF', '#B9C6D2'], icon: { main: '#CFC6DE', mainLip: '#A497BE', accent: '#B9C6D2', accentLip: '#879AAE' } },
  ];
  const mood = (id) => MOODS.find((m) => m.id === id) || MOODS[0];

  // Away's icons, all on the same 60×44 box so they swap in place.
  const AWAY_ICONS = [
    { id: 'cup', name: 'Coffee' },
    { id: 'lunch', name: 'Lunch' },
    { id: 'moon', name: 'Resting' },
    { id: 'chat', name: 'Meeting' },
  ];
  function awayIcon(id, p) {
    const steam = (stroke, x1, x2) => `<g class="steam" fill="none" stroke="${stroke}" stroke-width="3.4" stroke-linecap="round"><path d="M${x1} 12 q-3 -3 0 -6 t0 -6" class="s1"/><path d="M${x2} 12 q-3 -3 0 -6 t0 -6" class="s2"/></g>`;
    const steamPair = (x1, x2) => `<g transform="translate(0 3)">${steam(p.accentLip, x1, x2)}</g>${steam(p.accent, x1, x2)}`;
    if (id === 'lunch') {
      // A bowl on its foot, chopsticks resting in it, steam rising.
      const bowl = '<path d="M7 19 H45 Q45 35 30 36 H22 Q7 35 7 19 Z" stroke="none"/>';
      const foot = '<rect x="17" y="35" width="18" height="5" rx="2.5" stroke="none"/>';
      const sticks = '<g fill="none" stroke-width="3.2" stroke-linecap="round"><path d="M33 17 L54 3"/><path d="M37 18 L56 9"/></g>';
      return steamPair(16, 25) + lip(sticks, C.ink, C.inkLip, 1.5) + lip(foot, C.ink, C.inkLip, 2) + lip(bowl, p.main, p.mainLip, 3);
    }
    if (id === 'moon') {
      // A crescent moon with two stars twinkling beside it.
      const moon = '<path d="M26.06 9 A15 15 0 1 0 40.55 27.64 A12 12 0 0 1 26.06 9 Z" stroke="none"/>';
      const star = (x, y, r) => `<path d="M${x} ${y - r} Q${x + r * 0.18} ${y - r * 0.18} ${x + r} ${y} Q${x + r * 0.18} ${y + r * 0.18} ${x} ${y + r} Q${x - r * 0.18} ${y + r * 0.18} ${x - r} ${y} Q${x - r * 0.18} ${y - r * 0.18} ${x} ${y - r} Z" stroke="none"/>`;
      return `<g class="twinkle t1">${lip(star(47, 9, 6.5), p.accent, p.accentLip, 1.5)}</g>` +
        `<g class="twinkle t2">${lip(star(53, 24, 4.5), p.accent, p.accentLip, 1.2)}</g>` +
        lip(moon, p.main, p.mainLip, 3);
    }
    if (id === 'chat') {
      // Two speech bubbles: you're talking with someone.
      const back = '<rect x="30" y="4" width="25" height="19" rx="9.5" stroke="none"/><path d="M47 21 L52 28 L41 22 Z" stroke="none"/>';
      const front = '<rect x="4" y="11" width="36" height="24" rx="12" stroke="none"/><path d="M11 31 L8 41 L21 33 Z" stroke="none"/>';
      const dots = `<g class="dots" fill="${C.ink}"><circle cx="13.5" cy="23" r="2.6" class="d1"/><circle cx="22" cy="23" r="2.6" class="d2"/><circle cx="30.5" cy="23" r="2.6" class="d3"/></g>`;
      return lip(back, p.accent, p.accentLip, 2.5) + lip(front, p.main, p.mainLip, 3) + dots;
    }
    // A cup on its saucer, steam curling up. You've gone to get coffee.
    const cup = '<path d="M12 17 H40 V27 Q40 37 30 37 H22 Q12 37 12 27 Z" stroke="none"/><path d="M39 19.5 h3.5 a5.5 5.5 0 0 1 0 11 h-4 v-4 h4 a1.5 1.5 0 0 0 0 -3 h-3.5 z" stroke="none"/>';
    const saucer = '<rect x="7" y="36" width="38" height="5" rx="2.5" stroke="none"/>';
    return steamPair(21, 31) + lip(saucer, C.ink, C.inkLip, 2) + lip(cup, p.main, p.mainLip, 3);
  }

  // How long Away has been up: "12 min", "1 hr 5 min". Null under a minute.
  function awayFor(ms) {
    const mins = Math.floor(ms / 60000);
    if (mins < 1) return null;
    if (mins < 60) return `${mins} min`;
    const hrs = Math.floor(mins / 60);
    return `${hrs} hr${hrs > 1 ? 's' : ''}${mins % 60 ? ` ${mins % 60} min` : ''}`;
  }

  const DEFAULT_MESSAGE = 'I’m away from my computer right now.';

  const api = { TOOLS, MORE, find, MOODS, mood, AWAY_ICONS, awayFor, glyph, DEFAULT_MESSAGE, COLORS: C, SPIN_COLORS: SP, JOT_COLORS: JT, TWEAK_COLORS: TW, DEBUG_COLORS: DB, PLUGIN_COLORS: PL, GRAB_COLORS: GR, POINTER_COLORS: SQ, PULSE_COLORS: PU, CUE_COLORS: CU, HIDE_COLORS: HD };
  if (typeof window !== 'undefined') window.Tools = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
