// The key hook on Windows, once patched (scripts/uiohook.js). Windows only: it presses real keys.
//   node test/hook.js
const { uIOhook, UiohookKey: K } = require('uiohook-napi');
const { execFileSync } = require('child_process');
if (process.platform !== 'win32') { console.log('Windows only.'); process.exit(0); }
const heard = [];
for (const type of ['keydown', 'keyup', 'mousedown', 'mouseup', 'mousemove', 'wheel']) uIOhook.on(type, (e) => heard.push({ ...e, type }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const must = (ok, why) => { if (!ok) throw new Error(`${why}; heard ${JSON.stringify(heard)}`); };
// user32 itself, for what the hook's own keyTap can't press: scan codes, the mouse.
const press = (code) => execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -Name U -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr x); [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, int d, UIntPtr e); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);'; ${code}`]);
const tests = {
  async 'a key with Ctrl'() {
    uIOhook.keyTap(K.F13, [K.Ctrl]);
    await wait(300);
    const d = heard.find((e) => e.type === 'keydown' && e.keycode === K.F13);
    must(d?.ctrlKey && !d.altKey, 'F13 should come with Ctrl');
  },
  async 'Ctrl let go again'() {
    uIOhook.keyTap(K.F13);
    await wait(300);
    must(heard.some((e) => e.type === 'keydown' && e.keycode === K.F13 && !e.ctrlKey), 'F13 should come alone');
  },
  async 'moving and scrolling aren’t told, clicks are'() {
    press('[W.U]::SetCursorPos(300, 300); 1..20 | % { [W.U]::mouse_event(1, 3, 2, 0, [UIntPtr]::Zero) }; [W.U]::mouse_event(0x800, 0, 0, 120, [UIntPtr]::Zero); [W.U]::mouse_event(0x20, 0, 0, 0, [UIntPtr]::Zero); [W.U]::mouse_event(0x40, 0, 0, 0, [UIntPtr]::Zero)');
    await wait(400);
    must(!heard.some((e) => e.type === 'mousemove' || e.type === 'wheel'), 'moves got through');
    must(heard.some((e) => e.type === 'mousedown' && e.button === 3) && heard.some((e) => e.type === 'mouseup'), 'the middle click should be told');
  },
  async 'the key that does nothing isn’t told'() {
    press('[W.U]::keybd_event(0xE8, 0, 0, [UIntPtr]::Zero); [W.U]::keybd_event(0xE8, 0, 2, [UIntPtr]::Zero)');
    await wait(300);
    must(!heard.length, 'vkE8 got through');
  },
};
(async () => {
  let bad = 0;
  uIOhook.start();
  await wait(500);
  for (const [name, fn] of Object.entries(tests)) {
    heard.length = 0;
    try { await fn(); console.log(`ok    hook: ${name}`); } catch (e) { bad++; console.log(`FAIL  hook: ${name}: ${e.message.slice(0, 900)}`); }
  }
  uIOhook.stop();
  process.exit(bad ? 1 : 0);
})();
