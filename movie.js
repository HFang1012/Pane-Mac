// Tweak's video compression, on the side that runs Pane's helper: hitting a size you typed, measuring what a
// setting really comes to, and one frame before and after. All of it is made of the helper's `media` and `frame`
// commands, so a Mac and a PC do the same. What to ask the helper for is worked out in edit.js (mediaPlan).
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const temp = (ext) => path.join(os.tmpdir(), `pane-movie-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}.${ext}`);
const gone = (f) => fsp.rm(f, { force: true }).catch(() => {});

// One run of the helper. `line` hears each message; `signal` stops it.
function ask(helper, args, { line, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('Stopped.')); return; }
    const child = spawn(helper, args, { windowsHide: true, signal });
    let last = null, buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const text = buf.slice(0, i); buf = buf.slice(i + 1);
        try { const m = JSON.parse(text); if (typeof m.progress === 'number') line?.(m.progress); else last = m; } catch {}
      }
    });
    child.on('error', reject);
    child.on('close', () => { if (last && !last.error) resolve(last); else reject(new Error(last?.error || 'Saving didn’t work.')); });
  });
}

// What an MP4's own index says about its picture: how many bytes its key frames take, and all the others.
// (A short sample has a key frame every second or two, a real file one every ten, so they're counted apart.)
async function weigh(file) {
  const fd = await fsp.open(file, 'r');
  try {
    const end = (await fd.stat()).size;
    let moov = null;
    for (let at = 0; at + 8 <= end;) {
      const h = Buffer.alloc(16);
      await fd.read(h, 0, 16, at);
      let size = h.readUInt32BE(0);
      if (size === 1) size = Number(h.readBigUInt64BE(8)); else if (size === 0) size = end - at;
      if (size < 8) break;
      if (h.toString('latin1', 4, 8) === 'moov') { moov = Buffer.alloc(size); await fd.read(moov, 0, size, at); break; }
      at += size;
    }
    if (!moov) return null;
    const boxes = (b) => {
      const out = [];
      for (let at = 0; at + 8 <= b.length;) { const n = b.readUInt32BE(at); if (n < 8) break; out.push([b.toString('latin1', at + 4, at + 8), b.subarray(at + 8, at + n)]); at += n; }
      return out;
    };
    const one = (b, ...names) => names.reduce((x, n) => x && boxes(x).find(([k]) => k === n)?.[1], b);
    const track = boxes(moov.subarray(8)).filter(([k]) => k === 'trak').map(([, t]) => t).find((t) => one(t, 'mdia', 'hdlr')?.toString('latin1', 8, 12) === 'vide');
    const table = track && one(track, 'mdia', 'minf', 'stbl');
    const sizes = table && one(table, 'stsz'), sync = table && one(table, 'stss');
    if (!sizes) return null;
    const same = sizes.readUInt32BE(4), frames = sizes.readUInt32BE(8);
    const keys = new Set(sync ? Array.from({ length: sync.readUInt32BE(4) }, (_, i) => sync.readUInt32BE(8 + i * 4)) : [1]);
    let key = 0, rest = 0;
    for (let i = 0; i < frames; i++) { const n = same || sizes.readUInt32BE(12 + i * 4); if (keys.has(i + 1)) key += n; else rest += n; }
    return { frames, keys: keys.size, key, rest };
  } finally { await fd.close(); }
}
const FRONT = 3000; // bytes any MP4 starts with, however short
const KEY_EVERY = 10; // seconds; the helpers ask for the same
// Bits a second of picture in the whole file, going by a sample of it.
function rateOf({ frames, keys, key, rest }, fps, seconds) {
  const others = Math.max(1, frames - keys), inAll = Math.max(1, seconds * fps), keysInAll = Math.max(1, Math.ceil(seconds / KEY_EVERY));
  return ((key / Math.max(1, keys)) * keysInAll + (rest / others) * Math.max(0, inAll - keysInAll)) * 8 / Math.max(0.1, seconds);
}

// The whole file. With `targetBytes` it's made again, up to three times, until it fits and doesn't fall far short.
async function save(helper, job, progress) {
  const { targetBytes: target, ...ops } = job;
  if (!target || !ops.videoBits) return ask(helper, ['media', JSON.stringify(ops)], { line: progress });
  const seconds = Math.max(0.1, ops.end - ops.start), most = ops.maxBits || Infinity;
  const tries = [];
  let bits = ops.videoBits, best = null;
  try {
    for (let n = 0; n < 4; n++) {
      const out = temp(ops.format);
      tries.push(out);
      await ask(helper, ['media', JSON.stringify({ ...ops, videoBits: Math.round(bits), output: out })], { line: (v) => progress?.(1 - 0.5 ** n * (1 - v / 2)) });
      const size = (await fsp.stat(out)).size, w = await weigh(out);
      const picture = w ? w.key + w.rest : size * 0.9, room = target - (size - picture); // what isn't picture stays
      if (size <= target && (!best || size > best.size)) best = { out, size };
      if ((size <= target && (size >= target * 0.93 || bits >= most)) || n === 3) break;
      if (room <= 0) break;
      const next = Math.min(most, bits * Math.min(4, Math.max(0.1, (room * 0.975) / Math.max(1, picture))));
      if (Math.abs(next / bits - 1) < 0.01) break;
      if (next < (20000 * 8) / seconds) break;
      bits = next;
    }
    if (!best) throw new Error('It can’t be made that small. Try a bigger size, a shorter clip or no sound.');
    await fsp.copyFile(best.out, ops.output);
    return { ok: true };
  } finally { tries.forEach(gone); }
}

// How many bits a second each of `steps` (the helper's own settings, at different qualities) really takes, from
// a few short pieces of the clip. Each is told as soon as it's known.
async function measure(helper, base, steps, { fps, signal, tell, quick }) {
  const from = base.start, seconds = base.end - base.start, len = quick ? 1.5 : 2.5; // quick: for a slow encoder
  const whole = seconds <= len * 2.5;
  const places = whole ? [[from, base.end]] : (quick ? [0.5] : [0.15, 0.5, 0.85]).map((p) => { const s = from + (seconds - len) * p; return [s, s + len]; });
  for (const step of steps) {
    let sum = 0, other = 0, n = 0;
    for (const [start, end] of places) {
      const out = temp('mp4');
      try {
        await ask(helper, ['media', JSON.stringify({ ...base, ...step.ops, start, end, format: 'mp4', output: out })], { signal });
        const w = await weigh(out);
        if (w?.frames) { sum += rateOf(w, fps, seconds); other += Math.max(0, (await fsp.stat(out)).size - w.key - w.rest - FRONT) * 8 / (end - start); n++; }
      } finally { gone(out); }
      if (signal?.aborted) return;
    }
    if (n) tell({ at: step.at, bits: sum / n, other: other / n }); // other: sound, and the file's own bookkeeping
  }
}

// The frame at `at`, as it is and as it comes out. Two seconds or so before it are compressed too: a frame is
// mostly made from the ones before it, so on its own it would look better or worse than it will.
const RUN_UP = 1.5;
async function sample(helper, ops, at, { fps, before, signal, short }) {
  const lead = Math.min(Math.floor((short ? RUN_UP / 3 : RUN_UP) * fps), Math.floor(at * fps)) / fps;
  const movie = temp('mp4'), was = temp('png'), now = temp('png');
  try {
    const first = before ? ask(helper, ['frame', ops.input, String(at), was], { signal }).then(() => fsp.readFile(was)) : null;
    first?.catch(() => {});
    await ask(helper, ['media', JSON.stringify({ ...ops, start: Math.max(0, at - lead), end: at + 4 / fps, mute: true, format: 'mp4', output: movie })], { signal });
    await ask(helper, ['frame', movie, String(lead + 0.25 / fps), now], { signal });
    return { after: await fsp.readFile(now), before: await first };
  } finally { [movie, was, now].forEach(gone); }
}

// A piece of the clip as it comes out, for playing beside the video. Pane keeps it in memory, so no file stays.
async function piece(helper, ops, { signal, line }) {
  const out = temp('mp4');
  try {
    await ask(helper, ['media', JSON.stringify({ ...ops, mute: true, format: 'mp4', output: out })], { signal, line });
    return await fsp.readFile(out);
  } finally { gone(out); }
}

module.exports = { ask, weigh, rateOf, save, measure, sample, piece };
