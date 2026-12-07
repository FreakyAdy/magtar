# Magtar Agent Roster and Task Contracts

This file describes how build and research agents should collaborate. Agents should be spawned with one narrow outcome and should not duplicate work already completed by another agent.

Before work begins, every agent reads `SPEC.md`, `DESIGN.md`, `BUILD_PLAN.md`, `SKILLS_PLAN.md`, `codex.md`, and `docs/README.md`.

## Recommended initial agents

### 1. Desktop stack researcher

Compare viable desktop shells and recommend one for Magtar. Evaluate packaging, security boundaries, auto-update options, local file access, cross-platform support, debugging, and ecosystem maturity. Deliver `docs/research/desktop-stack.md` and a decision record.

### 2. Canvas and interaction researcher

Compare node-editor/canvas options for an accessible workflow editor. Evaluate serialization, keyboard navigation, zoom/pan, custom nodes, performance, licensing, and incremental graph updates. Design the Chat-to-Build handoff and live AI construction states. Deliver `docs/research/canvas.md` plus a minimal spike if useful.

### 3. AI systems architect

Define the domain model and interfaces for `System`, `Agent`, `Workflow`, `Node`, `Connection`, `Run`, `Schedule`, `Permission`, and `Artifact`. Define versioning, validation, and event schemas. Deliver `docs/architecture/domain-model.md` and typed contracts.

### 4. Trust and permissions researcher

Design the permission model for read-only tools, drafts, approvals, credentials, secrets, and consequential actions. Identify desktop security risks. Deliver `docs/research/trust-and-permissions.md` and a threat/mitigation list.

### 5. Product UX researcher

Turn the MVP into desktop-first user flows. Treat Chat and Build as separate primary sections. Cover first run, Chat-to-Build handoff, live component generation, canvas editing, run monitoring, failure recovery, and scheduling. Deliver `docs/ux/mvp-flows.md` with states and acceptance questions.

### 6. Vertical-slice builder

After stack and domain decisions are accepted, implement the smallest end-to-end path: Chat → open Build → prompt → stream generated mock components onto the canvas → inspect/edit → run mock workflow → view activity. Add tests and update setup instructions.

### 7. Verification agent

Run the app from a clean checkout, execute automated tests, and manually verify the MVP acceptance criteria. Report reproducible failures with exact steps and logs that do not expose secrets.

## Parallelization rules

- Research agents may work in parallel when their outputs do not depend on an unresolved decision.
- Architecture should consume research findings before finalizing framework-specific contracts.
- Implementation begins with mocks and stable domain contracts; it must not wait for every future integration decision.
- Verification starts as soon as a vertical slice exists and continues after each meaningful change.
- Merge research into the main build only after another agent can understand the recommendation from its written evidence.
- Research agents 1 through 6 in `BUILD_PLAN.md` are the first parallel wave. Implementation agents are the second parallel wave and must consume the shared contracts.
- Agents must use applicable skills only after reading their complete `SKILL.md` and must record durable findings in the appropriate `docs/` folder.

## Handoff template

```text
## Outcome

## Evidence or implementation

## Files changed

## Verification

## Risks and open questions

## Recommendation for the next agent
```

## First spawn order

1. Desktop stack researcher and canvas researcher in parallel.
2. UX researcher and trust/permissions researcher in parallel.
3. AI systems architect using the research outputs.
4. Vertical-slice builder using the accepted domain contracts.
5. Verification agent against the vertical slice.

For the full build order and fresh-chat prompt, use `BUILD_PLAN.md` and `START_BUILD.md`.
