// Installs, updates and removes a real Pane on Windows, with the build/Pane-Setup.exe that npm run package makes.
//   node test/setup-win.js
// Only on a machine with no Pane of its own (GitHub's; .github/workflows/windows.yml): it installs where Pane goes.
const { execFileSync, spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
if (process.platform !== 'win32' || !process.env.CI) { console.log('Only on GitHub’s Windows machine.'); process.exit(0); }

const root = path.join(__dirname, '..'), out = path.join(__dirname, 'out', 'win');
const setup = path.join(root, 'build', 'Pane-Setup.exe'), built = path.join(root, 'build', 'Pane');
const home = path.join(process.env.LOCALAPPDATA, 'Programs', 'Pane'), exe = path.join(home, 'Pane.exe'), un = path.join(home, 'Uninstall Pane.exe');
const link = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Pane.lnk'), data = path.join(process.env.APPDATA, 'Pane');
const env = { ...process.env, PANE_NO_COUNT: '1' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (ok, what, ms = 20000) => { for (const t = Date.now(); Date.now() - t < ms; await wait(200)) { const r = await ok(); if (r) return r; } throw new Error(`waited too long for ${what}`); };
const must = (ok, why) => { if (!ok) throw new Error(why); };
const ps = (s) => execFileSync('powershell', ['-NoProfile', '-Command', s], { encoding: 'utf8' }).trim();
const run = (file, ...args) => { const r = spawnSync(file, args, { env, timeout: 90000 }); must(r.status === 0, `${path.basename(file)} ${args.join(' ')}: ${r.error?.message || r.status}`); };
const panes = () => ps(`@(Get-Process | Where-Object { $_.Path -like '${home}\\*' } | ForEach-Object { "$($_.Id) $($_.ProcessName)" }) -join ';'`).split(';').filter(Boolean);
const main = () => Number(ps(`(Get-CimInstance Win32_Process -Filter "Name='Pane.exe'" | Where-Object { $_.CommandLine -notmatch '--type=' } | Select-Object -First 1).ProcessId`)) || 0;
const reg = (name) => ps(`(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Pane' -ErrorAction SilentlyContinue).${name}`);
const version = require('child_process').execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${path.join(built, 'Pane.exe')}').VersionInfo.ProductVersion`], { encoding: 'utf8' }).trim();

let bad = 0;
async function check(name, fn) {
  const t = Date.now();
  try { const r = await fn(); console.log(`ok    ${name} (${Date.now() - t} ms)${r ? `  ${r}` : ''}`); }
  catch (e) { bad++; console.log(`FAIL  ${name}: ${e.message}`); }
}

(async () => {
  must(!fs.existsSync(home), `there's a Pane in ${home} already`);
  fs.mkdirSync(out, { recursive: true });
  await check('setup pictures', () => run(setup, '--pictures', out));
  await check('setup is Pane’s own version', () => { const v = ps(`(Get-Item '${setup}').VersionInfo.ProductVersion`); must(v === version, `${v}, not ${version}`); return `${v}, ${Math.round(fs.statSync(setup).size / 1048576)} MB`; });
  await check('a download that was cut short installs nothing', () => {
    const cut = path.join(os.tmpdir(), 'cut.exe'), b = fs.readFileSync(setup); fs.writeFileSync(cut, b.subarray(0, b.length - 5_000_000));
    must(spawnSync(cut, ['--quiet'], { timeout: 60000 }).status === 1 && !fs.existsSync(exe), 'it said nothing was wrong');
  });
  await check('installs', () => {
    run(setup, '--quiet');
    const list = (d) => fs.readdirSync(d, { recursive: true }).map(String).sort().join('\n');
    must(list(home) === list(built), 'not the same files'); must(fs.existsSync(link), 'no shortcut'); must(!fs.existsSync(`${home}.new`), 'left the unpacked one');
    must(reg('DisplayVersion') === version && reg('DisplayName') === 'Pane', `listed as ${reg('DisplayName')} ${reg('DisplayVersion')}`);
    // Notifications need the shortcut to carry the app's id.
    const id = ps(`(New-Object -ComObject Shell.Application).NameSpace('${path.dirname(link)}').ParseName('Pane.lnk').ExtendedProperty('System.AppUserModel.ID')`);
    must(id === 'com.pane.app', `the shortcut's id is "${id}"`);
    return `${reg('EstimatedSize')} KB`;
  });
  let first = 0;
  await check('opens', async () => {
    spawn(exe, [], { env, detached: true, stdio: 'ignore' }).unref();
    first = await until(main, 'Pane'); await wait(5000);
    const all = panes(); must(main() === first && all.length > 3, `running: ${all}`); must(fs.existsSync(path.join(data, 'settings.json')) || fs.existsSync(data), 'no settings folder');
    must(/pane-desk/.test(all.join()), `pane-desk isn't running: ${all}`);
    return all.map((p) => p.split(' ')[1]).join(' ');
  });
  await check('a second one leaves it to the first', async () => { const r = spawnSync(exe, [], { env, timeout: 15000 }); must(r.status === 0 && main() === first, `${r.status}`); });
  await check('installs over a running Pane', async () => {
    const t = Date.now(); run(setup, '--quiet', '--open'); const took = Date.now() - t;
    const now = await until(main, 'the new Pane'); must(now !== first, 'the old one is still running'); first = now;
    must(!fs.existsSync(`${home}.old`), 'left the old one'); return `${took} ms`;
  });
  // What the updater does, from its own code: a whole update, then a small one.
  const server = http.createServer((q, r) => { const f = path.join(root, 'build', path.basename(q.url)); r.setHeader('content-length', fs.statSync(f).size); fs.createReadStream(f).pipe(r); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const asset = (name, more = {}) => { const f = path.join(root, 'build', name); return { name, size: fs.statSync(f).size, sha256: crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'), browser_download_url: `http://127.0.0.1:${server.address().port}/${name}`, ...more }; };
  const prepare = async (...args) => {
    const code = `const { app } = require('electron'); process.on('unhandledRejection', (e) => { console.log('!!' + e.message); app.exit(1); }); app.whenReady().then(async () => { try { console.log('>>' + JSON.stringify(await require(${JSON.stringify(path.join(root, 'updater.js'))})._test.prepareWin(...${JSON.stringify(args)}))); } catch (e) { console.log('!!' + e.message); } app.exit(0); });`;
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pane-up-')), 'main.js'); fs.writeFileSync(file, code);
    const p = spawn(require('electron'), [file], { stdio: ['ignore', 'pipe', 'inherit'] }); let said = ''; p.stdout.on('data', (d) => { said += d; });
    await new Promise((r) => p.once('exit', r));
    const bad = /!!(.*)/.exec(said); if (bad) throw new Error(bad[1]);
    return JSON.parse(/>>(.*)/.exec(said)[1]);
  };
  const update = async (ready) => {
    spawn(ready.setup, [...ready.args, String(first)], { env, detached: true, stdio: 'ignore', cwd: os.tmpdir() }).unref();
    await wait(1500);
    spawnSync(exe, ['--quit'], { env, timeout: 15000 }); // what app.quit() does in Pane itself
    const now = await until(() => { const m = main(); return m && m !== first && m; }, 'the updated Pane', 60000);
    first = now;
    await until(() => !fs.existsSync(`${home}.old`) && !fs.existsSync(`${home}.new`), 'the old one to go');
    await until(() => !fs.existsSync(ready.setup), 'the installer to delete itself');
  };
  await check('a damaged download isn’t used', async () => { let why = ''; await prepare(asset('Pane-Setup.exe', { sha256: '0'.repeat(64) }), version, null, home).catch((e) => { why = e.message; }); must(/damaged/.test(why), why || 'it was'); });
  await check('updates', async () => { const t = Date.now(); const ready = await prepare(asset('Pane-Setup.exe'), version, null, home); must(ready.args[0] === '--update', JSON.stringify(ready)); await update(ready); return `${Date.now() - t} ms`; });
  await check('updates by patch', async () => {
    const next = path.join(root, 'build', 'next'), file = path.join(root, 'build', 'small.patch');
    fs.cpSync(built, next, { recursive: true }); fs.writeFileSync(path.join(next, 'new.txt'), 'new'); fs.appendFileSync(path.join(next, 'LICENSE'), 'new');
    require('../app-patch.js').make(built, next, file, { from: version, to: '99.0.0' });
    const ready = await prepare(asset('Pane-Setup.exe'), '99.0.0', asset('small.patch'), home); must(ready.args[0] === '--swap', JSON.stringify(ready));
    await update(ready);
    must(fs.existsSync(path.join(home, 'new.txt')), 'it’s the old one'); return `${Math.round(fs.statSync(file).size / 1024)} KB`;
  });
  server.close();
  await check('no patch from a version that never came out', () => {
    const file = path.join(root, 'build', 'none.patch');
    const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'make-patch.js'), path.join(root, 'build', 'nothing'), built, file], { encoding: 'utf8', timeout: 60000 });
    must(r.status === 1 && !fs.existsSync(file), `it made one: ${r.stdout}`); must(/no Pane in/.test(r.stderr), r.stderr);
  });
  await check('closes when asked', async () => { spawnSync(exe, ['--quit'], { env, timeout: 15000 }); await until(() => !panes().length, `Pane to close; still ${panes()}`, 10000); });
  // "Uninstall Pane" hands over to a copy of itself and ends, so its folder can go.
  const gone = async () => { await until(() => !fs.existsSync(home), 'its folder to go', 40000); await wait(500); };
  await check('uninstalls', async () => {
    spawn(exe, [], { env, detached: true, stdio: 'ignore' }).unref(); await until(main, 'Pane'); await wait(2500);
    run(un, '--uninstall', '--quiet'); await gone();
    must(!fs.existsSync(link), 'left its shortcut'); must(!reg('DisplayName'), 'still listed'); must(!panes().length, 'still running'); must(fs.existsSync(data), 'took the settings too');
  });
  await check('takes the settings when told to', async () => { fs.writeFileSync(path.join(data, 'settings.json'), '{}'); run(setup, '--quiet'); run(un, '--uninstall', '--quiet', '--everything'); await gone(); must(!fs.existsSync(data), 'the settings are still there'); });
  await check('leaves nothing behind', () => until(() => !fs.readdirSync(os.tmpdir()).some((n) => /^Pane-Setup-/.test(n)), 'the copies to go'));
  const log = path.join(os.tmpdir(), 'Pane-Setup.log');
  if (fs.existsSync(log)) console.log(`--- Pane-Setup.log\n${fs.readFileSync(log, 'utf8')}`);
  console.log(bad ? `${bad} failed` : 'All good');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log(`FAIL  ${e.stack}`); process.exit(1); });
