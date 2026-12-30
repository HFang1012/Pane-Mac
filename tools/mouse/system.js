// The Mac's own mouse settings (or Windows'), read and changed through native/pane-pointer. They're the same
// settings System Settings has, so they work everywhere and stay after Pane quits.
//
// The first time Pointer changes one, it writes down how it was (mouse-before.json), so it can be put back: by the
// button on the page, or when Pointer is removed.
const { execFile } = require('child_process');

const KEYS = ['speed', 'linear', 'scroll', 'natural', 'dbl', 'track', 'size', 'jump'];
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;

class System {
  constructor({ bin, read, write }) {
    this.bin = bin;
    this.write = write;
    const saved = read() || {};
    this.before = saved.before && typeof saved.before === 'object' ? saved.before : {}; // key -> { v, set } as it was
    this.mine = saved.mine && typeof saved.mine === 'object' ? saved.mine : {}; // key -> what Pointer set, null for macOS's default
    this.now = null;
    this.waiting = null; // changes asked for while one is being made
    this.line = Promise.resolve();
  }
  run(args) {
    return new Promise((done) => {
      execFile(this.bin(), args, { timeout: 8000, windowsHide: true }, (err, out) => {
        try { const r = JSON.parse(String(out).trim().split('\n').pop()); done(r.error ? null : r); } catch { done(null); }
      });
    });
  }
  inLine(fn) { const p = this.line.then(fn, fn); this.line = p.catch(() => {}); return p; }
  keep() { this.write({ before: this.before, mine: this.mine }); }

  // For the page: every setting, and whether there's anything to put back.
  view() { return this.now && { values: this.now, touched: Object.keys(this.before).some((k) => this.now[k] && !this.same(k)) }; }
  same(k) { const b = this.before[k], n = this.now[k]; return near(b.v, n.v); }
  get() { return this.inLine(async () => { this.now = (await this.run(['get'])) || this.now; return this.view(); }); }

  // patch: { speed: 1.5, dbl: null }. Quick changes (a slider being dragged) join up while one is on its way.
  set(patch) {
    const clean = {};
    for (const k of KEYS) if (k in (patch || {}) && (patch[k] === null || Number.isFinite(patch[k]))) clean[k] = patch[k];
    if (!Object.keys(clean).length) return Promise.resolve(this.view());
    if (this.waiting) { Object.assign(this.waiting, clean); return this.line.then(() => this.view()); }
    this.waiting = clean;
    return this.inLine(async () => {
      if (!this.now) this.now = await this.run(['get']);
      const want = this.waiting;
      this.waiting = null;
      if (!this.now) return null;
      for (const k of Object.keys(want)) {
        if (!(k in this.before) && this.now[k]) this.before[k] = { v: this.now[k].v, set: this.now[k].set };
        this.mine[k] = want[k];
      }
      this.keep(); // before the change, so it can be put back whatever happens next
      this.now = (await this.run(['set', JSON.stringify(want)])) || this.now;
      return this.view();
    });
  }
  resetAll() { return this.set(Object.fromEntries(KEYS.map((k) => [k, null]))); }
  // Back to how it all was before Pointer. A setting you've since changed yourself, in System Settings, is left as
  // you have it when `onlyMine`.
  restore({ onlyMine = false } = {}) {
    return this.inLine(async () => {
      const keys = Object.keys(this.before);
      if (!keys.length) return this.view();
      this.now = (await this.run(['get'])) || this.now;
      const back = {};
      for (const k of keys) {
        const n = this.now?.[k];
        if (onlyMine && n && k in this.mine && !near(n.v, this.mine[k] ?? n.usual)) continue;
        back[k] = this.before[k].set ? this.before[k].v : null;
      }
      const r = Object.keys(back).length ? await this.run(['set', JSON.stringify(back)]) : this.now;
      if (!r) return null;
      this.now = r;
      this.before = {};
      this.mine = {};
      this.keep();
      return this.view();
    });
  }
  // macOS forgets the pointer's size when you log out (System Settings doesn't let other apps keep it). Windows
  // keeps it.
  async wake() {
    const v = await this.get();
    if (process.platform === 'win32') return v;
    const size = this.mine.size;
    if (v && size > 1 && !near(this.now.size.v, size)) await this.set({ size });
    return this.view();
  }
}

module.exports = { System, KEYS };
