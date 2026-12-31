// Pane Cable: the virtual audio cable that carries Cue into a call. It's Pane's own (native/cable/PaneCable.c), and
// macOS loads it from a folder that belongs to the system, so putting it there or taking it out asks for your password.
// macOS asks, in its own window: Pane never sees it.
const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const HAL = '/Library/Audio/Plug-Ins/HAL', PLACE = `${HAL}/PaneCable.driver`;
const versionOf = (dir) => {
  try { return Number(/<key>CFBundleVersion<\/key>\s*<string>([\d.]+)<\/string>/.exec(fs.readFileSync(path.join(dir, 'Contents', 'Info.plist'), 'utf8'))[1]) || 0; } catch { return 0; }
};
const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// Its version on this Mac, or 0.
const installed = () => versionOf(PLACE);

// macOS's audio service only looks for new devices as it starts, so it's started over. Sound stops for a moment.
const RESTART = '/usr/bin/killall -9 coreaudiod || true';
// Copied to a place only the system can write to, checked there, and only then moved in.
const putIn = (from) => {
  const sum = crypto.createHash('sha256').update(fs.readFileSync(path.join(from, 'Contents', 'MacOS', 'PaneCable'))).digest('hex');
  return `set -e
umask 022
/bin/mkdir -p ${quote(HAL)}
T=$(/usr/bin/mktemp -d /Library/Audio/Plug-Ins/.pane-cable.XXXXXX)
trap '/bin/rm -rf "$T"' EXIT
/bin/cp -R ${quote(from)} "$T/PaneCable.driver"
[ "$(/usr/bin/shasum -a 256 "$T/PaneCable.driver/Contents/MacOS/PaneCable" | /usr/bin/cut -c1-64)" = ${sum} ]
/usr/bin/xattr -cr "$T/PaneCable.driver"
/usr/sbin/chown -R root:wheel "$T/PaneCable.driver"
/bin/chmod -R u=rwX,go=rX "$T/PaneCable.driver"
/bin/rm -rf ${quote(PLACE)}
/bin/mv "$T/PaneCable.driver" ${quote(PLACE)}
${RESTART}`;
};
const takeOut = () => `/bin/rm -rf ${quote(PLACE)}
${RESTART}`;

// Runs it as the system, once macOS has asked for your password.
function asAdmin(script, prompt) {
  const inner = script.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return new Promise((done) => {
    execFile('osascript', ['-e', `do shell script "${inner}" with prompt "${prompt}" with administrator privileges`], (err, _out, said) => {
      if (!err) done({ ok: true });
      else if (/-128\b/.test(said)) done({ ok: false, cancelled: true });
      else done({ ok: false, error: said.trim() || err.message });
    });
  });
}
const install = (from) => asAdmin(putIn(from), 'Pane wants to add its audio cable, so calls can hear Cue.');
const remove = () => asAdmin(takeOut(), 'Pane wants to take its audio cable out.');

module.exports = { PLACE, versionOf, installed, install, remove, scripts: { putIn, takeOut } };
