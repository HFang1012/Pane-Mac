// Debug on Windows: the same look at the computer debug-stats.js takes on a Mac, asked of Pane's own helper
// (native/win/PaneDesk.cs), and the same list of fixes done Windows' way.
//
// Two things Windows keeps to itself without running as administrator, so Debug doesn't show them: how much each
// app downloads (only the whole PC's), and which apps ask it to stay awake (only the ones playing sound).
const { execFile } = require('child_process');
const fs = require('fs');
const { win32: path } = require('path');
const { ask } = require('./system.js');

const base = (exe) => path.basename(exe || '').replace(/\.exe$/i, '');
const WINDOWS = `${process.env.SystemRoot || 'C:\\Windows'}\\`.toLowerCase();
const inWindows = (exe) => !exe.includes('\\') || exe.toLowerCase().startsWith(WINDOWS);

// ---------- what isn't an app, in plain groups ----------
// The same shape as debug-stats.js's CATEGORIES. A program with no folder (its name only) is one Windows won't
// say more about: its own.
const is = (list) => (exe) => new RegExp(`^(${list})$`, 'i').test(base(exe)) && base(exe);
const COMPANY = /^(Microsoft|Google|Common Files|Programs|Packages|Temp)$/i;
function madeBy(exe) {
  const after = /\\(?:Program Files(?: \(x86\))?|ProgramData|AppData\\(?:Local|Roaming|LocalLow))\\(.+)$/i.exec(exe)?.[1];
  if (!after) return base(exe);
  const parts = after.split('\\');
  if (/^WindowsApps$/i.test(parts[0])) return base(exe);
  const dir = parts.find((p, i) => i < parts.length - 1 && !COMPANY.test(p));
  return dir && !/^[\d.]+$/.test(dir) ? dir : base(exe);
}
const CATEGORIES = [
  { id: 'kernel', label: 'Windows core', about: 'runs the heart of Windows, its drivers included', byPath: is('System|Registry|Secure System|Memory Compression|smss|csrss|wininit|services|lsass|lsaiso|winlogon|Idle|vmmem\\w*') },
  { id: 'security', label: 'Security checks', about: 'is Windows Defender checking apps and files for malware', passes: true, byPath: is('MsMpEng|MpDefenderCoreService|MpCmdRun|NisSrv|SecurityHealth\\w*|smartscreen|MsSense|SgrmBroker') },
  { id: 'screen', label: 'Screen & windows', about: 'draws every window, the taskbar and Start', byPath: is('dwm|explorer|sihost|ShellHost|ShellExperienceHost|StartMenuExperienceHost|TextInputHost|ctfmon|fontdrvhost|LogonUI|LockApp|ApplicationFrameHost|Widgets|WidgetService|SystemSettings') },
  { id: 'search', label: 'Windows Search', about: 'is indexing your files for search', passes: true, byPath: is('SearchIndexer|SearchProtocolHost|SearchFilterHost|SearchHost|SearchApp') },
  { id: 'sync', label: 'OneDrive & sync', about: 'is syncing your files', passes: true, byPath: is('OneDrive(\\.Sync\\.Service)?|FileCoAuth|OneDriveStandaloneUpdater|FileSyncHelper') },
  { id: 'update', label: 'Updates & upkeep', about: 'is downloading updates, installing them or tidying up', passes: true, byPath: is('TiWorker|TrustedInstaller|MoUsoCoreWorker|MoNotificationUx|UsoClient|usocoreworker|wuauclt|wuaucltcore|WaaSMedicAgent|SIHClient|msiexec|CompatTelRunner|DeviceCensus|defrag|ngen|ngentask|mscorsvw|cleanmgr|DismHost|Dism|MicrosoftEdgeUpdate|makecab') },
  { id: 'ai', label: 'Copilot & on-device AI', about: 'is running AI models on your PC', passes: true, byPath: is('AIXHost|WorkloadsSession\\w*|WorkloadsManager|Copilot\\w*|ai|aimgr') },
  { id: 'sound', label: 'Sound', about: 'plays sound for every app', byPath: is('audiodg|RtkAud\\w*') },
  { id: 'dev', label: 'Developer & command-line tools', about: 'are programs started from a terminal or a code editor', byPath: is('node|python\\w*|ruby|java|javac|php|perl|go|cargo|rustc|clang\\S*|gcc|g\\+\\+|cl|link|msbuild|dotnet|make|cmake|ninja|git\\S*|deno|bun|ollama\\w*|docker\\S*|com\\.docker\\..*|qemu\\S*|wsl\\w*|adb|cmd|powershell|pwsh|conhost|OpenConsole|bash') },
  { id: 'services', label: 'Windows services', about: 'are the small programs Windows does its everyday work with', byPath: is('svchost|RuntimeBroker|dllhost|WmiPrvSE|spoolsv|taskhostw|backgroundTaskHost|WUDFHost|dasHost|CompPkgSrv|UserOOBEBroker|wlanext|rundll32|SppExtComObj|sppsvc|CrossDeviceService|PhoneExperienceHost') },
  { id: 'helpers', label: 'Helpers from your apps', about: 'are background parts of apps you installed (updaters, sync, startup apps)', byPath: (exe) => !inWindows(exe) && madeBy(exe) },
  { id: 'other', label: 'Other Windows tasks', about: 'are small background parts of Windows' },
];
const PROTECTED = /^(System|Registry|Secure System|Memory Compression|smss|csrss|wininit|winlogon|services|lsass|lsaiso|svchost|dwm|fontdrvhost|sihost|explorer|LogonUI|MsMpEng)$/i;

// A browser or an Electron app is one program running many times. What each copy is for is in how it was started.
const PART = { renderer: 'page', 'gpu-process': 'graphics', utility: 'helper', 'crashpad-handler': 'crash reports' };
const label = (p) => (p.part ? `${base(p.exe)} (${PART[p.part] || p.part})` : base(p.exe));

// Which folder's programs belong to an app: its own, unless that's a place many apps share.
function folder(exe) {
  const dir = path.dirname(exe);
  if (inWindows(exe) || /^[a-z]:\\?$/i.test(dir) || /\\(Program Files( \(x86\))?|Programs|Desktop|Downloads|Documents|Local|Roaming|Users\\[^\\]+)$/i.test(dir)) return null;
  return `${dir}\\`;
}
// Explorer starts nearly everything, so being started by it says nothing about whose a program is.
const startsAll = (exe) => /^(explorer|svchost|services|sihost|userinit)$/i.test(base(exe));

const last = { slow: { at: 0, data: null } };
const cleanChip = (s) => s.replace(/\((R|TM)\)/gi, '').replace(/\d+\w\w Gen /i, '').replace(/ (CPU|Processor)\b/gi, '').replace(/ \d+-Core\b/i, '').replace(/ @ .*$/, '').replace(/ w\/ .*$| with .*$/i, '').replace(/\s+/g, ' ').trim();

function disk() {
  try {
    const s = fs.statfsSync(`${process.env.SystemDrive || 'C:'}\\`);
    return { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch { return null; }
}
async function slowly() {
  const now = Date.now();
  if (last.slow.data && now - last.slow.at < 10000) return last.slow.data;
  const s = await ask('slow');
  if (s.error) return last.slow.data || { battery: null, heat: null, blockers: [], disk: disk(), chip: null };
  const b = s.battery;
  const data = {
    battery: b ? {
      pct: b.pct, plugged: b.plugged, charging: b.charging, full: b.plugged && !b.charging && b.pct >= 95,
      remaining: !b.plugged && b.left > 0 ? Math.round(b.left / 60) : null, health: b.health ?? null, cycles: b.cycles ?? null, temp: null, failing: false, saver: b.saver,
    } : null,
    // The most Windows lets the processor run at, to keep it cool: 100 when it isn't holding back.
    heat: s.limit == null ? null : { pmsetHot: s.limit < 100, limit: s.limit },
    blockers: (s.playing || []).map((pid) => ({ pid, display: false, what: 'playing sound' })),
    disk: disk(),
    chip: s.chip ? { model: s.chip.model ? cleanChip(s.chip.model) : 'Unknown', fast: s.chip.fast || null, efficient: s.chip.efficient || null, hw: s.chip.hw || null } : null,
  };
  last.slow = { at: now, data };
  return data;
}

/** One look, in the shape debug-stats.js's sample() works from. */
async function look(selfPid) {
  const [st, ap, slow, front] = await Promise.all([ask('stats'), ask('apps'), slowly(), frontApp()]);
  if (st.error) throw new Error(`Couldn’t read what’s running: ${st.error}`);
  const procs = new Map(), perDisk = new Map(), gpuPids = new Set();
  for (const [pid, ppid, mine, time, mem, rd, wr, exe, born, part] of st.procs) {
    procs.set(pid, { pid, ppid, uid: mine ? -1 : -2, pcpu: 0, time, rss: mem, exe, born, part: part || null });
    perDisk.set(pid, [rd, wr]);
    if (part === 'gpu-process') gpuPids.add(pid);
  }
  // One entry for each program, however many copies are open (three Notepads are one app).
  const apps = [];
  for (const a of ap.apps || []) if (!apps.some((x) => x.path === a.exe)) apps.push({ name: a.name || base(a.exe), pid: a.pid, bundle: a.exe, path: a.exe, kind: a.kind });
  if (selfPid && procs.has(selfPid) && !apps.some((a) => a.pid === selfPid)) {
    const exe = procs.get(selfPid).exe;
    const i = apps.findIndex((a) => a.path === exe);
    if (i >= 0) apps[i].pid = selfPid; else apps.push({ name: 'Pane', pid: selfPid, bundle: exe, path: exe, kind: 'menubar' });
  }
  const m = st.mem;
  const used = Math.max(0, m.total - m.avail), room = m.avail / m.total, promised = m.limit ? m.commit / m.limit : 0;
  const mem = {
    total: m.total, used, wired: m.kernel, compressed: m.squeezed, app: Math.max(0, used - m.kernel - m.squeezed), cached: m.cached,
    pressure: room < 0.05 || promised > 0.96 ? 'critical' : room < 0.12 || promised > 0.9 ? 'warn' : 'normal',
    freePct: Math.round(room * 100), swapUsed: m.swapUsed, swapTotal: m.swapTotal,
  };
  const io = {
    rx: st.rx ?? 0, tx: st.tx ?? 0, rd: st.rd ?? 0, wr: st.wr ?? 0, gpu: st.gpu ?? null, gpuMem: null, hasNet: st.rx != null, hasDisk: st.rd != null,
    perNet: new Map(), perDisk, perGpu: new Map(), hasPerNet: false, hasPerDisk: true,
    // Windows says how busy each app keeps the graphics chip right now, in %. sample() counts nanoseconds a second.
    gpuNow: new Map(Object.entries(st.gpuPer || {}).map(([pid, v]) => [Number(pid), v * 1e7])),
  };
  return { procs, apps, mem, slow, gpuPids, feet: new Map(), io, chip: slow.chip, front, exact: true };
}

async function frontApp() {
  const f = await ask('front', {}, 1500);
  return f.pid && f.exe ? { pid: f.pid, bundle: f.exe, name: f.name || base(f.exe), path: f.exe, hwnd: f.hwnd } : null;
}

// ---------- fixes ----------
const run = (cmd, args) => new Promise((resolve) => { execFile(cmd, args, { windowsHide: true, timeout: 10000 }, (err, out) => resolve({ ok: !err, out: String(out || '') })); });
const SYSTEM32 = `${process.env.SystemRoot || 'C:\\Windows'}\\System32`;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitGone(pids, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (!pids.some(alive)) return true; await pause(250); }
  return !pids.some(alive);
}
const SETTINGS_PAGES = {
  storage: 'ms-settings:storagesense', battery: 'ms-settings:batterysaver', login: 'ms-settings:startupapps',
  display: 'ms-settings:easeofaccess-visualeffects', spotlight: 'ms-settings:cortana-windowssearch',
};

async function endProcess(t, selfPid) {
  if (!t?.pid || typeof t.exe !== 'string') return { ok: false, message: 'Couldn’t tell which task that was.' };
  const st = await ask('stats');
  const p = (st.procs || []).find((r) => r[0] === t.pid);
  const name = base(t.exe);
  if (st.error) return { ok: false, message: `Couldn’t end ${name}.` };
  if (!p || p[7] !== t.exe) return { ok: true, message: `${name} already stopped.` };
  if (t.pid === selfPid || p[1] === selfPid || PROTECTED.test(name)) return { ok: false, message: `Pane won’t end ${name}: your PC needs it.` };
  if (!p[2]) return { ok: false, message: `${name} runs as administrator or belongs to Windows, so Pane can’t end it.` };
  try { process.kill(t.pid); } catch { return { ok: false, message: `Couldn’t end ${name}.` }; }
  return (await waitGone([t.pid], 3000)) ? { ok: true, message: `Ended ${name}.` } : { ok: false, message: `${name} didn’t stop.` };
}
async function restartExplorer() {
  await run(`${SYSTEM32}\\taskkill.exe`, ['/F', '/IM', 'explorer.exe']);
  // Windows opens the taskbar again by itself. If it hasn't after a moment, open it: nobody should be left without one.
  for (let i = 0; i < 8; i++) {
    await pause(400);
    const { out } = await run(`${SYSTEM32}\\tasklist.exe`, ['/FI', 'IMAGENAME eq explorer.exe', '/NH']);
    if (/explorer\.exe/i.test(out)) return { ok: true, message: 'File Explorer restarted.' };
  }
  execFile(`${process.env.SystemRoot || 'C:\\Windows'}\\explorer.exe`, { windowsHide: false }, () => {});
  return { ok: true, message: 'File Explorer restarted.' };
}

async function fix(kind, app, { shell, selfPid }) {
  if (kind === 'endproc' || kind === 'killproc') return endProcess(app, selfPid);
  if (['quit', 'force', 'reopen'].includes(kind)) {
    const all = (await ask('apps')).apps || [];
    const it = app?.pid ? all.find((a) => a.pid === app.pid) : null;
    if (!it) return { ok: false, message: 'That app isn’t open anymore.' };
    if (it.pid === selfPid || it.exe === process.execPath) return { ok: false, message: 'Quit Pane from its own menu.' };
    const { name, exe } = it;
    const pids = all.filter((a) => a.exe === exe).map((a) => a.pid); // every copy of it that's open
    if (base(exe).toLowerCase() === 'explorer') {
      if (kind === 'quit') { await ask('close', { pid: it.pid }); return { ok: true, message: 'Closed File Explorer’s windows.' }; }
      return restartExplorer();
    }
    if (kind === 'force') {
      for (const pid of pids) await run(`${SYSTEM32}\\taskkill.exe`, ['/F', '/T', '/PID', String(pid)]);
      return (await waitGone(pids, 2500)) ? { ok: true, message: `Forced ${name} to quit.` } : { ok: false, message: `Couldn’t force ${name} to quit. It may be running as administrator.` };
    }
    // Apps from Microsoft's store can't be started by their file.
    if (kind === 'reopen' && /\\WindowsApps\\/i.test(exe)) return { ok: false, message: `Windows doesn’t let Pane reopen ${name}. Quit it, then open it from Start.` };
    let windows = 0;
    for (const pid of pids) windows += (await ask('close', { pid })).n || 0;
    if (!windows) return { ok: false, message: `${name} has no window to close. Quit it from its icon by the clock, or force it to quit.` };
    const gone = await waitGone(pids, kind === 'reopen' ? 12000 : 4000);
    if (kind === 'quit') {
      if (gone) return { ok: true, message: `Quit ${name}.` };
      const still = ((await ask('apps')).apps || []).find((a) => a.exe === exe);
      return { ok: true, message: still?.kind === 'app' ? `Asked ${name} to quit. It may be waiting for you to save something.` : `Closed ${name}’s windows. It’s still running by the clock.` };
    }
    if (!gone) return { ok: false, message: `${name} didn’t quit. It may be waiting for you to save something, or still running by the clock.` };
    const err = await shell.openPath(exe);
    return err ? { ok: false, message: `Quit ${name}, but couldn’t open it again.` } : { ok: true, message: `Reopened ${name}. It starts fresh, with less memory.` };
  }
  switch (kind) {
    case 'finder': return restartExplorer();
    case 'trash': return (await ask('recycle', {}, 60000)).ok ? { ok: true, message: 'Recycle Bin emptied.' } : { ok: false, message: 'Couldn’t empty the Recycle Bin.' };
    case 'restart': return (await ask('restart')).ok ? { ok: true, message: 'Windows is asking about restarting.' } : { ok: false, message: 'Use Start › Power › Restart.' };
    case 'activity': return (await shell.openPath(`${SYSTEM32}\\Taskmgr.exe`)) ? { ok: false, message: 'Press Ctrl+Shift+Esc to open Task Manager.' } : { ok: true, message: 'Opened Task Manager.' };
    default:
      if (kind.startsWith('open:') && SETTINGS_PAGES[kind.slice(5)]) {
        await shell.openExternal(SETTINGS_PAGES[kind.slice(5)]);
        return { ok: true, message: 'Opened Settings.' };
      }
      return { ok: false, message: 'Unknown fix.' };
  }
}

module.exports = { look, frontApp, fix, CATEGORIES, PROTECTED, base, label, folder, startsAll, _test: { madeBy, cleanChip } };
