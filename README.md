# Magtar

Magtar is a local-first AI system workspace where you can move smoothly from natural-language **Chat** to a visual, editable **Build** workflow graph, execute runs against live public sources or offline fixtures, enforce explicit permission approvals, review run **Activity** with improvement suggestions, and schedule recurring local runs.

> **Repository status:** The web/dev runtime (`http://127.0.0.1:1420/`), domain engine, OpenCode ACP bridge, local model & API key integration, and test suite are complete and verified. The Tauri desktop shell (`src-tauri/`) is included, while native Rust compilation (`tauri:dev` / `tauri:build`) requires installing the Rust/MSVC toolchain on your machine.

---

## Key Features

### 1. Chat Workspace & Persistent History
- **Conversational planning:** Ask questions, brainstorm workflows, or describe an outcome in natural language.
- **Structured Markdown responses:** Supports headings, paragraphs, lists, blockquotes, inline code/code blocks, links, and tables.
- **Persistent threads:** Conversations are saved locally (SQLite in Tauri desktop or browser storage in web dev mode) with search-friendly thread titles, quick thread switching, deletion, and a **New chat** action.
- **Chat-to-Build handoff:** When a message describes an automatable workflow, Chat offers **Open in Build**, carrying your prompt and thread context directly into the visual builder.

### 2. Visual Build Canvas (`@xyflow/react`)
- **Streamed AI graph construction:** Prompts generate structured multi-step workflows that stream onto an interactive canvas as typed nodes (`input`, `source`, `filter`, `agent`, `transform`, `approval`, `output`) with `IN`/`OUT` ports and directed connections.
- **Direct graph editing:** Add or delete steps, drag nodes, connect or disconnect edges, update existing graphs without losing unrelated structure, or inspect and edit node titles, purposes, and JSON configurations in the Inspector.
- **Agent roles:** Define and edit system agents (`Agent` drawer) and assign specific agents to individual workflow nodes.
- **AI & quick edits:** Request targeted workflow modifications or single-node configuration edits with natural language or deterministic suggestions.
- **JSON export/import & versioning:** Export/import workflow JSON schemas (`schemaVersion: 1`), save immutable `SystemVersion` snapshots, duplicate systems, rename or delete saved systems, and restore earlier versions.

### 3. Dual Execution Modes & Approval Gates
- **Live AI & public sources mode (`live`):** Executes steps through your active AI provider (OpenCode ACP or OpenAI-compatible model) and fetches public data through Magtar's local dev runtime bridge (`/__magtar/fetch-sources`), supporting:
  - Opportunities (`Remotive`, `Arbeitnow`)
  - Research papers (`arXiv`)
  - Code repositories (`GitHub`)
  - Tech news (`Hacker News`)
  - Direct public `HTTPS` URLs (with SSRF/private-network checks)
- **Sample data mode (`fixture`):** Deterministic local opportunity fixtures for repeatable, offline testing.
- **Fail-closed action permissions:** Nodes marked with consequential action gates pause runs with an explicit approval banner (**Approve for this run** / **Deny**). Unapproved consequential steps cannot run, and OpenCode ACP planning sessions reject filesystem/shell tool permission requests (`onToolBlocked`).

### 4. Activity, Brief Artifacts & Improvement Loop
- **Run ledger:** Tracks every run's lifecycle (`running`, `waiting`, `completed`, `failed`, `cancelled`, `interrupted`), timestamps, step-by-step events, and generated structured Markdown brief artifacts.
- **Execution → Improvement:** Click **Suggest improvements** on any completed or failed run to analyze bottlenecks or errors (via AI or deterministic heuristics) and apply recommended node patches back to your draft with one click.

### 5. Local Scheduling
- Create one-time (`once`), `daily`, or `weekly` schedules pinned to saved `SystemVersion` snapshots in the **Schedule** drawer while Magtar is running, with next-run preview, pause/resume, and cancel controls.

### 6. Flexible Model Providers & Secure Key Storage
- **One-click OpenCode ACP:** Connect OpenCode directly from the top bar (**Connect OpenCode**), Chat screen (**Connect OpenCode in 1 click**), or **Settings**, and switch between installed OpenCode models (defaulting to `opencode/big-pickle`).
- **Local & remote OpenAI-compatible models:** Quick-fill presets for **Ollama** (`http://127.0.0.1:11434/v1`) and **LM Studio** (`http://127.0.0.1:1234/v1`), or configure any HTTPS `/v1` endpoint.
- **Zero-`localStorage` secret handling:** API keys are never written to `localStorage` or exported system definitions. Native Tauri builds use the OS credential store (`settings_secret.rs`); local Vite dev mode stores keys locally in `%LOCALAPPDATA%\Magtar\dev\secret.json` (on Windows) and forwards remote HTTPS completion requests through Magtar's loopback-only proxy.

---

## How It Works (Architecture)

Magtar cleanly separates domain logic, UI workspaces, AI bridges, persistence, and runtime bridges:

```text
ChatScreen / BuildWorkspace / ActivityPanel / SettingsScreen   (React UI + @xyflow/react)
                         │
                         ▼
               src/App.tsx (State + Orchestration)
        ┌────────────────┼────────────────┬────────────────────┐
        ▼                ▼                ▼                    ▼
  src/domain/    src/features/     src/persistence/    vite.config.ts (Dev Bridge)
  (contracts,     opencode/ &      (SQLite in Tauri     & src-tauri/ (Desktop Rust)
   planner,       settings/         or browser store)
   reducer,
   validator,
   orchestrator,
   live-runner)
```

- **`src/domain/`**: Framework-independent types (`contracts.ts`), graph reducer (`reducer.ts`), validation (`validator.ts`), workflow planning (`planner.ts`), deterministic fixture runner (`orchestrator.ts`), and live execution engine (`live-runner.ts`).
- **`src/features/opencode/`**: JSON-RPC ACP client (`OpenCodeAcpClient.ts`), chat prompt formatting (`chat-prompt.ts`), workflow JSON parser (`workflow-plan.ts`), and AI modification/improvement helpers (`workflow-modifier.ts`).
- **`vite.config.ts`**: Provides Magtar's loopback-only development bridge:
  - Spawns and streams `opencode acp` over Vite HMR WebSockets (including automatic multi-tab takeover and unreachable loopback proxy cleanup with `NO_PROXY=127.0.0.1,localhost,::1`).
  - Serves `/__magtar/fetch-sources`, `/__magtar/credentials*`, and `/__magtar/openai-completion`.
- **`src-tauri/`**: Native desktop wrapper using Tauri v2, SQLite (`tauri-plugin-sql`), OS keyring secrets, and native process management (`opencode_acp.rs`).

---

## Requirements

- **Node.js** `22.12` or newer (Node `24 LTS` supported) and **npm**
- **One AI provider** (choose whichever fits your setup):
  - **OpenCode CLI (`opencode`)**: Installed and authenticated (`opencode auth login`) for 1-click OpenCode ACP planning and Chat.
  - **Local model server**: Ollama or LM Studio running locally (no API key needed).
  - **Remote OpenAI-compatible API**: Any HTTPS `/v1` endpoint + API key saved in **Settings**.
- **Optional — Tauri desktop shell only:** Rust `1.94+` with MSVC toolchain, Microsoft C++ Build Tools (**Desktop development with C++**), and Microsoft Edge WebView2 Runtime.

---

## Installation & Quick Start

### Option A: One-Click Windows Launcher (`start-magtar.bat`)

1. Clone or download this repository and open the project folder.
2. Double-click **[start-magtar.bat](start-magtar.bat)** (or run `.\start-magtar.bat` in PowerShell / Command Prompt).

`start-magtar.bat` automatically:
- Verifies Node.js and npm are available.
- Runs `npm install` on first launch if `node_modules` is missing.
- Checks whether the `opencode` CLI is installed and configures `NO_PROXY=127.0.0.1,localhost,::1`.
- Starts Magtar at **`http://127.0.0.1:1420/`** and opens your default browser once the server responds (or opens the tab directly if it is already running).

> **Tip:** To verify your environment without launching the server or opening a browser, run `.\start-magtar.bat --check`.

### Option B: Manual Setup (Windows / macOS / Linux)

```bash
git clone https://github.com/FreakyAdy/magtar.git
cd magtar
npm install
npm run dev
```

Open **`http://127.0.0.1:1420/`** in your browser.

---

## Connecting OpenCode ACP or Another Model

### 1-Click OpenCode ACP
1. Make sure the [OpenCode CLI](https://opencode.ai) is installed and signed in (`opencode auth login`).
2. Start Magtar and click **Connect OpenCode** in the top navigation bar (or **Connect OpenCode in 1 click** on the Chat welcome screen).
3. Once connected, the status badge switches to **`ACP · <model>`**. You can change the active OpenCode model (for example `opencode/big-pickle`, `opencode/nemotron-3.5-lightning-free`, or other configured models) anytime in **Settings**.

### Using Ollama, LM Studio, llama.cpp, or an API Key
1. Click **⚙ Settings** in the top right (or **Use local or API model** on the Chat screen).
2. Under **OpenAI-compatible model**:
   - Click **Ollama (11434)** (`http://127.0.0.1:11434/v1`), **LM Studio (1234)** (`http://127.0.0.1:1234/v1`), or **llama.cpp (8001)** (`http://127.0.0.1:8001/v1`, defaulting to `inkling-2-mini-q4`), or enter your HTTPS `/v1` base URL.
   - Enter the model name (e.g. `inkling-2-mini-q4` or `qwen2.5-coder:14b`).
   - For remote HTTPS endpoints, paste your API key and click **Save key**.
3. Click **Test connection**, then click **Use this model**.

> **Automatic local model startup:** If `%LOCALAPPDATA%\Magtar\models\Inkling-2-Mini-UD-Q4_K_M.gguf` and `llama.cpp` (`llama-server`) are installed on Windows, `start-magtar.bat` starts `llama-server` on `http://127.0.0.1:8001/v1` automatically and Magtar wires `inkling-2-mini-q4` on first boot.

---

## Verification & Desktop Commands

### Automated Checks

```bash
npm run typecheck   # TypeScript strict type-checking
npm test            # Vitest unit & integration test suite
npm run build       # Type-check + production Vite bundle
```

### Tauri Desktop Shell (after installing Rust prerequisites)

```bash
npm run tauri:dev
npm run tauri:build
```

---

## Project Documents

- [Product specification](SPEC.md)
- [Design direction](DESIGN.md)
- [Build sequence](BUILD_PLAN.md)
- [Research and architectural decisions](docs/README.md)
