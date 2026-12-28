<p align="center">
  <img src="assets/logo.svg" width="96" alt="Pane logo">
</p>

<h1 align="center">Pane</h1>

<p align="center">Small tools that sit on top of your Mac.</p>

<p align="center">
  <a href="https://hfang1012.github.io/Pane-Mac/">Website</a> ·
  <a href="https://github.com/HFang1012/Pane-Mac/releases/latest">Download</a>
</p>

---

Pane is a menu-bar app with six tools, and more you can add. Each one opens from a key or a shortcut, right where you're working, then gets out of the way.

| Tool | What it does | Opens with (by default) |
| --- | --- | --- |
| **Scrawl** | Draw on your screen. Pick a pencil, eraser or color picker from a wheel and mark up anything. | Hold left `⌥` |
| **Away** | Blur your screen and hide the pointer while you step away, with a note and icon of your own. | `⌃⌘A` |
| **Spin** | Run your music from a wheel: play, pause, skip, volume, and scroll the queue. Works with Spotify, Apple Music, or any player through the media keys. | Hold right `⌘` |
| **Jot** | Write a quick note, pick a timer, and it comes back when it's time. Snooze it or mark it done. | Double-tap left `⌃` |
| **Tweak** | Point at a file and edit it: crop, turn and resize pictures, trim videos and songs, find and replace in text, rename or convert. Drag around several (or ⌘-click, ⇧-click) to convert, compress, resize or rename them all at once. | Double-tap right `⌥` |
| **Debug** | A small panel that scores how your Mac is holding up and offers one-click fixes. | `⌃⌘B` |
| **Plugin** | Click any app to plug into it, then give it more of your Mac or less: processor, memory and network shares, its own volume up to 200%, boosts, a network of its own, Focus mode, and Keep running for windows that should carry on in the background. | `⌃⌘P` |
| **Pointer** | Swap the Mac's pointer for a picture: three come with it, or use your own. Pointing, clicking, typing, dragging and resizing each get their own. It also changes the Mac's mouse speed, scrolling, double-click and more, with a reset for each. | `⌃⌘M` |
| **Grab** | Opens a wheel of your latest edited and downloaded files. Scroll, click the ones you want, and they ride on your pointer until your next click drops them anywhere you could drag a file. Choose where it looks and in what order. | `⌃⌘G` |
| **Pulse** | An auto clicker with as many profiles as you like. Each clicks (single, double or triple, any button), presses a key, scrolls or types, at a rate from a thousand a second to once a day, at the pointer or at spots you pick in turn. Add randomness, hold each press, wait before starting, stop after a count or a time. A profile's key can be any key, a combo or a mouse side button; press it to start and stop, or hold it to run. The Pulse key turns the whole tool on and off, and Esc stops everything. | `F6` (per profile) |

Plugin, Pointer, Grab and Pulse aren't in the app to start with: choose **More** in Pane's tool menu to see how they work and download them.

Every key and shortcut can be changed in Pane's settings, and each tool can be turned off on its own. Any tool, including the first six, can also be removed. It unloads, gives its keys back, and waits under **More** until you want it again. Your settings are kept.

## Install

Pane needs a Mac with Apple silicon (M1 or newer).

**One command** (no "can't verify" prompt, since `curl` doesn't add the quarantine mark):

```bash
curl -fsSL https://hfang1012.github.io/Pane-Mac/install.sh | sh
```

**Or the regular download:** get `Pane.dmg` from the [latest release](https://github.com/HFang1012/Pane-Mac/releases/latest) and drag Pane to Applications.

Then turn Pane on in **System Settings → Privacy & Security → Accessibility** when it asks. Scrawl, Spin, Debug and Plugin need it to hear their shortcuts, Grab to carry files on your pointer, Jot and Tweak to notice a double-tap, and Plugin and Tweak to see what’s under your pointer. Away works without any extra permissions.

Pane updates itself. An update usually downloads as a small patch (about a megabyte) instead of the whole disk image.

> Pane used to be called Scrawl. Installing Pane replaces an old `Scrawl.app` and keeps its settings and drawings.

## Development

Pane is an [Electron](https://www.electronjs.org/) app, plus a little native code for things Electron can't do. You'll need Node 22 and Xcode or the Command Line Tools.

```bash
npm install
```

```bash
npm start
```

`npm install` also rebuilds the key hook (see [Native pieces](#native-pieces)).

### Project layout

| Path | What's there |
| --- | --- |
| `main.js` | The main process: settings, shortcuts, key hook, windows, menu bar |
| `tools.js` | The tool list, glyphs, colors and Away's moods, shared by every window |
| `overlay.*`, `wheel.js` | Scrawl's drawing layer and tool wheel |
| `away*` | Away's blur screen and its settings |
| `spin*`, `music.js` | Spin's music wheel and player control |
| `jot*` | Jot's notes and reminders |
| `edit.*`, `batch.js`, `target.*`, `tweak-*` | Tweak's file picker and editor |
| `debug*` | Debug's panel and the stats behind it |
| `tools/` | Tools that are downloaded, one flat folder each (see [Downloadable tools](#downloadable-tools)) |
| `tools/plugin/` | Plugin's picker, pods and menu; `engine.js` applies each plugin's shares, `proxy.js` gives an app its own network |
| `tools/mouse/` | Pointer's pictures and page. `state.js` decides which picture shows, `overlay.*` and `player.js` draw it, `library.js` keeps the pictures (`art.js` has the built-in ones), `system.js` is the Mac's mouse settings |
| `tools/grab/` | Grab's wheel and page; `native/pane-grab.m` finds the files and carries them |
| `tools/pulse/` | Pulse's profiles page and its badge; `native/pane-pulse.m` does the clicking and owns its keys |
| `toolbox.js` | Downloads, checks, runs and unloads those tools |
| `settings.*`, `switcher.js`, `more.js` | The settings window, the tool switcher, and the More page |
| `updater.js`, `update.js`, `app-patch.js` | Self-updates and small binary patches |
| `native/pane-files.swift` | Tweak's native helper (finding files under the pointer, media edits) |
| `scripts/` | Packaging, signing, icons, the DMG, and native builds |
| `docs/` | The website, served by GitHub Pages, and `install.sh` |

### Native pieces

- **Idle layer.** Scrawl and Spin share a layer over each screen that stays up all the time (hiding it would lose its place on every Space). With nothing on it, it sits at zero opacity, so AI agents that check whose window is under a click find your app and not Pane.
- **Key hook.** `scripts/uiohook.js` patches [`uiohook-napi`](https://github.com/SnosMe/uiohook-napi) so macOS never wakes Pane for mouse movement or scrolling, only keys and clicks. It runs after every install.
- **Tweak's helper.** `scripts/native.js` builds `native/pane-files` from Swift. It uses Accessibility to find the file under the pointer and AVFoundation to edit video and audio. Plugin uses it too (`pane-files windows`), to see where every window is and to hide apps for Focus mode.
- **Pointer's helper.** `native/pane-pointer` hides the Mac's pointer, says where it is, and works out which kind it would be (arrow, hand, text, resize…) from the window server's current cursor, with no permission needed. It puts the pointer back if Pane stops answering. `pane-pointer get` and `set` read and change the Mac's mouse settings. It uses private calls, so check it after a big macOS update.
- **Pulse's clicker.** `native/pane-pulse` runs each profile on a thread of its own, sleeping to a deadline between beats, and posts the clicks, keys, scrolls and text. An event tap ahead of every app takes the keys bound to profiles (and the Pulse key), so a plain key never types while Pulse is on; everything it posts is marked so it never sets itself off. When Pane goes, every run lets go of what it's holding and stops.
- **Grab's drag.** `native/pane-grab` starts an ordinary macOS drag and holds the button for you: an event tap turns plain pointer moves into drag moves until your next click lets go. Apps can't tell it from a drag out of Finder.

### Downloadable tools

A tool in `tools/<id>/` isn't packed into Pane.app. The app carries only its file list with SHA-256s, sealed by the app's signature. Download on the More page fetches those files from this repo at the running version's tag, and Pane runs them only if every one matches.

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

That builds `build/Pane.app` and `build/Pane.dmg`. The version comes from your newest git tag.

Pane is signed with its own long-lived certificate, so an update keeps the permissions you gave the last version. Builds look for it in `~/.pane-signing/` (or `PANE_SIGN_P12` / `PANE_SIGN_PASSWORD`). Without it, the build is signed ad hoc: fine for trying it out, but macOS will ask for permissions again after each build.

A build looks for its downloadable tools under its own version's tag on GitHub. If `tools/` has changed since that tag, Download says the files don't match until you release.

### Releasing

```bash
npm run ship
```

That bumps the patch version, tags it, and pushes. Use `ship:minor` or `ship:major` for bigger steps. The [release workflow](.github/workflows/release.yml) then builds and signs Pane, makes patches from the last few releases, and publishes a GitHub release.

The release notes are that version's commit titles, and Pane shows them as the changelog in its update prompt. So write commit titles for the people using Pane.

### Other scripts

| Command | What it does |
| --- | --- |
| `npm run icons` | Regenerates the app icons |
| `npm run dmg:background` | Regenerates the DMG background |
| `npm run downloads` | Shows download counts for each release |
| `npm run stats` | Opens the stats page |
