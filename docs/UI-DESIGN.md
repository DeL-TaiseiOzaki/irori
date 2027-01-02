# UI design rules

What irori's interface is built from today, and the one basis for a change to a screen, a
component or a style. Read it before such a change.

- The decisions behind it: [ADR 053](decisions/053-priority-and-colour-roles.md) (one
  meaning per colour), [ADR 076](decisions/076-astryx-design-system.md) (Astryx is the
  design system), [ADR 077](decisions/077-show-dont-tell-ui.md) (show, don't tell) and
  [ADR 116](decisions/116-one-set-of-interface-rules.md) (the scales, the floors and the
  shared parts below).
- How it came to this: [UI-DESIGN-HISTORY](UI-DESIGN-HISTORY.md). Nothing there is a rule.
- The check: `npm run check:design`, which `npm test` runs too
  ([Checking](#checking)).

## Principles

1. **One subject per screen.** The paper stage is the only lit surface. The rail, the
   vault panel, the agent columns and the status bar are one chrome surface joined by
   hairlines. No box around a section that a heading and space already set apart.
2. **One meaning per colour.** A colour is a role ([Colour](#colour)), never decoration.
   A normal outcome (saved, connected, succeeded) takes no colour.
3. **Show, don't tell** (ADR 077). No sentence on a screen that explains the screen. A
   control says what it does by its label, its icon and its state; behaviour that needs
   words is in [BEHAVIOR-NOTES](BEHAVIOR-NOTES.md) and the user guide.
4. **The window holds the work** ([ADR 059](decisions/059-the-window-shows-the-work.md)).
   A control that sets how irori behaves belongs to the settings, and is a window item
   (`src/domain/window-items.ts`) if a person may want it at hand.
5. **Real data.** `countLabel` for counts, `shortWhen` for times (a broken one is `—`),
   `tabLabels` for tabs, a start-side ellipsis for paths, and a `title` with the whole
   text wherever text is cut.
6. **Values are Astryx's; how they are used follows Fluent 2's rules** (ADR 116). Every
   length is a step of one scale on a 4 px grid, a text has one size per role, what
   belongs together stands together, and a pane that runs out of room repositions,
   resizes or hides a part rather than squeezing every part.
7. **Readable and reachable** (WCAG 2.2 AA). Text is 4.5:1 against what it lies on
   (3:1 from 24 px, or 19 px bold) in each of the three themes; a control's outline and
   a state told by colour are 3:1; the keyboard reaches everything and the focus is
   always drawn; what takes the pointer is never under 24 by 24 px.
8. **irori is a desktop window.** Its smallest size is 980 by 680 px
   (`src/host/main.ts`). There is no phone layout. Narrower than 980 px a screen only
   has to keep from overlapping, from breaking a word letter by letter and from
   scrolling the window sideways.

## Tokens

`src/app/astryx-tokens.css` is written by `tsx scripts/astryx-tokens.ts` from the
installed Astryx; do not edit it. `src/app/tokens.css` names those values for irori's
roles and holds the few values that are irori's own. A style sheet takes a colour, a
spacing, a font size and a radius from a token and never writes one out.

### Colour

Every colour resolves through a role of `tokens.css`, which lists them at its top. A
surface has two sides: the **chrome** (graphite in Hearth and Dark) and the **stage**
(paper in Hearth and Light). A role has a name for each side, and a rule uses the side it
is drawn on.

| Role           | Chrome                                             | Stage                                             | Means                                     |
| -------------- | -------------------------------------------------- | ------------------------------------------------- | ----------------------------------------- |
| Surface        | `--bg` `--panel` `--raised` `--raised-2` `--field` | `--stage` `--stage-2` `--stage-3` `--card`        | What text lies on                         |
| Line           | `--hair` `--hair-2` `--hair-3`                     | `--rule` `--rule-2`                               | Divides, or edges a panel                 |
| Control line   | `--control-line`                                   | `--control-line`                                  | Outlines a field, a tile or a mark        |
| Text           | `--tx` `--tx-2` `--tx-3`                           | `--ink` `--ink-2` `--ink-3`                       | Primary, secondary, faint                 |
| Text on a fill | `--tx-on-fill`                                     | `--ink-on-fill`                                   | Secondary text on a chosen row or a track |
| Brand          | `--brand`                                          |                                                   | The mark only                             |
| Action         | `--solid` `--on-solid`                             | `--ink-solid` `--on-ink-solid`                    | A place's one primary button              |
| Focus, chosen  | `--focus` `--act` `--act-soft` `--act-line`        | `--act-ink` `--act-wash`                          | Where the person is                       |
| Running        | `--run`                                            | `--run-ink`                                       | Works on its own: neutral, and it moves   |
| Attention      | `--attn` `--attn-tx` `--attn-soft` `--attn-line`   | `--attn-ink` `--attn-wash`                        | Waits for the person                      |
| Danger         | `--danger-tx` `--danger-soft` `--danger-line`      | `--del-ink` `--del-wash`                          | Failed, or cannot be undone               |
| Diff           | `--add-tx` `--add-soft` `--del-tx` `--del-soft`    | `--add-ink` `--add-wash` `--del-ink` `--del-wash` | Added and removed lines only              |
| Identity       | `--schema` `--know` `--cont` `--t-*`               | `--schema-ink` `--know-ink` `--cont-ink`          | A layer or a vault, never a state         |
| Content        |                                                    | `--hue-*` `--hue-*-ink` `--marker`                | What a person coloured in a note          |

- Do not pair one side's ink with the other side's surface. `--ink-2` on `--raised` was
  1.6:1. A part that lies on both sides is written in the chrome's roles, and what holds it
  on paper sets those to the stage's (`.schema-dialog-list`, a reply's diagram).
- A status ink is read on its own wash: `--attn-ink` on `--attn-wash`, `--add-ink` on
  `--add-wash`, `--del-ink` on `--del-wash`. Those pairs are 4.5:1 or more; another
  pairing has to be measured.
- Secondary text on a chosen fill (`--act-soft`, Astryx's muted accent) or on a segmented
  track reads `--tx-on-fill` or `--ink-on-fill`. The list of chosen fills in `tokens.css`
  sets that for whatever lies on them; **a new chosen fill joins that list**.
- `--control-line` is 3:1 on the body and the surface of either side and, as `--focus`
  does, takes the side it is drawn on. A field, a tile or chip a person chooses from, and
  the box or circle that marks an unchosen choice are outlined with it; a `--hair` or a
  `--rule` is 1.2 to 2.2:1 and only divides. On a wash or a fill it has to be measured: a
  request's card sets it to Astryx's secondary icon colour.
- irori sets the outline of Astryx's checkbox and of its menus' checkboxes and radios to
  `--control-line`, in one rule of `style.css`; Astryx's own is 1.3 to 2.2:1. Their
  hovered, chosen and disabled looks stay Astryx's.
- Still under 3:1: a session's card at rest and an SSH host's button, which their words
  and fill tell, and the chosen half of a routine step's choice of command or file.
- The agent has no colour of its own: the `agent` icon marks it. Only a request waiting
  for the person breathes.

### Type

Interface text has seven sizes. A note's own typography is the person's setting and
scales in `em`.

| Token            | Size  | Use                                                       |
| ---------------- | ----- | --------------------------------------------------------- |
| `--type-caption` | 11 px | Counts, meta lines, section labels                        |
| `--type-label`   | 12 px | Secondary text, chips, the status bar                     |
| `--type-body`    | 13 px | Rows, menus, fields, messages, buttons: the window's text |
| `--type-strong`  | 14 px | A pane's name, a section's title                          |
| `--type-title`   | 17 px | A dialog's or a view's title                              |
| `--type-heading` | 20 px | A page's heading                                          |
| `--type-display` | 24 px | A vault's name                                            |

Weights are 400, 500 and 600, with 700 kept for a heading inside a stage view or a note
and for a diff's marks. Figtree for the interface, Noto Sans JP or the system's Japanese
face for Japanese, Geist Mono for code and the terminal. The root stays 16 px so Astryx's
`rem` values hold, and Astryx's label and body roles are set to `--type-body`, so its
components speak the window's 13 px.

A `small` with no size of its own is `--type-caption`: left to the browser it is 10.83 px
under the window's text. Text measured off the seven steps on a screen is a note's or a
reply's own typography (`em`), the note preview in settings, and React Flow's credit.

### Spacing, shape, size, motion

- **Spacing** is `--spacing-*` only: 0, 2, 4, 6, 8, 10 (`--spacing-2-5`, irori's own),
  12, 16, 20, 24, 28, 32, 36, 40, 44, 48 px. A negative one is
  `calc(var(--spacing-2) * -1)`. `1px` may be written for a hairline's compensation.
- **Shape.** Controls and rows `--radius-element`; menus, popovers, dialogs and cards
  `--radius-container`; chips and small marks `--radius-inner`; a mark too small for
  that `--radius-mark`; pills `--radius-full`; the instruction box `--radius-chat`.
- **Size.** Controls are Astryx's `--size-element-sm/md/lg` (28, 32, 36 px). The bar at
  the head of a pane is `--bar-height` (42 px) so neighbouring panes line up; the status
  bar is 28 px. What takes the pointer is at least `--target-min` (24 px).
- **Elevation** is Astryx's `--shadow-*` through `--shadow`, `--stage-shadow`, `--pop`.
- **Motion** is `--quick` (hover, press, colour), `--medium` and `--slow` (a pane, a
  sheet) on `--ease`. Motion only where a state changes; every loop and transition stops
  under `prefers-reduced-motion`.

## Parts

Use the shared part. A second look for the same thing is a defect.

| For                                   | Use                                                                   | Notes                                                                                                                                                     |
| ------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A button with words                   | `Button` (`src/app/controls.tsx`)                                     | `primary` once per place, `secondary`, `ghost`, `destructive`; `sm` on the chrome, `md` for a page's or a sheet's main actions                            |
| A button with an icon                 | `IconButton`                                                          | Its `label` is its name and its hint                                                                                                                      |
| A choice of views                     | `Segmented`                                                           | A radio group. Also inside a dialog: no local look                                                                                                        |
| A checkbox, a switch                  | `CheckboxInput`, `Switch`                                             |                                                                                                                                                           |
| A field                               | The native element                                                    | `style.css` gives it Astryx's look. A field with an icon or tools sits bare in a `field-frame`, a `<label>`, which draws the one ring and takes the click |
| A field's problem                     | `FieldProblem.tsx`                                                    | Under the field, named by `aria-describedby`                                                                                                              |
| A menu, a right-click menu, a popover | `DropdownMenu`, `ContextMenu`, `Popover`                              | Style an open trigger with `[aria-expanded='true']`                                                                                                       |
| A dialog                              | `Dialog.tsx`                                                          | Never draw a surface, a backdrop or a shadow for one                                                                                                      |
| A row in a list of results            | Astryx's `Item`                                                       |                                                                                                                                                           |
| A chip                                | A `*-chip` class in the chip rule of `style.css`                      | 24 px, `--radius-inner`, `--type-label`, 4 px between its parts. A kind adds its fill and ink only                                                        |
| An error in a box                     | The danger wash and ink of its side                                   | `--spacing-2-5` by `--spacing-3` of padding, `--radius-element`. Through `ErrorMessage` where a tool's output folds beneath                               |
| An empty list or value                | `NONE` (`controls.tsx`)                                               | The word "None", in both languages                                                                                                                        |
| An empty pane                         | Its icon alone, or `EmptyState` when it offers the way on             | No sentence                                                                                                                                               |
| A shortcut, a count, a running mark   | `Kbd`, a neutral `Badge`, an `aria-hidden` `Spinner` beside its words |                                                                                                                                                           |

Rules that go with them:

- **A rule for irori's own button** inside a part selects
  `button:not(:where(.astryx-button))`.
- **Hover and chosen.** What is pointed at takes `--color-overlay-hover`; what is chosen
  or on show takes `--act-soft` (stage: `--act-wash`), with the accent line where a tab
  or a rail entry needs one.
- **Small marks keep a 24 px reach.** A control drawn under 24 px (a tab's ×, a chip's
  ×, a folded section's line, a branch's name in the Git panel) joins the hit-area list
  in `style.css`, which extends what takes the click to `--target-min` around its middle.
  A text control two pixels short is simply made 24 px.
  - What a design-system part lays over itself to take the press is sized, not the
    drawing: a switch's input is 24 px high over its 20 px track, and a checkbox's input
    covers its whole drawn box inside a dialog too.
  - The terminal's height handle takes the press over its own strip and the free top of
    the bar below it; the bar's controls stay above it and keep theirs.
  - Closed, the outline's rail is the one target and opens under the pointer; its dashes
    take a press once they are rows.
  - Only what does something takes a press or a Tab stop: a relation's line in the
    ontology graph is neither.
  - On a line that resizes panes, the pane library decides where a press counts, 10 px
    across the line whatever is drawn. A pseudo-element there changes the cursor and the
    hover, not the reach.
- **A pane's head** is one line at `--bar-height`: its name in `--type-strong`, then its
  controls. It does not wrap; a narrow pane keeps its buttons as icons with their names.
- **A tree is one Tab stop.** Arrow keys move inside it (Up, Down, Home, End; Right and
  Left open, close and step between a folder and its entries), as the explorer does.
- **Focus** is `--focus`, Astryx's accent resolved where it is drawn. A folded pane is
  `inert` and out of the Tab order.
- **Sheets import in an order that is not the cascade's.** A component's sheet comes
  before `style.css`. A shared rule in `style.css` that a component should be able to
  override is written with `:where(…)`.
- **`:has()` stays on the element it styles.** A rule with `:has()` ahead of a descendant
  (`.block:has(> .diagram) .bar button`) made Tab leave the visual order of the window's
  columns (`reading-flow` in `columns.css`). The element with `:has()` hands a value down
  as a custom property instead, as a reply's diagram does in `agent-panel.css`.

## Places

What holds for one place, beyond the parts above.

- **Title bar** ([ADR 054](decisions/054-window-title-bar.md)). irori draws the window's
  top: one chrome bar with a hairline below, holding the menu button over the rail
  (Windows, Linux), the workspace tabs and empty space that moves the window. The
  system's controls are laid over its end in `windowChrome` colours; nothing else goes
  there.
- **The home** ([ADR 113](decisions/113-the-home-irori-mode-and-a-vaults-screen.md)).
  Drawn on the chrome, with no rail and no status bar: the brand line, two sides and the
  footer. The left has the box of a new session and, under it, the vaults as chips of one
  workspace each; the right has the sessions as rows with a hairline between, and the
  archive and the trash at its foot. Each side scrolls inside, so the box and the two bins
  stay in sight. The box is the agent's column's composer (`.composer`), a row's mark is a
  session card's. A tool of a row shows when it is pointed at or has the focus. What can
  be dragged onto a bin is also in the row's menu. Nothing there says what a part is for.
- **Lane header.** Files, Agents, Page, Sandbox and Terminal in one group. A narrow lane
  keeps them as icons. The vault panel is `collapsible` to 0 px and comes back from the rail
  or Ctrl/⌘+Shift+E; the page folds with Ctrl/⌘+Shift+P, the agents with Ctrl/⌘+Shift+A.
- **A vault's screen** ([ADR 113](decisions/113-the-home-irori-mode-and-a-vaults-screen.md)).
  The agents' columns take the room that is left; the files and the right frame keep their
  widths. The frame holds the page above the Sandbox, or the Sandbox alone.
- **Sandbox** (`SandboxFrame`). A chrome surface like the vault panel, with the tree's rows.
  A destination is a quiet word at the end of a row with its layer's icon, what was taken
  out a muted row with a check. The days left take the attention colour once they are few.
  Deleting is in the menu and asks; nothing in the frame says what a Sandbox is for.
- **irori mode** ([ADR 113](decisions/113-the-home-irori-mode-and-a-vaults-screen.md)). A
  column of sessions, one dialogue and a right frame that is closed until **ファイル** or
  **Web** in the header opens it. The dialogue takes what is left; the column and the frame
  keep their width in pixels while the window changes, while they are closed and over a
  restart (`useSidePane`). In the column what needs the person comes first and may take four
  lines, what ended unseen is quieter (no fill, secondary ink, one line), and then the work
  in hand; an empty part is not drawn. The card of the session in the dialogue takes the
  fill of its state. A Sandbox that goes soon is a card with its days left and **延長**. In
  the frame an opened file is above and the list below it; with no file the list fills it.
- **Bookmarks of the web pages** ([ADR 119](decisions/119-bookmarks-of-web-pages.md)). One
  line of ghost buttons under the address, 160 px wide at most, there once there is one. What
  has no room goes to a menu at its end, through Astryx's `OverflowList`. It measures its
  children one by one, so each is one element that does not shrink: a `ContextMenu` by itself
  is two.
- **Settings** ([ADR 055](decisions/055-settings-sheet.md),
  [ADR 057](decisions/057-settings-by-part.md)). A modal sheet on the dialog's own
  surface, in the stage's roles
  ([ADR 116](decisions/116-one-set-of-interface-rules.md), decision 9). The side lists
  groups, each entry with its current value; the entry chosen shows its part alone. A
  choice is tiles with the chosen one in the focus colour and a check, on/off is a switch,
  and a setting kept elsewhere is **開く** with a chevron. The Schema dialog opened from it
  is on the same surface, its two side lists set apart by a hairline. A setting has its
  name, its control and its state, and no sentence on what it does: that is in the user
  guide's page for it. What warns stays: the disclosures of ADR 077, what an external tool's
  jobs can reach, and that a pairing link is not to be shared. A failure is an
  `ErrorMessage` under its row.
- **The agent's column** (ADR 059 decision 9). The instruction box is the column's one
  lifted surface (`--composer`, `--composer-shadow`, `--radius-chat`), with a ring in the
  focus colour while it is written in. What sits on it is round and quiet: chips for
  what the request is about, round tools, and a round send button that is solid when
  there is something to send. How the conversation runs (model, thinking level, access)
  is one menu, `RunSettings`; do not add a select to the box. Full access is the
  attention colour on that menu's button. The person's message is the neutral compact
  bubble, a request or an error a banner, a card the bordered clickable card.
- **A session's log** ([ADR 117](decisions/117-a-session-shows-what-is-said.md)). It shows
  what is said and asked. A step is never listed there: the live line (`LiveLine`) is the
  newest one, and the rest open in the log's place (`WorkDetails`). Whom a turn asked is a
  row of `TaskList`: a vault's tile and name, or the grey `users` mark and no name for the
  CLI's own sub-agent. What is folded into one row is a `LogFold`, whose line is quiet and
  whose content is set apart by a rule. A time that runs is `takenWords` (`0:42`) and is not
  read aloud.
- **A session's name and state** ([ADR 118](decisions/118-a-sessions-name-and-what-it-says.md)).
  The column's header is two lines in the bar's height: the name (`--type-body`, 600), and
  the CLI and the state in `--type-caption`. A card is the name, a line with the state in
  words, the time and the CLI, and at most two lines of what the session says. The question
  it waits on takes `--attn-tx`, a failure `--danger-tx`, its message the secondary ink.
- **Replies** ([ADR 099](decisions/099-replies-as-a-page.md)). A reply is set as a page:
  headings by level, formulas, figures, tables, and code with its language and a copy
  button (`src/app/reply/`). Sizes are in `em` of the log's text. A patch takes the diff
  colours. A diagram is drawn on the stage's surface and its bar takes the stage's ink.
  The log and the composer keep to 820 px in a wide column.
- **Navigation.** Tree rows, tabs, the rail and the status bar follow Astryx's TreeList,
  Tab and SideNav: the overlay on hover, the muted accent or the accent line for what is
  on show.
- **Website.** The download site and its documentation import the neutral theme's fonts
  and `src/app/astryx-tokens.css`; the documentation keeps the ember as its brand accent.
  The style check does not cover `website/`.

## Good and bad

```css
/* Bad: values written out, and the stage's ink on the chrome's fill. */
.thing-chip {
  padding: 3px 9px;
  border-radius: 8px;
  background: var(--raised);
  color: var(--ink-2);
  font-size: 11.5px;
}

/* Good: the chip rule of style.css gives the shape; the kind adds fill and ink of one side. */
.thing-chip {
  background: var(--stage-2);
  color: var(--ink-2);
}
```

```tsx
// Bad: a sentence for an empty list, a styled button, a local radio group.
<p className="thing-empty">{t('まだありません', 'Nothing yet')}</p>
<button className="thing-add">{t('追加', 'Add')}</button>

// Good
<p className="thing-empty">{NONE}</p>
<Button label={t('追加', 'Add')} onClick={add} />
<Segmented label={t('表示', 'View')} value={view} onValueChange={setView} options={views} />
```

```css
/* Bad: a 16 px × that only a steady hand can press. */
.thing-chip button {
  width: 16px;
  height: 16px;
}
/* Good: keep the mark, and add `.thing-chip button` to the hit-area list in style.css. */
```

```css
/* Bad: secondary ink on the chosen fill (3.5:1 in Dark). */
.thing-row.chosen {
  background: var(--act-soft);
}
/* Good: the same rule, and `.thing-row.chosen` added to the list of fills in tokens.css. */
```

## Checking

1. `npm run check:design` (`scripts/design-values.ts`) fails on a colour, a spacing, a
   font size or a radius written out in `src/app` or `src/editor`. What has to be written
   out (the terminal's palette, a QR code, a viewer's page) is listed with its reason in
   `scripts/design-values-allowlist.ts`; an entry that no longer matches fails too.
   `tests/design-values.test.ts` runs it in `npm test`.
2. Look at the change in the real app, at 1280 px and at 980 px, in Hearth, Light and
   Dark. `tsx scripts/ui-screens.ts hearth-ja dark-en light-ja` writes the main screens to
   `test-results/screens/`. Check the states the change can be in (empty, long, chosen,
   failed, disabled, focused by the keyboard).
3. Measure a new pairing of text and surface. Hover-only controls and disabled ones are
   outside the 4.5:1 rule; everything else is inside it.
4. Run the UI smokes of the area (`npm run test:ui -- <names>`), and all of them when a
   shared sheet (`tokens.css`, `style.css`, `shell.css`) changes.

## Known departures

- Three handles at an edge take the pointer over less than 24 px. Each was measured in
  the real app, and widening it would take the room of a control beside it.
  - The column grip is 56 by 11 px at the top edge of its column. The lane's head ends
    5 px above it and the bar's controls start 7 px below; a reach drawn above the
    column is cut by the pane. The bar itself (42 px) moves the column.
  - A line that resizes panes takes a press within 10 px across it. A scrollbar stands
    against it on one side and the editor's block handle on the other.
  - The line between Schema and Knowledge takes 10 px, with 3 px free on either side.
- A segmented control is drawn as Astryx draws it: on a dark surface the chosen item is
  the darker one, the surface's own colour, with brighter and heavier text. A vault's
  settings choose the kind of icon with it; they had a white pill of their own.
- A code block in a note shows its language and its copy button on hover, over the end of
  its first line. A run with no outcome recorded shows a dash beside a clock in a vault's
  home: unknown, not empty.
- Forced narrower than the window can be, the right pane of the irori agent's folder is cut
  by the window's edge.
- What folds (`details`) is drawn in more than one way. An error's detail in the settings
  and a run in the records view share one chevron (`shell.css`); a step of a run, a
  routine's output and the setup guide's extras keep their own.
- The explorer's sections scroll one by one, each at the height the person gave it.
- 14 z-index values and 12 container and media thresholds are not yet one scale.
- At 980 px with irori mode's column and frame both open, the dialogue has 300 px and the
  frame about 345 px; names are cut there (each has a `title`).
- The rows of the explorer's trees are buttons in a list: a screen reader is not told
  their levels. No `tree` role is planned; the owner's view on 2026-12-31 was that
  reading aloud is probably not needed.
