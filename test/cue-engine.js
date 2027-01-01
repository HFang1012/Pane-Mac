// Stands in for native/pane-cue in test/app.js: it answers as the real one does (native/cue/Cue.swift, native/win/PaneCue.cs), with a made-up
// call, apps and meters, and opens no device. So Cue's windows can be tried on any computer without a sound.
let config = {}, voices = [], next = 1, watch = false, testing = false, access = process.env.PANE_CUE_NEW ? { mic: process.env.PANE_CUE_MIC || ((process.env.PANE_AS || process.platform) === 'win32' ? 'granted' : 'undecided'), apps: (process.env.PANE_AS || process.platform) === 'win32' ? 'granted' : 'undecided' } : { mic: 'granted', apps: 'granted' };
const WIN = (process.env.PANE_AS || process.platform) === 'win32', CABLE = WIN ? { name: 'CABLE Output', ours: false, quiet: process.env.PANE_CUE_QUIET === '1' } : { name: 'BlackHole 2ch', ours: false };
const LONG = { default: 3.2 }, long = (id) => LONG[id] ?? 2 + (parseInt(id, 36) % 90 || 1.4) / 3;
const send = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const outputs = [{ uid: 'phones', name: 'Headphones' }, { uid: 'speakers', name: 'MacBook Pro Speakers' }];
const microphones = [{ uid: 'built-in', name: 'MacBook Pro Microphone' }, { uid: 'usb', name: 'A desk microphone with a long name' }];
const APPS = [['com.hnc.Discord', 'Discord', true], ['com.spotify.client', 'Spotify', true], ['com.apple.Music', 'Music', false], ['com.apple.Safari', 'Safari', false], ['org.example.game', 'A game with a long name', true]];
function state() {
  const mode = process.env.PANE_CUE_NEW ? 'none' : 'connected'; // PANE_CUE_NEW: as on a Mac that has never had it
  send({
    ev: 'state', outputs, microphones, output: outputs.find((d) => d.uid === config.output) || outputs[0], microphone: microphones.find((d) => d.uid === config.microphone) || microphones[0],
    ...(mode === 'none' ? {} : { cable: CABLE }), hasOurs: false, call: { state: mode, ...(mode === 'connected' || mode === 'wrong' ? { app: 'Discord' } : {}) },
    apps: APPS.map(([id, name, playing]) => {
      const on = config.appsOn?.includes(id) || (config.allApps && !config.appsOff?.includes(id) && playing);
      return { id, name, path: '/System/Applications/Music.app', open: true, playing, hears: false, state: id === 'com.hnc.Discord' && config.allApps && !config.appsOn?.includes(id) ? 'held' : on ? (playing ? 'live' : 'waiting') : 'off' };
    }),
    micAccess: access.mic, appAccess: access.apps, micLive: !!config.micOn && mode === 'connected', oldBoard: false,
  });
}
const playing = () => send({ ev: 'playing', list: voices.map((v) => ({ v: v.v, id: v.id, at: v.at, length: v.length, paused: v.paused })) });
const does = {
  config(c) {
    const had = new Set(config.sounds?.map((s) => s.id));
    config = c.config;
    const lengths = Object.fromEntries((config.sounds || []).filter((s) => !had.has(s.id)).map((s) => [s.id, long(s.id)]));
    if (Object.keys(lengths).length) send({ ev: 'lengths', lengths });
    for (const s of config.sounds || []) if (s.measure) send({ ev: 'loudness', id: s.id, lufs: -10, peak: 0.9 });
    state();
  },
  play(c) { voices.push({ v: next++, id: c.id, at: 0, length: long(c.id), paused: false }); playing(); },
  stop(c) { voices = voices.filter((v) => v.v !== c.v); playing(); },
  stopAll(c) { voices = voices.filter((v) => c.id && v.id !== c.id); playing(); },
  pause(c) { for (const v of voices) if (v.v === c.v) v.paused = c.on; playing(); },
  seek(c) { for (const v of voices) if (v.v === c.v) v.at = c.at; playing(); },
  watch(c) { watch = c.on; },
  test(c) { testing = c.on; },
  refresh: state,
  askApps() { access.apps = 'granted'; state(); },
};
setInterval(() => {
  const before = voices.length;
  for (const v of voices) if (!v.paused) v.at += 0.05;
  voices = voices.filter((v) => v.at < v.length);
  if (voices.length !== before) playing();
  if (!watch && !testing) return;
  const n = (k) => 0.35 + 0.3 * Math.sin(Date.now() / 150 + k), loud = voices.length ? n(0) : 0;
  send({ ev: 'tick', at: Object.fromEntries(voices.map((v) => [v.v, v.at])), levels: { headphones: loud, call: loud, mic: config.micOn || testing ? n(2) : 0, apps: Object.fromEntries((config.appsOn || []).map((id, i) => [id, n(i + 4)])) } });
}, 50);
let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) { const c = JSON.parse(buf.slice(0, i)); (does[c.op] || (() => { throw new Error(`no such op: ${c.op}`); }))(c); }
});
process.stdout.on('error', () => process.exit(0)); // Pane is gone
process.stdin.on('end', () => process.exit(0));
