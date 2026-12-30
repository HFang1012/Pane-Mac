// Which computer Pane is on, and what things are called there. Shared by the main process and every page,
// so key names, symbols and words ("Finder" or "File Explorer") come from one place.
//
// Pane is written in the Mac's words. On Windows, say() turns a line into Windows' words and localize() does
// the same for a page's own text as it loads. Neither is ever given a file's name or anything you typed.
//
// PANE_AS=win32 shows the Windows wording and keys on a Mac, for working on them there.
(function () {
  const isNode = typeof process !== 'undefined' && !!process.versions?.node && typeof window === 'undefined';
  const id = isNode ? process.env.PANE_AS || process.platform : /Windows/.test(navigator.userAgent) ? 'win32' : 'darwin';
  const isWin = id === 'win32';

  // ---------- keys ----------
  // [what a keycap shows, the key's name]
  const MODIFIERS = isWin
    ? { Alt: ['Alt', 'Alt'], Ctrl: ['Ctrl', 'Ctrl'], Meta: ['Win', 'Windows key'], Shift: ['Shift', 'Shift'] }
    : { Alt: ['⌥', 'Option'], Ctrl: ['⌃', 'Control'], Meta: ['⌘', 'Command'], Shift: ['⇧', 'Shift'] };
  const SYMBOLS = isWin
    ? { CapsLock: 'Caps', Space: 'Space', Tab: 'Tab', Backquote: '`', Backspace: 'Back', Enter: 'Enter' }
    : { CapsLock: '⇪', Space: '␣', Tab: '⇥', Backquote: '`', Backspace: '⌫', Enter: '↩' };
  // The modifiers a shortcut can have, in the order each system writes them. `acc` is Electron's name for it.
  const MOD_ORDER = isWin
    ? [
      { prop: 'ctrlKey', acc: 'Control', sym: 'Ctrl', name: 'Ctrl' },
      { prop: 'metaKey', acc: 'Super', sym: 'Win', name: 'Windows' },
      { prop: 'altKey', acc: 'Alt', sym: 'Alt', name: 'Alt' },
      { prop: 'shiftKey', acc: 'Shift', sym: 'Shift', name: 'Shift' },
    ]
    : [
      { prop: 'ctrlKey', acc: 'Control', sym: '⌃', name: 'Control' },
      { prop: 'altKey', acc: 'Alt', sym: '⌥', name: 'Option' },
      { prop: 'shiftKey', acc: 'Shift', sym: '⇧', name: 'Shift' },
      { prop: 'metaKey', acc: 'Command', sym: '⌘', name: 'Command' },
    ];
  // Pane's own shortcuts are two modifiers and a letter: ⌃⌘A on a Mac, Ctrl+Win+A on Windows. Not Ctrl+Alt:
  // on many keyboards that's AltGr, which types letters (€, ą).
  const shortcut = (letter) => (isWin
    ? { accelerator: `Control+Super+${letter}`, symbols: ['Ctrl', 'Win', letter], name: `Ctrl Windows ${letter}` }
    : { accelerator: `Control+Command+${letter}`, symbols: ['⌃', '⌘', letter], name: `Control Command ${letter}` });
  // Letters the system keeps for itself with those two modifiers.
  //   Mac: D looks up a word, F is full screen, Q locks the Mac.
  //   Windows (test/win-helpers.js asks it): C color filters, D new desktop, E and P its own, F find computers,
  //   K cast, L captions, M magnifier, N narrator, O on-screen keyboard, Q quick assist, S speech, T toolbars,
  //   V sound output.
  const TAKEN = isWin ? ['C', 'D', 'E', 'F', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'S', 'T', 'V'] : ['D', 'F', 'Q'];
  // Keys written out in a line of text: ⌃⌘A, or Ctrl+Win+A.
  const keys = (symbols) => symbols.join(isWin ? '+' : '');
  // The key held for commands inside a window: ⌘ on a Mac, Ctrl on Windows. `e` is a DOM key or mouse event.
  const cmd = (e) => (isWin ? e.ctrlKey : e.metaKey);

  // ---------- words ----------
  const KEYCAPS = { '⌃': 'Ctrl', '⌥': 'Alt', '⇧': 'Shift', '⌘': 'Ctrl', '⌫': 'Backspace', '↩': 'Enter', '⇪': 'Caps Lock', '⇥': 'Tab' };
  const WORDS = [
    // "⌃⌘E" is one of Pane's own shortcuts; "⌘S" and "⇧⌘Z" are a window's.
    [/⌘↩/g, 'Ctrl+Enter'],
    [/⌃, ⌥, ⇧ or ⌘/g, 'Ctrl, Alt, Shift or Win'],
    [/⌘, ⌃ or ⌥/g, 'Ctrl, Win or Alt'],
    [/⌃⌘(?=[A-Z])/g, 'Ctrl+Win+'],
    [/⇧⌘(?=[A-Z\d])/g, 'Ctrl+Shift+'],
    [/[⌃⌥⇧⌘](?=[A-Z\d↩⌫↑↓←→+−])/g, (c) => `${KEYCAPS[c]}+`],
    [/([⌃⌥⇧⌘])-(click|drag)/g, (_, c, what) => `${KEYCAPS[c]}+${what}`],
    [/[⌃⌥⇧⌘⌫↩⇪⇥]/g, (c) => KEYCAPS[c]],
    [/System Settings › Privacy (&|&amp;) Security › \w+( \w+)*/g, 'Windows Settings › Privacy & security'],
    [/System Settings/g, 'Settings'],
    [/\bActivity Monitor\b/g, 'Task Manager'],
    [/\bLogin Items\b/g, 'Startup apps'],
    [/\bOpen Pane at login\b/g, 'Open Pane at sign-in'],
    [/\bLow Power Mode\b/g, 'Battery saver'],
    [/\bSpotlight\b/g, 'Windows Search'],
    [/\bin the Dock\b/g, 'on the taskbar'],
    [/\bthe Dock\b/g, 'the taskbar'],
    [/\bDock\b/g, 'taskbar'],
    [/\bthe menu bar\b/g, 'the taskbar’s corner'],
    [/\bmenu bar\b/g, 'tray'],
    [/\bMenu bar\b/g, 'Tray'],
    [/\bEmpty Trash\b/g, 'Empty Recycle Bin'],
    [/\bTrash\b/g, 'Recycle Bin'],
    [/\bmacOS’s\b/g, 'Windows’'],
    [/\bmacOS\b/g, 'Windows'],
    [/\bthe Finder\b|\bFinder\b/g, 'File Explorer'],
    [/\b[Tt]he Mac’s (?=own|pointer|mouse)/g, 'Windows’ '],
    [/\bMac’s (?=[Oo]wn)/g, 'Windows’ '],
    [/\bThe Mac\b/g, 'The PC'],
    [/\bMacs\b/g, 'PCs'],
    [/\bMac\b/g, 'PC'],
  ];
  const say = isWin ? (s) => (typeof s === 'string' ? WORDS.reduce((t, [from, to]) => t.replace(from, to), s) : s) : (s) => s;

  // A page's own text, as it was written in its HTML. A page has this script first of its scripts, at the end of
  // its body, so it runs by itself before anything else is put there.
  // `.mac` elements are only for a Mac and `.win` ones only for Windows (base.css hides them by html[data-os]).
  const SAID = ['title', 'aria-label', 'placeholder'];
  function localize(root = document.documentElement) {
    if (root === document.documentElement) root.dataset.os = isWin ? 'win' : 'mac';
    if (!isWin) return;
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const n = walk.currentNode;
      if (/^(SCRIPT|STYLE)$/.test(n.parentNode?.nodeName) || !n.nodeValue.trim()) continue;
      const s = say(n.nodeValue);
      if (s !== n.nodeValue) n.nodeValue = s;
    }
    for (const a of SAID) for (const el of root.querySelectorAll(`[${a}]`)) el.setAttribute(a, say(el.getAttribute(a)));
  }

  const api = { id, isWin, isMac: !isWin, MODIFIERS, SYMBOLS, MOD_ORDER, TAKEN, shortcut, keys, cmd, say, localize };
  if (typeof window !== 'undefined') { window.Platform = api; localize(); }
  if (typeof module !== 'undefined') module.exports = api;
})();
