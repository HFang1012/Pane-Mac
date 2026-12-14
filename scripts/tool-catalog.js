// What each downloadable tool is made of: { <id>: [{ name, size, sha }] } for the folders in tools/.
// package.js writes it into the app, so Pane can tell a good download from a bad one (see toolbox.js).
// A working copy of Pane reads it straight from tools/.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const okName = (s) => /^[\w-]+(\.[\w-]+)+$/.test(s); // a plain file name: tools are flat folders
function readCatalog(root) {
  const out = {};
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    out[d.name] = fs.readdirSync(path.join(root, d.name)).filter(okName).sort().map((name) => {
      const buf = fs.readFileSync(path.join(root, d.name, name));
      return { name, size: buf.length, sha: crypto.createHash('sha256').update(buf).digest('hex') };
    });
  }
  return out;
}

module.exports = { readCatalog };
