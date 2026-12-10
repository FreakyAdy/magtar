<div align="center">

# ⚡ `magtar`
### A Local-First AI System Builder: Chat → Visual Workflows → Living Automations

**Turn natural-language ideas into inspectable workflow graphs, approval-gated runs, and continuous local automations.**

[![Tests Passing](https://img.shields.io/badge/tests-62%2F62%20passed-10a37f.svg)](src/)
[![TypeScript Strict](https://img.shields.io/badge/TypeScript-strict-3178C6.svg)](tsconfig.json)
[![React 19](https://img.shields.io/badge/React-19-61DAFB.svg)](package.json)
[![React Flow v13](https://img.shields.io/badge/React%20Flow-v13-10a37f.svg)](src/features/build/BuildWorkspace.tsx)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2%20Desktop-24C8DB.svg)](src-tauri/)
[![Local AI](https://img.shields.io/badge/Local%20AI-Ollama%20%7C%20LM%20Studio%20%7C%20OpenCode%20ACP-10a37f.svg)](#-connecting-models--providers)

<p align="center">
  <a href="#-quick-demo">Quick Demo</a> •
  <a href="#-visual-tour">Visual Tour</a> •
  <a href="#-why-magtar">Why Magtar</a> •
  <a href="#%EF%B8%8F-system-architecture">Architecture</a> •
  <a href="#-workflow-capabilities--trust-model">Capabilities & Trust</a> •
  <a href="#-quick-start">Quick Start</a> •
  <a href="#-connecting-models--providers">Providers</a> •
  <a href="#-project-documents">Docs</a>
</p>

<br>

<p align="center">
  <img src="docs/assets/magtar-demo.gif" alt="Magtar end-to-end walkthrough: Chat prompt to visual Build canvas, AI graph update, live arXiv run, Activity analysis, and Systems workspace" width="100%" style="border-radius: 12px; box-shadow: 0 12px 40px rgba(0,0,0,0.5);">
</p>

> **🔒 Local-First & Fail-Closed by Default** — Runs locally in your browser (`http://127.0.0.1:1420/`) or Tauri v2 desktop shell with zero `localStorage` credential storage. Consequential workflow steps pause until explicitly approved, and OpenCode ACP planning sessions run with tool execution blocked.

</div>

---

## ⚡ Quick Demo

Describe an outcome in **Chat**, click **Build this system ↗**, refine steps visually or with natural language, run against live sources (`arXiv`, `GitHub`, `Hacker News`, `Remotive`, `Arbeitnow`, or public `HTTPS`), inspect **Activity**, and monitor ongoing runs in **Systems**:

```bash
# Windows one-click launcher (auto-checks Node, starts local Ollama if installed, opens Magtar)
.\start-magtar.bat

# Cross-platform development server
npm install && npm run dev
```

```text
============================================================
  MAGTAR EXECUTION TRACE (LIVE AI + WEB)
============================================================

  System:      AI Research Paper Tracker (v1)
  Execution:   Live AI + Web (qwen2.5-coder:7b · 127.0.0.1:11434)
  Permissions: Fail-closed gate verified -> Approved for run

  [01] source-search       Fetch papers from arXiv         -> 8 live arXiv items fetched
  [02] normalize           Normalize search results        -> 8 standardized records
  [03] eligibility-filter  Filter relevant papers          -> Screened ML & NLP topics
  [04] eligibility-filter  Filter by transformers & LLM    -> Added via Operator AI update
  [05] rank                Rank papers                     -> Scored by relevance
  [06] prepare-brief       Generate brief summaries        -> Markdown artifact + sources

  Activity Ledger: 14 events recorded · 6 artifacts saved
  Suggestions:     "Relax zero-match filter" -> [Apply to draft] / [Apply upgrade]
============================================================
```

---

## 📸 Visual Tour

### 1. Chat & One-Click Build Handoff (`Chat`)
Conversational planning with persistent local threads, structured Markdown responses (headings, ordered lists, code blocks, tables), and contextual **Build this system ↗** handoff grounded in that exact conversation.

<p align="center">
  <img src="docs/assets/magtar-chat.png" alt="Magtar Chat workspace showing structured Markdown response and Build this system action" width="96%" style="border-radius: 10px;">
</p>

---

### 2. Visual Workflow Editor (`Build`)
Interactive **React Flow** canvas supporting streamed multi-step graph creation, manual `+ Add step` / edge wiring, Inspector step editing & scoped node AI previews, reusable **Agents**, bidirectional **JSON** import/export, immutable version snapshots, and bottom **Operator** graph updates.

<p align="center">
  <img src="docs/assets/magtar-build.png" alt="Magtar Build workspace showing React Flow node graph, Step index, Inspector, and Operator bar" width="96%" style="border-radius: 10px;">
</p>

---

### 3. Run Ledger & AI Improvement Loop (`Activity`)
Inspect ordered run events, raw node outputs, fetched source citations, and click **Suggest improvements** to generate actionable workflow fixes you can apply back into your draft with one click.

<p align="center">
  <img src="docs/assets/magtar-activity.png" alt="Magtar Activity ledger showing completed run, suggested improvements, run events, and fetched arXiv artifacts" width="96%" style="border-radius: 10px;">
</p>

---

### 4. Living Orchestrations & Shared Memory (`Systems`)
Keep saved systems running on a cadence (`Every 15m`, `Every 1h`, `Daily`), view latest orchestration updates alongside **AI Recommendations**, and chat directly with your system's live outputs using memory shared across **Chat ↔ Build ↔ Systems**.

<p align="center">
  <img src="docs/assets/magtar-systems.png" alt="Magtar Systems workspace showing saved orchestrations, cadence controls, AI upgrade recommendations, and shared chat" width="96%" style="border-radius: 10px;">
</p>

---

## 💡 Why `magtar`?

Most AI tools force an awkward split between **ephemeral chat assistants** and **opaque automation scripts**:
* **Plain chat interfaces** forget structure as soon as a prompt grows past a few turns—there is no inspectable pipeline, no step-level debugging, and no recurring execution.
* **Hand-written scripts** hide prompts, filtering rules, and external API calls inside code files without visual inspection, versioned snapshots, or human approval gates before side effects.

**`magtar` bridges both worlds in one local workspace:**
1. **Start in Chat** when you're still thinking through an idea.
2. **Promote cleanly to Build** when you want an editable visual graph with typed ports, assignable agent roles, and JSON portability.
3. **Run safely** with explicit fail-closed approval gates and reproducible `Sample data` vs. `Live AI + Web` execution modes.
4. **Operate continuously in Systems** with shared memory across the originating chat, current workflow definition, and latest run artifacts.

---

## 🏗️ System Architecture

Magtar keeps UI workspaces, domain orchestration, AI adapters, persistence, and loopback runtime bridges cleanly separated:

```mermaid
flowchart LR
    subgraph UI["1. Workspaces & Shared Memory"]
        C["ChatScreen"] --> APP["src/App.tsx\n(State & Shared Thread Sync)"]
        B["BuildWorkspace\n(@xyflow/react)"] --> APP
        A["ActivityPanel"] --> APP
        S["SystemsWorkspace"] --> APP
    end

    subgraph CORE["2. Domain & AI Modules"]
        APP --> D["src/domain/\n(contracts, planner, reducer,\nvalidator, orchestrator, live-runner)"]
        APP --> OC["src/features/opencode/\n(ACP client, JSON parser,\nworkflow-modifier)"]
        APP --> DB["src/persistence/\n(SQLite in Tauri / Browser Store)"]
    end

    subgraph BRIDGE["3. Loopback Runtime Bridges"]
        D --> VITE["vite.config.ts (Dev Bridge)\n& src-tauri/ (Tauri v2 Rust)"]
        OC --> VITE
        VITE --> EXT["Live Sources (arXiv, GitHub,\nHN, Remotive, Arbeitnow, HTTPS)"]
        VITE --> LLM["OpenCode ACP / Ollama /\nLM Studio / OpenAI-compatible"]
    end
```

### Codebase Breakdown

| Path | Responsibility |
| :--- | :--- |
| [`src/domain/`](src/domain/) | Framework-independent types (`contracts.ts`), graph reducer (`reducer.ts`), graph validator (`validator.ts`), deterministic planner (`planner.ts`), fixture runner (`orchestrator.ts`), and live AI/Web execution engine (`live-runner.ts`). |
| [`src/features/opencode/`](src/features/opencode/) | JSON-RPC OpenCode ACP client (`OpenCodeAcpClient.ts`), chat prompts (`chat-prompt.ts`), workflow JSON parser (`workflow-plan.ts`), and AI graph/node modification & run-analysis helpers (`workflow-modifier.ts`). |
| [`src/features/chat/`](src/features/chat/) | Thread history storage/detection (`chat-history.ts`), Markdown parser & renderer, and **Build this system ↗** handoff (`ChatScreen.tsx`). |
| [`src/features/build/`](src/features/build/) | Interactive React Flow node editor, Step index, Inspector (`AI & Quick Edit`, ports, approval test toggle, JSON config), **Agents**/**Versions**/**Schedule** drawers, **JSON** modal, and **Operator** composer (`BuildWorkspace.tsx`). |
| [`src/features/activity/`](src/features/activity/) | Run history timeline, ordered event inspection, Markdown/JSON artifacts, and AI improvement application (`ActivityPanel.tsx`). |
| [`src/features/systems/`](src/features/systems/) | Living orchestrations console with **Run now**, **Keep running** / **Stop** controls, latest run brief + fetched records digest, **Suggest upgrades**, and shared system chat (`SystemsWorkspace.tsx`). |
| [`vite.config.ts`](vite.config.ts) | Loopback dev bridge serving `/__magtar/fetch-sources`, `/__magtar/credentials*`, `/__magtar/openai-completion`, and OpenCode ACP WebSocket spawning with automatic `NO_PROXY=127.0.0.1,localhost,::1`. |
| [`src-tauri/`](src-tauri/) | Native Tauri v2 desktop wrapper, SQLite integration (`tauri-plugin-sql`), OS credential storage (`settings_secret.rs`), and ACP child-process bridge (`opencode_acp.rs`). |

---

## 🎯 Workflow Capabilities & Trust Model

### Workflow Node Types & Editing Controls

| Component / Control | Behavior in `Build` & `Live Runner` |
| :--- | :--- |
| **`source-search`** | Queries configured public feeds (`arXiv`, `GitHub`, `Hacker News`, `Remotive`, `Arbeitnow`, or public `HTTPS` URL) in `Live AI` mode, or bundled fixtures in `Sample data` mode. |
| **`normalize`** | Standardizes heterogeneous records into uniform opportunity/item fields and source links. |
| **`eligibility-filter`** | Applies structured filtering rules plus optional AI semantic criteria screening. |
| **`rank`** | Scores and sorts candidate items by goal relevance using the active model (with deterministic fallback). |
| **`prepare-brief`** | Synthesizes downstream records and citations into a structured Markdown `research-brief` artifact. |
| **Operator & Quick Edit** | Rewrites or extends the existing graph (**Update current graph**), builds fresh (**Generate new graph**), or previews scoped single-node edits inside the **Inspector**. |
| **JSON & Versioning** | Full `schemaVersion: 1` JSON export/upload/conversion modal, plus immutable `SystemVersion` save/restore/duplicate/delete lifecycle. |

### Supported Live Public Sources (`/__magtar/fetch-sources`)

| Source | Domain / Trigger Examples | Output Fields |
| :--- | :--- | :--- |
| **arXiv** | Research papers, ML/NLP/AI queries (`export.arxiv.org`) | Paper title, abstract summary, categories, canonical arXiv URL |
| **GitHub** | Open-source repositories & projects (`api.github.com`) | Repository name, description, star metadata, URL |
| **Hacker News** | Tech discussions & launches | Story title, metadata, external URL |
| **Remotive & Arbeitnow** | Remote jobs, internships, engineering roles | Role title, company, remote/location metadata, URL |
| **Direct Public HTTPS** | Explicit HTTPS page URLs configured on source nodes | Sanitized text excerpt + verified external URL (with SSRF/private-IP blocking) |

### Security & Trust Guarantees

| Safeguard | Implementation |
| :--- | :--- |
| **Zero-`localStorage` API Keys** | Keys are stored in OS keyring via Tauri (`settings_secret.rs`) or `%LOCALAPPDATA%\Magtar\dev\secret.json` in dev mode; remote completions route only through Magtar's loopback proxy. |
| **Fail-Closed Action Permissions** | Steps declaring `PermissionGrant` actions (write/submit/modify or manually toggled checks) halt execution with **Approve for this run** / **Deny** until explicitly decided. |
| **Read-Only ACP Planning** | OpenCode ACP planning and chat sessions reject external filesystem/shell tool permission requests (`onToolBlocked`). |
| **Private-Network Fetch Guard** | Live `HTTPS` URL fetching rejects embedded credentials and non-public/loopback targets against SSRF. |

---

## 🚀 Quick Start

### Prerequisites

* **Node.js `22.12+`** (Node `24 LTS` supported) and **npm** (`package.json` `engines.node`)
* **At least one AI provider**:
  * **Local Ollama** (e.g. `qwen2.5-coder:7b` at `http://127.0.0.1:11434/v1` — auto-detected by Magtar on boot), **LM Studio** (`http://127.0.0.1:1234/v1`),
  * **OpenCode CLI** (`opencode` signed in via `opencode auth login`), or
  * **Remote OpenAI-compatible HTTPS `/v1` API key** configured in **Settings**.
* **Optional (native desktop shell only):** Rust `1.94+` with MSVC toolchain, Microsoft C++ Build Tools, and WebView2 Runtime.

### Option A: One-Click Windows Launcher (`start-magtar.bat`)

```bat
.\start-magtar.bat
```

`start-magtar.bat` automatically verifies Node.js & npm, runs `npm install` if needed, configures `NO_PROXY=127.0.0.1,localhost,::1`, starts local Ollama if installed, launches Vite on **`http://127.0.0.1:1420/`**, and opens your browser. Use `.\start-magtar.bat --check` to run preflight checks without starting servers.

### Option B: Manual Setup (Windows / macOS / Linux)

```bash
git clone https://github.com/FreakyAdy/magtar.git
cd magtar
npm install
npm run dev
```

Open **`http://127.0.0.1:1420/`** in your browser.

---

## 🔌 Connecting Models & Providers

### 1. Local Ollama / LM Studio (Zero API Keys Required)
Magtar automatically probes **`http://127.0.0.1:11434/v1`** on startup when no OpenAI-compatible model is active and wires detected local models such as `qwen2.5-coder:7b`. You can also switch manually anytime:
1. Click **⚙ Settings** in the top-right bar (or **Model settings** in Chat).
2. Click the **Ollama (11434)** or **LM Studio (1234)** preset button, or enter your HTTPS `/v1` endpoint.
3. Confirm the model ID (for example `qwen2.5-coder:7b`), optionally save an API key for remote endpoints, click **Test connection**, and click **Use this model**.

### 2. One-Click OpenCode ACP
1. Install [OpenCode CLI](https://opencode.ai) and authenticate once with `opencode auth login`.
2. Click **Connect OpenCode** in Magtar's top bar (or **Connect OpenCode in 1 click** on the Chat screen).
3. Switch active OpenCode models (default `opencode/big-pickle`) in **Settings**.

---

## 🧪 Verification & Desktop Commands

### Automated Checks

```bash
npm run typecheck   # Strict TypeScript type-checking (tsc --noEmit)
npm test            # Vitest suite (7 test files, 62 tests passing)
npm run build       # Type-check + production Vite bundle
```

### Tauri v2 Desktop Shell (with Rust prerequisites installed)

```bash
npm run tauri:dev     # Launch native desktop window + SQLite persistence
npm run tauri:build   # Build native distributable installer
```

---

## ⚖️ How Magtar Compares

| Capability | `magtar` | Plain AI Chat UI | Hand-Rolled Scripts / Cron |
| :--- | :---: | :---: | :---: |
| **Conversational planning → Structured workflow** | ✅ 1-click **Build this system ↗** | ❌ Text-only | ❌ Manual coding |
| **Interactive visual graph & node Inspector** | ✅ `@xyflow/react` canvas | ❌ None | ❌ None |
| **Live AI + public web + offline fixture modes** | ✅ `Live AI` & `Sample data` | ⚠️ Ad-hoc / no fixtures | ⚠️ Custom per script |
| **Fail-closed approval gates before side effects** | ✅ Explicit runtime pause/approve | ❌ Implicit | ❌ Manual |
| **Continuous scheduling + AI upgrade loop** | ✅ **Systems** + **Activity** | ❌ None | ⚠️ External cron + manual edits |

---

## 📂 Project Documents

* [Product Specification (`SPEC.md`)](SPEC.md)
* [Design Direction (`DESIGN.md`)](DESIGN.md)
* [Build Plan (`BUILD_PLAN.md`)](BUILD_PLAN.md)
* [Skills Plan (`SKILLS_PLAN.md`)](SKILLS_PLAN.md)
* [Agent Contracts (`agents.md`)](agents.md)
* [Architecture & Research Index (`docs/README.md`)](docs/README.md)
