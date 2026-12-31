# Blood iOS Canvas

A local SwiftUI and React Native simulator IDE written in pure [Blood](https://github.com/anomalyco/blood) (`0.0.27`), running either as a 2.1 MB native binary, a 4.9 MB native macOS `WKWebView` app, or an 864 KB zero-import `wasm32` module inside a plain Chrome tab.

## What Works

- **SwiftUI source engine (`0.2–0.5 ms` compile, `1–5 ms` render):** Multi-file `.swift` parser, reactive `@State`/`@Binding` evaluator, HTML/DOM renderer, live View Hierarchy, and Design-mode inspector. Ships with `Pixgram`, `Weather`, and `Pulse Notes`.
- **Multi-target transpiler:** Live `Layout`, `Compose`, `RN`, `React`, `PWA`, `HTML`, and `AST` output for the active Swift file.
- **React Native sideloading + in-browser SQLite:** Drag-and-drop `.tsx`/`.jsx` apps (including the bundled `Stride` fitness app) talking to `/api/db/*` via an in-browser SQLite + IndexedDB/Service Worker backend with zero external server.
- **Multi-instance fleet + 17 WebMCP device hooks:** Spawn side-by-side iPhone instances in one tab and drive them via `document.modelContext` / `window.__iosCanvasMCP` (`sim.spawn`, `sim.list`, `sim.kill`, `device.tap`, `device.shake`, `device.accelerometer`, `device.location`, `device.battery`, `device.network`, `device.push_notification`, `device.deep_link`, `device.camera`, `device.compass`, `device.haptics`, `device.biometrics`, `device.hierarchy`, `db.query`).
- **Pure Blood `wasm32` `.ipa` / Mach-O / AArch64 layer (`864 KB`, `0` imports):** Unpacks `.ipa` ZIPs, parses XML and binary `bplist00` `Info.plist`, inspects 64-bit Mach-O headers/frameworks/symbols, runs an AArch64 micro-emulator (`75.99 MIPS` in Node WASM), and persists OPFS snapshots (`1.4 ms` restore after reload).
- **Native macOS app + local Codex CLI chat (`4.9 MB`, zero Electron):** `Blood iOS Canvas.app` wraps the local Blood server in `WKWebView` and wires the `Chat` tab to your local `codex exec` CLI.

## Quickstart

```sh
# 1. Build and run the native Blood server
./scripts/build.sh
./ios_canvas --port 4190
# Open http://127.0.0.1:4190

# 2. Build the 864 KB zero-import wasm32 module
./scripts/build-wasm.sh

# 3. Build the native macOS WKWebView app (macOS only)
./scripts/build-macos-app.sh
open "dist/Blood iOS Canvas.app"
```

## Limits

- Does not boot unmodified App Store / compiled UIKit `.ipa` binaries (no `dyld`, ObjC/Swift runtime ABI, Apple private frameworks, or FairPlay decryption).
- React Native sideloading runs pure JS/TSX components; compiled Hermes `.hbc` bundles and native C++/ObjC modules require JS shims.
- Sideloaded JS executes inside the browser page; only load code you trust.
- Zero WebGL and zero external CDN dependencies.

## License

MIT
