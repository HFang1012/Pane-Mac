<p align="center">
  <img src="assets/logo.svg" width="96" alt="Pane logo">
</p>

<h1 align="center">Pane</h1>

<p align="center">Small tools that sit on top of your screen, on a Mac or a PC.</p>

<p align="center">
  <a href="https://hfang1012.github.io/Pane-Mac/">Website</a> ·
  <a href="https://github.com/HFang1012/Pane-Mac/releases/latest">Download</a>
</p>

---

Pane is an app with six tools, and more you can add. It lives in the menu bar on a Mac, and by the clock on Windows. Each one opens from a key or a shortcut, right where you're working, then gets out of the way.

| Tool | What it does | On a Mac | On Windows |
| --- | --- | --- | --- |
| **Scrawl** | Draw on your screen. Pick a pencil, eraser or color picker from a wheel and mark up anything. | Hold left `⌥` | Hold left `Alt` |
| **Away** | Blur your screen and hide the pointer while you step away, with a note and icon of your own. | `⌃⌘A` | `Ctrl+Win+A` |
| **Spin** | Run your music from a wheel: play, pause, skip, volume, and scroll the queue. Works with Spotify, Apple Music, or any player through the media keys. | Hold right `⌘` | Hold right `Ctrl` |
| **Jot** | Write a quick note, pick a timer or type a time (`430p`, `noon`, `tomorrow 9am`, `1h 30m`), and it comes back when it's time. Snooze it or mark it done. | Double-tap left `⌃` | Double-tap left `Ctrl` |
| **Tweak** | Point at a file and edit it: crop, turn and resize pictures, trim videos and songs, find and replace in text, rename or convert. Drag around several (or ⌘-click, Ctrl+click on Windows) to convert, compress, resize or rename them all at once. Compressing a video plays all of it before and after at once, under a slider or side by side, with a size that follows the setting, or type the size you want. Open a ZIP to see what's in it and whether it's a zip bomb, without unpacking it. | Double-tap right `⌥` | Double-tap right `Alt` |
| **Debug** | A small panel that scores how your computer is holding up and offers one-click fixes. | `⌃⌘B` | `Ctrl+Win+B` |
| **Plugin** | Click any app to plug into it, then give it more of your computer or less: processor, memory and network shares, its own volume (up to 200% on a Mac), boosts, a network of its own, Focus mode, and Keep running for windows that should carry on in the background. | `⌃⌘P` | `Ctrl+Win+U` |
| **Pointer** | Swap your pointer for a picture: three come with it, or use your own. Pointing, clicking, typing, dragging and resizing each get their own. It also changes your mouse speed, scrolling, double-click and more, with a reset for each. | `⌃⌘M` | `Ctrl+Win+I` |
| **Grab** | Opens a wheel of your latest edited and downloaded files. Scroll, or show only pictures, videos, sounds or documents. Double-click one for its details. Click the ones you want, and they ride on your pointer until your next click drops them anywhere you could drag a file. Choose where it looks and in what order. | `⌃⌘G` | `Ctrl+Win+G` |
| **Hide** | Hide private things from whoever's watching your screen, from you, or from everyone. Draw a box, an oval or a brush stroke over them and there's a blur there (or blocks, or a flat color), which you can always click through. Everything's on one bar you can drag anywhere. Each shape keeps who it's hidden from: point at it to change that, or to move, resize or remove it. It can't cover a single window you share on its own, shapes don't follow what's under them, and the small previews in Mission Control and Alt+Tab aren't covered. On a Mac, people watching see the bar and outlines while you draw. | `⌃⌘H` | `Ctrl+Win+H` |
| **Pulse** | An auto clicker with as many profiles as you like. Each clicks (single, double or triple, any button), presses a key, scrolls or types, at a rate from a thousand a second to once a day, at the pointer or at spots you pick in turn. Add randomness, hold each press, wait before starting, stop after a count or a time. A profile's key can be any key, a combo or a mouse side button; press it to start and stop, or hold it to run. The Pulse key turns the whole tool on and off, and Esc stops everything. | `F6` (per profile) | `F6` (per profile) |
| **Cue** | A soundboard for calls. Drop sounds on it and each becomes a pad; click one, press 1 to 9 while the board is open, or `⌃⌥1` to `⌃⌥9` (`Alt+Shift+1` to `9` on Windows) from any app, and it plays in your headphones and into your call on Discord, Zoom, or anything that lets you choose a microphone. A mixer sets what you hear and what the call hears: your sounds, your voice, and any app you share. Quiet and loud sounds are evened out. Drag sounds into any order, and give any of them keys of its own: with `⌃`, `⌥` or `⌘` they work in any app, and a letter by itself works while the board is open. On a Mac it comes with its own virtual audio cable, and works with BlackHole if you already have it. On Windows it plays through VB-CABLE or another cable you install. | `⌃⌘C` | `Ctrl+Win+X` |

Plugin, Pointer, Grab, Hide, Pulse and Cue aren't in the app to start with: choose **More** in Pane's tool menu to see how they work and download them.

Every tool opens with a shortcut, a double-tap or a held key: pick one on its page. Every key can be changed too, and shortcuts can use `fn`. (On a Mac, turn off macOS's own use of a double-tapped `fn` first if you want it for Pane. On a PC, only some keyboards tell Windows that Fn was pressed.) You can do it all in Pane's settings, and each tool can be turned off on its own. Any tool, including the first six, can also be removed. It unloads, gives its keys back, and waits under **More** until you want it again. Your settings are kept.

## Install

### On a Mac

Pane needs a Mac with Apple silicon (M1 or newer).

**One command** (no "can't verify" prompt, since `curl` doesn't add the quarantine mark):

```bash
curl -fsSL https://hfang1012.github.io/Pane-Mac/install.sh | sh
```

**Or the regular download:** get `Pane.dmg` from the [latest release](https://github.com/HFang1012/Pane-Mac/releases/latest) and drag Pane to Applications.

Then turn Pane on in **System Settings → Privacy & Security → Accessibility** when it asks. Scrawl, Spin, Debug, Plugin and Hide need it to hear their shortcuts, Grab to carry files on your pointer, Jot and Tweak to notice a double-tap, and Plugin and Tweak to see what’s under your pointer. Away and Cue's board work without any extra permissions.

Hide also asks for **Screen Recording**, the first time you hide something, so it can show you what's under a cover, and blur it. Your Mac shows its recording icon while something's hidden. That picture stays on your screen: nothing is saved or sent. Without it, Hide still hides, but you see the blur too.

Cue asks for more only when you set up a call on its page: **Microphone**, to mix your voice in, and **System Audio Recording**, if you share an app's sound. Its cable goes in `/Library/Audio/Plug-Ins/HAL`, so adding or removing it takes your Mac's password. Then pick **Pane Cable** as the microphone in your call.

### On Windows

Pane needs 64-bit Windows 10 or 11.

**One command** (no "Windows protected your PC" prompt). In PowerShell:

```powershell
irm https://hfang1012.github.io/Pane-Mac/install.ps1 | iex
```

**Or the regular download:** get `Pane-Setup.exe` from the [latest release](https://github.com/HFang1012/Pane-Mac/releases/latest) and open it. Pane isn't signed by a company Windows knows, so it asks once: choose **More info**, then **Run anyway**. A PC with Smart App Control turned on won't open it at all.

It installs just for you, in `%LOCALAPPDATA%\Programs\Pane`, with no administrator password. There are no permissions to give. Remove it from **Settings → Apps**.

Some things differ on a PC:

- While an app that's running as administrator is in front, Windows keeps its keys to itself, so Pane's shortcuts wait until you switch away.
- Away and Plugin's Focus mode blur a still picture of the screen, not the live one.
- Hide's blur keeps the colors that were there when you drew it. On a Mac it follows what's underneath.
- An app's own volume goes up to 100%.
- Cue doesn't come with an audio cable, because Windows only loads drivers signed by Microsoft. To play into calls, install [VB-CABLE](https://vb-audio.com/Cable/), which is free, and choose **CABLE Output** as the microphone in your call. If your PC goes quiet afterwards, pick your headphones again in **Settings → System → Sound**. Sharing one app's sound needs Windows 10 version 2004 or newer.
- Plugin's network limits work for Chrome, Edge and other apps built on Chromium.
- Tweak saves video as H.264, and as HEVC or AV1 on PCs whose graphics card can make them. It can't write HEIC or AVIF.

### Updates

Pane updates itself. An update usually downloads as a small patch (about a megabyte) instead of the whole app.

> Pane used to be called Scrawl. Installing Pane replaces an old `Scrawl.app` and keeps its settings and drawings.

## Development

Pane is an [Electron](https://www.electronjs.org/) app, plus a little native code for things Electron can't do. On a Mac you'll need Node 22 and Xcode or the Command Line Tools. On Windows, Node 24 and the Visual Studio C++ build tools; the helpers build with the C# compiler Windows already has.

```bash
npm install
```

```bash
npm start
```

`npm install` also rebuilds the key hook (see [Native pieces](#native-pieces)).

To see Pane's Windows words and keys on a Mac, start it with `PANE_AS=win32 npm start`.

### Project layout

| Path | What's there |
| --- | --- |
| `main.js` | The main process: settings, shortcuts, key hook, windows, menu bar |
| `platform.js` | Mac or Windows: each one's keys, key names and words, shared by every window |
| `tools.js` | The tool list, glyphs, colors and Away's moods, shared by every window |
| `overlay.*`, `wheel.js` | Scrawl's drawing layer and tool wheel |
| `away*` | Away's blur screen and its settings |
| `spin*`, `music.js` | Spin's music wheel and player control |
| `jot*`, `times.js` | Jot's notes and reminders, and the times you type |
| `edit.*`, `squeeze.js`, `movie.js`, `batch.js`, `target.*`, `tweak-*` | Tweak's file picker and editor |
| `debug*` | Debug's panel and the stats behind it |
| `tools/` | Tools that are downloaded, one flat folder each (see [Downloadable tools](#downloadable-tools)) |
| `tools/plugin/` | Plugin's picker, pods and menu; `engine.js` applies each plugin's shares, `proxy.js` gives an app its own network |
| `tools/mouse/` | Pointer's pictures and page. `state.js` decides which picture shows, `overlay.*` and `player.js` draw it, `library.js` keeps the pictures (`art.js` has the built-in ones), `system.js` is the computer's mouse settings |
| `tools/grab/` | Grab's wheel and page; `native/pane-grab.m` (`win/PaneGrab.cs`) finds the files and carries them |
| `tools/hide/` | Hide's bar and drawing layer (`draw.*`) and page. `main.js` keeps the shapes; `native/pane-hide.m` (`win/PaneHide.cs`) puts them on the screen |
| `tools/pulse/` | Pulse's profiles page and its badge; `native/pane-pulse.m` (`win/PanePulse.cs`) does the clicking and owns its keys |
| `tools/cue/` | Cue's board (`board.*`) and page. `library.js` keeps the sounds, `cable.js` adds and removes the cable, and `native/cue/` (`native/win/PaneCue.cs` on Windows) does everything you hear |
| `toolbox.js` | Downloads, checks, runs and unloads those tools |
| `settings.*`, `switcher.js`, `more.js` | The settings window, the tool switcher, and the More page |
| `updater.js`, `update.js`, `app-patch.js` | Self-updates and small binary patches |
| `native/pane-files.swift` | Tweak's native helper (finding files under the pointer, media edits) |
| `native/cue/`, `native/win/PaneCue.cs` | Cue's sound engine: in Swift for a Mac, in C# for Windows |
| `native/cable/` | Pane Cable, the virtual audio cable, in C |
| `native/win/` | The Windows helpers in C#, and `Setup.cs`, the installer |
| `scripts/` | Packaging, signing, icons, the DMG, and native builds |
| `test/` | Checks for the helpers, the key hook, the installer and Pane itself. The [Windows workflow](.github/workflows/windows.yml) runs them on Windows Server 2022 and 2025, the server versions of Windows 10 and 11 |
| `docs/` | The website, served by GitHub Pages, with `install.sh` and `install.ps1`. `os.js` holds its Mac and Windows words |

### Native pieces

- **Idle layer.** Scrawl and Spin share a layer over each screen that stays up all the time (hiding it would lose its place on every Space). With nothing on it, it sits at zero opacity, so AI agents that check whose window is under a click find your app and not Pane.
- **Key hook.** `scripts/uiohook.js` patches [`uiohook-napi`](https://github.com/SnosMe/uiohook-napi) so macOS never wakes Pane for mouse movement or scrolling, only keys and clicks. It runs after every install.
- **Tweak's helper.** `scripts/native.js` builds `native/pane-files` from Swift. It uses Accessibility to find the file under the pointer and AVFoundation to edit video and audio. Plugin uses it too (`pane-files windows`), to see where every window is and to hide apps for Focus mode.
- **Pointer's helper.** `native/pane-pointer` hides the Mac's pointer, says where it is, and works out which kind it would be (arrow, hand, text, resize…) from the window server's current cursor, with no permission needed. It puts the pointer back if Pane stops answering. `pane-pointer get` and `set` read and change the Mac's mouse settings. It uses private calls, so check it after a big macOS update.
- **Pulse's clicker.** `native/pane-pulse` runs each profile on a thread of its own, sleeping to a deadline between beats, and posts the clicks, keys, scrolls and text. An event tap ahead of every app takes the keys bound to profiles (and the Pulse key), so a plain key never types while Pulse is on; everything it posts is marked so it never sets itself off. When Pane goes, every run lets go of what it's holding and stops.
- **Hide's covers.** `native/pane-hide` puts two windows over each thing you hide: a solid cover that captures see, and above it a live picture of what's underneath in a window macOS leaves out of captures, which is what you see. If the picture ever fails, you see the cover too, so it never shows more than it should. Something hidden from you is one window instead, left out of captures, and something hidden from everyone is just the cover. While you draw, those get a live copy of the bar and handles over them. The blur is made of a few averaged colors, each from a patch at least 48 points wide, so there's nothing to read back out of it. `node test/hide.js` captures the screen in every way ScreenCaptureKit offers and looks for what was hidden (`node test/hide.js who` for hiding from you, or from everyone). It puts a small striped window up for about 20 seconds.
- **Grab's drag.** `native/pane-grab` starts an ordinary macOS drag and holds the button for you: an event tap turns plain pointer moves into drag moves until your next click lets go. Apps can't tell it from a drag out of Finder.
- **Cue's engine.** `native/pane-cue` plays the pads, and mixes them with your microphone and the apps you share (taken with macOS's own process taps, or Windows' process loopback) into the cable. It talks to Pane in lines of JSON. The microphone, the taps and the call's half of the mixer only open while an app is recording from the cable, or while you test your microphone on Cue's page. It also measures how loud each sound is, once, the way broadcasters do (LUFS), so quiet and loud ones play at the same level.
- **Pane Cable.** `native/PaneCable.driver` is an audio driver with one device: whatever is played into it comes out as a microphone. It's a Core Audio server plug-in, so it runs in macOS's audio service with no kernel extension. It's stereo, at 44.1 to 96 kHz. Raise `CFBundleVersion` in `native/cable/Info.plist` when it changes, so Cue offers the new one. `node test/cue.js` runs the driver and the mixer without installing anything or making a sound.

On Windows the same helpers are small C# programs in `native/win`, built by `scripts/native.js`:

- **`pane-desk`** answers for Debug, Plugin, Spin and Away: running apps, the processor and memory, sound, music and the front window. Plugin's processor limits are Windows job objects.
- **`pane-files`** does Tweak's part, with Windows' own media tools for video and sound.
- **`pane-pointer`, `pane-grab` and `pane-pulse`** match the Mac ones. Anything they change goes back if Pane stops.
- **`pane-hide`** uses the same windows, with Windows' Magnifier for the picture only you see.

### Downloadable tools

A tool in `tools/<id>/` isn't packed into the app. Pane carries only its file list with SHA-256s, sealed by the app's signature on a Mac. Download on the More page fetches those files from this repo at the running version's tag, and Pane runs them only if every one matches.

| File | What it's for |
| --- | --- |
| `main.js` | Runs in the main process. Exports `{ defaults, clean, start }`. `start(pane)` gets the parts of Pane it may use (`paneFor` in `main.js`) and returns its shortcut, menu items and `stop()` |
| `page.html`, `page.css`, `page.js` | Its page in the settings window. `page.js` calls `toolPage(id, setup)` |
| anything else | The tool's own windows and modules, opened with `pane.page('name.html')` or `require('./name.js')` |

To add one: make its folder, then give it a line in `TOOLS` (`tools.js`, with a glyph and no `builtin`), a theme in `base.css`, words in `ABOUT` (`more.js`), and a demo in `PLAYERS` (`demo.js`). `npm start` takes tools straight from `tools/`, so nothing needs pushing to try one.

`stop()` has to leave nothing behind: windows, timers, helper processes, anything it changed in other apps.

### Building

```bash
npm run release
```

That builds `build/Pane.app` and `build/Pane.dmg`. On Windows, `npm run package` builds `build/Pane-Setup.exe`, which installs Pane, updates it and removes it. The version comes from your newest git tag.

On a Mac, Pane is signed with its own long-lived certificate, so an update keeps the permissions you gave the last version. Builds look for it in `~/.pane-signing/` (or `PANE_SIGN_P12` / `PANE_SIGN_PASSWORD`). Without it, the build is signed ad hoc: fine for trying it out, but macOS will ask for permissions again after each build.

A build looks for its downloadable tools under its own version's tag on GitHub. If `tools/` has changed since that tag, Download says the files don't match until you release.

### Releasing

```bash
npm run ship
```

That bumps the patch version, tags it, and pushes. Use `ship:minor` or `ship:major` for bigger steps. The [release workflow](.github/workflows/release.yml) then builds Pane for the Mac and for Windows side by side, makes patches from the last few releases, and publishes a GitHub release once both are ready.

The release notes are that version's commit titles, and Pane shows them as the changelog in its update prompt. So write commit titles for the people using Pane. A title starting with `CI:` is left out.

### Other scripts

| Command | What it does |
| --- | --- |
| `npm run icons` | Regenerates the app icons |
| `npm run dmg:background` | Regenerates the DMG background |
| `npm run downloads` | Shows download counts for each release |
| `npm run stats` | Opens the stats page |
