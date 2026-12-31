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
// Both systems' hooks also learn two things (see patchFn): the fn key, which stock uiohook-napi drops, and keys that
// Pane takes for itself while fn is held, so fn+J never types a j in the app you're in.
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
// Fn: told as a key of its own (0x0E63), and as `fnKey` on every key event. It has no bit in libuiohook's 16-bit mask,
// so it has Scroll Lock's, which nobody here asks about. A Mac says when fn moves. On Windows most keyboards keep Fn
// to themselves; the ones that send it send this scan code, with no key of its own (vkFF).
// Taken keys: `take([key | mods << 16, …])` (1 Ctrl, 2 Alt, 4 Shift, 8 ⌘ or Win) are told to Pane but not to
// apps, press and release, whenever fn is held with exactly those.
const FN = `
// Pane: fn, and the keys that are Pane's while it's held.
#define VC_FN 0x0E63
#define MASK_FN (1 << 15)
static volatile uint32_t pane_taken[16];
static volatile int pane_taken_count = 0;
static uint16_t pane_eaten[8]; // pressed and taken, so the release is too
void pane_take(const uint32_t *keys, int count) {
    pane_taken_count = 0;
    for (int i = 0; i < count && i < 16; i++) pane_taken[i] = keys[i];
    pane_taken_count = count < 16 ? count : 16;
}
static void pane_pressed(uiohook_event *e) {
    if (!(e->mask & MASK_FN)) return;
    uint32_t mods = (e->mask & (MASK_CTRL) ? 1 : 0) | (e->mask & (MASK_ALT) ? 2 : 0) | (e->mask & (MASK_SHIFT) ? 4 : 0) | (e->mask & (MASK_META) ? 8 : 0);
    for (int i = 0; i < pane_taken_count; i++) {
        if (pane_taken[i] != (e->data.keyboard.keycode | mods << 16)) continue;
        e->reserved = 0x01;
        int slot = 0;
        for (int j = 0; j < 8; j++) { if (pane_eaten[j] == e->data.keyboard.keycode) return; if (!pane_eaten[j]) slot = j; }
        pane_eaten[slot] = e->data.keyboard.keycode;
        return;
    }
}
static void pane_released(uiohook_event *e) {
    for (int j = 0; j < 8; j++) if (pane_eaten[j] && pane_eaten[j] == e->data.keyboard.keycode) { pane_eaten[j] = 0; e->reserved = 0x01; }
}
`;
// One exact change to one of uiohook-napi's files.
function change(file, src, from, to) {
  if (src.split(from).length !== 2) throw new Error(`Couldn't find "${from.trim().split('\n')[0]}" once in ${file}; uiohook-napi changed, so check this script.`);
  return src.replace(from, () => to);
}
const addonFile = path.join(pkg, 'src', 'lib', 'addon.c');
function patchAddon() {
  let src = fs.readFileSync(addonFile, 'utf8').replace(/\r\n/g, '\n');
  if (!src.includes('pane_take')) {
    const put = (from, to) => { src = change(addonFile, src, from, to); };
    put('napi_value uiohook_to_js_event(napi_env env, uiohook_event* event) {', `void pane_take(const uint32_t *keys, int count);
napi_value AddonTake(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value list;
  uint32_t n = 0, keys[16];
  if (napi_get_cb_info(env, info, &argc, &list, NULL, NULL) != napi_ok || argc < 1 || napi_get_array_length(env, list, &n) != napi_ok) return NULL;
  if (n > 16) n = 16;
  for (uint32_t i = 0; i < n; i++) {
    napi_value v;
    if (napi_get_element(env, list, i, &v) != napi_ok || napi_get_value_uint32(env, v, &keys[i]) != napi_ok) return NULL;
  }
  pane_take(keys, (int) n);
  return NULL;
}

napi_value uiohook_to_js_event(napi_env env, uiohook_event* event) {`);
    put('    napi_property_descriptor descriptors[] = {\n      { "type",     NULL, NULL, NULL, NULL, e_type,     napi_enumerable, NULL },\n      { "time",     NULL, NULL, NULL, NULL, e_time,     napi_enumerable, NULL },\n      { "altKey",   NULL, NULL, NULL, NULL, e_altKey,   napi_enumerable, NULL },\n      { "ctrlKey",  NULL, NULL, NULL, NULL, e_ctrlKey,  napi_enumerable, NULL },\n      { "metaKey",  NULL, NULL, NULL, NULL, e_metaKey,  napi_enumerable, NULL },\n      { "shiftKey", NULL, NULL, NULL, NULL, e_shiftKey, napi_enumerable, NULL },\n      { "keycode",',
      '    napi_value e_fnKey;\n    status = napi_get_boolean(env, (event->mask & (1 << 15)) != 0, &e_fnKey);\n    NAPI_FATAL_IF_FAILED(status, "uiohook_to_js_event", "napi_get_boolean");\n\n    napi_property_descriptor descriptors[] = {\n      { "type",     NULL, NULL, NULL, NULL, e_type,     napi_enumerable, NULL },\n      { "time",     NULL, NULL, NULL, NULL, e_time,     napi_enumerable, NULL },\n      { "altKey",   NULL, NULL, NULL, NULL, e_altKey,   napi_enumerable, NULL },\n      { "ctrlKey",  NULL, NULL, NULL, NULL, e_ctrlKey,  napi_enumerable, NULL },\n      { "metaKey",  NULL, NULL, NULL, NULL, e_metaKey,  napi_enumerable, NULL },\n      { "shiftKey", NULL, NULL, NULL, NULL, e_shiftKey, napi_enumerable, NULL },\n      { "fnKey",    NULL, NULL, NULL, NULL, e_fnKey,    napi_enumerable, NULL },\n      { "keycode",');
    put('  status = napi_add_env_cleanup_hook(', `  status = napi_create_function(env, NULL, 0, AddonTake, NULL, &export_fn);
  NAPI_FATAL_IF_FAILED(status, "NAPI_MODULE_INIT", "napi_create_function");
  status = napi_set_named_property(env, exports, "take", export_fn);
  NAPI_FATAL_IF_FAILED(status, "NAPI_MODULE_INIT", "napi_set_named_property");

  status = napi_add_env_cleanup_hook(`);
    fs.writeFileSync(addonFile, src);
  }
  return src;
}
// The same words are in both systems' input_hook.c: the event is told, then may be kept from apps.
function patchFn(src) {
  if (src.includes('pane_taken')) return src;
  const put = (from, to) => { src = change(hookFile, src, from, to); };
  put(WIN ? 'static void process_key_pressed(KBDLLHOOKSTRUCT *kbhook) {' : 'static inline void process_key_pressed(uint64_t timestamp, CGEventRef event_ref) {',
    WIN ? `${FN}
static bool pane_is_fn(KBDLLHOOKSTRUCT *k) { return k->vkCode == 0xFF && (k->scanCode & 0xFF) == 0x63 && (k->flags & LLKHF_EXTENDED); }
static void process_key_pressed(KBDLLHOOKSTRUCT *kbhook) {
    if (pane_is_fn(kbhook)) { set_modifier_mask(MASK_FN); }` : `${FN}
static inline void process_key_pressed(uint64_t timestamp, CGEventRef event_ref) {
    if (!(CGEventGetFlags(event_ref) & kCGEventFlagMaskSecondaryFn)) { unset_modifier_mask(MASK_FN); }`);
  put(WIN ? 'static void process_key_released(KBDLLHOOKSTRUCT *kbhook) {' : 'static inline void process_key_released(uint64_t timestamp, CGEventRef event_ref) {',
    WIN ? `static void process_key_released(KBDLLHOOKSTRUCT *kbhook) {
    if (pane_is_fn(kbhook)) { unset_modifier_mask(MASK_FN); }` : `static inline void process_key_released(uint64_t timestamp, CGEventRef event_ref) {
    if (!(CGEventGetFlags(event_ref) & kCGEventFlagMaskSecondaryFn)) { unset_modifier_mask(MASK_FN); }`);
  put(`key pressed event.
    dispatch_event(&event);
`, `key pressed event.
    dispatch_event(&event);
    pane_pressed(&event);
`);
  put(`key released event.
    dispatch_event(&event);
`, `key released event.
    dispatch_event(&event);
    pane_released(&event);
`);
  if (WIN) {
    src = src.replace(/(un)?set_modifier_mask\(MASK_SCROLL_LOCK\);/g, '(void) 0;');
    const code = 'event.data.keyboard.keycode = keycode_to_scancode(kbhook->vkCode, kbhook->flags);';
    if (src.split(code).length !== 3) throw new Error(`Couldn't find where ${hookFile} names a key; uiohook-napi changed, so check this script.`);
    src = src.replaceAll(code, 'event.data.keyboard.keycode = pane_is_fn(kbhook) ? VC_FN : keycode_to_scancode(kbhook->vkCode, kbhook->flags);');
    put('static void pane_sync_modifiers(DWORD own) {', 'static void pane_sync_modifiers(DWORD own) {\n    if (own != 0xFF && GetAsyncKeyState(0xFF) >= 0) { unset_modifier_mask(1 << 15); }');
  } else {
    // An event nothing was told about must not share the fate of the last one that was taken.
    put('    // Get the event class.\n    switch (type) {\n        case kCGEventKeyDown:', '    event.reserved = 0x00;\n\n    // Get the event class.\n    switch (type) {\n        case kCGEventKeyDown:');
    put('    } else if (keycode == kVK_CapsLock) {\n        if (current_modifiers', `    } else if (keycode == kVK_Function) {
        if (event_mask & kCGEventFlagMaskSecondaryFn) {
            set_modifier_mask(MASK_FN);
            process_key_pressed(timestamp, event_ref);
        } else {
            unset_modifier_mask(MASK_FN);
            process_key_released(timestamp, event_ref);
        }
    } else if (keycode == kVK_CapsLock) {\n        if (current_modifiers`);
  }
  return src;
}
const helperFile = path.join(pkg, 'libuiohook', 'src', 'darwin', 'input_helper.c');
function patchTable() {
  let src = fs.readFileSync(helperFile, 'utf8');
  const row = /\/\*  63 \*\/(\s*)\{ VC_UNDEFINED, /;
  if (row.test(src)) { src = src.replace(row, '/*  63 */$1{ 0x0E63,       '); fs.writeFileSync(helperFile, src); }
  if (!/\/\*  63 \*\/\s*\{ 0x0E63/.test(src)) throw new Error(`Couldn't name the fn key in ${helperFile}; uiohook-napi changed, so check this script.`);
  return src;
}
const hashOf = (...parts) => crypto.createHash('sha256').update(parts.join('\n')).digest('hex');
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
  }
  src = patchFn(src);
  fs.writeFileSync(hookFile, src);
  return hashOf(src, patchAddon());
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
  src = patchFn(src.slice(0, start) + mask + src.slice(end));
  fs.writeFileSync(hookFile, src);
  return hashOf(src, patchAddon(), patchTable());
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
