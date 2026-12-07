# Magtar

Magtar is a local-first desktop workspace for creating, inspecting, and running AI systems. Chat and workflow planning use OpenCode ACP with Big Pickle; the first workflow executor uses deterministic opportunity fixtures and keeps the domain independent from Tauri and the canvas library.

## Requirements

- Node.js 22.12 or newer (Node 24 LTS works)
- npm
- For the Tauri desktop window: Rust 1.94 or newer with the MSVC toolchain, Microsoft C++ Build Tools with **Desktop development with C++**, and Microsoft Edge WebView2 Runtime

The frontend can be developed and previewed in a browser without the Rust toolchain. Tauri's native window and package commands require the desktop prerequisites above.

## Install and run

```powershell
npm install
npm run dev
```

The browser preview is served at `http://localhost:1420`. In development, it can connect to the installed OpenCode CLI through the local ACP bridge.

## Verify

```powershell
npm run typecheck
npm test
npm run build
```

## Run the desktop shell

After installing the Tauri prerequisites:

```powershell
npm run tauri:dev
npm run tauri:build
```

The Tauri window uses the system WebView2 runtime on Windows. Other supported systems need their Tauri platform prerequisites installed; cross-platform behavior must be checked on each target OS.

## Local data and permissions

The desktop shell grants the main window only Tauri core defaults and the SQL plugin permissions needed for the local SQLite database. The ACP client starts OpenCode in a Magtar app-data workspace and rejects tool permissions. The API-compatible endpoint is configured separately; native builds store its optional key in the OS credential store. The current runner reads bundled opportunity samples only; it does not fetch live opportunities or authorize external actions.

## Project documents

- [Product specification](SPEC.md)
- [Design direction](DESIGN.md)
- [Build sequence](BUILD_PLAN.md)
- [Research and decisions](docs/README.md)
