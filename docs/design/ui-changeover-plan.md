# Magtar UI Changeover Plan

**Status:** Approved Implementation Plan (Milestone 1)  
**Scope:** Complete visual and structural changeover across all 7 Magtar workspaces (`AppShell`, `ChatScreen` + `ChatHistoryPanel`, `BuildWorkspace`, `SystemsWorkspace`, `ActivityPanel`, `SchedulePanel`, and `SettingsScreen`)  
**Specification Reference:** Complete UI Changeover Spec (Obsidian Graphite + Violet Primary + Emerald Agent/Live)

---

## 1. Design Vision & Non-Negotiable Principles

This changeover replaces Magtar's flat `#212121` neutral-gray surface palette and emerald-only accent scheme with a refined **Obsidian Graphite + Violet Primary + Emerald Agent/Live** visual system:

1. **Preserve Magtar Identity & All Capabilities**: All Magtar branding (`Magtar`), domain contracts (`System`, `WorkflowNode`, `Connection`, `Run`, `Schedule`, `PermissionGrant`, `Approval`, `Artifact`), Chat-to-Build handoff, persistent Chat threads, Systems operations, Activity ledger, Schedules, and Settings credential handling remain intact.
2. **Fail-Closed Security & Permission Boundaries**:
   - No `PermissionGrant` is ever silently granted or elevated.
   - Consequential actions (`write`, `submit`, `spend`, `delete`) always require explicit per-run user `Approval` (`Approve for this run` / `Deny`).
   - API keys and secrets are never persisted into `System`, `Run`, `Artifact`, `localStorage`, or exported JSON.
3. **Domain Schema Backwards Compatibility**:
   - `NodeKind` (`"source-search" | "normalize" | "eligibility-filter" | "rank" | "prepare-brief"`) remains unchanged so `validateSystem`, `runMockWorkflow`, `runLiveWorkflow`, `parseOpenCodeWorkflowPlan`, and `parseWorkflowJsonInput` stay 100% compatible with `schemaVersion: 1` data.
   - New node-level editor metadata (`nodeRole`, `agentTools`, `chatModel`, `maxIterations`, `memoryLimit`) is stored cleanly inside `WorkflowNode.config`.
4. **Accessibility & Contrast**:
   - WCAG AA text contrast on all obsidian surfaces (`#F3F4F8` primary, `#C7CBD6` secondary, `#8E92A4` metadata).
   - Visible `:focus-visible` violet focus rings, keyboard navigation across rails/tabs/nodes/inspectors, `prefers-reduced-motion: reduce` fallbacks, and paired text/icon indicators for every state.
   - Clean non-overlapping layouts at `1440×900`, `1280×800`, and narrow/mobile `<= 760px` viewports.

---

## 2. Visual Theme & Token System (`src/styles/tokens.css`, `src/styles/global.css`)

### 2.1 Color Architecture

| Role | Token | Value | Usage |
| --- | --- | --- | --- |
| App backdrop | `--bg` | `#0A0A0D` | Deepest app frame & outer backdrop |
| Canvas viewport | `--bg-canvas` | `#0C0C10` | React Flow dot-grid canvas (`20px × 20px`, `1px` dots at `9%` white) |
| Primary shell/panel | `--surface` | `#111116` | Left navigation rail, top bars, dock panels, inspector shell |
| Raised cards/nodes | `--surface-raised` | `#18181F` | Workflow nodes, cards, segmented pill tracks, secondary buttons |
| Elevated controls | `--surface-elevated` | `#20202A` | Selected rows, active inputs, floating controls |
| Hover fill | `--surface-hover` | `#272733` | Interactive hover states |
| Hairline border | `--line` | `rgb(255 255 255 / 8%)` | Quiet 1px structural dividers and card outlines |
| Interactive border | `--line-strong` | `rgb(255 255 255 / 15%)` | Inputs, handles, active tracks |
| Primary text | `--text` | `#F3F4F8` | Headings, active labels, node titles |
| Secondary prose | `--text-secondary` | `#C7CBD6` | Descriptions, markdown body prose |
| Metadata / labels | `--muted` | `#8E92A4` | Uppercase micro-labels, timestamps, placeholders |
| Primary violet | `--accent-primary` | `#7C3AED` | `Save`, `+ New workflow`, active switches, send buttons |
| Primary violet hover | `--accent-primary-hover` | `#8B5CF6` | Hover state for primary violet CTAs |
| Soft violet tint | `--accent-primary-soft` | `rgb(124 58 237 / 16%)` | Active nav pills, selected tabs |
| Violet border | `--accent-primary-border` | `rgb(139 92 246 / 45%)` | Focused controls and active provider cards |
| Agent / live emerald | `--accent-agent` | `#22C55E` | AI Agent orchestration border, `MAIN` badge, `ID:` pill, live steps |
| Emerald soft / border | `--accent-agent-soft` / `--accent-agent-border` | `12%` / `45%` of `#22C55E` | Agent tool badges, active status pills |

### 2.2 Legacy Signal Alias Mapping

To guarantee zero regressions across existing components and progressive updates, existing `--signal-*` CSS variables map cleanly onto the new palette:
- `--signal-build`: `#8B5CF6` (violet building/proposed accent)
- `--signal-build-dim`: `#5B21B6`
- `--signal-structure`: `#D8B4FE` (structural links/highlights)
- `--signal-active`: `#A78BFA` (high-contrast interactive violet links/focus)
- `--signal-ready`: `#34D399` (connected / complete / ready emerald)
- `--signal-running`: `#38BDF8` (streaming / running sky)
- `--signal-review`: `#FBBF24` (needs-approval / warning amber)
- `--signal-blocked`: `#F87171` (blocked / failed crimson)

---

## 3. Workspace Layout Mapping (All 7 Workspaces)

### 3.1 `AppShell` (`src/shell/AppShell.tsx`, `src/shell/app-shell.css`)
- **Full-Height Left Navigation Rail (`240px` desktop, collapsible to `0`)**:
  - **Brand Header**: Geometric violet Magtar emblem + `Magtar` wordmark + rail collapse toggle (`«`), with a non-intrusive left-edge reopen trigger when collapsed.
  - **Primary Vertical Nav (6 routes with 16px SVG icons)**:
    1. `Chat`
    2. `Build` (includes an expandable chevron when saved workflows exist to peek/jump between saved workflows inline)
    3. `Systems`
    4. `Activity`
    5. `Schedules` (displays active schedule count badge when `activeScheduleCount > 0`)
    6. `Settings`
  - **Contextual Body**:
    - On `Chat`: embeds `ChatHistoryPanel` (`+ New chat`, `Recent chats`, delete thread button).
    - On all non-`Chat` routes: shows the `WORKFLOWS / SYSTEMS` quick-switcher list with version/status metadata and hover/focus duplicate (`⧉`) button.
  - **Bottom Rail Footer**:
    - **Local Workspace / Provider Status Card**: Shows workspace avatar, active provider/model (`ACP · <model>`, `Local · <model>`, or `Connect OpenCode`) with emerald/muted status dot; clicking either connects OpenCode or opens `Settings`.
    - **Primary CTA**: Full-width violet `+ New workflow` button (`onNewWorkflow` or navigates to `build`).
- **Mobile & Narrow Viewports (`<= 760px`)**:
  - Compact `48px` mobile topbar with menu toggle button, `Magtar` mark, and current section pill.
  - Slide-over navigation drawer controlled across **all 6 sections** (`mobileRailOpen` + `chatHistoryOpen` compatibility), dismissible via backdrop click, navigation selection, or `Escape`.

### 3.2 `BuildWorkspace` (`src/features/build/BuildWorkspace.tsx`, `src/features/build/build-workspace.css`)
- **Top Workspace Bar (`52px`, `#111116`)**:
  - Left: optional `← Chat` back link, breadcrumb `Workflows / <goal> / <inline-renameable workflow pill>`, version & status badge (`vN · STATUS`).
  - Right: `Active` app-open schedule toggle switch (`role="switch"`), `Share` (Export/Import JSON modal), violet `Save` button, `Run` / `Cancel run` / `Pause build` action, and `...` overflow menu (JSON, Versions, AI Agents, Schedule, Steps Index, Execution mode, Duplicate, Full Activity, Delete).
- **Middle Editor Grid**:
  - **Main Stage**: Centered floating segmented tabs (`Editor | Executions | Test`), fail-closed amber permission gate banner when approval is required, and `#0C0C10` dot-grid React Flow canvas.
  - **Custom `MagtarNode` Variants**:
    - `Trigger` card (`236px`, `#18181F`, `TRIGGER` micro-header).
    - `AI Agent` orchestration card (`280px`, `1.5px solid #22C55E` with `--glow-agent`, `MAIN` badge, scrollable `AI AGENT TOOLS` list capped at `156px` height, inline `+ Add tool` popover with `nodrag nopan`).
    - `Action` card (`236px`, `#18181F`, `ACTION` micro-header).
  - **Floating Controls**: `<CanvasFloatingControls />` rendered inside `<ReactFlow>` at `bottom-left` (`Fit view`, `Undo`, `Delete selected`) plus top-right toolbar pill (`+ Add step`, `Steps (N)`, `Properties`).
  - **Collapsible Right Properties Panel (`300px` desktop, slide-over `<= 960px`)**: `Properties` header with emerald `ID:` pill, `NODE NAME`, `DESCRIPTION`, `CHAT MODEL`, 2-column `Max Iterations` + `Memory limit` (bidirectional sync with Advanced JSON), `ASSIGNED AGENT`, `Apply changes`, and collapsible `AI & Quick Edit`, `Tools, Ports & Permissions`, and `Advanced JSON` disclosures.
- **Bottom Split Dock (`clamp(170px, 24vh, 224px)` desktop, collapsible to `38px`)**:
  - **Left — `AI collaboration chat`**: Mode pill (`Update graph | New graph`), proactive system review hint (`buildProactiveCollaborationHint`), inline assistant replies/errors (never routed to global error banner), and bottom composer.
  - **Right — `Live execution logs`**: Scoped strictly to `latestRun.run.systemId === build.system.id`, with `156px` clickable step status column (`✓`, `↻`, `!`, `✕`, `•`) and dark `#0B0B0F` JSON/event viewer with copy button.

### 3.3 `ChatScreen` & `ChatHistoryPanel` (`src/features/chat/*`)
- `#0A0A0D` canvas with `#111116` history panel, `768px` centered conversation stream, `#18181F` / `#20202A` message cards, `--accent-primary` (`#7C3AED`) `Build this system ↗` CTA, emerald connected provider pill, and rounded bottom composer with violet focus halo.

### 3.4 `SystemsWorkspace` (`src/features/systems/*`)
- `260px` `#111116` systems list with live/scheduled emerald indicator and version tags, `#0A0A0D` detail stage with `Run now` (`#7C3AED`), `Keep running` cadence selector + `Stop`, `Open in Build`, `Latest output`, `Suggest upgrades` / `Apply upgrade`, and embedded `System chat`.

### 3.5 `ActivityPanel` (`src/features/activity/*`)
- Run History list (`#111116`) + Run Details (`#0A0A0D`) with monospace telemetry strip (`SYSTEM VERSION`, `STARTED`, `EVENTS`, `OUTPUTS`), `Suggest improvements` + `Apply to draft`, semantic timeline markers, and artifact/source cards.

### 3.6 `SchedulePanel` (`src/features/schedules/*`)
- Unified obsidian styling (`#111116` cards, `#18181F` inputs, `#7C3AED` primary action, `#FBBF24` `APP OPEN ONLY` runtime boundary banner), rendered both in `BuildWorkspace`'s Schedule drawer and as the dedicated `Schedules` top-level route with system switcher.

### 3.7 `SettingsScreen` (`src/features/settings/*`)
- Obsidian `#0A0A0D` layout with `#111116` provider cards (`--accent-primary-border` active state), OpenCode ACP connection/model controls, OpenAI-compatible presets (`Ollama`, `LM Studio`, `llama.cpp`), and OS/dev credential store API key controls.

---

## 4. Key Interactive Flow Invariants

1. **Chat -> Build Handoff**: Preserves `OpenBuildRequest` thread context, streams nodes onto the dot-grid canvas, and keeps draft/unsaved status explicit.
2. **`Active` Switch in Build**: Turning `Active` ON validates `validateSystem(build.system)`, verifies all `PermissionGrant` items are granted and non-consequential (failing closed to the `Test` tab/permission card if not), saves unsaved changes, and activates the app-open schedule without ever setting `build.status` to `"paused"`.
3. **Structured Properties <-> Advanced JSON Sync**: Editing `CHAT MODEL`, `Max Iterations` (`1..100`), or `Memory limit` updates `selectedConfig` immediately while preserving domain config keys (`query`, `source`, `agentTools`, etc.); editing valid JSON updates the structured controls.
4. **Cross-System Log Isolation**: `BuildWorkspace` filters `runs` and guards `latestRun` by `build.system.id` so logs from another system never appear in the active Build view.

---

## 5. Verification Plan

1. **Static & Build**: `npm run typecheck`, `npm test` (62 existing tests + unit & SSR tests), and `npm run build`.
2. **Rendered Browser Inspection**: Verify desktop (`1440×900`, `1280×800`) and narrow (`720×800`) viewports via headless browser for zero horizontal overflow, zero overlapping/clipped controls, and visual fidelity across all 7 workspaces.
