# Workflow canvas and live graph research

**Research date:** 2026-12-07  
**Scope:** Canvas library and incremental graph construction for Magtar's desktop-first React-capable UI.  
**Sources:** Primary project documentation and release notes linked below; checked on the research date.

## Outcome

Use **React Flow (@xyflow/react)** for the first workflow canvas if the app shell uses React. Keep Magtar's versioned domain model and build-event reducer as the source of truth; treat React Flow nodes, edges, and viewport as a UI projection. This covers the MVP's custom workflow nodes, directed connections, pan/zoom, selection, editing, and live assembly without adopting a second graph engine.

The current official release line is React Flow 13.0.x. Version 13.0.0 was released on 2026-11-16 and the official changelog lists 13.0.3. Pin the chosen version and validate the v13 API in the canvas spike because it is a recent major release with migration changes. React Flow 13 requires React 18 or newer; apps directly using Zustand must use Zustand 5. [Release history](https://reactflow.dev/whats-new), [v13 migration guide](https://reactflow.dev/learn/troubleshooting/migrate-to-v13)

## Comparison

| Option | Serialization and event updates | Keyboard access | Canvas and custom UI | Performance and licensing | Fit for Magtar |
| --- | --- | --- | --- | --- | --- |
| **React Flow 13 (@xyflow/react)** | toObject() returns JSON-compatible nodes, edges, and viewport. The instance also supports add/update operations. Map Magtar build events into those operations or controlled state. | Built-in Tab navigation across nodes and edges; Enter/Space selection; Escape deselection; arrow-key node movement; focus auto-pans; labels and live descriptions can be customized. | Custom React nodes and edges, multiple typed handles, built-in zoom/pan, controls, minimap, and fit view. | MIT. v13 introduces finer-grained stores and React Compiler support. Custom node components/callbacks and subscriptions still need care; visibility culling is optional and has overhead. | **Recommended**: best fit for React and for the specified live, editable canvas. |
| **Rete.js v2** | Graph editing is an explicit editor object with node/connection lifecycle signals. The core has no built-in import/export contract in v2; docs say serialization and validation are up to the app. | Has selectable-node and other interaction extensions. The reviewed docs do not offer React Flow's equally complete built-in keyboard/screen-reader contract; validate or implement keyboard behavior if chosen. | Modular AreaPlugin, connection, renderer, minimap, arrange, and history plugins. React render plugin can render components, but canvas behavior and rendering are assembled from plugins. Supports React and other frameworks. | Core and most plugins MIT. rete-structures and rete-scopes-plugin are currently CC-BY-NC-SA-4.0, so exclude those from a commercial build unless licensing changes. | Strong if Magtar needs Rete's graph-processing engine or plugin flexibility; too much assembly for this MVP. |
| **Svelte Flow 1.x (@xyflow/svelte)** | Svelte-bound node/edge arrays and helper APIs support incremental updates. Like React Flow, it is a UI framework surface, not Magtar's domain/event contract. | Current 1.0 release adds Tab traversal through nodes/edges, arrow-key movement, and improved screen-reader support. | Same xyflow family concepts: infinite canvas, custom Svelte nodes, handles, edges, and viewport. | MIT. Current release is based on Svelte 5. | Good alternative only if the app is built in Svelte; duplicative in a React UI. |
| **Hand-built SVG/DOM canvas** | Full control over the domain projection and event reducer, but graph hit-testing, editing, viewport, and serialization all become Magtar code. | Must implement and audit all keyboard and screen-reader interactions. | Maximum design control; no standard graph affordances out of the box. | No separate canvas dependency; performance, maintenance, and accessibility costs shift to Magtar. | Not justified for an editable workflow graph with ports and connections. |

### Evidence and tradeoffs

**React Flow** directly matches the product requirements: its custom node API allows purpose-built components with inputs and outputs, and its Handle component supports multiple port IDs. Its viewport API exposes drag/scroll/pinch pan and zoom, fit-to-view, and viewport state. toObject() includes nodes, edges, and viewport in a JSON-compatible object. [Custom nodes](https://reactflow.dev/learn/customization/custom-nodes), [handles](https://reactflow.dev/learn/customization/handles), [viewport props](https://reactflow.dev/api-reference/react-flow), [ReactFlowInstance](https://reactflow.dev/api-reference/types/react-flow-instance), [ReactFlowJsonObject](https://reactflow.dev/api-reference/types/react-flow-json-object)

React Flow's accessibility guide describes built-in keyboard focus and selection, arrow-key movement, automatic panning to focused nodes, configurable ARIA roles/labels, and an ARIA live region. This is a meaningful head start, not a claim that a Magtar canvas automatically conforms to WCAG. Custom node controls, status changes, contrast, focus order, and the app's inspector still require testing. The inspector or an equivalent ordered component list should provide a non-spatial path through the graph. [Accessibility guide](https://reactflow.dev/learn/advanced-use/accessibility)

React Flow warns that frequent graph state updates and broad subscriptions can cause unnecessary renders. Its current v13 release adds finer-grained store subscriptions and compiles the library with React Compiler, but Magtar should still use stable node/edge component definitions, focused subscriptions, and lightweight event updates. The official docs note that onlyRenderVisibleElements can help very large flows but also adds overhead; do not turn it on without measuring. [Performance guide](https://reactflow.dev/learn/advanced-use/performance), [v13 release notes](https://reactflow.dev/whats-new/2026-11-16)

**Rete.js** makes sense when its graph-processing engine, plugin composition, or non-React renderer choices are central requirements. Its basic React guide requires the core, area, connection, renderer, and utility packages, and its v2 migration notes leave import/export and validation to the application. This flexibility also means more integration code and more behaviors to validate. The license page calls out two non-commercial plugins, so dependency review must be plugin-specific. [Editor concepts](https://retejs.org/docs/concepts/editor/), [basic editor](https://retejs.org/docs/guides/basic/), [v1-to-v2 migration](https://retejs.org/docs/migration/), [licensing](https://retejs.org/docs/licensing/)

**Svelte Flow** is a capable sibling option and has current keyboard accessibility features. Its 1.0 release is built for Svelte 5; choosing it would commit the app's canvas and UI to Svelte instead of React. [Svelte Flow release notes](https://svelteflow.dev/whats-new)

## Live graph event design

The canvas library should render a projection of the shared Magtar graph, not own build-generation state. Use the same typed event contract in the mock planner, eventual model gateway, persistence, and UI.

1. The build stream emits ordered, structured events using stable event IDs, a build ID, a monotonic sequence, a timestamp, and the affected component or connection ID. Keep event names aligned to BUILD_PLAN.md: plan.created, component.proposed, component.created, connection.created, permission.required, build.paused, build.completed, and build.failed.
2. A pure reducer validates and applies each event to the domain draft. Replayed IDs are idempotent; out-of-order events are buffered or rejected with an actionable error. A failed build retains the valid partial graph and error event.
3. A graph adapter maps the changed domain entities to React Flow nodes/edges. Use a targeted node/edge update for a status or text change, and add a node/edge only when its corresponding domain event arrives. Do not regenerate the whole flow, reset the viewport, or repeatedly call fitView for every event.
4. Keep run state separate from build state. Run events can update a node's execution badge and result summary, while the immutable system definition stays inspectable.
5. Manual edits from the canvas or inspector become domain commands/changes and are saved in the versioned Magtar system. Preserve stable IDs so a later build edit can change the selected component without rebuilding unrelated nodes.

React Flow's instance API provides addNodes, addEdges, updateNode, updateNodeData, updateEdge, and updateEdgeData; its React Flow JSON type contains only nodes, edges, and viewport. Therefore, persist the Magtar System / Workflow contract as canonical data and validate it on load. React Flow's JSON object is useful for local canvas-state restoration (including viewport) but is not a substitute for Magtar's version, permissions, schedule, event history, or domain validation. [Instance API](https://reactflow.dev/api-reference/types/react-flow-instance), [React Flow JSON type](https://reactflow.dev/api-reference/types/react-flow-json-object)

### Minimal technical spike to verify during implementation

- Feed a deterministic local fixture through a reducer, one event at a time.
- Render each proposed/created node and created connection as its event arrives; verify duplicate delivery does not duplicate graph elements.
- Simulate build.failed after one or more nodes and confirm the partial graph remains selectable and editable.
- Select by pointer and keyboard, update the selected node's description through the inspector, and confirm unrelated nodes keep their IDs and positions.
- Save the domain definition and viewport, reload them, and compare the restored graph and selection behavior.
- Check reduced-motion behavior and screen-reader labels on custom nodes and status badges.

This spike is intentionally phrased against the project's upcoming contracts; the repository did not contain an application scaffold at research time.

## Risks and open questions

- React Flow 13 is a fresh major release as of this research date. Its changeset and store APIs differ from v12; pin the dependency, follow its v13 migration notes, and keep the graph adapter narrow so downgrading remains possible.
- No target graph-size or latency budget is stated. Measure incremental creation and selection using the expected small MVP graph, then define a larger stress fixture as workflow scale becomes clearer.
- The project must decide whether viewport and node positions are part of the versioned System document or separate local presentation state. Node positions should be saved to preserve user-authored layout; pan/zoom may be per-workspace preference.
- React Flow helps with keyboard access inside the graph, but the whole user journey still needs an accessible component list/inspector and manual screen-reader testing.
- The canvas should not signal permission approval by color alone; keep explicit labels and explain permission state in the inspector as required by DESIGN.md and SPEC.md.

## References

- [React Flow 13 release notes (2026-11-16)](https://reactflow.dev/whats-new/2026-11-16)
- [React Flow v13 migration guide](https://reactflow.dev/learn/troubleshooting/migrate-to-v13)
- [xyflow open-source and MIT licensing](https://next.xyflow.com/open-source)
- [React Flow accessibility](https://reactflow.dev/learn/advanced-use/accessibility)
- [React Flow custom nodes](https://reactflow.dev/learn/customization/custom-nodes)
- [React Flow handles](https://reactflow.dev/learn/customization/handles)
- [React Flow pan/zoom and viewport props](https://reactflow.dev/api-reference/react-flow)
- [React Flow instance API](https://reactflow.dev/api-reference/types/react-flow-instance)
- [ReactFlowJsonObject](https://reactflow.dev/api-reference/types/react-flow-json-object)
- [React Flow performance](https://reactflow.dev/learn/advanced-use/performance)
- [Svelte Flow 1.0 release notes](https://svelteflow.dev/whats-new)
- [Rete.js editor concepts](https://retejs.org/docs/concepts/editor/)
- [Rete.js basic editor](https://retejs.org/docs/guides/basic/)
- [Rete.js migration notes](https://retejs.org/docs/migration/)
- [Rete.js licensing](https://retejs.org/docs/licensing/)

## Handoff

### Outcome

Recommend React Flow 13 for a React implementation, with a domain-first event reducer and projection adapter.

### Evidence or implementation

Compared React Flow, Rete.js, Svelte Flow, and a custom canvas against serialization, accessibility, custom nodes, viewport behavior, performance, licensing, and live graph update needs. Documented the event-to-graph reducer shape and technical spike checks.

### Files changed

- docs/research/canvas.md
- docs/decisions/workflow-canvas.md

### Verification

Read the six project guidance files and docs/README.md before research. Checked the recommendations against primary library documentation and current release notes dated on or before 2026-12-07. Confirmed the research paths did not exist before creating them.

### Risks and open questions

React Flow 13 is new, target graph scale is unspecified, and domain-versus-presentation persistence still needs an architecture decision.

### Recommendation for the next agent

Use @xyflow/react behind a narrow view adapter once the React shell is selected; define typed build events and the canonical domain graph before implementing canvas state.
