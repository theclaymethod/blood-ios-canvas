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

## Linux console and x86Sim compatibility

Run `./scripts/fetch-unkernel.sh` once, then start the native server as above and select **Unkernel** in Chrome. The helper verifies the pinned [Unkernel](https://github.com/pithings/unkernel) npm archive and caches the SDK, kernel and bundled BusyBox root filesystem under `.scratch/unkernel-cache/`. No network is needed after setup. The worker requires a cross-origin isolated page on localhost or HTTPS. Try `uname -a`, `cat /proc/cpuinfo` and `ls -l /mnt/ios`. The console accepts line input. Switching back to Blood keeps Linux running until reload.

Dropped files persist in this origin’s OPFS and appear read-only over 9p at `/mnt/ios`. Images are opaque files, not extracted volumes. Use a file for a simulator image, not a directory bundle. Clear site data to remove all local data, including saved projects. Blood separately inspects IPAs and runs ARM64 Mach-O code with a 128 MiB input limit and a 100,000-instruction budget.

[How x86Sim works](https://github.com/x86sim/x86sim/blob/b1913de/docs/ARCHITECTURE.md) explains the host requirement. Its Linux launcher and Darling services run on x86-64. Darling supplies Mach and XNU interfaces, and libarm64jit translates Apple ARM64 instructions to x86-64. Unkernel’s kwemu runs AArch64 Linux programs only. Loading an Apple image cannot supply that host stack. x86Sim requires a separate x86-64 Linux installation and Apple runtime, without KVM. This page does not launch or connect to x86Sim.

## Limits

- Does not boot unmodified App Store / compiled UIKit `.ipa` binaries (no `dyld`, ObjC/Swift runtime ABI, Apple private frameworks, or FairPlay decryption).
- React Native sideloading runs pure JS/TSX components; compiled Hermes `.hbc` bundles and native C++/ObjC modules require JS shims.
- Sideloaded JS executes inside the browser page; only load code you trust.
- Zero WebGL and zero external CDN dependencies.

## License

MIT
