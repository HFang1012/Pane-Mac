// Rebuilds the key hook (uiohook-napi) so mouse movement and scrolling never wake Pane.
//
// Stock uiohook-napi asks macOS for every mouse-moved, dragged and scroll event as well as keys and
// clicks, and hands each one to JavaScript. Pane only listens for keys and clicks, so moving the mouse
// cost CPU for nothing. This takes those events out of the hook's CGEventTap mask, so macOS doesn't
// send them at all, then builds the addon and puts it where uiohook-napi loads it from (its own
// prebuilds/<system>-<arch> folder, which scripts/package.js copies into the app).
//
// On Windows the hook is asked about every event whatever it wants, so there it lets movement and scrolling
// straight past instead of handing them to JavaScript. Three more things are put right there (see patchWindows).
//
//   node scripts/uiohook.js          patches and builds if the shipped addon isn't the patched one
//   node scripts/uiohook.js --force  always builds
// Runs after every npm install / npm ci (package.json "postinstall"), and again from npm run package.
// The addon uses N-API, so one build works in Node and in every Electron version. Needs Xcode or the
// Command Line Tools, like scripts/native.js; on Windows, Visual Studio's C++ tools. Without those an install on
// Windows still works, with the addon as it came, but a packaged Pane is never made with that one.
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkg = path.join(root, 'node_modules', 'uiohook-napi');
const WIN = process.platform === 'win32';
const hookFile = path.join(pkg, 'libuiohook', 'src', WIN ? 'windows' : 'darwin', 'input_hook.c');
const out = path.join(pkg, 'prebuilds', `${process.platform}-${process.arch}`, 'uiohook-napi.node');
const stamp = path.join(pkg, `.pane-hook-${process.arch}`); // hash of the patched source the addon was built from

// The event types Pane never listens for. Each is one "CGEventMaskBit(...) |" term in the mask.
const DROPPED = ['kCGEventLeftMouseDragged', 'kCGEventRightMouseDragged', 'kCGEventOtherMouseDragged', 'kCGEventMouseMoved', 'kCGEventScrollWheel'];

// Windows:
//  - Movement and scrolling are passed on at once.
//  - AltGr (the right Alt of many keyboards) sends a left Ctrl of its own just before itself. You didn't press
//    that, so it isn't told. Nor is the key that does nothing, which Pane presses to keep a menu shut (vkE8).
//  - The hook only counts keys it sees go down and up. The lock screen, a password prompt and an administrator's
//    window hide keys from it, so after Win+L it would think the Windows key was held for good. Every event now
//    looks at which of those keys are really down.
const SYNC = `
// Pane: which modifiers are really down, but for the one this event is about.
static bool pane_altgr = false;
static void pane_sync_modifiers(DWORD own) {
    static const struct { int vk; unsigned short int mask; } keys[] = {
        { VK_LSHIFT, MASK_SHIFT_L }, { VK_RSHIFT, MASK_SHIFT_R }, { VK_LCONTROL, MASK_CTRL_L }, { VK_RCONTROL, MASK_CTRL_R },
        { VK_LMENU, MASK_ALT_L }, { VK_RMENU, MASK_ALT_R }, { VK_LWIN, MASK_META_L }, { VK_RWIN, MASK_META_R },
    };
    for (int i = 0; i < 8; i++) {
        if ((DWORD) keys[i].vk == own) continue;
        if (GetAsyncKeyState(keys[i].vk) < 0 && !(keys[i].vk == VK_LCONTROL && pane_altgr)) { set_modifier_mask(keys[i].mask); }
        else { unset_modifier_mask(keys[i].mask); }
    }
}
`;
function patchWindows() {
  let src = fs.readFileSync(hookFile, 'utf8');
  if (!src.includes('pane_sync_modifiers')) {
    const put = (from, to) => {
      if (src.split(from).length !== 2) throw new Error(`Couldn't find "${from.trim().split('\n')[0]}" once in ${hookFile}; uiohook-napi changed, so check this script.`);
      src = src.replace(from, () => to);
    };
    src = src.replace(/\r\n/g, '\n');
    put(`    if (is_blocked_by_uipi) {
        initialize_modifiers();
        is_blocked_by_uipi = false;
    }
    return current_modifiers;`, '    return current_modifiers;');
    put('LRESULT CALLBACK keyboard_hook_event_proc(int nCode, WPARAM wParam, LPARAM lParam) {\n    KBDLLHOOKSTRUCT *kbhook = (KBDLLHOOKSTRUCT *) lParam;\n', `${SYNC}
LRESULT CALLBACK keyboard_hook_event_proc(int nCode, WPARAM wParam, LPARAM lParam) {
    KBDLLHOOKSTRUCT *kbhook = (KBDLLHOOKSTRUCT *) lParam;
    if (nCode >= 0 && kbhook->scanCode == 0x21D) pane_altgr = !(kbhook->flags & LLKHF_UP);
    if (nCode < 0 || kbhook->scanCode == 0x21D || kbhook->vkCode == 0xE8) return CallNextHookEx(keyboard_event_hhook, nCode, wParam, lParam);
    pane_sync_modifiers(kbhook->vkCode);
`);
    put('    MSLLHOOKSTRUCT *mshook = (MSLLHOOKSTRUCT *) lParam;\n', `    MSLLHOOKSTRUCT *mshook = (MSLLHOOKSTRUCT *) lParam;
    if (nCode < 0 || wParam == WM_MOUSEMOVE || wParam == WM_MOUSEWHEEL || wParam == WM_MOUSEHWHEEL) return CallNextHookEx(mouse_event_hhook, nCode, wParam, lParam);
    pane_sync_modifiers(0);
`);
    fs.writeFileSync(hookFile, src);
  }
  return crypto.createHash('sha256').update(src).digest('hex');
}

function patch() {
  if (WIN) return patchWindows();
  let src = fs.readFileSync(hookFile, 'utf8');
  const start = src.indexOf('CGEventMask event_mask =');
  const end = src.indexOf(';', start);
  if (start < 0 || end < 0) throw new Error(`Couldn't find the event mask in ${hookFile}; uiohook-napi changed, so check this script.`);
  let mask = src.slice(start, end);
  for (const type of DROPPED) {
    const term = new RegExp(`CGEventMaskBit\\(${type}\\)\\s*\\|\\s*`);
    if (term.test(mask)) mask = mask.replace(term, '');
    else if (mask.includes(type)) throw new Error(`Couldn't take ${type} out of the event mask in ${hookFile}.`);
  }
  if (!mask.includes('kCGEventKeyDown') || !mask.includes('kCGEventLeftMouseDown')) {
    throw new Error(`The patched event mask lost keys or clicks:\n${mask}`);
  }
  src = src.slice(0, start) + mask + src.slice(end);
  fs.writeFileSync(hookFile, src);
  return crypto.createHash('sha256').update(src).digest('hex');
}

// node-gyp: npm passes its own copy's path to install scripts; otherwise use the one npm ships with.
function nodeGyp() {
  const candidates = [
    process.env.npm_config_node_gyp,
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'node_modules', 'node-gyp', 'bin', 'node-gyp.js'), // Windows
    path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'node_modules', 'node-gyp', 'bin', 'node-gyp.js'),
  ];
  const found = candidates.find((p) => p && fs.existsSync(p));
  if (!found) throw new Error("Couldn't find node-gyp to build the key hook (it comes with npm).");
  return found;
}

function build({ force = false, quiet = false } = {}) {
  if (!WIN && process.platform !== 'darwin') return null;
  if (!fs.existsSync(hookFile)) throw new Error('uiohook-napi is missing its libuiohook source; run npm ci.');
  const hash = patch();
  const fresh = fs.existsSync(out) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8').trim() === hash;
  if (fresh && !force) return out;
  execFileSync(process.execPath, [nodeGyp(), 'rebuild', '--release'], { cwd: pkg, stdio: quiet ? 'ignore' : 'inherit' });
  const built = path.join(pkg, 'build', 'Release', 'uiohook_napi.node');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.copyFileSync(built, out);
  fs.writeFileSync(stamp, `${hash}\n`);
  // node-gyp-build would load build/Release first; leaving only the prebuild keeps one copy, in one place.
  fs.rmSync(path.join(pkg, 'build'), { recursive: true, force: true });
  if (!quiet) console.log(`Built ${path.relative(root, out)} without mouse-move and scroll events`);
  return out;
}

if (require.main === module) {
  try {
    build({ force: process.argv.includes('--force') });
  } catch (err) {
    console.error(err.message);
    if (WIN && process.env.npm_lifecycle_event === 'postinstall' && !process.env.CI) console.error('Pane will use the key hook as it came: it works, but mouse movement keeps it busy.');
    else process.exit(1);
  }
}
module.exports = { build, out };
