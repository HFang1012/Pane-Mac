// Builds Pane's native helpers:
//   native/pane-files    Tweak's (and Plugin's), from native/pane-files.swift
//   native/pane-pointer  Pointer's, from native/pane-pointer.m
//   native/pane-grab     Grab's, from native/pane-grab.m
//   native/pane-pulse     Pulse's, from native/pane-pulse.m
//
//   node scripts/native.js          builds the ones whose source is newer than the binary
//   node scripts/native.js --force  always builds
// npm run package runs this first. Needs Xcode or the Command Line Tools (swiftc, clang).
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const at = (name) => path.join(root, 'native', name);
// The oldest macOS the helpers run on. Said out loud, or they'd need whatever macOS they were built on.
const OLDEST = '15.0';
const ARCH = process.arch === 'arm64' ? 'arm64' : 'x86_64';
const HELPERS = {
  'pane-files': { src: at('pane-files.swift'), make: (src, out) => ['swiftc', ['-O', '-suppress-warnings', '-target', `${ARCH}-apple-macosx${OLDEST}`, src, '-o', out]] },
  'pane-pointer': { src: at('pane-pointer.m'), make: (src, out) => ['clang', ['-O2', '-fobjc-arc', '-w', `-mmacosx-version-min=${OLDEST}`, '-framework', 'AppKit', '-framework', 'IOKit', src, '-o', out]] },
  'pane-grab': { src: at('pane-grab.m'), make: (src, out) => ['clang', ['-O2', '-fobjc-arc', '-w', `-mmacosx-version-min=${OLDEST}`, '-framework', 'AppKit', '-framework', 'ImageIO', '-framework', 'UniformTypeIdentifiers', src, '-o', out]] },
  'pane-pulse': { src: at('pane-pulse.m'), make: (src, out) => ['clang', ['-O2', '-fobjc-arc', '-w', `-mmacosx-version-min=${OLDEST}`, '-framework', 'AppKit', '-framework', 'Carbon', src, '-o', out]] },
};

function buildOne(name, { force = false, quiet = false } = {}) {
  const { src, make } = HELPERS[name], out = at(name);
  const fresh = fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(src).mtimeMs;
  if (fresh && !force) return out;
  // Built beside its place and moved in, so a helper that's running isn't written over.
  const tmp = `${out}.new`;
  execFileSync(...make(src, tmp), { stdio: quiet ? 'ignore' : 'inherit' });
  fs.renameSync(tmp, out);
  if (!quiet) console.log(`Built ${path.relative(root, out)}`);
  return out;
}
const build = (opts) => Object.keys(HELPERS).map((name) => buildOne(name, opts));

if (require.main === module) build({ force: process.argv.includes('--force') });
module.exports = { build, buildOne };
