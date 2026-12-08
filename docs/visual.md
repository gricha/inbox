# Visual design

How the desk looks and how a design change gets in: the brand, the tokens, the layout, taking in a handoff and checking
a change. What each page does and says is [ui.md](ui.md). The product principle and the rules are
[AGENTS.md](../AGENTS.md); they win over anything here.

## The brand

The mark is Triage: the Inbox's three sections, Urgent, Standard and FYI, as three rows of a dot and a bar, each bar
shorter than the one above; one filled path per row in a 64×64 viewBox.

- **One geometry.** `assets/brand/mark.svg` (`currentColor`) is the master; everything else is drawn from its three paths.
- **Never** redraw, stretch, stroke, shadow, gradient or badge the mark.
- **Keep its viewBox.** The silhouette spans x 12.2–51.6 and y 13.2–50.8; the room around it is deliberate.
- **A status dot goes on the tile's corner** (the tray's alert), never on the mark.
- **Colours.** Triage: the tile is violet ink `#1D1733` and the mark's three rows, Urgent, Standard and FYI, are the window's Dark red `#FFB4AB`, amber `#EBC076` and pencil `#ACA4BD`, the same in every theme. In the window the
  mark is `--accent-ink` (purple in Light, a light purple in Dark, each theme's accent elsewhere). A coloured mark on a
  light surface, a light one on a dark surface; the ink tile on a dark panel needs its own edge.
- **In the window** it's `Mark` (`web/src/components/Mark.tsx`): inline SVG at 24px (a silhouette about 18×9px),
  `aria-hidden`, on the first-run page. The sidebar's brand row has no mark: the word "Inbox" in a browser, nothing
  beside the traffic lights in the macOS app.

`npm run icons` (`scripts/icons.ts`, run in Electron, which rasterizes) reads the master's paths and writes:

| File                                     | What                                                                                      | Size       |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- | ---------- |
| `assets/brand/tile.svg`                  | the ink tile, corner 13.5 of 64, the rows in red, amber and pencil                        | 64 viewBox |
| `assets/icon.svg`, `assets/icon.png`     | the app icon (macOS, Windows, Linux): the tile on the macOS grid (824px at 100,100), flat | 1024       |
| `assets/trayTemplate.png`, `@2x`         | the macOS menu bar: the mark alone in black (macOS tints it), cropped with a margin       | 22×16, 2x  |
| `assets/tray.png`, `@2x`                 | the Windows and Linux tray: the tile                                                      | 16, 32     |
| `assets/tray-alert.png`, `@2x`           | the same, with a red dot in the corner the rows leave clear (bottom right)                | 16, 32     |
| `assets/overlay-alert.png`               | the Windows taskbar's badge: a red dot                                                    | 16         |
| `web/public/icon.svg`                    | the favicon and the manifest's icon: the tile                                             | any        |
| `web/public/icon-maskable.svg`           | the manifest's maskable icon: full bleed, the mark at three quarters inside the safe zone | any        |
| `ios/…/AppIcon.appiconset/icon-1024.png` | the iPhone app's icon: the maskable icon, which iOS rounds                                | 1024       |

`Mark.tsx` carries its own copy of the paths (inline, so it takes the colour). `web/test/mark.test.ts` fails when it or
any SVG above differs from the master. The manifest's colours are Light's paper.

To change the mark: edit the master, run `npm run icons`, paste the paths into `Mark.tsx`, then look at the icon sheet
([Checking a design change](#checking-a-design-change)).

## The visual system

Ink and pencil on calm paper; colour only where it carries information; the accent on calls to action.

Tokens live in `web/src/styles.css`:

- Light on `:root`.
- Dark under `prefers-color-scheme: dark` (System) and again under `[data-theme="dark"]`. Keep the two identical.
- One `[data-theme]` block per other theme.
- `src/themes.ts` holds each theme's paper and pencil, which the desktop window and `index.html`'s pre-paint use before
  the CSS loads.

| Token                                 | Role                                                                                                  | Light                           | Dark                            |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------- |
| `--paper`                             | the canvas: the page and its head                                                                     | `#eeecf3`                       | `#0b0911`                       |
| `--sheet`                             | a panel: a list page under its head, the list beside a review, menus, bubbles                         | `#faf9fc`                       | `#120f1a`                       |
| `--wash`                              | a quiet fill: the filter, loading bars, your words in the chat, an off switch's track, a greyed field | `#e6e3ee`                       | `#1c1827`                       |
| `--ink`                               | text                                                                                                  | `#221f2b`                       | `#eeebf4`                       |
| `--ink-2`                             | strong secondary text: the sidebar's pages; an on switch's fill                                       | `#3f3a4c`                       | `#cdc7da`                       |
| `--pencil`                            | secondary text: a row's facts and its label, the sidebar's footer                                     | `#5c5570`                       | `#aca4bd`                       |
| `--faint`                             | the quietest: separators; never text                                                                  | `#9a94aa`                       | `#6f6782`                       |
| `--rule`, `--rule-strong`             | a hairline, a firmer one                                                                              | `#dcd8e5`, `#c8c3d4`            | `#2a2437`, `#383048`            |
| `--control`                           | a control's necessary edge (a field, a switch, the fold button's ring)                                | `#7e7791`                       | `#706886`                       |
| `--sel`                               | a selected thing's fill outside the tables (the PR on screen in a stack, the file you're in)          | `#ebe8f2`                       | `#1b1726`                       |
| `--side`, `--side-hover`, `--side-on` | the sidebar and the heads across the top (`--chrome` is `--side`); each theme's own                   | `#e9e6f0`, `#e3dfeb`, `#dcd7e6` | `#07060b`, `#14111d`, `#211c2d` |
| `--red`, `--red-wash`                 | failing: CI failing, a high risk, sync failed, desk offline, your agent can't run, Connect failed     | `#b42318`, `#fcebe9`            | `#ffb4ab`, `#3b2421`            |
| `--amber`, `--amber-wash`             | caution: changes requested, a merge conflict, a medium risk                                           | `#8a4b08`, `#faefdf`            | `#ebc076`, `#33291b`            |
| `--green`                             | done or fine: a low risk, what you did in a review ("✓ Approved")                                     | `#176847`                       | `#8dceaf`                       |
| `--go`, `--on-go`                     | a green yes outside a review, filled: the first run's Use, Pair a device                              | `#176847`, `#fff`               | `#8dceaf`, `#0e2419`            |
| `--accent`, `--on-accent`             | the one call to action to press, filled                                                               | `#6a3dbd`, `#fff`               | `#c4a7f5`, `#1f1336`            |
| `--accent-ink`                        | links, the focus ring, a row's tinted call to action, the Agent label on a question's page, the mark  | `#6236b3`                       | `#bfa2f2`                       |
| `--accent-wash`                       | a row's tinted call to action                                                                         | `#e7defa`                       | `#261d3a`                       |
| `--shadow`                            | only what lies over the page: menus, toasts, bubbles, the chat over a narrow page                     | ink at 6 % and 12 %             | black at 35 % and 50 %          |

- **Colour carries information.** Red fails, amber cautions, green is done or fine, always with words ("CI failing",
  "changes requested"). An AI review's verdict tag is filled with the colour of how much it asks, as risk is: "Look closely" red,
  "Skim it" amber, "Skip it" green. The brand colour never stands in for them. Your tags on a review's sections are in the
  colours config.toml gives them (`bg`, `fg`): the meaning is yours, and so is reading well in every theme. Everything else
  is ink and pencil, including what a Merging row waits on and an AI review's or the judge's failure (it's about the agent,
  not the PR).
- **Type.** The system's font for the UI (SF Pro on a Mac, Segoe UI on Windows) and SF Mono for code, as the Claude app
  does; diagrams keep the bundled Instrument Sans their boxes are measured in. Sentence case, no all-caps, no monospace
  outside code.

  Sizes come from the scale on `:root`; a new size is one of these, never a value of its own. Code, diagrams and the
  page's default keep theirs; `web/test/type-scale.test.ts` lists the few that do and fails on a new one.

  | Token            | Size                       | Text                                                                                            |
  | ---------------- | -------------------------- | ----------------------------------------------------------------------------------------------- |
  | `--text-xs`      | 11.5px                     | counts in pills, a key's chip, the sidebar's group names, the calendar's days of the week       |
  | `--text-sm`      | 12.5px                     | a row's facts and its call to action, help and hints, bubbles and toasts, the review's sidebar  |
  | `--text-md`      | 14px                       | a row's title, a section's heading, what you read and type, buttons, menus, the sidebar's items |
  | `--text-lg`      | 16px                       | a head's name, a step's heading, the review's lead, the empty Inbox                             |
  | `--text-xl`      | 18px                       | a Settings view's name                                                                          |
  | `--text-2xl`     | 22–26px, with the window   | a review's title, the first run's title                                                         |
  | `--text-read-sm` | 13–14.5px, with the window | a review's ref and meta, the AI review                                                          |
  | `--text-read-md` | 13.5–15px, with the window | a review's conversation                                                                         |
  | `--text-read-lg` | 14.5–16px, with the window | a review's summary                                                                              |
  | `--text-read-xl` | 16–17.5px, with the window | a review's goal, its lead line                                                                  |

  A row's icons are 16px; its call to action is 22px tall.

- **Selection.** The table row you opened, right-clicked or Tab-focused gets a quiet fill (Light and Dark: `--side-on`
  mixed into `--sheet`; other themes: `--ink` mixed into it) and a 2px `--accent` mark at its leading edge, down the
  whole row. A tinted call to action on a selected row gets an `--accent` edge, since in some themes the fill is as dark
  as the wash. Nothing is selected when a page opens.
- **Focus.** Keyboard focus on a row is a 2px `--accent-ink` ring, selected or not. Elsewhere `:focus-visible` is a
  1.5px pencil outline.
- **People.** A GitHub person in a row's "by" column, a review's head, a conversation or the Reviewers part has their
  picture before the name: `Avatar` (`web/src/components/Avatar.tsx`), round, sized to the words (16px at 13px), no
  ring, inside the column so columns still line up. None for you, a bot, a team or an agent's session. One that doesn't
  load disappears and reserves nothing. It's `avatars.githubusercontent.com/<login>?s=40`; the shots serve these
  themselves (`offline()` in `scripts/shots.ts`), with one login failing.
- **Space and shape.** The 4px base (8, 12, 16, 24, 32) where you touch spacing; don't restyle what you don't touch.
  Controls take 7–9px corners (a review's actions and its verdict tag, 5–6px). A list has none: it runs edge to edge.
- **Motion.** A spin while syncing or sending, a slow breath on loading bars, the note tray dropping from the page's top over its blur; none under reduced motion.
- **A new theme** is a row in `src/themes.ts`, a block in `styles.css` that sets every token, and its id in
  `index.html`'s pre-paint list. `web/test/themes.test.ts` holds the three together and every theme to contrast floors
  (ink 10:1 on the sheet, secondary text and labels about 4.5:1, a hairline seen but quiet). Tune the colour, never the
  test.

## The layout

No top bar: the sidebar is the window's only global chrome, and each page has its own head.

The chrome (the sidebar, a page's head and the list's head beside it) follows the theme: its own sidebar colour (`--side`, which `--chrome` is), light or dark. Its words and icons are the theme's own ink. Review's step marker and the files' are the theme's accent (`--orb`).

```
┌──────────┬──────────────┬────────────────────────────────┬────────────┐
│ Inbox    │ Inbox 21  ‹› │ ‹ Inbox                        │ Your agent │  the heads: 52px, sticky, drag handles
│          ├──────────────┼────────────────────────────────┤            │
│ Inbox 21 │ Title, two   │ api#4154 by priya              │            │
│ Blocked  │ lines at most│ Planner: hash join stage       │            │
│ Merging  │ PR · api#41… │ …                              │            │
│ Archive  │              │                                │            │
│          │              │                                │            │
│          │              │                                │            │
│ Ask …    │              │                                │            │
│ Settings │              │                                │            │
└──────────┴──────────────┴────────────────────────────────┴────────────┘
  sidebar    the list beside  the page's column               the chat
             a review
```

| Region                                            | Width                                                                                                                                                                                                                                                     | Scrolls                                                      |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| The sidebar (`Sidebar.tsx`)                       | 230px, or as wide as you drag its edge (160px to 30% of the window, kept per device); 148px at 641–1000px; one row across the top at 640px and below                                                                                                      | inside itself; sideways in its row                           |
| The list beside a review (`Beside.tsx`)           | 320–360px (28vw), or as wide as you drag its edge (260px to half the window, kept per device), wider where the page beside it is at its widest; folded, nothing but its button; only for a review or a question, at 1160px and wider                      | inside itself                                                |
| The page's column (`.col`, `PageHead.tsx` on top) | the rest: a list edge to edge, a review up to 1280px with its sidebar and the page's padding, centred, Settings 980px, Searches and rules 1180px, a question 880px                                                                                        | the window                                                   |
| The chat (`Chat.tsx`)                             | 320–420px (25vw): a third column above 1100px, over the page's right edge at 1100px and below                                                                                                                                                             | inside itself                                                |
| A review's sidebar (`.rv-side`)                   | beside the diff while the page's column is 960px or wider (container query `pane`): 260px, 280px from 1100px, or as wide as you drag its edge (220px to 45% of the window, kept per device), no toggle; else over the diff's edge, with its toggle pinned | with the page, Review sticking; over the diff, inside itself |

### Scrollbars

The window's scrollbar is thin (10px), a faint rounded thumb on no track, and starts under the page's head (52px). The review's sidebar scrolls with the same. `html::-webkit-scrollbar` in `styles.css`.

### The sidebar

- The brand row: 52px, the desktop app's drag handle, 86px of left padding for the macOS traffic lights.
- The search leads on every page, the sidebar's full width: a row like the pages until you're in it or it holds a search.
- The pages, each with its icon (`SideIcons.tsx`, in the theme's ink): Inbox with its count, Blocked, Merging, the Archive (⌘1 to ⌘4), no hairline between them. Settings has its icon too. FYI is a section of the Inbox,
  not a page. The pill marks only where you are.
- The footer, bottom up: Settings, Ask your agent ("Ask" at 641–1000px), the update line (only when a newer Inbox
  exists).
- In Settings the sidebar lists Settings' parts in the pages' place, under a quieter **‹ Inbox**: the core's, then the
  plugins'. The part you're on has the neutral pill. No tabs.

### The page's head

- Sticky, 52px (as tall as the brand row and the list's head), on `--chrome`, a hairline under it. It's a drag handle,
  its controls excepted.
- It holds only the page's own: a list's name, the filters (the kinds of row, then the filter by person) and New note
  (its search is in the sidebar); Merging's name and the filters; a Settings part's name (on the rows' text); or Back for a question, a review
  document or a Settings view ("‹ Inbox", "‹ GitHub", "‹ Automations"). A review has its own bar in its place.

### A list page

The Inbox, Blocked, Merging and the Archive.

- One `--sheet` from the sidebar's divider to the window's edge, like the list beside a review: no side borders, no
  corners.
- Hairlines between rows and above and below the table (none right under the head, which has its own).
- The Inbox's sections (Urgent, Standard, FYI) and the other pages' groups have quiet headings on the rows' text,
  further from the table above than from their own rows.
- Rows, headings and the lines between them (Your agent, "n more reach you…") start on the head's padding:
  24px (12px at 640px and below; 16px beside a review). So the filter's edge, Merging's name and the rows' text make
  one line.
- Inside a table: below 900px an Inbox row's why goes; below 760px the quick bolt; below 620px who it's from (the signal stays).
  A repo keeps 6 letters' room, a why 10.

### The list beside a review

- It's the page the review was opened from (a question's is the Inbox), from the same data: its order, its groups'
  headings and its filter.
- Two lines a row: the title on one line, cut short (a Merging row's wraps to two at most); then one pencil line.
  When that line is short of room, a long repo gives way first, then a sorted-away row's why, then the last fact, each
  to a few letters, never to a bare ellipsis.
  At most one indicator, the call to action before the age so ages end in one column.
- **The fold.** A chevron on its right divider just under the heads (on their hairline where the list starts with a
  row, as the Inbox and Merging do). Always there, a 28px target across the divider, clear of both heads and of Back.
  Labelled "Hide the list" / "Show the list", with `aria-expanded` and `aria-controls`. Folded is kept per device
  (`desk.list`).
- With the chat open in a window under 1600px it folds away without changing that saved choice.
- **It's a sibling of the page's column in `App.tsx`, never wrapped round the review.** Why: folding, a resize or the
  list coming and going must never redraw or refetch the review. Keep it that way.

### Bubbles

What's wrong with the system (`Bubbles.tsx`; which conditions and words: `web/src/notices.ts`).

- A stack at the window's bottom right, 16px in, 340px wide or what the page's column leaves, left of the chat when
  it's open.
- The page's bottom padding grows by the stack's height (`--bubbles-h`), so its last rows scroll clear.
- Each is a `--sheet` panel with a hairline and `--shadow`: its title in ink 13px/600, its words in pencil, a 7px dot
  before the title as the only colour (`--red` failing, `--amber` a caution, none for news), its one fix as the tinted
  call to action, and a pencil × to dismiss.
- A failed action's title is its words at 500, fading over its last second.
- A toast centres on the page's column, clear of the sidebar, the list and the chat, and above the bubbles.

### Widths at a glance

| Window           | What changes                                                                         |
| ---------------- | ------------------------------------------------------------------------------------ |
| 640px and below  | the sidebar is one row across the top; the page's padding is 12px                    |
| 641–1000px       | the sidebar compacts to 148px; Ask your agent reads "Ask"; the brand row's word goes |
| 1100px and below | the chat lies over the page                                                          |
| 1160px and up    | a review or a question keeps its list beside it                                      |
| under 1600px     | the chat folds that list away                                                        |

### Scrolling

- The window scrolls the page, so the heads stick, `scrollIntoView` works and the shots' scroll checks hold.
- The sidebar, the list, the chat, a review's sidebar and the rules editor scroll inside themselves. The editor's foot
  (Save and the rest) sticks to the window's bottom while the editor runs past it.
- Code wraps. Nothing scrolls the page sideways (the shots fail on it).

### The desktop app

- At least 760×500 (`electron/main.ts`).
- On macOS the traffic lights sit at 18,19 in the sidebar's brand row. No control may sit under them at any width (the
  mac shots check).

## The kit and the desk

How the inbox design kit's information architecture maps onto the desk. It names no state, owner or action the desk
doesn't have.

| The kit                                               | The desk                                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Inbox: needs a human decision                         | Inbox: three sections, Urgent, Standard and FYI, in the desk's order                             |
| In flight: delegated, or waiting on an external event | Merging (handed to your agent) and Blocked (waiting on another PR or a review)                   |
| History: completed, dismissed, superseded             | the Archive: done by you or resolved by the world; snoozed, muted and hidden by rules are groups |
| One readable reason for attention on each row         | a quiet why (`Card.reason`), its stage and its call to action; no AI gist or chips               |
| Sources and Settings under the navigation             | Settings in the sidebar's footer; GitHub and other sources are Settings parts                    |
| Navigation, queue and review side by side, always     | the full-width table with nothing open; the list beside a review once one is open, at 1160px up  |
| The navigation collapses to a 64px rail               | the sidebar compacts to 148px and keeps its words: the window names every action in words        |
| A separate Focus mode, a theme switcher in a bar      | not built: themes stay in Settings → This device                                                 |
| 14px titles, 80px rows                                | 14px titles; a table row is one line, a row beside a review two                                  |
| Six brand colours, petrol recommended                 | violet for the mark, Light and Dark; no brand colour picker                                      |

## Taking in a design handoff

A handoff (a kit, a mock-up, a review of the window) is input, not law: it was likely made without this repository.

The `design-handoff` workflow (`.claude/workflows/design-handoff.js`, args `{ kit, notes? }`) does steps 1 to 4: it
reads the handoff as untrusted data, maps each recommendation by area, and returns the brief and the questions for the
owner.

1. **Read** all of it, then AGENTS.md's product principle and Rules, ui.md and this file.
2. **Map** every recommendation onto what the desk really has: its pages, sections and parts, a card's fields, its
   actions and their words. Write the mapping down, like the table above. Never invent a state, owner, progress or
   action: map it honestly to what exists, or leave it out.
3. **List the conflicts**: with the product principle (one line a row, no chips, every action a click named in words, no
   key named in the window), with the Rules, and with what already works. Put each to the owner as a decision, with its
   options and their costs. Never settle one yourself. Write the answers into the brief.
4. **Write the brief**: the owner's decisions, what changes and what stays in each area, starting values, and how it'll
   be checked. Where the brief and the handoff disagree, the brief wins.
5. **Build it in steps**, each committed with its tests, shots and docs:
   - the tokens (`styles.css`, `src/themes.ts`, `index.html`'s pre-paint, the desktop window's colours, with
     `themes.test.ts`'s floors held);
   - the shell and the content (the sidebar, the heads, the columns, the rows);
   - the assets (the master, `npm run icons`, `Mark.tsx`);
   - the verification below.

   Keep every existing word unless the change is about words. Move a shot's assertion with the control it checks;
   don't delete it.

6. **Update** this file, ui.md, README and AGENTS.md as each step lands.

## Checking a design change

A design change is never done from code alone. Look at the shots yourself, light and dark, and say what you didn't
verify.

The `design-check` workflow (`.claude/workflows/design-check.js`, args `{ base?, only?, dir? }`, `dir` for another
checkout) runs this list: the shots, a critic per group of states, a script for what the shots don't check, the diff
against the design rules, and a skeptic per finding.

### The shots

`npm run shots` drives Playwright's headless Chromium against the mock and writes `.shots/` (`index.html` shows them
all). It never drives your own Chrome: the first run downloads the Chromium build the pinned `playwright-core` drives
(about 90 MB). The data is the same on every run: it syncs only when a shot asks, never on a timer, and each shot starts
at the mock's start time (`POST /api/mock/clock`, and the page's clock with it), so a long run reads the same ages
throughout. That start is a fixed moment, a Wednesday afternoon in the machine's time zone, so times of day read the
same from run to run too. A shot waits on the page, never on the clock. After each step it waits for the page to come to
rest: no request to the desk unanswered, no timer due within a second and no animation shorter than a second still
running. A page not at rest after 2 seconds fails the shot, naming what it still waits on, so no shot turns slow
without saying so. Scrolls are instant, and the picture is the first of two captures in a row that match. Endless
motion (a spinner, a loading line's breathing) is held at its start for it. A shot that needs one of the app's longer
timers to pass (a bubble's fade, "Saved" giving way) moves the page's clock forward.

So a run with no change to the app shoots the same pictures as the run before. Each run moves the pictures it's about to
replace to `.shots/last/`, and `changes.html` lists the ones that changed, most pixels first: before, after, and what
changed in magenta (`diff/`). A shot that changes when nothing else did is a bug in the shot.

| Size | Window                                                                                                              | Which shots                                                              |
| ---- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| wide | 1280×820                                                                                                            | all                                                                      |
| mid  | 900×700                                                                                                             | all                                                                      |
| min  | 780×600                                                                                                             | all                                                                      |
| mac  | 1280×820, the macOS app's shell with traffic lights (a stand-in bridge; only `status()` is faked)                   | those that ask for it: `setup`, `queue`, the `beside-*` ones, …          |
| xl   | 1440×900                                                                                                            | `queue`, `settings-github`, the `beside-*` ones                          |
| zoom | 1280×820 at 200 % (640×410 at 2x); `zoom-512` is the Inbox at 250 % (512×328), its sidebar row scrolled to Settings | `zoom-queue`, `zoom-review`, `zoom-inquiry`, `zoom-settings`, `zoom-512` |

Each runs in light and dark, but a shot that picks its own theme (the `theme-*` ones, `review-verdict`) looks the same
over either, so it runs in light only. Each theme has `theme-<id>`, `-review`, `-ask` and `-inflight` at wide, mid and
min, and `-settings` at wide. Omarchy has `theme-omarchy` and `-review` (Hackerman, a theme the desk makes from its
colours), `-light` (a live switch to Nord, then Lupine) and `-settings`.

While iterating, `npm run shots -- --only queue,beside` runs the shots whose names contain one of those words.

Each theme at each size is a pass, in one page, on a fresh mock: what one pass's shots leave in the mock never reaches
the next, and every mock starts at the same moment. `--jobs 2` (the default) splits the passes over two
processes, the biggest first onto the one with the fewest shots so far; each runs its own mock and Vite, and the first
also draws the icons, so a pass shoots the same in any job. A full run takes about 17 minutes. Each job takes 2 to 3 GB,
so `--jobs 4` suits only an otherwise idle machine, and `--jobs 1` runs the passes one after another. A run lowers its
own priority, which all it starts inherit, to leave the processor to what you're doing. `--pass light-wide,dark-mid`
runs only those passes and keeps what's already in `--out`. Against a desk at `--url` it's one process. Job n uses
`SHOTS_MOCK_PORT + n` and `SHOTS_VITE_PORT + n` (47830 and 5190 by default), so keep two checkouts' bases at least
`--jobs` apart. A run stops early if something already answers on its ports. Stopping a run (Ctrl-C, a kill, even of
only the first process) takes its jobs, mocks, Vites and browsers with it.

### What to look at

For a change to the shell, the rows or the palette, run them all, then look at, in light and dark:

- `queue`, `review`, `beside-review`, `beside-folded`, `inquiry` and `settings-github` at each size;
- the `zoom-*` ones;
- `theme-<id>` and `theme-<id>-review` for at least three other themes: a light one, a dark one and one with its own
  diff colours (Sand, Slate and Gruvbox, say).

### The icons

`npm run shots -- --only icons` writes `icons-1x.png` and `icons-2x.png`: the Mark, the app icon, the favicon, the menu
bar's template (with a count) and the trays, at 16, 20, 24, 32 and 64px on the light and the dark sidebar. Judge the 1x
sheet at 100 %, the 16px ones above all.

### What the shots fail on by themselves

Every shot fails on: an error or running past 30 seconds (the pass goes on from a fresh mock and page, and its picture
is what it stopped on), the page scrolling sideways, a key chip on screen, a console error, the sidebar's or a head's
words running past their edge, "Inbox" wrapping, a control under the traffic lights. Beyond that:

| Shot                                                                                      | Checks                                                                                                                                                      |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `beside-review`, `beside-folded`, `beside-inquiry`                                        | the list beside: its width, the fold button's label, state and target, the row it marks                                                                     |
| `beside-long`                                                                             | a long title: one line in a table and beside a review, cut short                                                                                            |
| `beside-keeps`                                                                            | the review, its typed comment and the file being read survive a fold, unfold and resize, with no refetch                                                    |
| `beside-chat`                                                                             | the chat folds the list without touching the saved choice                                                                                                   |
| `review-checks`                                                                           | checks closed to one line, in words and red; each check in words with a link, what's wrong first                                                            |
| `review-panel`, `review-loading`                                                          | the sidebar's parts in order, a line each, no activity; its toggle works at the bottom of a long review; drawn while loading                                |
| `review-top`                                                                              | the top stays short: no comment box outside the Conversation tab; the tabs within 386px of the top                                                          |
| `review-comment`                                                                          | the box grows while the buttons stay put; Esc leaves it; its words survive the next item and back                                                           |
| `zoom-*`                                                                                  | the sidebar as one row at 640px                                                                                                                             |
| `queue`                                                                                   | no bubble while all's fine                                                                                                                                  |
| `sync-limited`, `sync-failed`, `sync-offline`, `settings-github-error`, `queue-ai-paused` | each bubble's words, colour, fix and place; `sync-failed`'s Dismiss lasts a reload and returns when it recurs; `queue-ai-paused`'s none on Settings → Agent |
| `bubbles-stack`, `bubbles-chat`                                                           | three in order, a failed action's fading, the last row clear of them; beside the chat                                                                       |
| `queue-empty`, `later-empty`, `inflight-empty`, `queue-loading`, `*-bottom`               | empty and loading pages; every page ending near the window's bottom                                                                                         |
| `first-sync`, `first-sorting`, their `-narrow`                                            | a new desk's first minutes: the desk's line, no empty line, above the first section                                                                         |
| `setup`, `setup-github`, `setup-narrow`, `setup-done`                                     | the first-run page: no sidebar, its rows' words, one green Use while GitHub is signed in, none while not; Use lands on the Inbox                            |
| `settings-nav`                                                                            | Settings' sidebar links, the head naming the part, a draft kept across parts, Esc, the way back                                                             |
| `settings-github-automations`                                                             | GitHub's automations, their switches, a built-in's view and copy                                                                                            |

### What they don't

Try these by hand against the mock (`MOCK_PORT=47824 node web/mock/server.ts`, then
`DESK_API=http://127.0.0.1:47824 npx vite --config web/vite.config.ts`), or script them with `page.route` as the shots
fake a slow desk:

- **The desk coming back**: stop the mock. The list stays and a bubble says the desk isn't running, with Retry (as
  `sync-offline` shows). It must go once the desk is back.
- **A failing sync** (`MOCK_SYNC_ERROR=1`): the "Sync failed" bubble with the error, the list kept, never an empty
  Inbox. Try again reads "Syncing…" until the sync fails again.
- **A refused write**: a bubble says why and the item comes back.
- **A refresh while you type a comment**: your words stay.
- **The keyboard alone**: Tab reaches a row and shows its ring, Enter opens it, Esc goes back.

### Then

- `npm run check`: with the lint and types it runs `web/test/themes.test.ts` (every theme's tokens and contrast) and
  `web/test/mark.test.ts` (one geometry).
- **Report** which PNGs you looked at, by name, and what you couldn't verify.
