// Mac or Windows: which computer this page is talking about. It starts on the one you're on (a phone sees the
// Mac's), and the Mac | Windows switch changes it for the whole page. Add ?os=windows or ?os=mac to a link to pick.
//
// The page is written in the Mac's words. say() turns a line into Windows' words, and start() keeps both versions
// of the page's own text so the switch can go back and forth. `.on-mac` and `.on-win` elements only show on theirs,
// and anything inside [data-os-keep] is left as it's written. The app does the same with platform.js.
window.OS = (() => {
  const root = document.documentElement;
  const asked = new URLSearchParams(location.search).get('os');
  let id = /^win/.test(asked || '') ? 'win' : asked === 'mac' ? 'mac' : /Windows/.test(navigator.userAgent) ? 'win' : 'mac';
  root.dataset.os = id;

  const WORDS = [
    [/⌃⌘P\b/g, 'Ctrl+Win+U'], // Windows keeps P and M with those keys for itself
    [/⌃⌘M\b/g, 'Ctrl+Win+I'],
    [/⌃⌘C\b/g, 'Ctrl+Win+X'], // and C
    [/⌃⌘(?=[A-Z]\b)/g, 'Ctrl+Win+'],
    [/⌃, ⌥, ⇧ or ⌘/g, 'Ctrl, Win, Alt or Shift'],
    [/hold ⌥ to copy/g, 'hold Ctrl to copy'],
    [/right ⌘/g, 'right Ctrl'], // Spin's key
    [/⌘-click/g, 'Ctrl+click'],
    [/⌘C\b/g, 'Ctrl+C'],
    [/⌃/g, 'Ctrl'], [/⌥/g, 'Alt'], [/⇧/g, 'Shift'], [/⌘/g, 'Win'],
    [/restart Finder or the Dock/g, 'restart File Explorer'],
    [/\bFinder\b/g, 'File Explorer'],
    [/\bEmpty Trash\b/g, 'Empty Recycle Bin'],
    [/\bTrash\b/g, 'Recycle Bin'],
    [/\b[Tt]he Mac’s (?=own|pointer|arrow)/g, 'Windows’ '],
    [/ \(with fn on most Mac keyboards\)/g, ''],
    [/\bMac\b/g, 'PC'],
  ];
  const say = (text) => (id === 'win' ? WORDS.reduce((t, [from, to]) => t.replace(from, to), text) : text);

  const lines = []; // the page's own text that differs: { node, mac, win }
  const after = [];
  function start(where = document.body) {
    const was = id; id = 'win';
    const walk = document.createTreeWalker(where, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const node = walk.currentNode, mac = node.nodeValue;
      if (!mac.trim() || node.parentElement.closest('script, style, [data-os-keep], .on-mac, .on-win')) continue;
      const win = say(mac);
      if (win !== mac) lines.push({ node, mac, win });
    }
    id = was;
    if (id === 'win') for (const l of lines) l.node.nodeValue = l.win;
  }

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  function set(next) {
    if (next === id) return;
    id = next; root.dataset.os = id;
    for (const l of lines) {
      l.node.nodeValue = l[id];
      const el = l.node.parentElement, r = el.getBoundingClientRect();
      if (!still.matches && r.bottom > 0 && r.top < innerHeight) el.animate([{ opacity: 0.15 }, { opacity: 1 }], { duration: 420, easing: 'ease-out' });
    }
    for (const fn of after) fn(id);
  }

  return { get id() { return id; }, get win() { return id === 'win'; }, say, start, set, on(fn) { after.push(fn); } };
})();
