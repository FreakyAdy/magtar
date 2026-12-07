# Magtar visual system

**Status:** Research draft v0.1  
**Scope:** Desktop Chat and Build interface, especially the live workflow workspace  
**Source of truth:** `DESIGN.md`, with product behavior from `SPEC.md`

## Outcome

Use a restrained command-report language for Magtar: near-black surfaces, orange diagnostics, mint/cyan system geometry, concise labels, and a readable conversational layer. The workflow remains the main object. Telemetry and the Relay Council add context around it; the Operator communicates state without becoming a character or mascot.

This is an original Magtar interface. Carry forward the ideas of visible infrastructure, independent review, and a compact non-human Operator. Use Magtar's own names, node shapes, symbols, layout, copy, and motion. Do not reproduce film marks, robot forms, dialogue, or fictional interface artwork.

## Evidence and product requirements

- `DESIGN.md` sections 2.1–2.2 define the near-black, orange, mint/cyan, report-panel language and call for restrained glow, a compact Operator, visible review roles, and a clean view.
- `DESIGN.md` sections 3–7 define the Relay Council roles, concise Operator voice, explicit node states, Chat/Build relationship, incremental construction, and reduced-motion requirement.
- `SPEC.md` sections 4–6 and 9–10 require distinct Chat and Build modes, an inspectable live graph, readable state, permission review, preserved partial builds, and a responsive UI.
- `docs/ux/mvp-flows.md` recommends a three-pane workspace, plain-language state labels, scoped node editing, and a visible recovery path.

## Current layout refinement

- Chat has no sample request or large hero prompt. It opens with an empty conversation and a bottom-docked composer.
- Build uses the same bottom-docked Operator composer beneath a fixed-height workspace. The left sidebar holds the step list; the right sidebar edits the selected node.
- Keep node name, purpose, and scoped-edit preview visible. Put JSON configuration, ports, and access details in an Inspector disclosure. Keep review checks collapsed until requested.
- Scroll conversation, step-list, and Inspector content inside their own panes. The app frame and Build canvas stay fixed while Inspector content changes.

## Design principles

1. **Graph first:** reserve the largest, clearest area for the workflow and its live state.
2. **Report, then detail:** show state and next action first; expose event codes, evidence, and diagnostics on demand.
3. **Every state has a word:** color may reinforce a state, but never carries its meaning alone.
4. **Warm signals, cool structure:** orange denotes build activity and diagnostics; mint/cyan denotes validated structure and data flow.
5. **Operator as instrument:** communicate through concise language and a small geometric status mark, not an avatar.
6. **Motion explains change:** animate only new components, active connections, and state changes; support an equivalent static view.

## Tokens

The values below start from `DESIGN.md`. The palette was checked with the WCAG relative-luminance contrast formula against the black and panel surfaces. The displayed ratios are for normal text; focus rings, thin lines, and small graph details need separate visual checks.

| Token | Value | Use | Contrast on `#050607` / `#0B0E0F` |
| --- | --- | --- | ---: |
| `--bg` | `#050607` | App and canvas background | — |
| `--surface` | `#0B0E0F` | Panels and sidebars | — |
| `--surface-raised` | `#121718` | Menus, selected inspector section | — |
| `--line` | `#26312F` | Panel dividers and quiet borders | — |
| `--text` | `#E8F0ED` | Body copy and primary labels | 17.50 / 16.71:1 |
| `--muted` | `#71807B` | Secondary text and metadata | 4.90 / 4.68:1 |
| `--signal-build` | `#FF6A1A` | Proposed/building outlines, diagnostics | 7.08 / 6.76:1 |
| `--signal-build-dim` | `#9A3D16` | Decorative edge or inactive trace only | Do not use for small text |
| `--signal-structure` | `#B8FFE9` | Validated nodes, primary graph paths | 17.88 / 17.08:1 |
| `--signal-active` | `#63E6E2` | Selection, focus, active controls | 13.47 / 12.87:1 |
| `--signal-blocked` | `#FF3B30` | Blocked state and errors | 5.72 / 5.46:1 |
| `--signal-ready` | `#7DFF8A` | Successful verdicts | 15.97 / 15.26:1 |
| `--signal-review` | `#FFC266` | Needs-review / approval state | Verify before use for text |

Use `--signal-build-dim` only for non-text decoration: its contrast is intentionally subdued. Recheck `--signal-review` against both surfaces before using it for text. Keep the base readable without glow. Glow is a short outer halo on active geometry, never the only boundary between items.

### Typography

- Use the platform UI sans-serif stack for sentences, form labels, explanations, and help text.
- Use the platform monospace stack for node types, event names, timestamps, counters, status strips, and compact diagnostics.
- Set body and control text to at least 14 px at the normal desktop scale. Keep metadata at 12 px minimum and pair it with a clear value or icon.
- Use uppercase for short telemetry labels only (`MODE`, `ACCESS`, `RUN`). Keep explanatory copy in sentence case.
- Avoid condensed display fonts and all-monospace screens; the interface must remain comfortable to read for long sessions.

### Shape, spacing, and depth

- Build a 4 px spacing scale (`4, 8, 12, 16, 24, 32`). Use 1 px dividers and mostly 3–5 px corner radii for an instrument-panel feel.
- Use rectangular report modules with a small title strip, visible status, and optional detail region. Do not place every item in an equally prominent card.
- Use borders and subtle surface shifts to define panels. Reserve shadows for popovers; reserve glow for live state.
- Keep labels aligned and values easy to scan. Avoid texture, scanlines, chromatic aberration, and decorative noise that competes with graph edges or text.

## State language

Every state uses a text label and, where useful, an icon. The color is a second cue.

| Domain state | Visual treatment | Required accompanying cue |
| --- | --- | --- |
| Proposed | Orange outline, low-intensity build trace | `PROPOSED` and a short purpose |
| Building | Orange edge and local progress marker | `BUILDING` plus current action |
| Ready | Stable mint/cyan edge | `READY` or `VALID`; no permanent glow |
| Running | Mint/cyan directional edge; restrained moving marker | `RUNNING` plus current node/action |
| Needs review / approval | Amber boundary and review icon | `NEEDS REVIEW` or `APPROVAL REQUIRED`, with decision control |
| Blocked / failed | Red boundary or marker | `BLOCKED` / `FAILED`, a reason, and recovery action |
| Complete | Quiet green/mint check | `COMPLETE` and result summary |
| Paused | Neutral/dimmed activity marker | `PAUSED` and a resume action |

Do not use red/green alone to communicate success or failure. Do not flash warnings. Error copy should identify the affected node and explain how to recover.

## Component requirements

### App shell and Chat

- Keep **Chat** and **Build** as clearly named, persistent primary navigation items with a visible active mode.
- Chat uses a quiet conversation layout, a familiar composer, a concise Operator response, and an explicit **Open in Build** action when a reusable system is proposed.
- Handoff carries the original request and visible assumptions into Build. Chat should not expose graph codes or detailed telemetry by default.

### Build workspace

At a 1280 px laptop width, use three panes: a step index on the left (about 220 px), a flexible graph area (at least 500 px), and a selected-node Inspector on the right (about 280 px). Dock the Operator composer below the panes, aligned with the Build workspace. Keep the header compact and remove unexplained local counters or provider telemetry. Put provider configuration in Settings. Show permission review only when the workflow requests access or a consequential action; the first fixture path clearly states its read-only local scope.

At narrower widths, collapse the left pane and Inspector into drawers. Keep the canvas, zoom controls, selected-node name, and primary action reachable without horizontal scrolling. Avoid shrinking node labels until they are unreadable.

### Workflow node and connection

- A node card shows its name, type, short purpose, state, and labeled input/output ports. The short purpose must explain why the node exists.
- Use a distinct focus ring and selected state. Keyboard users must be able to move between nodes, select one, inspect it, and reach its actions.
- The Inspector exposes purpose, configuration, input/output, tools, permissions, and latest result. Keep edits scoped to the selected node and identify affected dependencies.
- Draw a connection only after both endpoints exist. Label data passed where the label clarifies intent. Use mint/cyan for valid paths and orange only while a path is being constructed.
- Keep run activity attached to the same graph: show the active node and completed/failed states without replacing the workflow with a separate opaque progress screen.

### Relay Council

Use the Analyst, Guardian, and Advocate roles named in `DESIGN.md`. The default treatment is a compact **Review** strip with each role's short verdict and evidence summary. Expand to a report panel for confidence, assumptions, risks, and next action. A triangular or branching diagram may be used inside the expanded review view, but it must not take visual priority over the user's workflow. Council output is advice; it cannot stand in for explicit user approval.

### Operator

Render a small original geometric status mark beside concise narration. Distinguish idle, thinking, building, waiting, blocked, and complete with shape, label, and restrained motion. Keep the Operator input in a bottom composer shared in position with Chat. Keep raw provider controls in Settings. Avoid eyes, faces, character-like poses, or film-specific robot silhouettes. Humor and verbosity are content settings, not changes to color or motion that could obscure a permission or failure state.

### Report and activity modules

- Put `MODE`, `STATUS`, `ACCESS`, `RUN`, elapsed time, and source counts in a stable label/value grid.
- Keep raw event names, timestamps, and diagnostics in an expandable activity detail view.
- Link a run event to its node and Inspector section. Show source references and partial outputs on failure.
- A clean view hides secondary telemetry but preserves the system map, state labels, permissions, and primary controls.

## Motion and accessibility

- Use a short fade/position transition for an arriving node, a thin trace when a connection is created, and a restrained marker for the active run edge.
- Never animate the entire canvas or pulse continuously when nothing is happening. Do not rely on animation to reveal an event or state.
- Under `prefers-reduced-motion: reduce`, switch to immediate state changes and a static active-edge marker. Preserve progress text and event order.
- Provide visible keyboard focus, accessible names for node type/name/state, and a non-canvas Inspector path to the same configuration. Status updates should be announced without repeatedly reading the full graph.
- Keep the text and controls usable at OS zoom and at narrow laptop layouts. Confirm actual contrast and focus visibility in the running app; color calculations alone do not validate canvas hit targets or thin outlines.

## Tradeoffs and recommendation

- **Telemetry density vs. legibility:** the report aesthetic supports useful diagnostics, but raw counters and codes overwhelm new users. Keep essential state visible and put technical detail behind disclosure.
- **CRT signal vs. sustained comfort:** orange/cyan and glow give the Build workspace identity, but broad neon and scanline effects reduce readability. Use color on status and structure, not on every surface.
- **Triangular Council vs. workflow hierarchy:** the Council graphic signals independent review, but the workflow must remain the primary object. Keep the triangle in the expanded review treatment and show a small verdict strip by default.
- **Desktop detail vs. laptop width:** three panes support inspection but compete for graph space. Make side panes collapsible and preserve the selected item context when they close.

**Recommendation:** implement the token set and component rules above with CSS and native vector geometry. Start with one light-on-dark theme, verify contrast and keyboard states in the actual app, and add a clean telemetry view before considering any additional themes or bitmap art.

## Files changed

- Added `docs/design/visual-system.md`.

## Verification

- Read the complete `SPEC.md`, `DESIGN.md`, `codex.md`, `agents.md`, `BUILD_PLAN.md`, `SKILLS_PLAN.md`, and `docs/README.md` before writing.
- Cross-checked component states and layout against the design direction, product acceptance criteria, and UX flow document.
- Calculated the listed text contrast ratios with the WCAG relative-luminance formula for `#050607` and `#0B0E0F`; thin geometry, amber text, and in-app focus visibility still require visual verification.
- No application files or existing documents were modified.

## Risks and open questions

- The exact target laptop width and minimum usable canvas width need confirmation in the running shell.
- The final amber review token and the contrast of thin graph lines need visual testing on the actual display and at OS zoom.
- The selected canvas library may constrain keyboard focus behavior and responsive drawer treatment.
- Dark-only styling is the recommended first slice; a light theme would need its own semantic color audit rather than inverted values.

## Recommendation for the next agent

Use these tokens and state treatments in the shared app shell and Build components. Preserve the graph-first hierarchy, pair every state color with text, and verify reduced motion, keyboard access, and line contrast in the running UI.
