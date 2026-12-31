// Asks each Windows helper real questions, on a real Windows (GitHub's; see .github/workflows/windows.yml).
//   node test/win-helpers.js [desk] [files] [rest]
const { execFileSync, spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const bin = (n) => path.join(root, 'native', `${n}.exe`);
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });
process.env.PANE_DEBUG = '1';
let bad = 0;
const only = process.argv.slice(2);
const wants = (group) => !only.length || only.includes(group);
async function check(name, fn) {
  const t = Date.now();
  try { const r = await Promise.race([fn(), new Promise((_, no) => setTimeout(() => no(new Error('took over 60 s')), 60000))]); console.log(`ok    ${name} (${Date.now() - t} ms)${r ? `  ${String(r).slice(0, 700)}` : ''}`); }
  catch (e) { bad++; console.log(`FAIL  ${name}: ${e.message}`); }
}
const must = (ok, why) => { if (!ok) throw new Error(why); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// GitHub's machines are shared and stall now and then. Timings are taken three times and the middle one counts:
// one stall passes, and something that's really slow still fails.
const thrice = async (fn) => { const all = []; for (let i = 0; i < 3; i++) all.push(await fn()); return all; };
const middle = (l) => [...l].sort((a, b) => a - b)[1];
function run(n, ...args) {
  const r = spawnSync(bin(n), args, { encoding: 'utf8', timeout: 55000, maxBuffer: 64e6 });
  const lines = (r.stdout || '').trim().split('\n').filter(Boolean);
  const last = lines[lines.length - 1];
  if (!last) throw new Error(`no answer (exit ${r.status}) ${r.stderr}`);
  try { const j = JSON.parse(last); if (j.error) throw new Error(j.error); return j; } catch (e) { if (e instanceof SyntaxError) return lines; throw e; }
}
// A helper that stays open: say(line), and next(test) waits for a line that passes.
function open(n, ...args) {
  const p = spawn(bin(n), args, { stdio: ['pipe', 'pipe', 'inherit'] });
  const seen = []; let waiting = [], rest = '';
  p.stdout.on('data', (d) => { rest += d; const l = rest.split('\n'); rest = l.pop(); for (const x of l) { let j = x; try { j = JSON.parse(x); } catch {} seen.push(j); waiting = waiting.filter((w) => !w(j)); } });
  return {
    p, seen, say: (o) => p.stdin.write(`${typeof o === 'string' ? o : JSON.stringify(o)}\n`), close: () => new Promise((r) => { p.on('exit', r); p.stdin.end(); }),
    next: (ok, ms = 8000) => new Promise((yes, no) => { const t = setTimeout(() => no(new Error(`nothing in ${ms} ms; heard ${JSON.stringify(seen.slice(-5)).slice(0, 500)}`)), ms); waiting.push((j) => { if (!ok(j)) return false; clearTimeout(t); yes(j); return true; }); }),
  };
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pane-test-'));
const at = (n) => path.join(dir, n);
const ps = (s) => execFileSync('powershell', ['-NoProfile', '-Command', s], { encoding: 'utf8' });
const near = (a, b, by) => Math.abs(a - b) <= by;

// ---------- pane-desk ----------
async function deskChecks() {
  const desk = open('pane-desk'); let id = 0;
  const ask = async (op, more = {}) => { const n = ++id, got = desk.next((j) => j.id === n, 25000); desk.say({ id: n, op, ...more }); const r = await got; if (r.error) throw new Error(r.error); return r; };
  const notepad = spawn('notepad.exe', { detached: true, stdio: 'ignore' });
  await wait(2500);
  await check('desk front', async () => JSON.stringify(await ask('front')));
  await check('desk apps', async () => { const r = await ask('apps'); must(r.apps.some((a) => /notepad/i.test(a.exe)), `no Notepad in ${JSON.stringify(r.apps)}`); return JSON.stringify(r.apps); });
  await check('desk activate', async () => { const r = await ask('apps'), n = r.apps.find((a) => /notepad/i.test(a.exe)); const a = await ask('activate', { hwnd: n.hwnd }); const f = await ask('front'); must(f.pid === n.pid, `front is ${JSON.stringify(f)}`); return JSON.stringify([a, f.name]); });
  await check('desk mask', async () => { await ask('mask'); });
  await check('desk stats', async () => {
    await ask('stats'); await wait(1000); const t = Date.now(), r = await ask('stats'), took = Date.now() - t;
    const me = r.procs.find((p) => p[0] === process.pid);
    must(me && /node\.exe$/i.test(me[7]) && me[2] === 1 && me[4] > 1e6 && near(me[8] - 11644473600, Date.now() / 1000 - process.uptime(), 20) && me[9] === null, `this process reads ${JSON.stringify(me)}`);
    must(r.procs.some((p) => p[0] === 4 && p[7] === 'System'), 'no System'); must(r.mem.total > 1e9, 'no memory');
    return `${r.procs.length} processes in ${took} ms ${JSON.stringify({ ...r, procs: undefined, gpuPer: undefined })} me ${JSON.stringify(me)}`;
  });
  await check('desk slow', async () => JSON.stringify(await ask('slow')));
  await check('desk media', async () => JSON.stringify([await ask('media', { app: 'spotify' }), await ask('media', { app: 'other' }), await ask('mediaDo', { app: 'spotify', cmd: 'toggle' })]));
  const usual = os.getPriority(); // GitHub's machine runs all this below normal
  await check('desk power', async () => { const r = await ask('power', { pids: [process.pid], how: 'low' }); must(os.getPriority() === 19, `priority ${os.getPriority()}`); await ask('power', { pids: [process.pid], how: 'normal' }); must(os.getPriority() === usual, `priority ${os.getPriority()}, not ${usual}`); return JSON.stringify(r); });
  await check('desk frames', async () => { const r = await ask('frames', { pid: process.pid }); must(r.frames.some((f) => /notepad/i.test(f.title) && f.w > 100 && f.h > 80), JSON.stringify(r)); return JSON.stringify(r.frames); });
  await check('desk line', async () => { const r = await ask('line', { pid: process.pid }); must(/win-helpers\.js/.test(r.line), JSON.stringify(r)); return r.line; });
  // A program that never rests, held to a fifth of one core, then let go.
  await check('desk cap', async () => {
    const busy = spawn(process.execPath, ['-e', 'for (;;);'], { stdio: 'ignore' }), cores = os.cpus().length;
    const used = async (ms) => { const sec = async () => (await ask('stats', { brief: true })).procs.find((p) => p[0] === busy.pid)[3]; const a = await sec(), t = Date.now(); await wait(ms); return Math.round(((await sec()) - a) / (Date.now() - t) * 100000); };
    try {
      await wait(400);
      const free = await used(1500), r = await ask('cap', { caps: { [busy.pid]: 20 / cores } });
      await wait(500);
      const capped = await used(2500);
      await ask('cap', { caps: { [busy.pid]: 0 } });
      await wait(500);
      const after = await used(1500), say = `${free}% of a core, then ${capped}%, then ${after}%`;
      must(r.ok === 1 && free > 60 && near(capped, 20, 9) && after > 60, `${say}; ${JSON.stringify(r)}`);
      return say;
    } finally { busy.kill(); }
  });
  // What a held program starts isn't held with it, and a helper that dies without tidying up leaves nothing held.
  await check('desk cap, children and crashes', async () => {
    const cores = os.cpus().length;
    const mum = spawn(process.execPath, ['-e', `setTimeout(() => { const c = require('child_process').spawn(process.execPath, ['-e', 'for (;;);'], { stdio: 'ignore', detached: true }); console.log(c.pid); for (;;); }, 1200)`], { stdio: ['ignore', 'pipe', 'inherit'] });
    const kid = new Promise((r) => mum.stdout.once('data', (d) => r(Number(d))));
    const used = async (pid, ms) => { const sec = async () => (await ask('stats', { brief: true })).procs.find((p) => p[0] === pid)[3]; const a = await sec(), t = Date.now(); await wait(ms); return Math.round(((await sec()) - a) / (Date.now() - t) * 100000); };
    await wait(300);
    const other = open('pane-desk'), done = other.next((j) => j.id === 1);
    other.say({ id: 1, op: 'cap', caps: { [mum.pid]: 20 / cores } });
    await done;
    const pid = await kid;
    try {
      await wait(400);
      const [m, k] = await Promise.all([used(mum.pid, 2000), used(pid, 2000)]);
      const jobs = ps(`Add-Type -Name J -Namespace P -MemberDefinition '[DllImport("kernel32.dll", CharSet=CharSet.Unicode)] public static extern System.IntPtr OpenJobObjectW(uint a, bool i, string n); [DllImport("kernel32.dll")] public static extern bool IsProcessInJob(System.IntPtr p, System.IntPtr j, out bool r); [DllImport("kernel32.dll")] public static extern bool QueryInformationJobObject(System.IntPtr j, int c, byte[] b, int n, out int g);'; $m = Get-Process -Id ${mum.pid}; $k = Get-Process -Id ${pid}; $j = [P.J]::OpenJobObjectW(4, $false, "Local\\PanePlugin-${mum.pid}-" + $m.StartTime.ToFileTimeUtc()); $a = $false; $b = $false; [void][P.J]::IsProcessInJob($m.Handle, $j, [ref]$a); [void][P.J]::IsProcessInJob($k.Handle, $j, [ref]$b); $l = New-Object byte[] 144; $g = 0; [void][P.J]::QueryInformationJobObject($j, 9, $l, 144, [ref]$g); "job $j, it's in: $a, its child: $b, rules $($l[16..19] -join ' ')"`).trim();
      other.p.kill();
      await wait(300);
      const stuck = await used(mum.pid, 1200);
      await ask('cap', { caps: { [mum.pid]: 0 } });
      await wait(400);
      const freed = await used(mum.pid, 1200), say = `${jobs}; held ${m}%, its child ${k}%; the helper killed: ${stuck}%; found again and let go: ${freed}%`;
      must(near(m, 20, 9) && k > 60 && freed > 60, say);
      return say;
    } finally { mum.kill(); try { process.kill(pid); } catch {} }
  });
  // Node keeps what it starts in a job of its own, inside ours: each still gets its share, and together no more.
  await check('desk cap, a program that keeps its children', async () => {
    const cores = os.cpus().length;
    const mum = spawn(process.execPath, ['-e', `setTimeout(() => { const c = require('child_process').spawn(process.execPath, ['-e', 'for (;;);'], { stdio: 'ignore' }); console.log(c.pid); for (;;); }, 900)`], { stdio: ['ignore', 'pipe', 'inherit'] });
    const kid = new Promise((r) => mum.stdout.once('data', (d) => r(Number(d))));
    const used = async (pids, ms) => { const sec = async () => { const { procs } = await ask('stats', { brief: true }); return pids.map((pid) => procs.find((p) => p[0] === pid)[3]); }; const a = await sec(), t = Date.now(); await wait(ms); const b = await sec(), ran = Date.now() - t; return b.map((v, i) => Math.round((v - a[i]) / ran * 100000)); };
    await wait(200);
    await ask('cap', { caps: { [mum.pid]: 20 / cores } });
    const pid = await kid;
    try {
      await ask('cap', { caps: { [mum.pid]: 20 / cores, [pid]: 40 / cores } });
      await wait(600);
      const held = await thrice(() => used([mum.pid, pid], 2500)), both = middle(held.map(([a, b]) => a + b));
      const [m, k] = held.find(([a, b]) => a + b === both);
      await ask('cap', { caps: { [mum.pid]: 0, [pid]: 0 } });
      await wait(400);
      const [m2, k2] = await used([mum.pid, pid], 1200), say = `${held.map((h) => h.join('% and ')).join('%, ')}%, let go: ${m2}% and ${k2}%`;
      must(near(both, 60, 14) && k >= 18 && k <= 50 && m > 8 && m2 > 60 && k2 > 60, say);
      return say;
    } finally { mum.kill(); try { process.kill(pid); } catch {} }
  });
  await check('desk trim', async () => { const r = await ask('trim', { pids: [process.pid] }); must(r.ok === 1, JSON.stringify(r)); });
  await check('desk sound', async () => JSON.stringify(await ask('sound', { pids: [process.pid], v: 1 })));
  await check('desk recycle', async () => JSON.stringify(await ask('recycle')));
  await check('desk close', async () => { const r = await ask('apps'), n = r.apps.find((a) => /notepad/i.test(a.exe)); const c = await ask('close', { pid: n.pid }); await wait(800); must(!(await ask('apps')).apps.some((a) => a.pid === n.pid), 'still there'); return JSON.stringify(c); });
  // It ends when Pane does, and puts back what it changed.
  await check('desk leaves with Pane', async () => {
    const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'ignore' });
    await wait(400);
    const was = os.getPriority(other.pid);
    await ask('power', { pids: [other.pid], how: 'high' });
    const high = os.getPriority(other.pid);
    await desk.close();
    await wait(300);
    const after = os.getPriority(other.pid);
    other.kill();
    must(high === -7 && after === was, `priority ${was}, ${high}, then ${after}`);
  });

}

// ---------- pane-files ----------
async function filesChecks() {
  // A picture with a different color in each corner, so turns and flips show.
  ps(`Add-Type -AssemblyName System.Drawing; for ($i=0; $i -lt 4; $i++) { $b = New-Object Drawing.Bitmap 320,240; $g=[Drawing.Graphics]::FromImage($b); $g.Clear([Drawing.Color]::Gray); $g.FillRectangle([Drawing.Brushes]::Red,0,0,100,80); $g.FillRectangle([Drawing.Brushes]::Lime,220,0,100,80); $g.FillRectangle([Drawing.Brushes]::Blue,0,160,100,80); $g.FillRectangle([Drawing.Brushes]::White,(100+20*$i),100,40,40); $b.Save('${dir}\\f' + $i + '.png'); }`);
  const corners = (f) => JSON.parse(ps(`Add-Type -AssemblyName System.Drawing; $b=New-Object Drawing.Bitmap '${f}'; $w=$b.Width; $h=$b.Height; $r=@(@(20,20),@(($w-20),20),@(20,($h-20)),@(($w-20),($h-20))) | ForEach-Object { $p=$b.GetPixel($_[0],$_[1]); if($p.R -gt 170 -and $p.G -lt 90){'r'}elseif($p.G -gt 170 -and $p.R -lt 90){'g'}elseif($p.B -gt 170 -and $p.R -lt 90){'b'}else{'.'} }; ConvertTo-Json @{w=$w;h=$h;c=($r -join '')} -Compress`));
  await check('files sizes', async () => { const r = run('pane-files', 'sizes', at('f0.png'), at('nope.png')); must(r[0] === '320 240', JSON.stringify(r)); });
  for (const type of ['jpg', 'tiff', 'gif', 'bmp']) await check(`files image ${type}`, async () => { run('pane-files', 'image', JSON.stringify({ input: at('f0.png'), output: at(`o.${type}`), type })); const c = corners(at(`o.${type}`)); must(c.c === 'rgb.' && c.w === 320, JSON.stringify(c)); });
  const four = [0, 1, 2, 3].map((i) => ({ path: at(`f${i}.png`), delay: 0.2 }));
  for (const type of ['gif', 'tiff']) await check(`files frames ${type}`, async () => {
    run('pane-files', 'assemble', JSON.stringify({ output: at(`a.${type}`), type, frames: four }));
    fs.mkdirSync(at(type)); const r = run('pane-files', 'frames', at(`a.${type}`), at(type));
    must(r.count === 4 && r.frames.length === 4 && r.frames[2].w === 320, JSON.stringify(r)); must(type !== 'gif' || Math.abs(r.frames[1].delay - 0.2) < 0.01, JSON.stringify(r.frames[1]));
    must(corners(r.frames[3].path).c === 'rgb.', JSON.stringify(corners(r.frames[3].path)));
  });
  const clip = at('clip.mp4');
  await check('files media (a clip to work on)', async () => { fs.copyFileSync(path.join(__dirname, 'clip.mp4'), clip); return JSON.stringify(run('pane-files', 'probe', clip)); });
  const media = (o) => run('pane-files', 'media', JSON.stringify(o));
  const frame = (f, s, n) => { run('pane-files', 'frame', f, String(s), at(n)); return corners(at(n)); };
  if (fs.existsSync(clip)) {
    await check('files frame', async () => { const c = frame(clip, 0.5, 'p0.png'); must(c.c === 'rgb.' && c.w === 320, JSON.stringify(c)); });
    await check('files media trim', async () => { media({ input: clip, output: at('t.mp4'), format: 'mp4', start: 0.5, end: 1.5 }); const p = run('pane-files', 'probe', at('t.mp4')); must(near(p.duration, 1, 0.3), JSON.stringify(p)); return JSON.stringify(p); });
    await check('files media rotate', async () => { media({ input: clip, output: at('r.mp4'), format: 'mp4', rotate: 90 }); const c = frame(at('r.mp4'), 0.5, 'p1.png'); must(c.w === 240 && c.h === 320 && c.c === 'br.g', JSON.stringify(c)); });
    await check('files media flip', async () => { media({ input: clip, output: at('h.mp4'), format: 'mp4', flipH: true }); const c = frame(at('h.mp4'), 0.5, 'p2.png'); must(c.c === 'gr.b', JSON.stringify(c)); });
    await check('files media rotate and flip', async () => { media({ input: clip, output: at('rh.mp4'), format: 'mp4', rotate: 90, flipH: true }); const c = frame(at('rh.mp4'), 0.5, 'p3.png'); must(c.c === 'rbg.', JSON.stringify(c)); });
    await check('files media crop', async () => { media({ input: clip, output: at('c.mp4'), format: 'mp4', crop: [0, 0, 160, 120] }); const c = frame(at('c.mp4'), 0.5, 'p4.png'); must(c.w === 160 && c.h === 120 && c.c[0] === 'r' && c.c[1] === '.', JSON.stringify(c)); });
    // A phone's clip: the same picture, marked as lying on its side (the turn is kept in the video's track header).
    const phone = at('phone.mp4');
    { const b = fs.readFileSync(clip); let i = -1; while ((i = b.indexOf('tkhd', i + 1)) > 0) { const v1 = b[i + 4] === 1, m = i + 4 + (v1 ? 52 : 40); if (!b.readUInt32BE(m + 36)) continue; [0, 0x10000, 0, -0x10000, 0, 0, 240 * 65536, 0, 0x40000000].forEach((v, k) => b.writeInt32BE(v, m + k * 4)); } fs.writeFileSync(phone, b); }
    await check('files a clip on its side', async () => { const p = run('pane-files', 'probe', phone); const f = frame(phone, 0.5, 'p5.png'); media({ input: phone, output: at('ph.mp4'), format: 'mp4', flipH: true, volume: 0.5 }); const c = frame(at('ph.mp4'), 0.5, 'p6.png'); media({ input: phone, output: at('ph.gif'), format: 'gif', gifFps: 5, gifWidth: 120 }); const g = corners(at('ph.gif')); must(p.w === 240 && f.c === 'br.g' && c.c === 'rbg.' && c.w === 240 && g.c === 'br.g', JSON.stringify([p, f, c, g])); return JSON.stringify(run('pane-files', 'probe', at('ph.mp4'))); });
    await check('files media crop, turn, trim and squeeze', async () => { media({ input: clip, output: at('all.mp4'), format: 'mp4', crop: [160, 0, 160, 240], rotate: 270, start: 0.5, end: 1.5, quality: 0.5, volume: 0.3 }); const p = run('pane-files', 'probe', at('all.mp4')), c = frame(at('all.mp4'), 0.5, 'p7.png'); must(p.w === 240 && p.h === 160 && near(p.duration, 1, 0.12) && c.c[0] === 'g' && p.aRate, JSON.stringify([p, c])); return JSON.stringify(p); });
    await check('files media squeeze', async () => { media({ input: clip, output: at('s.mov'), format: 'mov', quality: 0.1 }); must(fs.readFileSync(at('s.mov')).toString('latin1', 4, 12) === 'ftypqt  ', 'not a MOV'); return `${fs.statSync(clip).size} → ${fs.statSync(at('s.mov')).size}`; });
    // What Pane's Compress card asks for (squeeze.js, movie.js): a type, a rate, a longest side, and a size to fit in.
    const Movie = require('../movie.js'), exe = path.join(__dirname, '..', 'native', 'pane-files.exe'), box = (f) => fs.readFileSync(f).toString('latin1');
    // The clip's white square is at 119 in its first frame and one further along in each after it.
    const square = (f, s) => { run('pane-files', 'frame', f, String(s), at('sq.png')); return +ps(`Add-Type -AssemblyName System.Drawing; $b=New-Object Drawing.Bitmap '${at('sq.png')}'; $n=0; $s=0; for ($x=0; $x -lt $b.Width; $x++) { if ($b.GetPixel($x, [int]($b.Height/2)).G -gt 200) { $n++; $s+=$x } }; [Math]::Round($s/[Math]::Max(1,$n),1); $b.Dispose()`); };
    await check('files each frame at its own time', async () => {
      const trace = (o) => { const r = spawnSync(bin('pane-files'), ['media', JSON.stringify({ format: 'mp4', codec: 'h264', videoBits: 900000, mute: true, ...o })], { encoding: 'utf8', env: { ...process.env, PANE_TRACE: '1' } }); return r.stderr.trim().split(/\s+/).map((x) => x.split(':').map(Number)); };
      const singles = [0, 0.51, 1.51].map((t) => square(clip, t)), f = at('sq.mp4');
      must([119.5, 134.5, 164.5].every((x, i) => near(singles[i], x, 1)), `single frames ${singles}`);
      for (const start of [0, 1]) {
        const put = trace({ input: clip, output: f, start, end: start + 0.6666666 }), got = trace({ input: f, output: at('sq2.mp4'), start: 0, end: 5 });
        must(put.length === 20 && put.every(([n, x]) => near(x, 119 + start * 30 + n, 0.6)), `from ${start}: ${put.join(' ')}`);
        must(got.length >= 19 && near(got[0][1], put[0][1], 0.6), `made from ${start}: ${got.join(' ')}`);
      }
      return `${singles}`;
    });
    for (const codec of ['h264', 'hevc', 'av1']) await check(`files compress ${codec}`, async () => {
      const out = at(`z-${codec}.mp4`);
      try { await Movie.ask(exe, ['media', JSON.stringify({ input: clip, output: out, format: 'mp4', start: 0, end: 2, codec, videoBits: 60000, maxSide: 200, mute: true })]); }
      catch (e) { if (codec === 'h264') throw e; return `not on this computer: ${e.message}`; }
      const p = run('pane-files', 'probe', out), c = frame(out, 0.5, `z-${codec}.png`), mark = { h264: 'avc1', hevc: 'hvc1', av1: 'av01' }[codec];
      must(p.w === 150 && p.h === 112 && !p.aRate && c.c === 'rgb.', JSON.stringify([p, c]));
      must(box(out).includes(mark), `not ${mark}`);
      return JSON.stringify([p, c, fs.statSync(out).size]);
    });
    await check('files compress to a size', async () => { const out = at('fit.mp4'), target = 12000; await Movie.save(exe, { input: clip, output: out, format: 'mp4', start: 0, end: 2, codec: 'h264', videoBits: 200000, maxBits: 400000, mute: true, targetBytes: target }); must(fs.statSync(out).size <= target, `${fs.statSync(out).size}`); return `${fs.statSync(out).size} of ${target}`; });
    await check('files compress, measured', async () => { const got = []; await Movie.measure(exe, { input: clip, start: 0, end: 2 }, [30000, 90000].map((b) => ({ at: b, ops: { codec: 'h264', videoBits: b } })), { fps: 30, tell: (m) => got.push(m) }); must(got.length === 2 && got.every((m) => m.bits > 0), JSON.stringify(got)); return JSON.stringify(got); });
    await check('files compress, before and after', async () => { const r = await Movie.sample(exe, { input: clip, codec: 'h264', videoBits: 60000 }, 1, { fps: 30, before: true }); must(r.before?.length > 500 && r.after?.length > 500, JSON.stringify(Object.keys(r))); return `${r.before.length}, ${r.after.length}`; });
    await check('files media mute', async () => { media({ input: clip, output: at('m.mp4'), format: 'mp4', mute: true }); const p = run('pane-files', 'probe', at('m.mp4')); must(!p.aRate, JSON.stringify(p)); });
    await check('files media gif', async () => { media({ input: clip, output: at('g.gif'), format: 'gif', gifFps: 10, gifWidth: 160, rotate: 90 }); const c = corners(at('g.gif')); must(c.w === 160 && c.c === 'br.g', JSON.stringify(c)); return `${fs.statSync(at('g.gif')).size} bytes`; });
  }
  const wav = at('tone.wav');
  { const n = 44100, b = Buffer.alloc(44 + n * 4); b.write('RIFF'); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(44100, 24); b.writeUInt32LE(176400, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40); for (let i = 0; i < n; i++) { const v = Math.round(Math.sin(i / 16) * 20000); b.writeInt16LE(v, 44 + i * 4); b.writeInt16LE(v, 46 + i * 4); } fs.writeFileSync(wav, b); }
  for (const f of ['m4a', 'wav', 'aiff', 'caf']) await check(`files sound ${f}`, async () => { media({ input: wav, output: at(`x.${f}`), format: f, volume: 0.5, start: 0.2, end: 0.8 }); const p = run('pane-files', 'probe', at(`x.${f}`)); must(near(p.duration, 0.6, 0.12) && p.channels === 2, JSON.stringify(p)); return JSON.stringify(p); });
  await check('files windows', async () => { const w = open('pane-files', 'windows', '0'); const a = w.next((j) => j.n === 1), b = w.next((j) => j.n === 2); w.say('1 w'); w.say('2 a'); const r = [await a, await b]; await w.close(); must(Array.isArray(r[0].w) && Array.isArray(r[1].a), JSON.stringify(r)); return JSON.stringify(r); });
  await check('files tap', async () => { const w = open('pane-files', 'tap'); const a = w.next((j) => 'tapped' in j); w.say(`pids ${process.pid}`); w.say('gain 0.5'); await a; await w.close(); });
  await check('files wifi', async () => JSON.stringify(run('pane-files', 'wifi', 'scan')));
  await check('files hover: a folder', async () => {
    fs.mkdirSync(at('shown')); for (const n of ['one.txt', 'two.txt', 'two.md']) fs.writeFileSync(at(`shown\\${n}`), n);
    spawn('explorer.exe', [at('shown')], { detached: true, stdio: 'ignore' }); await wait(5000);
    const d = open('pane-desk'); const front = d.next((j) => j.id === 1); d.say({ id: 1, op: 'apps' }); const ex = (await front).apps.find((a) => /explorer\.exe$/i.test(a.exe)); must(ex, 'no Explorer window');
    const up = d.next((j) => j.id === 2); d.say({ id: 2, op: 'activate', hwnd: ex.hwnd }); await up; await d.close(); await wait(500);
    const w = open('pane-files', 'windows', '0'); const got = w.next((j) => j.n === 1); w.say('1 w'); const win = (await got).w.find((x) => x.pid === ex.pid); await w.close(); must(win, 'no window frame');
    const h = open('pane-files', 'hover', '0'); const l = h.next((j) => 'items' in j || j.error, 20000); h.say(`items ${win.x + win.w / 2} ${win.y + win.h / 2}`); const r = await l; must(r.items?.length === 3, JSON.stringify(r));
    const two = r.items.find((i) => i.path.endsWith('two.md')); const n = h.next((j) => true); h.say(`${two.x + 10} ${two.y + two.h / 2}`); const one = await n; must(one.path === two.path, JSON.stringify([two, one])); await h.close(); return JSON.stringify(r.items);
  });
  await check('files hover: the desktop', async () => { process.env.PANE_HOVER_DESKTOP = '1'; const h = open('pane-files', 'hover', '0'); delete process.env.PANE_HOVER_DESKTOP; const l = h.next((j) => 'items' in j || j.error, 20000); h.say('items 40 40'); const r = await l; await h.close(); must(!r.error, r.error); return JSON.stringify(r); });

}

// ---------- pane-pointer, pane-grab, pane-pulse ----------
async function restChecks() {
  await check('pointer settings', async () => { const was = run('pane-pointer', 'get'); const now = run('pane-pointer', 'set', '{"speed":14,"scroll":5,"linear":1,"dbl":0.4,"size":2}'); must(now.speed.v === 14 && now.scroll.v === 5 && now.linear.v === 1 && now.dbl.v === 0.4 && now.size.v === 2, JSON.stringify(now)); const back = run('pane-pointer', 'set', '{"speed":null,"scroll":null,"linear":null,"dbl":null,"size":null}'); must(back.speed.v === 10 && back.linear.v === 0, JSON.stringify(back)); return JSON.stringify(was); });
  await check('pointer watch', async () => { const w = open('pane-pointer', 'watch'); const first = await w.next((j) => typeof j === 'string'); const h = w.next((j) => /^333 222/.test(j), 20000).catch(() => null); w.say('hide'); ps("Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.Cursor]::Position = New-Object Drawing.Point 333,222"); const moved = await h; await w.close(); must(/333 222/.test(moved || ''), `first ${first}, then ${moved}`); return `${first} | ${moved}`; });

  await check('grab list', async () => { fs.mkdirSync(at('in')); fs.writeFileSync(at('in\\new.txt'), 'x'); const r = run('pane-grab', 'list', JSON.stringify({ dirs: [dir, at('gone')], depth: 2, order: 'recent', max: 5 })); must(r.files.some((f) => f.name === 'new.txt') && r.unreadable.length === 1, JSON.stringify(r).slice(0, 600)); });
  await check('grab about', async () => { const r = run('pane-grab', 'about', path.join(__dirname, '..', 'docs', 'icon.png')), n = run('pane-grab', 'about', at('in\\new.txt')); must(r.w === 256 && r.h === 256 && !n.w, JSON.stringify([r, n])); return JSON.stringify(r); });
  await check('grab carry, put back', async () => { const g = open('pane-grab', 'carry', JSON.stringify([at('in\\new.txt')])); await g.next((j) => j.on || j.error || j.end, 6000).then((j) => must(j.on, JSON.stringify(j))); const e = g.next((j) => j.end || j.error); g.say('cancel'); const r = await e; must(r.end === 'cancelled', JSON.stringify(r)); });

  await check('pulse', async () => {
    const p = open('pane-pulse'); await p.next((j) => j.ev === 'ready').then((j) => must(j.tap, 'no hook'));
    p.say({ op: 'config', on: true, esc: true, master: { kind: 'key', code: 0x78, mods: 0 }, profiles: [{ id: 'a', on: true, trigger: { kind: 'key', code: 0x75, mods: 0 }, mode: 'toggle', every: 5, where: 'pointer', stop: { kind: 'count', n: 200 }, action: { kind: 'scroll', dir: 'down', amount: 1 } }] });
    const all = await thrice(async () => {
      const t = Date.now(), e = p.next((j) => j.ev === 'end', 10000); p.say({ op: 'start', id: 'a' }); const r = await e;
      must(r.n === 200 && r.why === 'done', JSON.stringify(r)); return Date.now() - t;
    });
    must(near(middle(all), 1000, 250) && Math.min(...all) >= 750, `200 beats at 5 ms took ${all.join(', ')} ms`); await p.close(); return `200 beats at 5 ms took ${all.join(', ')} ms`;
  });

  await check('pulse: Fn, and a shaken rhythm', async () => {
    const p = open('pane-pulse'); await p.next((j) => j.ev === 'ready');
    p.say({ op: 'config', on: true, esc: true, master: null, profiles: [{ id: 'f', on: true, trigger: { kind: 'key', code: 0x7C, mods: 16 }, mode: 'toggle', every: 10, jitter: 0.5, where: 'pointer', stop: { kind: 'count', n: 60 }, action: { kind: 'scroll', dir: 'down', amount: 1 } }] });
    const e = p.next((j) => j.ev === 'end', 12000);
    ps(`Add-Type -Name U -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr x);'; $z = [UIntPtr]::Zero; Start-Sleep -Milliseconds 300; [W.U]::keybd_event(0xFF, 0x63, 1, $z); [W.U]::keybd_event(0x7C, 0x64, 0, $z); [W.U]::keybd_event(0x7C, 0x64, 2, $z); [W.U]::keybd_event(0xFF, 0x63, 3, $z)`);
    const r = await e; must(r.n === 60 && r.why === 'done', JSON.stringify(r)); await p.close();
  });

  // Which Ctrl+Win+letter shortcuts Windows leaves free: what Platform.TAKEN lists.
  await check('free shortcuts', async () => ps(`Add-Type -Name K -Namespace P -MemberDefinition '[DllImport("user32.dll")] public static extern bool RegisterHotKey(System.IntPtr h, int id, uint m, uint k);'; $t=''; foreach ($c in 65..90) { if (-not [P.K]::RegisterHotKey([IntPtr]::Zero, $c, 10, $c)) { $t += [char]$c } }; "taken: $t"`).trim());
}

(async () => {
  if (wants('desk')) await deskChecks();
  if (wants('files')) await filesChecks();
  if (wants('rest')) await restChecks();
  console.log(bad ? `${bad} failed` : 'All good');
  process.exit(bad ? 1 : 0);
})();
