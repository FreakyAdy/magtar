# Decision: Workflow canvas library

**Status:** Recommended for the first vertical slice  
**Date:** 2026-12-07  
**Owners:** Magtar build team

## Context

Magtar needs an editable desktop workflow canvas that displays generated nodes and connections as structured build events arrive. The MVP also needs keyboard access, save/reopen behavior, and a clear boundary between the versioned system definition and the UI. The current repository has product documents but no application scaffold.

## Options considered

1. **React Flow (@xyflow/react)** — React-first node UI with custom nodes/edges, ports, built-in viewport and graph interaction APIs, keyboard/accessibility behavior, and JSON graph snapshots.
2. **Rete.js v2** — modular graph editor and engine, with React rendering support and a plugin ecosystem; serialization, validation, and much of the interaction behavior are application choices.
3. **Svelte Flow** — xyflow's Svelte implementation with custom nodes and recent keyboard navigation support.
4. **Custom SVG/DOM canvas** — maximum control at the cost of implementing graph editing, viewport interactions, accessibility, and persistence.

## Decision

If the desktop UI is implemented in React, use **React Flow 13 (@xyflow/react)** as the workflow canvas. Keep the Magtar domain graph canonical and map it to/from React Flow through a small adapter. Use a pure reducer to apply ordered build events before updating the graph projection.

Persist the versioned Magtar system definition as the source of truth. Save node positions with the graph definition. Keep viewport pan/zoom as presentation state unless the product later determines it should be part of a system version. React Flow's toObject() is useful for canvas restoration but contains only nodes, edges, and viewport.

Pin the dependency version and exercise a minimal spike before adding the canvas deeply to the app, because v13 released recently and includes migration changes. If React Flow 13 blocks the app's chosen React setup, keep the adapter and event reducer unchanged and evaluate the prior supported release or Rete.js again.

## Reasons and tradeoffs

- It meets the current React-oriented UI likely to be used with either desktop shell choice, and it provides most required graph interactions without introducing a separate execution engine.
- Built-in keyboard and ARIA support gives Magtar a foundation, while an ordered node list/inspector remains necessary for non-spatial access and custom-node accessibility.
- Custom nodes and handles support Magtar's purpose/status cards and typed ports.
- React Flow's JSON graph format is a view snapshot, not a replacement for Magtar's own serialized System, permission, schedule, run, and event contracts.
- Rete.js offers greater engine/plugin flexibility, but increases the integration surface and requires review of non-MIT advanced plugins. Svelte Flow is only a natural fit if the overall UI is Svelte. A custom canvas shifts accessibility and interaction maintenance to Magtar.
- The MIT license is suitable for the project. The maintainers offer paid examples/support, but the core library remains MIT-licensed.

## Consequences and follow-up

- Keep build-event handling independent of React Flow so mocked and future model streams use the same reducer.
- Add reducer behavior for duplicate IDs, ordering, partial failure, and safe replay in the architecture contracts.
- Keep selected-node editing targeted so unrelated nodes retain stable IDs and positions.
- Use stable React component definitions and narrow state subscriptions; profile if graph size grows beyond the MVP.
- Implement the research spike documented in docs/research/canvas.md when the app scaffold exists.
- Check exact package version and license metadata at dependency selection time.

## Evidence

- [React Flow accessibility and keyboard behavior](https://reactflow.dev/learn/advanced-use/accessibility)
- [React Flow custom nodes and handles](https://reactflow.dev/learn/customization/custom-nodes)
- [React Flow instance methods and JSON graph type](https://reactflow.dev/api-reference/types/react-flow-instance)
- [React Flow v13 release notes](https://reactflow.dev/whats-new/2026-11-16)
- [React Flow performance guide](https://reactflow.dev/learn/advanced-use/performance)
- [Rete.js plugin/editor architecture](https://retejs.org/docs/concepts/editor/)
- [Rete.js licensing](https://retejs.org/docs/licensing/)
- [Svelte Flow keyboard accessibility release](https://svelteflow.dev/whats-new)
