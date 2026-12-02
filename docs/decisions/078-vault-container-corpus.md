# 078 — Vault, Container and Corpus

Date: 2026-11-30. Status: owner decision; implemented for 0.3.16. Decision 2
amended on 2026-12-02 for 0.3.22.
Revises [ADR 070](070-a-vault-chooses-its-layers.md) decision 2 (irori names
no kind of vault, and a vault of Schema alone is allowed) and decision 4 as
[ADR 071](071-a-vaults-own-files-in-contents.md) left it (without Knowledge
or Contents, a vault's own files are Schema).

## Context

ADR 070 let a vault choose its layers and gave no combination a name. On
2026-11-30 the owner said a vault of Schema and Contents should not be called
a vault, and named the combinations: **Container** for Schema and Contents,
**Corpus** for Schema and Knowledge. Asked about the word for all of them,
the owner kept "vault". Asked about a vault of Schema alone, the owner said it
should not exist. The owner also asked for a mark that shows the difference:
an octagon with three lamps below it, one each for Schema, Knowledge and
Contents, lit for a layer the vault has and hollow for one it does not.

## Decisions

1. **A vault's layers name its kind** (`vaultKind` in `src/domain/layers.ts`):
   Schema, Knowledge and Contents make a **Vault**, Schema and Contents a
   **Container**, Schema and Knowledge a **Corpus**. Nothing new is stored;
   the kind follows `layers`.
2. **"vault" still names all three** where the kind does not matter: adding,
   listing, searching, the vault agent, the vault beside. A place about one
   vault uses its kind: the settings and their title, the panel's menu, the
   home (which shows the kind's name beside the category), the messages after
   saving or removing, and the layer choice, which shows the kind it makes.
   *Amended 2026-12-02 (0.3.22), owner request: an agent is called by its
   vault's kind.* The owner found the agent of a Container or a Corpus still
   shown as "vault agent", said container agent and corpus agent are the
   natural names, and asked for the smallest change that corrects such places.
   - One vault's agent is `agentWord` (`src/domain/layers.ts`): `vault agent`,
     `container agent` or `corpus agent`. It names the agent column and its
     choice between the two agents, the note bar's button that opens the
     column, the ontology's and the Overview card's button, and the agent a
     confirmation asks about and a comment is signed by.
   - Places about one vault that still said "vault" use its kind: **… で編集**
     in irori mode's file view, the whole-vault choice of the Schema settings,
     the vault's own row among its GitHub repositories, Source Control's note
     while an agent runs there, and the notice when a new vault is made but
     not published.
   - "vault" still names all three in the vault agent setting and its page,
     headings over several agents, a routine's `agent: vault` and the step
     label that repeats it, the `vault-<slug>` names the irori agent calls,
     the messages of the host and of the `irori` command, and the vault
     beside.
3. **Every vault has Knowledge, Contents or both.** The layer choice keeps
   the last of the two from being turned off; the host refuses an empty
   choice when a vault is registered or changed, and `irori set --layers
   schema` is refused. A declaration that an earlier irori wrote with
   `"layers": []` is read as having all three layers. Nothing on disk is
   rewritten, so its own files show as Knowledge again.
4. **The mark is an octagon of the vault's colour, drawn in code** (an SVG
   polygon in `BrainTile`). A mark of 28 pixels or more has three lamps below
   it, Schema, Knowledge and Contents from left to right, filled for the
   layers the vault has and outlined for those it does not. Smaller marks,
   and the overlapping marks of a workspace on the start screen, are the
   octagon alone. A ring around the octagon marks the vault on show, a waiting
   or handed vault on the map, and the start screen's stack.
5. **Agents hear the kind.** A Container's or a Corpus's agent is told it is
   the agent of that container or corpus, and which layers it has. A Vault's
   agent hears its introduction word for word as before. `irori list` says
   `container: no Knowledge layer` or `corpus: no Contents layer`, and
   `irori set --layers` names the kind it made.

## Consequences

- A vault of Schema alone made with 0.2.94 to 0.3.15 opens with all three
  layers, its own files under Knowledge. Choosing its layers again in its
  settings writes a valid choice.
- `ownLayer` never returns Schema, and the panel no longer opens the Schema
  file view by itself.
- irori-templete is not changed: its layout has all three layers.
