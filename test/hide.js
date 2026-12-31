// Is anything Hide covers in a screen share? Asks macOS, with the real helper (native/pane-hide). Mac only, and it
// needs Screen Recording for whatever runs it. Silent, and leaves the pointer and the app in front alone; a small striped window shows for
// about half a minute in the bottom left corner.
//   node test/hide.js
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
if (process.platform !== 'darwin') { console.log('Only on a Mac.'); process.exit(0); }
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });
const eye = path.join(out, 'hide-eye');
execFileSync('swiftc', ['-O', '-suppress-warnings', path.join(__dirname, 'hide.swift'), '-o', eye], { stdio: 'inherit' });
process.exit(spawnSync(eye, [require('../scripts/native.js').buildOne('pane-hide'), out], { stdio: 'inherit', timeout: 120000 }).status ?? 1);
