// Cue's virtual cable and its mixer, checked without installing anything, opening a device or making a sound.
//   node test/cue.js        on a Mac with Xcode or the Command Line Tools
//
// test/cable.c plays the part of macOS's audio service: it loads PaneCable.driver the way coreaudiod does and puts it
// through its paces, as both kinds of Mac. test/cue.swift draws the engine's mixer into memory and looks at the samples.
const { execFile, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..'), at = (...p) => path.join(root, ...p);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pane-cue-'));
const run = (cmd, args) => new Promise((done, fail) => execFile(cmd, args, (err, out, said) => (err ? fail(new Error(`${out}${said}`.trim() || err.message)) : done(out.trim()))));
let failed = 0;
// All three at once: they share nothing but the driver, which only gets read.
const step = async (name, fn) => { try { console.log(`ok    ${name}: ${await fn()}`); } catch (e) { failed++; console.log(`FAIL  ${name}\n${e.message}`); } };

const driver = require('../scripts/native.js').buildOne('PaneCable.driver', { quiet: true });
const sound = ['-framework', 'CoreAudio', '-framework', 'CoreFoundation'];
Promise.all([
  step('the cable, on this chip', async () => {
    await run('clang', ['-O1', '-g', '-fsanitize=address,undefined', '-w', ...sound, at('test/cable.c'), '-o', path.join(dir, 'cable')]);
    return run(path.join(dir, 'cable'), [driver]);
  }),
  step('the cable, as an Intel driver', async () => {
    try { execFileSync('arch', ['-x86_64', '/usr/bin/true'], { stdio: 'ignore' }); } catch { return 'skipped, this Mac can’t run Intel programs'; }
    await run('clang', ['-O1', '-w', '-arch', 'x86_64', ...sound, at('test/cable.c'), '-o', path.join(dir, 'cable-intel')]);
    return run('arch', ['-x86_64', path.join(dir, 'cable-intel'), driver]);
  }),
  step('the mixer', async () => {
    const engine = fs.readdirSync(at('native/cue')).filter((f) => f.endsWith('.swift') && f !== 'Cue.swift').map((f) => at('native/cue', f));
    await run('swiftc', ['-Onone', '-suppress-warnings', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macosx15.0`, ...engine, at('test/cue.swift'), '-o', path.join(dir, 'mixer')]);
    return run(path.join(dir, 'mixer'), []);
  }),
]).then(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
});
