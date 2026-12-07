# Magtar Design Direction

**Status:** Draft v0.1  
**Purpose:** Define an original product design language and AI behavior model inspired by two complementary science-fiction ideas: distributed deliberation and a practical, non-human companion.

Implementation details and build sequencing are defined in `BUILD_PLAN.md`; this document is the visual and interaction source of truth.

## 1. Design thesis

Magtar should feel like a calm mission-control system with a personality:

- **Behind the scenes:** several specialized perspectives examine important decisions, expose disagreement, and produce a traceable recommendation.
- **In front of the user:** one concise companion explains what is happening, asks for permission at the right moment, and helps the user move forward.

The result is not a fictional replica. It is an original combination for a desktop AI system builder: a transparent council for reliability and a configurable companion for usability.

## 2. Research basis

The MAGI concept is useful as a model for independent computer perspectives that deliberate and use majority-based decisions. In the fiction, the three systems represent different facets of their creator and can disagree, making the decision process visible rather than presenting one unquestionable machine answer. This is a design inspiration for Magtar's review and evaluation layer, not a reason to copy its names, characters, or story.

TARS is useful as a model for a non-humanoid machine whose personality is conveyed through concise language, timing, movement, capability, and configurable humor. Christopher Nolan and the production team intentionally pursued a minimalist, non-human form; reporting on the design emphasizes function, subtle movement, and personality without a human face. This inspires Magtar's companion behavior and visual restraint.

Sources:

- [AP interview with Christopher Nolan on the Interstellar robots](https://qa.philstar.com/entertainment/2014/11/01/6961/qa-interstellar-filmmaker-nolan-on-his-robots)
- [SIGGRAPH on the visual effects and non-human robot design](https://www.siggraph.org/news/the-visual-effects-of-interstellar-bridging-art-and-science/)
- [MAGI overview and majority-decision description](https://github.com/BolivarTech/magi-core/blob/main/docs/MAGI-System-Documentation.md)

## 2.1 What the reference systems look like

### MAGI: a monumental command machine

MAGI is presented as infrastructure, not as a friendly assistant. Its visual language has several consistent traits:

- Three large, distinct computer units arranged as a triangular or three-point system around a shared command center.
- Industrial architecture: dark metal, exposed conduits, maintenance access, heavy doors, cables, pipes, and recessed hardware.
- A control-room scale that makes the system feel older, larger, and more consequential than any individual operator.
- High-contrast tactical screens: black backgrounds, orange/red/green status graphics, blocky labels, codes, rectangular panels, hexagons, connection lines, and warning states.
- Information presented as a live technical diagram: modules, links, access modes, system status, intrusion indicators, and decision phases.
- Human operators positioned in front of the machine, emphasizing that people supervise and intervene in the system.

For Magtar, the useful translation is not “copy the three computers.” It is the feeling of a visible **system of systems**: three review lenses arranged around a shared decision, surrounded by live status data and clear operator controls.

### TARS: a modular utility machine

TARS is visually almost the opposite of MAGI:

- One tall, narrow, rectangular mechanical body rather than a room-sized computer.
- Repeating rectangular segments connected by visible hinges and joints.
- Dark, matte, utilitarian surfaces with wear and little ornament.
- No face, eyes, mouth, or humanoid anatomy.
- Personality expressed through posture, rotation, movement, timing, voice, and short lines of dialogue.
- A design that looks like a tool first, while still becoming a companion through behavior.

For Magtar, the useful translation is a single **Operator presence**: a compact status object or side panel that communicates through movement, state changes, and concise language rather than an animated human avatar.

### Combined visual direction for Magtar

Magtar should combine MAGI’s **large-scale systems diagram** with TARS’s **minimal, non-human operator presence**:

```text
MAGI influence                         TARS influence
----------------                       ----------------
Three review lenses                    One clear companion
Dark command-center UI                 Minimal geometric form
Technical status diagrams              Personality through behavior
Visible infrastructure                 Utility before decoration
Operator supervision                   Calm, concise communication
```

In the Build section, the Relay Council appears as three geometric review modules around the workflow's decision point. The Operator appears as a small, movable or collapsible geometric panel that narrates construction, asks for approval, and reports failures. The workflow itself remains the main visual object.

## 2.2 Reference-board translation: MAGI report interface

The supplied reference image establishes a much more specific direction for Magtar's Build interface. It is a retro-futurist command report rather than a conventional modern SaaS dashboard.

### Visual traits to carry into Magtar

- **Near-black canvas:** use a black or almost-black base so the system graphics feel like illuminated instrumentation.
- **Orange technical layer:** use warm orange for metadata, labels, timestamps, diagnostic text, file names, connection details, and secondary annotations.
- **Mint/cyan structural layer:** use pale mint or cyan for active system geometry, node outlines, connection paths, and selected structures.
- **Red and green verdict layer:** use red for rejected/blocked/danger states and green or mint for accepted/healthy states. Always pair the color with a word or icon.
- **Monospace display typography:** use a condensed or monospace face for system labels, codes, counters, and reports. Reserve a more readable UI font for longer explanations.
- **Geometric decision map:** arrange the three Relay Council lenses around a central Magtar decision object, using a triangular or branching composition rather than three ordinary cards in a row.
- **Dense but intentional data:** show codes, priority, mode, elapsed time, confidence, active layer, and connection status around the main visual. Keep details collapsible for accessibility.
- **Report-like modules:** each panel should feel like an instrument readout, with a title strip, status field, diagram area, and small diagnostic annotations.
- **Glow used as signal:** a restrained bloom around active lines and verdicts can suggest a CRT display. Avoid turning every element into neon.

### Magtar adaptation of the central graphic

The reference's three-part decision graphic becomes an original Magtar Relay Council display:

```text
                         ┌──────────────────┐
                         │ GUARDIAN          │
                         │ APPROVAL / REVIEW │
                         └────────┬─────────┘
                                  │
                 ┌────────────────┴────────────────┐
                 │         MAGTAR DECISION         │
                 │  BUILD  •  REVIEW  •  EXECUTE   │
                 └───────────────┬─────────────────┘
                                 │
             ┌───────────────────┴───────────────────┐
             │                                       │
       ┌─────┴─────┐                           ┌─────┴─────┐
       │ ANALYST   │                           │ ADVOCATE  │
       │ STRUCTURE │                           │ USER GOAL │
       │  ACCEPT   │                           │  ACCEPT   │
       └───────────┘                           └───────────┘
```

This is a product adaptation, not a recreation of the reference artwork. Magtar should use its own labels, iconography, geometry, and color tokens.

### Build screen layout

```text
┌─────────────────────────────────────────────────────────────┐
│ MAGTAR // BUILD  |  SYSTEM: OPPORTUNITY RESEARCH  |  RUN  ▣ │
├──────────────┬──────────────────────────────────┬───────────┤
│ OPERATOR     │ LIVE SYSTEM / DECISION MAP       │ REPORT    │
│              │                                  │           │
│ BUILD STATUS │       [GUARDIAN]                 │ CODE 258  │
│ 62%          │           ╲                      │ MODE BUILD│
│              │ [ANALYST]─[MAGTAR]─[ADVOCATE]    │ PRIORITY A│
│ “Connecting  │              ╲                   │ ELAPSED   │
│  sources…”   │           [RESEARCH FLOW]        │ SOURCES 12│
│              │                                  │           │
│ [PAUSE]      │  LIVE EVENTS / CONNECTIONS       │ [DETAILS] │
├──────────────┴──────────────────────────────────┴───────────┤
│ REVIEW: 2 ACCEPT  1 NEEDS REVIEW     PERMISSION REQUIRED     │
└─────────────────────────────────────────────────────────────┘
```

### Interaction behavior

- When the AI creates a node, draw its outline in orange first, then transition it to mint/cyan after validation.
- When a connection is being negotiated, animate a thin orange trace between endpoints.
- When a review role completes, stamp the module with `ACCEPT`, `REVISE`, or `BLOCK`.
- Keep the central decision object stable while surrounding nodes change, so the user can follow the build.
- Use explicit report language: `MODE: BUILDING`, `STATUS: NEEDS REVIEW`, `ACCESS: READ-ONLY`, `SOURCE: 12`, `RUN: STANDBY`.
- Let users click any code, status, or connection to open a plain-language explanation.
- Support a “clean view” that hides telemetry while preserving the same system map.

### Color tokens

```text
--magtar-black:       #050607
--magtar-panel:       #0B0E0F
--magtar-orange:      #FF6A1A
--magtar-orange-dim:  #9A3D16
--magtar-mint:        #B8FFE9
--magtar-cyan:        #63E6E2
--magtar-red:         #FF3B30
--magtar-green:       #7DFF8A
--magtar-text:        #E8F0ED
--magtar-muted:       #71807B
```

These are starting design tokens, not final brand colors. Accessibility testing must determine the final contrast and glow treatment.

### Proposed Magtar composition

```text
┌────────────────────────────────────────────────────────────┐
│ CHAT | BUILD              MAGTAR / OPPORTUNITY SYSTEM       │
├──────────────┬─────────────────────────────┬───────────────┤
│ Operator     │        LIVE SYSTEM MAP       │ Inspector     │
│ “Building    │                             │ Selected node │
│  source      │  [Research]──>[Filter]      │ Permissions   │
│  checks…”    │       ╲                     │ Review        │
│              │   [Relay Council]──>[Brief]  │ Activity      │
│              │                             │               │
├──────────────┴─────────────────────────────┴───────────────┤
│ Analyst ✓   Guardian !   Advocate ✓     BUILDING 62%        │
└────────────────────────────────────────────────────────────┘
```

The visual hierarchy is deliberate:

1. The workflow graph is primary.
2. The Operator explains the current activity without taking over the screen.
3. The three review lenses provide confidence and disagreement signals.
4. The Inspector provides exact control for the selected component.

### Motion rules

- New components unfold or slide into place as they are generated.
- Connections draw themselves only after both endpoints are valid.
- Active work uses a restrained pulse along the relevant connection.
- The Operator panel changes posture/state—idle, thinking, building, waiting, blocked—instead of using a talking head.
- Review modules illuminate individually as their checks complete.
- Warnings interrupt the flow with a clear checkpoint, not an alarming full-screen effect.

### Avoiding visual confusion

The MAGI reference can easily become too dense and the TARS reference can become too character-like. Magtar should keep:

- the command-center density in the Build workspace;
- the companion minimal and secondary;
- labels readable at normal desktop zoom;
- motion purposeful and optional;
- the product's own names, shapes, colors, and iconography.

## 3. Original Magtar system: the Relay Council

Magtar's internal deliberation layer is called the **Relay Council**. It is not exposed as three fictional personalities. It is a set of explicit, replaceable review roles used when a decision benefits from disagreement or independent checking.

### Council roles

1. **Analyst** — checks facts, constraints, dependencies, and technical feasibility.
2. **Guardian** — checks permissions, safety, privacy, reversibility, and user impact.
3. **Advocate** — checks usefulness, clarity, user intent, and whether the result actually solves the goal.

Each role returns:

- recommendation: `approve`, `revise`, or `block`
- confidence
- evidence and assumptions
- identified risks
- suggested next action

The council is only used for decisions that need review. Normal chat responses should not incur a visible multi-agent debate.

### Decision policy

- A routine, reversible action can pass with one strong recommendation and no Guardian objection.
- A generated workflow must pass structural validation before it becomes runnable.
- A permission expansion, destructive action, external submission, or financial action requires Guardian approval and explicit user confirmation.
- If the council disagrees, Magtar should show the disagreement in plain language and ask the user to resolve the ambiguity.
- A majority is a recommendation mechanism, never a bypass for user consent.

### User-facing council display

The default UI shows a compact “Review” strip rather than three noisy chatbots:

```text
REVIEW  Ready with one note
Analyst   ✓ structure valid
Guardian  ! source access needs approval
Advocate  ✓ matches your goal
                     [View reasoning]
```

Advanced users can open the full evidence panel. The product should show conclusions first and reasoning on demand.

## 4. Original Magtar companion: the Operator

The user-facing AI companion is called the **Operator**. It is a software interface and voice, not an embodied robot.

### Operator personality

- Direct, calm, concise, and technically capable.
- Warm without pretending to be human.
- Comfortable saying “I do not know,” “I need approval,” or “this failed.”
- Uses light humor only when the user enables it.
- Never uses sarcasm to obscure risk, failure, or a permission request.

### Configurable controls

- **Tone:** professional, warm, dry, or playful.
- **Verbosity:** brief, standard, or detailed.
- **Humor:** off, occasional, or frequent.
- **Initiative:** suggest only, prepare drafts, or execute approved actions.
- **Challenge level:** accept the user's plan, question assumptions, or actively red-team.

The Operator's configuration changes communication style and review behavior; it cannot remove safety rules or expand permissions.

## 5. Visual language

### Principles

- Functional geometry over mascots or humanoid avatars.
- Strong status colors used sparingly and consistently.
- Dense information is layered: status first, evidence second, raw events third.
- Motion communicates system state, not decoration.
- Every animation must have a reduced-motion alternative.

### Build canvas states

Each component has a clear state:

- **Proposed:** outlined, lightly animated, awaiting confirmation or completion.
- **Building:** active edge pulse and progress label.
- **Ready:** stable card with a small health indicator.
- **Running:** directional flow animation along connections.
- **Needs approval:** amber boundary and explicit action button.
- **Blocked:** red boundary with a reason and recovery action.
- **Complete:** quiet success indicator; avoid persistent celebration.

### Suggested palette

- Base: graphite, deep navy, cool gray.
- Primary action: electric cyan.
- Build activity: violet or blue.
- Approval: amber.
- Safe/complete: muted green.
- Failure/block: controlled red.

The palette should remain accessible in light and dark themes and must not rely on color alone.

## 6. Chat and Build relationship

### Chat

Chat is the low-friction surface. It shows the user's request, the Operator's answer, and an optional “Open in Build” action.

### Build

Build is the observable system surface. It contains:

- build conversation on the left or in a collapsible drawer;
- live canvas in the center;
- selected component, council review, permissions, and logs on the right.

The handoff preserves the original prompt, relevant conversation context, and unresolved questions. The user can always return to Chat without losing the system draft.

## 7. Real-time build choreography

The experience should feel like the Operator is assembling a working mission system:

1. **Intent received** — show the user's goal and assumptions.
2. **Plan formed** — show a small list of intended components.
3. **Council review** — show structural and permission checks.
4. **Canvas assembly** — create nodes and connections incrementally.
5. **Configuration** — fill instructions, tools, inputs, and outputs.
6. **Validation** — highlight missing fields, unsafe actions, or unresolved dependencies.
7. **User checkpoint** — ask for approval when needed.
8. **Ready** — offer Run once, Save, or Schedule.

The user can pause construction at any step. A failed build leaves the partial graph available for repair rather than discarding it.

## 8. How this improves the product

- The Relay Council makes generated systems more trustworthy and debuggable.
- The Operator prevents the product from feeling like an intimidating orchestration tool.
- Configurable tone and initiative let the same product serve beginners and technical users.
- The live canvas makes automation creation understandable as it happens.
- Explicit disagreement is more useful than false certainty.

## 9. Guardrails

- Do not recreate MAGI's names, visual symbols, dialogue, or fictional lore in the product.
- Do not recreate TARS's exact appearance, voice, dialogue style, or film-specific personality.
- Use original Magtar names, interface patterns, copy, color system, and interaction design.
- Treat inspiration as a design reference, not a branding asset or source of copied content.

## 10. Design acceptance criteria

1. A new user can tell the difference between Chat and Build immediately.
2. The user can see what the AI is constructing while it constructs it.
3. The user can understand why a system is ready, blocked, or asking for approval.
4. Council disagreement is visible without overwhelming the main workflow.
5. The Operator communicates failures and uncertainty clearly.
6. Users can customize tone and initiative without weakening permissions.
7. The interface remains useful with animations disabled.
