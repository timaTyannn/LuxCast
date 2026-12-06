# LuxCast

A screen recorder for Windows with an editor. Record an area, a window or a whole screen with the PC's
sound and your microphone; then lay the recording on a background in a rounded frame with a soft shadow,
let the camera zoom in where you clicked, draw the cursor bigger and smoother, cut out what you do not
need, add subtitles and music, and export MP4 or GIF. LuxCast has no account, no upload, no watermark
and no telemetry. It goes online only to look for updates on GitHub and, for subtitles, the way you
choose (see below).

Version 0.7.4, for Windows 10 and 11. [Русская версия](README.ru.md)

![The editor: a recording on a live background with a frame and a shadow; under it the timeline with two zooms, a 2× piece, an arrow, a spotlight and four subtitle lines](docs/screenshots/en/editor.png)

<table>
<tr><td width="50%"><img src="docs/screenshots/en/picker.png" alt="The picker over the screen: an area with its size, the panel with Area, Window, Screen and the sound"></td><td width="50%"><img src="docs/screenshots/en/recording.png" alt="A recording going: four corners round the area and the plaque at the top with the time, pause and Stop"></td></tr>
<tr><td>Pick an area, a window or the whole screen, with the PC's sound and the microphone.</td><td>While it records: four corners and a plaque at the top. Neither gets into the video.</td></tr>
<tr><td width="50%"><img src="docs/screenshots/en/subtitles.png" alt="Subtitles in the editor: the lines on their own track, one open to correct, split or join"></td><td width="50%"><img src="docs/screenshots/en/export.png" alt="Export: edited, unedited or both, MP4 or GIF, size, frames a second, loudness, .srt"></td></tr>
<tr><td>Subtitles from speech on their own track, each line corrected, split or joined.</td><td>Export the edited video, the recording as captured, or both; MP4 or GIF.</td></tr>
</table>

The recording in these pictures is the window of [LuxMorph](https://github.com/timaTyannn/LuxMorph), LuxCast's
sibling, with its demo files.

## What it does

- **Recording.** `Ctrl+Alt+R` (or the tray, or the window's buttons) opens the picker over the screen
  under the cursor: drag an area (the last one is offered again), click a window, or take the whole
  screen. «PC sound» and «Microphone» switch the sound; a 3-2-1 and the recording starts. While it
  records, an area keeps four thin corners and a small plaque at the top shows the time, pause and
  «Stop». The corners and the plaque never get into the video; outside a recording every LuxCast window
  can be screenshotted as usual. 30, 60 or 120 frames a second (120 only as fast as the monitor shows).
- **A window, not a rectangle.** A recorded window is followed wherever it goes and seen even when
  something covers it.
- **The cursor apart.** The picture is recorded without the cursor; its moves, clicks (left, right,
  middle, with how long they were held) and its real shapes (arrow, I-beam, hand…) are kept beside it,
  so the editor draws it anew.
- **The sound apart.** The PC's sound and the microphone are two tracks with their own volumes. Picture,
  sound and cursor run on one clock: they stay together, pauses included.
- **The editor.** A background (a live one that moves with the video: aurora, silk, plasma, rays, grain,
  threads, dither, mother-of-pearl, grid, hills; a mesh or plain gradient, a colour, your own picture or
  your desktop's wallpaper; any of them in colours of your own), padding, corner radius and shadow; a
  colour filter on the recording (vivid, warm, cool, film, faded, mono, noir, night) at the strength you
  set; the frame cropped to the part that matters; the cursor's size and smoothing, click rings, a
  bounce on click, hiding it when it stands still, a soft halo under it; a spotlight that dims the rest
  of the picture around the cursor, on its own timeline track; auto-zoom on clicks
  (made once, «Auto-zoom again» redoes it) and your own zooms on the timeline, each with its depth, its
  centre or following the cursor, with motion blur while the camera moves; pieces cut out; pieces played
  faster or slower (0.25× to 4×, the voice keeps its pitch); notes on the picture (a caption, an arrow,
  a box) that stay on what they point at when the camera zooms; your webcam recorded beside the screen
  and shown in a corner, round or square; your voice recorded over the video in the editor; the frame
  turned in 3D (right, left, back, forward, or slowly toward the cursor); a transition at every place
  something was cut out (dissolve, push, zoom through, card, wipe; each cut can have its own); music under the
  whole video, quieter while someone speaks, faded in and out: a file of your own or one of forty
  tracks from the music list (twenty styles, from presentation, inspiring and marimba to cinematic, epic,
  documentary, lo-fi and house; filtered by what they are for, each heard before it goes in), composed
  right there to the video's length; looks saved under a name (and four that come with it); subtitles from speech on their own
  timeline track (each line moved, stretched, its words corrected, split at the playhead or joined with
  the next; laid out in even lines, short words never left at a line's end, line breaks of your own
  kept), drawn into the video and saved as .srt; 16:9, 9:16, 1:1, 4:3 or as recorded. Every change
  is saved by itself, and the look becomes the one new recordings start with. Every slider also turns
  with the mouse wheel, one unit a notch (ten with Shift); the wheel over the subtitles on the preview
  makes them bigger or smaller.
- **For how-to videos.** Shortcuts shown on screen as keycaps (only shortcuts and keys that type
  nothing are logged, never plain typing), parts of the screen hidden under a mosaic for their time,
  a title card at the start and at the end, a timeline that zooms (Ctrl + wheel), and the finished
  video copied to the clipboard to paste into a chat.
- **Subtitles, your way.** Locally with whisper.cpp (its program and a model are downloaded once, on
  your click, from GitHub and Hugging Face; nothing leaves the PC), or with your own key for OpenAI,
  Groq or any service with OpenAI's speech-to-text address (a server of your own too). Keys are kept
  by Windows' Credential Manager, never in the settings file.
- **Less to cut by hand.** «Find pauses» lists the stretches where it is quiet and nothing happens (no
  clicks, no keys, the cursor stands still), to cut them all or play them 4× faster. «Remove noise»
  takes a fan, a hum or the room off the microphone and the narration and cuts the rumble under 80 Hz;
  the cleaned copy sits beside the original, which is never changed.
- **Videos from elsewhere.** «Open a video…» brings in an MP4 (or MOV, M4V) made by another program:
  background, frame, zooms, cuts, speed, notes, subtitles and export work on it as on a recording;
  there is no cursor log, so the drawn cursor and auto-zoom stay off.
- **Export.** MP4 (H.264 and AAC; 720p, 1080p, 1440p or the recording's own size; 30, 60 or 120
  frames a second) or GIF (360p to 720p, 10 to 24 frames a second), faster than real time on the video card.
  The preview and the export use the same drawing, so the file is what you saw. «Unedited» saves the
  recording as it was captured instead (no background, zoom, cuts, music or notes; the cursor where it
  was, the sound as recorded), «Both» saves the two files one after the other. The sound can be evened
  out to −14 LUFS (as YouTube plays), its peaks kept under −1 dBFS.
- **Recordings** are listed in the window: open, rename, show in Explorer, delete (into the Recycle Bin;
  exported videos stay).
- **Programs:** the keys work everywhere, everywhere but the programs you list, or only in them. While
  a recording goes, its key works everywhere, so it can always be stopped.
- **Tray, Russian and English** interface.

## No FFmpeg

LuxCast records and encodes with what Windows has: Windows Graphics Capture (or DXGI Desktop Duplication
on a Windows 10 that refuses it), Media Foundation's H.264 and AAC encoders (on the video card when it
has one), WASAPI for the sound; the editor draws with WebGPU and encodes with WebCodecs. Nothing to
install besides it.

## Install

The [Releases](../../releases) page has two files, pick one:

- `LuxCast_<version>_x64-setup.exe`, the installer: no administrator rights, a Start menu shortcut,
  removal from *Settings → Apps*. Removing it also drops «Start with Windows», and with «Delete the
  application data» ticked, the settings, the logs and the recordings (exported videos stay).
- `LuxCast-<version>-windows-x64.exe`, one portable file: put it anywhere and run it.

Windows SmartScreen may warn about an unknown publisher, because the files are not code-signed: choose
«More info», then «Run anyway».

Requirements: Windows 10 version 2004 or later, or Windows 11, with the WebView2 runtime (built into
Windows 11) and a video card with DirectX 12 for the editor (WebGPU).

## Updates

Settings → «Check for updates» asks GitHub for the latest release
(`api.github.com/repos/timaTyannn/LuxCast/releases/latest`, nothing sent but the request). When it is newer,
«Update to X» downloads its portable exe, checks it against the SHA-256 GitHub gives, puts it in place of
the running exe (an installed copy keeps its folder, shortcuts and «Apps» entry) and restarts. By default the
check also runs quietly when the settings open; switch it off with «Check when the settings open». If the
program's folder cannot be written, download the release by hand.

## Keys

| Where | Key | What |
|---|---|---|
| anywhere | `Ctrl+Alt+R` | the picker; while recording, «Stop» (changeable in the settings) |
| the picker | `1` `2` `3` | area, window, screen |
| the picker | `Enter`, `Esc` | start, leave |
| the window | `Q` `E` | recordings, settings |
| the window | `1` `2` `3` | a new recording of an area, a window, a screen |
| the editor | `Space` | play, pause |
| the editor | `←` `→` (`Shift`: a second) | a frame back, forward |
| the editor | `Z`, `X` | a zoom here, cut a second out here |
| the editor | `S`, `N`, `V` | a 2× speed here, a note here, record your voice |
| the editor | `P` | a spotlight around the cursor here |
| the editor | `Home`, `End` | to the start, to the end |
| the editor | `Ctrl` + wheel | zoom the timeline |
| the editor | `Del` | remove the chosen piece (a zoom, a cut, a note, a subtitle…) |
| the editor | `Ctrl+Z`, `Ctrl+Y` | undo, redo |
| the editor | `Ctrl+E` | export |

## Where things are

The settings are in `%APPDATA%\LuxCast\settings.json`, the log in `%APPDATA%\LuxCast\logs`. Each
recording is a folder in `%LOCALAPPDATA%\LuxCast\recordings\<id>\`: `screen.mp4` (the picture, a
fragmented MP4 that stays playable even if the PC falls over mid-recording), `system.wav` and `mic.wav`,
`cursor.json` with the cursor's pictures, `meta.json`, and the editor's `project.json`. Exported videos
go to «Videos\LuxCast» (changeable in the settings).

## Build from source

You need [Rust](https://rustup.rs) 1.90 or later with the MSVC toolchain (Visual Studio Build Tools,
«Desktop development with C++») and [Bun](https://bun.sh) 1.2 or later. The window is React with
Tailwind CSS, the picker, the plaque and the editor are plain TypeScript (the editor draws with WGSL
shaders), built by Vite; the shell is Tauri 2 in Rust.

```powershell
bun install
bun run tauri dev
```

The pages alone run in a browser too, with stand-ins for the shell: `bun run dev`, then
`http://127.0.0.1:1432/` (the window), `/pick.html` (the picker), `/bar.html?state=rec` (the plaque) or
`/editor.html?demo=/demo/rec` (the editor, on a recording's folder copied into `demo\rec`).

The release exe (and with `-Installer` the NSIS installer):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-release.ps1 -Installer
```

It lands in `release\`. The script rewrites the build machine's paths out of the binary and checks that
none are left.

Checks:

```powershell
bun test
bun run typecheck
cd src-tauri
cargo test
cargo test -- --ignored
```

`bun test` checks the pages' logic without a browser: the auto-zoom planner, the camera's spring, the
cursor's smoothing, cuts and time, the words in both languages, keys. `cargo test` drives the shell on
tauri's mock runtime with no window: the settings, the keys, the picker's choice, the recordings' list
and files, NV12 conversion, the cursor's pictures, WAV writing and sound mixing, reading MP4, GIF
writing, moving an MP4's index to the front. `cargo test -- --ignored` records 2.5 s of a corner of the
main screen, the whole screen and the taskbar for real into a temporary folder (with
`LUXCAST_CAPTURE=dxgi`, through Desktop Duplication).

`LuxCast.exe --selftest gpu` checks WebGPU and WebCodecs in the real WebView2, and
`--selftest record 4` then `--selftest export <id>` record and export for real, `--selftest import
<file.mp4>` brings a video in, `--selftest listopen <id>` opens a recording the way a click in the list
does; all in a hidden window,
with `LUXCAST_HOME` pointing at a folder of their own.

## How it is put together

| Path | What |
|---|---|
| `src-tauri/src/capture/` | the recording: picture (`video.rs`), sound (`audio.rs`), cursor (`cursor.rs`), one clock (`clock.rs`), Media Foundation (`mf.rs`) |
| `src-tauri/src/record.rs` | the picker, the 3-2-1, the plaque, pause and stop |
| `src-tauri/src/library.rs` | the recordings on disk and the `luxcast://` protocol for the pages |
| `src-tauri/src/export.rs`, `demux.rs`, `faststart.rs` | the export's shell half: reading the recording, writing MP4 and GIF |
| `src/main/` | the window (React) |
| `src/overlay/` | the picker and the plaque |
| `src-tauri/src/stt.rs`, `denoise.rs`, `loudness.rs`, `stretch.rs` | speech to text, noise removal, −14 LUFS, speed with the pitch kept |
| `src-tauri/src/import.rs` | «Open a video»: an MP4 made into a recording |
| `src-tauri/src/update.rs` | updates from GitHub: check, download, SHA-256, swap |
| `src/editor/` | the editor: `model.ts` (project, auto-zoom, camera, cursor), `render.ts` (WebGPU), `exporter.ts` |

## Credits

- LuxCast follows [OpenScreen](https://github.com/getopenscreen/openscreen) (MIT): how the capture is
  set up, the cursor kept apart, the auto-zoom planner, the zoom's spring and the cursor's smoothing are
  written anew after it; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
- LuxCast grew out of Lux, a personal assistant, and keeps its look; its siblings are
  [LuxShot](https://github.com/timaTyannn/LuxShot) and [LuxMorph](https://github.com/timaTyannn/LuxMorph).
- Fonts: [Geologica](https://github.com/googlefonts/geologica) and [IBM Plex Mono](https://github.com/IBM/plex),
  both under the SIL Open Font License 1.1 (`src/assets/fonts`). Where Windows has Lux's own YFF Zusker
  and Disket Mono installed, LuxCast takes those instead; they are not part of it.

## License

[MIT](LICENSE). OpenScreen's notice and the fonts' licences are in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md); the exe carries their texts (Settings → Licences).
