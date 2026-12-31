// Builds Pane's native helpers:
//   native/pane-files    Tweak's (and Plugin's), from native/pane-files.swift
//   native/pane-pointer  Pointer's, from native/pane-pointer.m
//   native/pane-grab     Grab's, from native/pane-grab.m
//   native/pane-pulse    Pulse's, from native/pane-pulse.m
//   native/pane-hide    Hide's, from native/pane-hide.m
//   native/pane-cue      Cue's sound engine, from native/cue/*.swift
//   native/PaneCable.driver  the virtual audio cable Cue can install, from native/cable/
//
//   node scripts/native.js          builds the ones whose source is newer than the binary
//   node scripts/native.js --force  always builds
// npm run package runs this first. On a Mac it needs Xcode or the Command Line Tools (swiftc, clang).
//
// On Windows the same helpers come from native/win/*.cs, plus pane-desk (what Pane asks Windows while it runs).
// They speak the same way as the Mac ones, so the rest of Pane doesn't care which it's talking to. They're built
// with the C# compiler every Windows has (part of .NET Framework 4) and the Windows SDK's list of Windows' own types.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const at = (name) => path.join(root, 'native', name);
// The oldest macOS the helpers run on. Said out loud, or they'd need whatever macOS they were built on.
const OLDEST = '15.0';
const ARCH = process.arch === 'arm64' ? 'arm64' : 'x86_64';
const MAC = {
  'pane-files': { src: at('pane-files.swift'), make: (src, out) => ['swiftc', ['-O', '-suppress-warnings', '-target', `${ARCH}-apple-macosx${OLDEST}`, src, '-o', out]] },
  'pane-pointer': { src: at('pane-pointer.m'), make: (src, out) => ['clang', ['-O2', '-fobjc-arc', '-w', `-mmacosx-version-min=${OLDEST}`, '-framework', 'AppKit', '-framework', 'IOKit', src, '-o', out]] },
  'pane-grab': { src: at('pane-grab.m'), make: (src, out) => ['clang', ['-O2', '-fobjc-arc', '-w', `-mmacosx-version-min=${OLDEST}`, '-framework', 'AppKit', '-framework', 'ImageIO', '-framework', 'UniformTypeIdentifiers', src, '-o', out]] },
  'pane-pulse': { src: at('pane-pulse.m'), make: (src, out) => ['clang', ['-O2', '-fobjc-arc', '-w', `-mmacosx-version-min=${OLDEST}`, '-framework', 'AppKit', '-framework', 'Carbon', src, '-o', out]] },
  'pane-hide': { src: at('pane-hide.m'), make: (src, out) => ['clang', ['-O2', '-fobjc-arc', '-w', `-mmacosx-version-min=${OLDEST}`, '-framework', 'AppKit', '-framework', 'QuartzCore', '-framework', 'ScreenCaptureKit', '-framework', 'CoreMedia', '-framework', 'CoreVideo', '-framework', 'IOSurface', src, '-o', out]] },
  'pane-cue': {
    src: fs.readdirSync(at('cue')).filter((f) => f.endsWith('.swift')).map((f) => at(`cue/${f}`)),
    make: (src, out) => ['swiftc', ['-O', '-wmo', '-suppress-warnings', '-target', `${ARCH}-apple-macosx${OLDEST}`, ...src, '-o', out]],
  },
  // A folder, not a program: macOS's audio service loads it. For both chips, since macOS may run a driver as either.
  'PaneCable.driver': {
    src: [at('cable/PaneCable.c'), at('cable/Info.plist'), path.join(root, 'assets', 'icon.icns')],
    is: 'Contents/MacOS/PaneCable',
    make([c, plist, icon], out) {
      const inside = (f) => path.join(out, 'Contents', f);
      fs.rmSync(out, { recursive: true, force: true });
      for (const d of ['MacOS', 'Resources']) fs.mkdirSync(inside(d), { recursive: true });
      fs.copyFileSync(plist, inside('Info.plist'));
      fs.copyFileSync(icon, inside('Resources/icon.icns'));
      execFileSync('clang', ['-bundle', '-O2', '-w', '-fvisibility=hidden', '-arch', 'arm64', '-arch', 'x86_64', `-mmacosx-version-min=${OLDEST}`,
        '-framework', 'CoreAudio', '-framework', 'CoreFoundation', c, '-o', inside('MacOS/PaneCable')], { stdio: 'inherit' });
      return ['codesign', ['--force', '--sign', '-', out]];
    },
  },
};

// ---------- Windows ----------
const NET = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET');
// Windows' own types, all in one file. It comes with the Windows SDK (part of Visual Studio, and on GitHub's machines).
const winmd = () => {
  const dir = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'UnionMetadata');
  const found = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((v) => /^10\./.test(v)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map((v) => path.join(dir, v, 'Windows.winmd')).find((f) => fs.existsSync(f));
  if (!found) throw new Error('This needs the Windows 10 or 11 SDK, for Windows.winmd.');
  return found;
};
const facade = (name) => { // System.Runtime and friends, which Windows' own types are written against
  const dir = path.join(NET, 'assembly', 'GAC_MSIL', name);
  return fs.existsSync(dir) ? path.join(dir, fs.readdirSync(dir)[0], `${name}.dll`) : `${name}.dll`;
};
const csc = (refs, ...more) => (src, out) => {
  const all = [...new Set(['System.dll', 'System.Core.dll', 'System.Web.Extensions.dll', 'Microsoft.CSharp.dll', ...refs])].map((r) => {
    if (r === 'WINRT') return null;
    const wpf = path.join(NET, 'Framework64', 'v4.0.30319', 'WPF', r);
    return fs.existsSync(wpf) ? wpf : r;
  }).filter(Boolean);
  if (refs.includes('WINRT')) {
    all.push('System.Runtime.WindowsRuntime.dll', ...['System.Runtime', 'System.Threading.Tasks', 'System.IO', 'System.Collections', 'System.Runtime.InteropServices.WindowsRuntime'].map(facade));
    all.push(winmd());
  }
  return [path.join(NET, 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:winexe', '/platform:x64', '/unsafe', '/optimize+', '/nowarn:1701,1702,0169,0649,0414', '/utf8output',
    ...all.map((r) => `/r:${r}`), `/win32manifest:${at('win/pane.manifest')}`, `/out:${out}`, at('win/Common.cs'), ...more.map((m) => (m.startsWith('/') ? m : at(m))), src]];
};
const WPF = ['PresentationCore.dll', 'WindowsBase.dll', 'System.Xaml.dll'];
const WIN = {
  'pane-desk': { src: at('win/PaneDesk.cs'), make: csc(['WINRT', 'System.Management.dll']) },
  'pane-files': { src: at('win/PaneFiles.cs'), also: at('win/Movie.cs'), make: csc(['WINRT', ...WPF, 'UIAutomationClient.dll', 'UIAutomationTypes.dll'], 'win/Movie.cs') },
  'pane-pointer': { src: at('win/PanePointer.cs'), make: csc([]) },
  'pane-grab': { src: at('win/PaneGrab.cs'), make: csc(['System.Windows.Forms.dll', 'System.Drawing.dll']) },
  'pane-pulse': { src: at('win/PanePulse.cs'), make: csc([]) },
<<<<<<< Updated upstream
  'pane-cue': { src: at('win/PaneCue.cs'), make: csc([]) },
=======
  'pane-hide': { src: at('win/PaneHide.cs'), make: csc(['System.Windows.Forms.dll', 'System.Drawing.dll']) },
>>>>>>> Stashed changes
};
const HELPERS = process.platform === 'win32' ? WIN : MAC;
const EXE = process.platform === 'win32' ? '.exe' : '';

function buildOne(name, { force = false, quiet = false } = {}) {
  const { src, also, make, is = '' } = HELPERS[name], out = at(name + EXE), made = path.join(out, is);
  const from = EXE ? [src, at('win/Common.cs'), ...(also ? [also] : [])] : [].concat(src);
  const fresh = fs.existsSync(made) && from.every((f) => fs.statSync(made).mtimeMs >= fs.statSync(f).mtimeMs);
  if (fresh && !force) return out;
  // Built beside its place and moved in, so a helper that's running isn't written over.
  const tmp = EXE ? at(`${name}.new.exe`) : `${out}.new`;
  execFileSync(...make(src, tmp), { stdio: quiet ? 'ignore' : 'inherit' });
  if (EXE || is) fs.rmSync(out, { recursive: true, force: true });
  fs.renameSync(tmp, out);
  if (!quiet) console.log(`Built ${path.relative(root, out)}`);
  return out;
}
// Every one is tried before giving up, so one run says everything that's wrong.
function build(opts) {
  const failed = [];
  const out = Object.keys(HELPERS).map((name) => { try { return buildOne(name, opts); } catch (err) { failed.push(name); return null; } });
  if (failed.length) throw new Error(`Couldn't build ${failed.join(', ')}`);
  return out;
}

// Pane-Setup.exe before Pane is put in it (see native/win/Setup.cs and scripts/package.js), with Pane's version on it.
function buildSetup(out, version) {
  const icon = path.join(root, 'assets', 'icon.ico'), info = `${out}.cs`, full = [...version.split('.'), '0', '0', '0'].slice(0, 4).join('.');
  fs.writeFileSync(info, `[assembly: System.Reflection.AssemblyVersion("${full}")]\n[assembly: System.Reflection.AssemblyFileVersion("${full}")]\n[assembly: System.Reflection.AssemblyInformationalVersion("${version}")]\n`);
  try {
    const [cmd, args] = csc(['PresentationFramework.dll', ...WPF, 'System.IO.Compression.dll'], `/win32icon:${icon}`, `/resource:${icon},icon.ico`)(at('win/Setup.cs'), out);
    execFileSync(cmd, [...args, info], { stdio: 'inherit' });
  } finally { fs.rmSync(info, { force: true }); }
  return out;
}

if (require.main === module) build({ force: process.argv.includes('--force') });
module.exports = { build, buildOne, buildSetup };
