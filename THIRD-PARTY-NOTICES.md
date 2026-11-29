# Third-party notices

LuxCast is MIT-licensed (see [LICENSE](LICENSE)). It carries no FFmpeg: the recording and the export
use the H.264 and AAC encoders Windows has (Media Foundation).

## OpenScreen: ideas and algorithms

LuxCast's recorder and editor follow OpenScreen (<https://github.com/getopenscreen/openscreen>): how
Windows Graphics Capture is set up, how the cursor is kept apart with its shapes, the auto-zoom planner
for clicks, the zoom's spring and the cursor's smoothing. Nothing of its code is copied as it is; these
parts are written anew in Rust and TypeScript after it.

```
MIT License

Copyright (c) 2025 Siddharth Vaddem
Copyright (c) 2025-2026 OpenScreen contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Recordly: through OpenScreen

OpenScreen's zoom, motion-smoothing and custom-cursor code came in part from Recordly, published under
MIT before its relicensing in March 2026: Copyright (c) 2026 webadderall, under the same permission
notice as above.

## Fonts

Geologica and IBM Plex Mono are bundled under the SIL Open Font License 1.1 (`src/assets/fonts`).
YFF Zusker and Disket Mono are never bundled: the pages ask Windows for them by name, and fall back to
the two above when they are not installed.

## Rust crates

Compiled in under their own licences (MIT or Apache-2.0, as each publishes them on crates.io): tauri
and its plugins, windows, serde, serde_json, log, gif, color_quant, png and what they depend on.
