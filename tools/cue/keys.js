// A sound's own keys. They're kept as the keys on the keyboard, 'ctrl+alt+KeyB', and this says what that is for each
// system: what to show, what to register, and where it works. Only ones that leave your typing alone are taken from every
// app: with ⌃, ⌥ or ⌘, or an F key or one on the number pad. A letter by itself plays while the board is open.
module.exports = (Platform) => {
  const PROP = { ctrl: 'ctrlKey', alt: 'altKey', shift: 'shiftKey', meta: 'metaKey' };
  const MODS = Object.keys(PROP);
  const PAD = { Add: ['numadd', '+'], Subtract: ['numsub', '−'], Multiply: ['nummult', '×'], Divide: ['numdiv', '÷'], Decimal: ['numdec', '.'] };
  const SIGNS = { Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`' };
  // These work the board by themselves, so they need another key with them.
  const MOVES = {
    Space: ['Space', Platform.isWin ? 'Space' : '␣'], ArrowUp: ['Up', '↑'], ArrowDown: ['Down', '↓'], ArrowLeft: ['Left', '←'], ArrowRight: ['Right', '→'],
    ...(Platform.isWin ? { Home: ['Home', 'Home'], End: ['End', 'End'], PageUp: ['PageUp', 'PgUp'], PageDown: ['PageDown', 'PgDn'], Insert: ['Insert', 'Ins'] }
      : { Home: ['Home', '↖'], End: ['End', '↘'], PageUp: ['PageUp', '⇞'], PageDown: ['PageDown', '⇟'] }),
  };
  // [Electron's name for it, what its keycap says]
  function main(code) {
    let m = /^Key([A-Z])$/.exec(code) || /^Digit(\d)$/.exec(code);
    if (m) return [m[1], m[1]];
    if (/^F([1-9]|1\d|2[0-4])$/.test(code)) return [code, code];
    m = /^Numpad(\d)$/.exec(code);
    if (m) return [`num${m[1]}`, `Num ${m[1]}`];
    const pad = code.startsWith('Numpad') && Object.hasOwn(PAD, code.slice(6)) && PAD[code.slice(6)];
    if (pad) return [pad[0], `Num ${pad[1]}`];
    if (Object.hasOwn(SIGNS, code)) return [SIGNS[code], SIGNS[code]];
    return Object.hasOwn(MOVES, code) ? MOVES[code] : null;
  }
  // What kept keys are, or null if they aren't any.
  function read(kept) {
    if (typeof kept !== 'string' || kept.length > 60) return null;
    const mods = kept.split('+'), code = mods.pop(), key = main(code);
    if (!key || mods.some((m, i) => !MODS.includes(m) || mods.indexOf(m) !== i)) return null;
    const held = Platform.MOD_ORDER.filter((m) => mods.some((x) => PROP[x] === m.prop));
    const symbols = [...held.map((m) => m.sym), key[1]];
    return {
      kept, code, mods, symbols, text: Platform.keys(symbols), accelerator: [...held.map((m) => m.acc), key[0]].join('+'),
      anywhere: /^(F\d|Numpad)/.test(code) || mods.some((m) => m !== 'shift'),
    };
  }
  // Keys just pressed: { keys }, or { error } that says why not.
  const NUMBERS = Platform.isWin ? 'alt+shift' : 'ctrl+alt'; // with 1 to 9, the first nine from any app
  function pressed({ code, ...e }) {
    const mods = MODS.filter((m) => e[PROP[m]]), with_ = mods.join('+'), k = read([...mods, code].join('+'));
    if (!k) return { error: 'That key can’t be used. Try another.' };
    if (/^Digit[1-9]$/.test(code) && (!with_ || with_ === NUMBERS)) return { error: 'Numbers play your first nine sounds. Drag this one into place, or pick other keys.' };
    if (!with_ && Object.hasOwn(MOVES, code)) return { error: `${k.text} needs another key with it.` };
    // ⌘C, or Ctrl+C: taking it from every app would break them.
    if ((with_ === 'meta' || with_ === 'ctrl') && !/^(F\d|Numpad)/.test(code)) return { error: `Your apps use ${k.text}. Add ${Platform.isWin ? 'Alt or Shift' : '⌥ or ⇧'} to it.` };
    return { keys: k };
  }
  return { read, pressed };
};
