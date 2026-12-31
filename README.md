# blood-ios-canvas

Local SwiftUI-in-browser simulator and multi-target transpiler written in pure **Blood 0.0.27**.

Edit multi-file SwiftUI apps in the browser, inspect the live view hierarchy and state, trigger interactive `@State` actions inside a simulated iPhone frame, and view transpiled output across Layout, Jetpack Compose, React Native, React, and PWA targets — with zero WebGL and zero external CDN dependencies.

## Quick Start

```bash
blood build
./ios_canvas --port 4190
```

Open `http://127.0.0.1:4190` in a browser.

## Architecture

- **`swift-engine`** (`src/swift_ast.blood`, `src/swift_parser.blood`, `src/swift_eval.blood`, `src/swift_render.blood`) — parses a practical SwiftUI subset (`VStack`, `HStack`, `ZStack`, `ScrollView`, `Text`, `Image(systemName:)`, `Button`, `Spacer`, `Divider`, modifiers, and `@State` bindings), evaluates interactive actions, and renders self-contained HTML fragments alongside the view hierarchy, AST, and diagnostics.
- **`swift-transpiler`** (`src/swift_transpiler.blood`) — transpiles the active SwiftUI source into `Layout`, `Compose`, `RN` (React Native), `React`, and `PWA` outputs for the right-hand code tabs.
- **`server-runtime`** (`src/store.blood`, `src/server.blood`, `src/main.blood`, `scripts/build.sh`) — serves the web UI and exposes the local JSON API (`/api/state`, `PUT /api/files/:name`, `POST /api/action`, `POST /api/reset`, `GET /api/patch`, `POST /api/project`).
- **`canvas-ui`** (`web/index.html`, `web/styles.css`, `web/app.js`) — dark desktop IDE with a file explorer, clickable view hierarchy, iPhone bezel canvas (with zoom and Design inspect mode), and right-hand Code / Inspect / Console / Device panes.
- **`samples/pixgram`** — multi-file SwiftUI photo-feed app (`PixgramApp.swift`, `ContentView.swift`, and supporting feed/story/profile views).
- **`samples/weather`** — multi-file SwiftUI weather app (`WeatherApp.swift`, `ContentView.swift`, `ForecastView.swift`, `CitiesView.swift`) supporting city switching (`San Francisco`, `Tokyo`, `Reykjavik`), `°F / °C` unit toggling, and `Forecast / Cities` tab navigation.

## Constraints

- **Pure Blood 0.0.27** backend and engine.
- **Zero WebGL** — all rendering is standard HTML/CSS/SVG.
- **Zero external CDN dependencies** — runs completely offline on `127.0.0.1`.

## Swarm Provenance

Built by a 5-worker **Locust v0.3.1** swarm across Opus 5.6 (`swift-engine`, `server-runtime`, `canvas-ui`), Astra (`swift-transpiler`), and Neon (`ios-demos-qa`).
