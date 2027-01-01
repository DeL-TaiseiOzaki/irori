# 077 — Show, don't tell UI refresh

Date: 2026-11-29
Status: Accepted (implemented on desktop renderer for `0.3.14`)

Since [ADR 107](107-settings-apply-and-adding-asks-less.md) the three layer samples are gone from a vault's settings.
On 2027-01-01 the owner had the twenty-four explaining sentences that had come back to the app settings taken out; what they told is in the user guide.

## Context

As `irori` grew across agents, multi-vault orchestration, SSH hosts, cloud connections, routines, and ontology views, explanatory helper sentences, idle-state prose, and inline rules accumulated inside the chrome and settings dialogs. While individually accurate, this text competed visually with the user's notes and active conversations, repeated behavior that controls already demonstrate visually, and slowed down scanning.

## Decision

1. **Strip instructional and explanatory prose from the application UI.** Move operational notes, precedence rules, edge-case boundaries, and multi-sentence guidance into [`docs/BEHAVIOR-NOTES.md`](../BEHAVIOR-NOTES.md) instead of rendering them inline in settings panes, empty states, dialogs, and footers.
2. **Replace prose with direct visual primitives and quiet states.**
   - **Theme & note typography (`Settings`)**: use miniature window color swatches (`ThemeThumb`), line-height bar glyphs (`SpacingGlyph`), margin width glyphs (`MarginGlyph`), and a calm real-text preview (`NotePreview`), without "On / Off" text labels beside `Switch` or per-option paragraphs.
   - **Window item toggles (`Settings`)**: replace nine multi-sentence toggle descriptions and area subtitles with compact area headings paired with an interactive wireframe (`WindowDiagram`) that highlights the target window region on hover/focus and reflects enabled items in real time.
   - **Vault layers & ontology (`BrainSettings`, `OntologyPanel`)**: replace explanatory paragraphs with a live 3-layer chip strip (`Schema`, `Knowledge_Base`, `contents`) and a compact `.ontology-metrics` bar.
   - **Calm silence for normal / empty states**: render `—` or a minimal icon on empty trees/lists, hide normal-state draft save confirmation (`下書き保存済み`) and all-idle labels while keeping error alerts and loading indicators visible, omit the `.schema-line` header strip inside agent columns in favor of tooltips on the agent badge, and simplify SSH agent indicators and session details.
3. **Preserve usability, accessibility, and critical warnings.** Keyboard shortcuts, pane layout, control placement, `aria-label` / `title` attributes, error banners (`role="alert"`), SSH host fingerprint verification, and destructive action confirmations remain intact. So do disclosures a person needs at the moment of a choice: that irori does not keep what is typed for ssh, what continuing past an unknown host key does, what irori puts on an SSH host (`~/.irori-host`), what full access lets an agent do, and that a deleted note can be restored.

## Consequences

- Visual clutter inside settings, dock columns, mapping/files overview, and secondary sheets drops substantially while every interactive flow stays identical.
- Future settings or features should avoid adding inline instructional paragraphs when a visual state, glyph, tooltip, or entry in [`docs/BEHAVIOR-NOTES.md`](../BEHAVIOR-NOTES.md) suffices.
- UI smoke tests assert structural locators and accessible roles/values rather than removed helper prose.
