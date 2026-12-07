# Magtar documentation map

## Core documents

- `SPEC.md`: product goals, MVP use case, requirements, architecture boundaries, and acceptance criteria.
- `DESIGN.md`: visual direction, Relay Council, Operator, command interface, and interaction states.
- `BUILD_PLAN.md`: execution phases, parallel agents, contracts, integration order, and verification.
- `START_BUILD.md`: copy-paste prompt for a fresh build chat.
- `SKILLS_PLAN.md`: skills discovery and usage rules.
- `agents.md`: agent roles and handoff format.
- `codex.md`: repository working rules.

## Supporting documents

- `docs/research/`: research findings and recommendations.
- `docs/architecture/`: domain, event, and boundary contracts.
- `docs/ux/`: user flows, states, and acceptance questions.
- `docs/design/`: visual tokens and component guidance.
- `docs/decisions/`: decisions with context, options, chosen approach, and consequences.
- `docs/implementation/`: vertical-slice status, verified behavior, and remaining integration boundaries.

## Current implementation record

- [Vertical slice status](implementation/vertical-slice.md)
- [Product audit and open UX gaps](ux/product-audit.md)
- [Domain model](architecture/domain-model.md), [event contracts](architecture/events.md), and [UI contracts](architecture/ui-contracts.md)
- [OpenCode ACP research](research/opencode-acp.md), [provider settings research](research/provider-settings.md), and [provider decision 0005](decisions/0005-provider-settings.md)

## Decision record format

Each decision record should state:

1. Context and problem.
2. Options considered.
3. Chosen approach.
4. Reasons and tradeoffs.
5. Consequences and follow-up work.
