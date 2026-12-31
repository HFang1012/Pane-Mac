// The key hook on Windows, once patched (scripts/uiohook.js). Windows only: it presses real keys.
//   node test/hook.js
const { uIOhook, UiohookKey: K } = require('uiohook-napi');
const { execFileSync } = require('child_process');
const take = process.platform === 'win32' && require('node-gyp-build')(require('path').dirname(require.resolve('uiohook-napi/package.json'))).take;
if (process.platform !== 'win32') { console.log('Windows only.'); process.exit(0); }
const heard = [];
for (const type of ['keydown', 'keyup', 'mousedown', 'mouseup', 'mousemove', 'wheel']) uIOhook.on(type, (e) => heard.push({ ...e, type }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const must = (ok, why) => { if (!ok) throw new Error(`${why}; heard ${JSON.stringify(heard)}`); };
// user32 itself, for what the hook's own keyTap can't press: scan codes, the mouse.
const press = (code) => execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -Name U -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr x); [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, int d, UIntPtr e); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);'; Add-Type -Name V -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int k);'; ${code}`]);
const VC_FN = 0x0E63, FN = (flags) => `[W.U]::keybd_event(0xFF, 0x63, ${flags}, [UIntPtr]::Zero); `;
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
  // Fn, on the keyboards that send it: scan code 0x63, extended, with no key of its own (0xFF).
  async 'Fn, and a key with it'() {
    press(FN(1) + '[W.U]::keybd_event(0x7C, 0x64, 0, [UIntPtr]::Zero); [W.U]::keybd_event(0x7C, 0x64, 2, [UIntPtr]::Zero); ' + FN(3) + '[W.U]::keybd_event(0x7D, 0x65, 0, [UIntPtr]::Zero); [W.U]::keybd_event(0x7D, 0x65, 2, [UIntPtr]::Zero)');
    await wait(400);
    must(heard.some((e) => e.type === 'keydown' && e.keycode === VC_FN) && heard.some((e) => e.type === 'keyup' && e.keycode === VC_FN), 'Fn should be told, down and up');
    must(heard.some((e) => e.type === 'keydown' && e.keycode === K.F13 && e.fnKey), 'F13 should come with Fn');
    must(heard.some((e) => e.type === 'keydown' && e.keycode === K.F14 && !e.fnKey), 'F14 should come without it');
  },
  // A shortcut with Fn belongs to Pane: Pane hears it, and the app in front doesn't.
  async 'a shortcut with Fn is kept from the app in front'() {
    const seen = (more) => press(`${more}[W.U]::keybd_event(0x7C, 0x64, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 150; $x = [W.V]::GetAsyncKeyState(0x7C); [W.U]::keybd_event(0x7C, 0x64, 2, [UIntPtr]::Zero); ${more ? FN(3) : ''}Write-Output ($x -band 0x8000)`).toString().trim();
    take([K.F13]); // with Fn and nothing else
    try {
      const alone = seen(''), withFn = seen(FN(1));
      await wait(300);
      must(alone !== '0' && withFn === '0', `held, as Windows sees it: alone ${alone}, with Fn ${withFn}`);
      must(heard.filter((e) => e.type === 'keydown' && e.keycode === K.F13).length === 2, 'Pane should hear both');
    } finally { take([]); }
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
