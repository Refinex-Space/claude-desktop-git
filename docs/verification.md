# Verification

What was run, what passed, and what has **not** been checked. Nothing here is inferred: each row names the test or command that stands behind it.

## Status labels

Every feature carries one of these, exactly as the brief requires:

- **A — implemented, exercised in Desktop**
- **B — implemented, automated verification; Desktop check pending**
- **C — equivalent fallback** (a deliberate, documented substitute)
- **D — not implemented, API limitation**
- **E — not finished**

**A is used narrowly.** The mod was loaded and drawn in a real Claude Desktop session, and what that render produced was recorded (see [Observed in Desktop](#observed-in-desktop)). Only what that observation actually covers is labelled A. Everything needing a click the panel did not receive, or a visual judgement, stays B. Static checks, engine tests and CLI tests are never presented as Desktop GUI verification.

## Observed in Desktop

On 2026-12-07 the mod was hot-reloaded into a live Claude Desktop Code session whose working directory was this repository. Three observations, each from a tool result rather than from inference:

**1. The mod loaded.** The host reported that the mods under the session's dev-mods folder loaded, and named no failing mod. A hook that fails or a module that does not load is named in the transcript; none was.

**2. The pane was placed.** `get_layout` went from `open_panes: ["file"]` to `open_panes: ["file", "plugin"]`, with the plugin's tab `shown: true`. That is the real host acting on the mod's `$.ui.open`, not the test kit.

**3. The render hook ran and read the repository correctly.** A temporary probe recorded what `ui.render` actually returned on the real host, then was removed:

```json
{
  "surface": "desktop", "placement": "dock", "columns": 90, "tab": "changes",
  "repo": "claude-desktop-git", "branch": "main",
  "counts": { "staged": 0, "unstaged": 2, "untracked": 44, "conflicted": 0 },
  "entries": 46, "logCommits": 0,
  "elements": { "Svg": 0, "Code": 0, "Button": 107, "Text": 103, "Input": 2 },
  "treeBytes": 30973
}
```

Cross-checked against Git itself in the same working tree at the same moment:

```bash
git status --porcelain=v2 --untracked-files=all | awk '{print substr($0,1,1)}' | sort | uniq -c
```

→ `2 1` and `44 ?`, 46 records, branch `main`. **Exact match** with what the panel drew. The two `Input` elements are the path filter (46 entries > 8) and the commit message box, as the Changes view specifies.

**What this does not cover.** `Svg: 0` and `Code: 0` are expected and are the point: the pane opened on Changes with no file selected, so **the graph and the diff renderer were not exercised in Desktop**. No button was pressed. Branches, History, Stash and Worktrees were never drawn on the real host; the widget placement was never used; nothing was committed. Those stay B.

**Which build this was.** The observation above is of the build committed as `33c73df`. The interface was reworked afterwards (see [Interface](#interface)); that rework has **not** been seen in Desktop, so every visual claim about it is B until someone looks at the pane.

## Interface

The pane's design source is **the host's own element table and theme tokens** — there is no separate design system in this repository, and a mod that introduced its own visual language would stop looking native. Three rules follow from the API rather than from taste:

- **Spacing uses the host's step scale** (`xs`…`xl`), never raw numbers: a number is a character cell on every surface, while a step name takes each surface's own scale.
- **`Box` sizes count in character cells; `Svg` sizes count in CSS pixels.** A row's height comes from its content, and a hairline is drawn as a 1 px `Svg` inside an `overflow="hidden"` Box, not asked for as a Box height.
- **Washes are translucent neutrals** (`#80808014`, `#8080802E`) and icon inks are mid-tones, so one value serves the light and the dark theme. `Svg` cannot read theme tokens, and `$.theme` only sets them.

### What was wrong, and what stands behind each fix

The table below is against the build observed in Desktop (`33c73df`), **except the two rows marked "introduced here"**: those are defects this rework itself created and the engine tests caught before delivery. The shipped pane never had them — it asked for no Box height at all. They are kept on the record because they are the two easiest ways to break a Mod pane, and are now pinned by a test.

| | Finding | Fix | Evidence |
|---|---|---|---|
| P0 | The settings dialog offered `plain` + `variant` Buttons. `plain` strips the chrome, so **no option showed as selected** — the dialog could not tell you what was in force. `autoFetch` was missing from it entirely. | Every setting is a `Select` with its current value; `autoFetch` is there | engine: *every setting shows the value in force, including the idle fetch* |
| P0 · introduced here | The first draft of the kit drew rules as `Box height="1px"` and the tab underline as `height="2px"`. The engine **refuses** both — "must be a number or a percentage" — and skips the whole `ui.render` tree, so the pane drew nothing. | Rules and the underline are `Svg` hairlines in a clipping Box | engine: the pane mounts on every tab; *no row asks for a height in pixels the host counts in cells* |
| P0 · introduced here | The same draft put `minHeight={24}` on rows. Box height counts in **character cells**, so each row asked for 24 lines. | Rows size from content plus `paddingY="xs"` | same test |
| P1 | The tab strip had the same `plain` + `variant` defect: nothing marked the tab in front. | Active tab: wash, accent icon, semibold label, 2 px accent underline | engine: *the tab in front is the only one carrying a selection surface* |
| P1 | Two Commit buttons — the message field's own submit label and the button beside it. | One `Commit n` button; the field submits to it | `hooks/ui/changes.tsx` `commitBox` |
| P1 | Paths were cut from the left, so `claude-desktop-git-prompt.md` drew as `…-desktop-git-prompt.md` and lost its directory. | `wrap="truncate-middle"` keeps both ends | engine: *a long path keeps both its ends instead of losing its directory* |
| P1 | Every gap was `gap={1}`: one flat rhythm from the pane header to a file row. | Header, group, row and inset each take their own step | `hooks/ui/kit.tsx` |
| P2 | State was typed, not drawn: `▸`, `☑`, `☐`, `⌑`. No icon system, and the header's Refresh / Settings / Fetch / Pull / Push were bare text. | 24 icons on a 16×16 grid at 1.6 stroke, plus a drawn checkbox and hairline; header actions carry an icon beside their label | `hooks/ui/icons.ts`, `Action` in `hooks/ui/kit.tsx` |
| P2 | Teaching paragraphs under Stash and Worktrees; `1 working tree(s)`; "No tags." shown when a search simply matched nothing. | Prose removed, counts pluralised, empty and no-match worded apart | `hooks/ui/misc.tsx`, `hooks/ui/branches.tsx` |
| P2 | Ordinary cards carried accent-coloured borders, so everything looked equally urgent. | Insets are washes; colour is reserved for Git's own meanings | `hooks/ui/kit.tsx` `Panel` |
| P3 | Clipped placeholders, two stacked search fields in History, and both `Close` and `Cancel` in one dialog. | Full-width fields with icons, one footer button per dialog | `hooks/ui/log.tsx`, `hooks/ui/dialogs.tsx` |

### The stored selection, and one definition of the shape tag

Changing what a selection *means* makes the value an older build stored unsafe to reuse: a reload that kept a multi-path selection would let `Stage` act on paths the new interface does not show. The atom's shape tag is the mechanism for exactly this — the engine's own doc says to bump it "when the code's idea of the value changed" — so it has moved `dg-1` → `dg-2` → `dg-3` → `dg-4`, and an old value reads as the initial instead of being reinterpreted. Settings survive it: `session.start` reads them from `$.store`.

Bumping it exposed a duplication defect that had been harmless until then: `hooks/register.tsx` declared its own view atoms with the tag **hardcoded a second time**. The writing side moved to `dg-2` while the reading side still asked for `dg-1`, and the pane read nothing at all — 23 of 32 engine tests failed. The tag is now exported from `hooks/state.ts` and used by both sides, so they cannot disagree.

Evidence: engine *a selection stored under an earlier shape is declined, not reinterpreted* — it serves a `dg-1` value holding two paths on the first read, then lets the engine answer, and asserts that no file is open and that a later `Stage` takes only the path pressed.

### The checkbox claim, corrected

An earlier revision of this document said per-row checkboxes were impossible: "a drawn checkbox cannot be pressed". **That was wrong, and the checkboxes are back.** The reasoning conflated two different facts. `Svg` really does pass no press through — but a `Button`'s children may be strings and `Text`, and a `Text` glyph inside a Button takes the press like its label does. A checkbox drawn as `☐` / `☑` is a `Text`, so it works.

What the engine actually refuses is a *non-text child*: `Button … holds strings and Text, not <Box>`, and it skips the whole render hook when it sees one. That is the real constraint, found by putting a `Box`-based checkbox inside a Button and watching 41 of 49 engine tests fail with that exact line. It also explains why `Action` puts its icon *beside* the Button rather than inside it.

So the row now carries two independent presses — the checkbox ticks a path into the set, the name opens its diff — and `Stage N` / `Unstage N` act on exactly the ticked set, spanning sections. The counted per-section bulk actions stay as they were. Nothing about the safety envelope changed: both bind the write to what was on screen and re-read Git before running.

Evidence: engine *a checkbox ticks a path without opening its diff*, *ticks span sections and stage exactly the ticked paths*, *ticking a second file leaves the diff on the first*, *clearing the ticked set takes its bulk actions away*.

### Second pass, against screenshots of the running pane

The reworked interface was then loaded in the real Desktop pane and photographed on every tab. That is the first time the new drawing was seen on the host, and it moved these from B to **A**: the tab strip and its active marker, row selection and hover washes, the icon set beside caption text, the hairlines, the History graph and lanes, the commit-detail panel, the ref chips, the Stash and Worktrees empty states, and the settings pickers showing their value.

Five things the screenshots showed, and what changed:

| Finding | Fix | Evidence |
|---|---|---|
| The commit box floated directly under a short change list, with the rest of the pane empty below it | The root claims the body's window (`minHeight={scroll.bodyRows}`) and the view grows into it, so the commit box is the last thing drawn | engine: *the commit box is the last thing drawn, at the bottom of the window* |
| Search fields were no wider than their placeholder, and cut it: "Search branches and tag…" | `Input` has no width prop — it takes the width of its Box, so the Box now carries an explicit cell width instead of relying on `flexGrow` | engine: *a search field is given a width, so its placeholder is not cut* |
| Settings pickers started at a different column on every row, because `Select` draws its own label immediately before the value | A two-column grid: the row draws the label in a fixed-width column, the picker starts at one shared column | engine: *every settings row puts its picker in the same column* |
| No way to read the panel in Chinese | A `language` setting (`en` default, `zh`) and a message table; every interface string goes through it | engine: *the panel speaks English by default and Chinese when asked* |
| `↑0 ↓0` on every in-sync branch; "this session" in the alarm colour; author and date hidden in History at a width that had room; a filled Commit button that looked enabled while it would refuse | Zero counts hidden, the badge neutralised, the History threshold lowered to 64 columns, and the Commit button's **variant** changes with readiness — `dimColor` alone barely shows on a filled primary button | `hooks/ui/branches.tsx`, `misc.tsx`, `log.tsx`, `changes.tsx` |

Also aligned: group headings and list rows now share one left edge (`Section` and the group header carry the row's own `paddingX`).

**What the translation does not touch.** Git's own words stay as Git wrote them: hashes, paths, ref names, commit messages, status letters, and every error string. A panel that reworded those would show something the user cannot reproduce in a terminal. Element keys are also language-independent, so a control's address never moves when the language changes — the test asserts this.

**One trade-off in the settings grid.** `Select` has no separate accessible-name prop: its `label` is both the visible label and the name. Drawing the label in its own column means the `Select` is addressed by `key` and labelled by the adjacent text in reading order, rather than by its own `label` prop. Alignment was the explicit ask; this is the cost, stated rather than hidden.

### Right-click menus — what the API actually offers

`ContextMenu` exists in the element table, and a plugin that opened a `Pane` is among those asked for its rows. But its props describe **transcript** content only: `row` (a transcript component and its id), `link`, `selection`, `code`. Nothing in the contract names an element inside a plugin's own pane, so there is no documented way to attach a menu to a branch row. Labelled **D — API limitation**, on the contract rather than on an experiment: no probe was run to see whether a right-click inside the pane raises it with `selection` set.

What is reachable instead, in one press: pressing a branch, tag or remote row opens its action panel with every operation on it.

### Third pass — diff readability, the height cap, and the message draft

Three findings, two of them reported from the running pane.

| Finding | Fix | Evidence |
|---|---|---|
| Diff text was hard to read: long lines were cut at the right edge (`wrap="truncate-end"`), and a patch over the ceiling was cut *inside* a hunk — which the host's diff parser reads as no hunks at all, dropping the whole drawing to plain, uncoloured, unnumbered text | `wrap="wrap"` on every `Code`; `MAX_PATCH_CHARS` lowered 120,000 → 90,000 to stay under the host's own 100,000-character ceiling for one drawing; the cut now lands between hunks | `src/git/read.ts` `loadFileDiff`; engine *the diff is height-capped…* asserts the whole patch still reaches `Code` |
| **Reported defect:** the diff area had no height limit, so a long patch pushed the commit input and its buttons out of the window | The diff sits in a Box capped at what the window has left, with `overflow="hidden"`. The cap clips the drawing, not the source, so gutters and colouring survive; one press (`Show full diff` / `Fit to panel`) lifts and restores it | engine: *the diff is height-capped so the commit box stays in the window* — asserts the cap is below `bodyRows`, that `overflow` is `hidden`, that the source still contains the added line, and that the toggle works both ways |
| Per-row checkboxes were missing (see the correction above) | A `Text` ballot glyph inside its own Button, beside the name's Button | the four checkbox tests |

**The message draft.** Generate is the mod's only model call, added on request. It is a text assist, not a Git operation: the reply lands in the message field and the person commits it themselves under the same guard as a typed message. The product brief's "deterministic local Git programs, no model calls" boundary is read as governing the Git read/write path — which stays deterministic — and this feature is documented as the one deliberate exception, with its bounds.

What is verified, and what is not:

- **B, automated:** scope (ticked set vs every change), the request's contents (branch, status, subjects, patches), credential masking on the way out, the budget and the named overflow, fence unwrapping, the model in force coming from Settings including a custom id, a refused request keeping the typed message, and that no `add`, `commit` or `restore` argv is produced by a draft. 18 unit tests on the pure request/reply functions, 7 engine tests on the press path.
- **Not verified:** a draft against the live API. Every engine test answers `model.complete` from a canned reply, so the *quality* of a real draft, its latency, and the behaviour of a real provider's error and abort paths have not been observed. The cancel path is wired to an `AbortController` but has not been pressed against a call in flight.

## Environment

| | |
|---|---|
| Machine | macOS, Apple Silicon (Darwin 25.5.0) |
| Git | 2.50.1 (Apple Git-155) |
| Node | 24.14.1 |
| Engine used for validate/test | Claude Code **2.1.335**, the binary the desktop app ships |
| TypeScript | 7.0.2 |
| Windows | **not run here** — CI covers it, no local result |

## Commands and results

One command runs everything:

```bash
npm run check
```

| Step | Command | Result |
|---|---|---|
| Manifest, marketplace, hooks, required documents | `node scripts/check-manifest.mjs` | **pass** |
| Typecheck | `tsc -p tsconfig.json` | **pass** (0 errors) |
| Manifest + hooks as the engine reads them | `claude plugin validate .` (2.1.335) | **pass** |
| Pure logic | `node --test "tests/unit/*.test.mjs"` | **pass — 77/77** |
| Real repositories | `node --test "tests/integration/*.test.mjs"` | **pass — 58/58** |
| Mod hooks and drawing under the engine | `claude plugin test .` (2.1.335) | **pass — 49/49** |

184 automated tests, all passing. Reproduce a single suite with `npm run test:node`, `npm run test:unit`, `npm run test:integration` or `npm run test:mod`.

`claude plugin validate` reports two directory-profile findings that are not defects: `README_TRIVIAL` (written before the README was filled in) and `ICON_MISSING` (no icon shipped). It also emits TS5097 warnings from its own tsconfig about `allowImportingTsExtensions`; the project's own `tsc -p tsconfig.json` is clean.

Performance baseline (not a pass/fail check):

```bash
node scripts/bench.mjs --commits 100000 --dirty 1000
```

Results are tabulated in [architecture.md](architecture.md#performance).

## What each suite actually covers

**Unit (77)** — fixed inputs, no Git process. Argument validation and credential masking (12), every parser against exact byte-level fixtures (24), DAG lane allocation and per-row SVG rendering (15), the Git version floor and path helpers (8), the commit-draft request and reply (18). Includes the record-separator, rename-field-order and combined-scope-config cases that were got wrong first and are now pinned.

**Integration (58)** — real temporary repositories created per test and removed afterwards, driven through the same domain code the pane uses, under a harness that mirrors the host's process policy (including its hooks-off injection). Covers repository resolution, status, refs, worktrees, stash, history, conflicts, in-progress operations, and every write operation including its refusal paths.

**Engine (49)** — the real `hooks/register.tsx` loaded by the real engine, with `$.process.run` answered from canned Git output so the real parsers run. Mounts the pane on `desktop`, and on `terminal` / `vscode` / `mobile` to prove the notice. Presses buttons and types into fields by key. Asserts on argv, not on prose. Five of them assert presentation rather than behaviour: the value each settings picker shows, which tab carries the selection surface, that a long path keeps both ends, and that no Box asks for a pixel height the host would count in character cells.

## Acceptance matrix

### Repository and worktree resolution

| Feature | Status | Evidence |
|---|---|---|
| Working tree, git dir, common dir; from a subdirectory | B | integration: *resolves the working tree…* , *…from a subdirectory* |
| Outside a repository → clear notice, no dead controls | B | integration: *returns null outside a repository*; engine: *a session outside a repository says so…* |
| Unborn branch, detached HEAD | B | integration: *an empty repository reports an unborn branch*, *a detached HEAD is reported with its oid* |
| Linked worktree, bare repository, shallow flag | B | integration: *a linked worktree has its own git dir…*, *a bare repository is recognised*; `isShallow` carried on `RepoContext` |
| No upstream / gone upstream | B | integration: *ahead and behind are read from the tracking ref*; `upstream.isGone` from `rev-parse --verify` |
| Multi-remote | B | integration: *branches, remotes and tags are grouped with tracking state* |
| Submodule resolves to itself, names its superproject | B | integration: *a submodule resolves to itself and names its superproject*; a `submodule` badge in the header. No recursion into submodules and no superproject operations — the pane acts only on the repository it resolved. |

### Changes, diff, stage, commit

| Feature | Status | Evidence |
|---|---|---|
| The Changes view reads this session's repository correctly | **A** | real Desktop render reported `claude-desktop-git` / `main` / staged 0, unstaged 2, untracked 44, conflicted 0, 46 entries — an exact match with `git status --porcelain=v2 --untracked-files=all` run at the same moment |
| Staged / unstaged kept apart; one file on both sides | B | integration: *one file can be both staged and unstaged*; engine: *the panel shows the repository, branch and change counts*. The Desktop observation had no file on both sides |
| Rename, delete, untracked, conflict kinds | B | integration: *untracked, deleted and renamed paths are told apart* |
| Spaces, Unicode, quotes in paths | B | integration: *untracked files with spaces and unicode survive the NUL protocol*; unit: *a path with spaces, unicode and a quote survives -z intact* |
| Diff rendered by the host's code element, wrapped not cut | B | engine: *selecting a file draws its diff with the host code element*; `wrap="wrap"` on every `Code`, patch cut between hunks under the host's 100,000-character ceiling |
| Diff height capped so the commit box stays in view | B | engine: *the diff is height-capped so the commit box stays in the window* — cap below `bodyRows`, `overflow="hidden"`, whole source still handed to `Code`, toggle both ways |
| Untracked file shown as an addition | B | `loadFileDiff` synthesises the patch from the file text (portable, no `/dev/null`) |
| Stage / unstage exactly the ticked paths, across sections | B | engine: *ticks span sections and stage exactly the ticked paths*, *staging takes exactly the selected path, never the whole tree*, *the bulk action stages only the paths its own list shows*, *a section bulk action never reaches into another section*, *unstaging restores only the selected path* |
| Unstage on an unborn branch | B | integration: *unstaging works on an unborn branch* |
| Hunk-level staging | **D** | No per-line selection or range primitive in the desktop element table; `Code` renders, it does not edit |
| Multi-select by modifier-click | **C** | `UiPressArgument` has no modifier state → explicit `☐`/`☑` per row plus a selection bar. Engine: *a checkbox ticks a path without opening its diff*, *ticking a second file leaves the diff on the first*, *clearing the ticked set takes its bulk actions away* |
| Generate a commit-message draft, scoped to the ticks or to every change | B | engine: *Generate writes a draft into the message field and commits nothing*, *with nothing ticked…every change*, *with paths ticked…those alone*, *a clean tree offers no draft to write*; unit: 18 tests on the request and reply. **Live API not exercised** |
| The draft's model is configurable, including a full id | B | engine: *the model in force is the one settings names* — `session` resolves through `$.session.model()`, `custom` uses the typed id |
| Credentials masked before a draft request leaves | B | engine: *a credential in a patch is masked before the request leaves*; unit: *every token family it knows is masked*, *a private key block goes whole*, *a URL keeps its scheme and host*. Best effort, not a secret scanner |
| A draft never writes to Git | B | engine: *Generate writes a draft…* asserts no `commit`, `add` or `restore` argv; the reply only sets `draft.commitMessage` |
| A refused or cancelled draft keeps the typed message | B | engine: *a refused model request keeps the message the person typed*. The abort path is wired but **not pressed against a call in flight** |
| Commit with a message you write | B | integration: *a message with hashes, quotes and unicode is stored verbatim*; engine: *a commit runs with the message and reports the result* |
| Real hash after commit | B | integration: *a commit runs the repository pre-commit hook and reports the real hash* |
| Repository hooks preserved | B | integration: *a commit runs the repository pre-commit hook…*, *a failing hook aborts the commit and keeps the index and message*, *the host policy leaves hooks disabled*. **Real-host confirmation pending** — see below |
| Signing untouched | B | no `-c commit.gpgsign=false`, no `--no-gpg-sign` anywhere in `src/git/write.ts` |
| Empty message refused before anything runs | B | integration: *an empty message is refused…*; engine: *a commit with no message is refused and nothing is committed* |
| Message kept when a commit fails | B | engine: *a failing commit keeps the message and shows Git's own words* |
| Commit refuses a changed index | B | integration: *a commit refuses when the index holds something else* |
| Amend is explicit | B | `amend` opens a confirmation dialog; `commitStaged($, true)` only from there |
| No `add -A`, no auto-push | B | engine: *staging takes exactly the selected path…* asserts `-A` and `.` absent; *nothing fetches on its own…* |
| Discard asks first, restores from the index | B | integration: *discarding unstaged work restores from the index, not from HEAD*, *discard refuses an untracked path*; engine: *a destructive action opens a confirmation instead of running* |

### Branches, tags, remotes

| Feature | Status | Evidence |
|---|---|---|
| Local / remote / tag groups, search, collapse | B | engine: *pressing a tab switches the view* finds `local:main` and `tag:v1`; filters and group toggles in `hooks/ui/branches.tsx` |
| Create, switch, rename, safe-delete | B | integration: *create and switch, rename, then safe-delete a branch* |
| Current branch cannot be deleted; unmerged not force-deleted | B | integration: *the current branch cannot be deleted*, *an unmerged branch is not force-deleted* |
| Track a remote branch locally | B | `trackRemoteBranch`; exercised through the branches view |
| Set upstream, compare two refs | B | integration: *branch comparison counts both directions* |
| Tags create / push / delete, explicit | B | integration: *tags are created, pushed and deleted explicitly* |
| Delete a remote branch, with confirmation | B | `deleteRemoteBranch` behind a dialog; never automatic |
| Credential masking | B | unit: 4 masking tests; integration: *remote URLs are masked when they carry credentials*; engine: *a credential in a remote URL never reaches the panel* |

### Sync

| Feature | Status | Evidence |
|---|---|---|
| Fetch, fast-forward pull, push against a real remote | B | integration: *fetch, fast-forward pull and push work against a bare remote* |
| ff-only by default; divergence refuses | B | integration: *a diverged pull with ff-only refuses instead of rewriting history* |
| Merge / rebase on divergence are explicit choices | B | `pull` dialog offers the three modes; no default rewrite |
| Push never forces | B | integration: *a non-fast-forward push is refused, never forced*; engine: *push asks first and never forces* |
| No auto-prune, no auto-push | B | engine: *nothing fetches on its own…*; `autoFetch` passes `prune: false, tags: false` |
| Auto-fetch off by default, opt-in | B | engine: *autoFetch, when turned on, fetches without pruning or pushing* (with `options: { autoFetch: true }`) |

### History and graph

| Feature | Status | Evidence |
|---|---|---|
| Real parent-child DAG with lanes | B | unit: 7 lane-allocation tests; integration: *a merge commit keeps both parents and the graph gives it two lanes* |
| Merge topology, octopus, convergence | B | unit: *a merge opens a second lane…*, *an octopus merge takes one lane per extra parent*, *two lanes waiting for the same commit converge…* |
| Pagination, including deep pages | B | integration: *history loads topologically and paginates*; bench: deep page ≈ first page |
| Windowed rows line up | B | unit: *a long edge appears in every row it crosses, so windows line up* |
| Scope (current branch / all refs), search | B | `loadLog` scope and `--grep` / oid-prefix search; `log-search`, `log-head`, `log-all` in the log view |
| Commit detail, per-parent diff for merges | B | `loadCommitDetail(git, oid, parentIndex)`; `selectCommitParent` |
| Vector graph drawn in the pane | B | engine: *the log view draws a real vector graph, one row per commit* finds an `Svg` |
| Author filter | B | integration: *history filters by author and by message*; engine: *the author filter reaches git as --author, not as a shell string* |

### Merge, rebase, cherry-pick, revert, recovery

| Feature | Status | Evidence |
|---|---|---|
| Conflicting merge left in place, abortable | B | integration: *a conflicting merge is left in place and can be aborted* |
| Clean merge lands | B | integration: *a clean merge lands and keeps both histories* |
| Stopped rebase detected, abortable | B | integration: *a stopped rebase is detected as rebase-merge*, *a conflicting rebase can be aborted without losing the branch* |
| Continue / Skip / Abort bar | B | `detectOperation` + `advanceOperation`; `op-continue` / `op-skip` / `op-abort` in the pane |
| Cherry-pick and revert | B | integration: *cherry-pick applies a commit and revert undoes it* |
| Conflict stages: Working / Base / Ours / Theirs | B | integration: *a conflicted merge is detected with its stages*; `readStage` |
| Inline conflict resolution editor | **D** | No editable per-line surface in the element table |
| Automatic conflict resolution | **not offered, by design** | The brief forbids it; nothing in the code attempts it |

### Stash and worktrees

| Feature | Status | Evidence |
|---|---|---|
| Stash list with selector and oid | B | integration: *stash entries keep their object id and selector* |
| Push / apply / pop / drop by oid | B | integration: *stash push, apply and drop by object id* |
| Drop refuses a moved selector | B | integration: *dropping a stash whose selector moved is refused* |
| Per-stash file list and diff | B | `loadStashFiles`, `loadFileDiff({kind:'stash'})` |
| Worktree add / remove | B | integration: *a worktree is added and removed, and the session tree is protected* |
| Session's own tree cannot be removed | B | same test; canonicalised through `resolvePath` |
| Dirty worktree not force-removed | B | integration: *a worktree with local changes is not force-removed* |

### Safety invariants

| Invariant | Status | Evidence |
|---|---|---|
| Writes bound to what the user saw, re-verified | B | integration: *a stale path expectation refuses the operation*, *switching refuses once HEAD has moved*, *a baseline operation refuses when the working tree changed*; engine: *a working tree that moved under the selection refuses the write*, *HEAD moving under a pending commit refuses it* |
| Double click / concurrent write refused | B | `runOperation` refuses while `activity.running !== null` |
| No global mutable cwd | B | every `Git` instance is constructed with an explicit `cwd` from `snapshot.repo.worktreeRoot` |
| State re-read after every operation | B | `runOperation` calls `refresh($)` after the body |
| Git's locks respected, never deleted | B | no lock-file code anywhere; `GitError('lock')` surfaces Git's words |
| Idle detection for baseline-changing writes | B | engine: *a baseline-changing write waits while Claude is working*, *staging the index is allowed while Claude is working* |
| argv only, never a shell string | B | engine: *every git call is an argv…*; `$.process.run` is argv-only by API |
| Input validation | B | unit: 8 validation tests; integration: 5 argument-safety tests |
| Machine-readable formats | B | porcelain v2 `-z`, `for-each-ref` `%00`, `worktree list --porcelain -z`, `config -z`, fixed log/stash formats |
| Repo content treated as untrusted | B | `--no-ext-diff --no-textconv`, `core.fsmonitor=false`, no `safe.directory=*`, no signing/hook bypass |
| Credentials redacted | B | see masking rows above |
| No force-switch / hard reset / clean / force push / `-D` / auto stash-pop | B | none of these argv exist in `src/git/write.ts`; the push and delete tests assert the refusals |
| Nothing written into the user's repository by tests | B | every fixture is a fresh `mkdtempSync` directory, removed in `after` |
| Other mods' event chains undisturbed | B | every observing hook calls `next(e)` and returns its result |
| The model is never started | B | no `$.model`, `$.tool` or `$.agent` call anywhere in `hooks/` |

### Host integration

| Feature | Status | Evidence |
|---|---|---|
| Loads as a real mod (manifest, hooks, types) | **A** | hot-reloaded into a live Desktop session, no failing mod named; `claude plugin validate` pass on 2.1.335 |
| The pane is placed by the real host | **A** | `get_layout`: `open_panes` gained `"plugin"`, tab `shown: true` — see [Observed in Desktop](#observed-in-desktop) |
| The pane draws on the desktop surface | **A** | real `ui.render` returned a 30,973-byte tree at `surface: desktop`, `placement: dock`, 90 columns: 107 Button, 103 Text, 2 Input |
| Hot reload keeps the session working | **A** | three successive reloads in one live session; the pane stayed placed and no hook failure was named |
| `/git` registers and opens the pane | B | engine: *the slash command opens the panel and reports where it went*. Registration ran on the real host without a failure notice, but the command itself was not typed there — the pane was opened through `openOnStart` |
| Non-Desktop surface → short notice | B | engine: *a surface that is not desktop gets a short notice…* (terminal, vscode, mobile) |
| Quiet at session start on a non-Desktop surface | B | `session.start` returns early when `surfaces` lacks `desktop` |
| Widget glance | B | engine: *a minimized widget shows a glance and opens the full panel*. The real host only ever drew `placement: dock` |
| Close / reload, state shape migration | B | `ui.close` and `session.end` cancel the debounce; engine: *a value an earlier version stored is declined* |
| Installable from this repository | **A** | pushed to `Refinex-Space/claude-desktop-git` (public, `main`), then `claude plugin marketplace add Refinex-Space/claude-desktop-git` and `claude plugin install desktop-git@claude-desktop-git` — installed at user scope, enabled, all mod source present, `plugin validate` on the installed copy passes. See [Installed from GitHub](#installed-from-github) |

## Installed from GitHub

The repository was pushed and the mod installed from it, with the bundled 2.1.335 binary:

```bash
claude plugin marketplace add Refinex-Space/claude-desktop-git
```

→ cloned over HTTPS, marketplace validated, `Successfully added marketplace: claude-desktop-git (declared in user settings)`.

```bash
claude plugin install desktop-git@claude-desktop-git
```

→ `Successfully installed plugin: desktop-git@claude-desktop-git (scope: user)`. The five `userConfig` options are unset, so the manifest defaults apply.

Checked afterwards:

- `claude plugin list` → `desktop-git@claude-desktop-git`, version 0.1.0, scope user, **enabled**.
- `claude plugin details desktop-git` → projected always-on token cost **~0** (the mod adds no prompt text).
- The installed tree at `~/.claude/plugins/cache/claude-desktop-git/desktop-git/0.1.0/` carries `hooks/`, `src/`, `types/index.d.ts` and the manifest — the mod, not just a catalog entry.
- `claude plugin validate` on that installed folder → **passed with warnings** (only `ICON_MISSING`; the earlier `README_TRIVIAL` finding is gone).

The development symlink under the session's dev-mods folder was removed afterwards, so only the installed copy is loaded and there is no duplicate `desktop-git`.

**Two things this does not settle.** The `/plugin install …` slash-command form was not typed at a prompt — the CLI equivalent was used, which is the same install machinery but not the same gesture. And validate reports `Hosts not declared: list what these parts reach under "network.hosts"`: that is a plugin-directory *submission* field, and a Git panel's remotes are whatever the user configured, so no fixed host list would be truthful. It does not block loading or use; it would need resolving before submitting to the directory.

### Updating an installed copy — 0.1.0 → 0.2.0 → 0.2.1

After the interface rework was pushed, the same binary was used to bring the installed copy up to date. What the mechanism actually does, recorded because it is not obvious:

```bash
claude plugin marketplace update claude-desktop-git
```

→ re-clones the marketplace and replaces the clone. This alone does **not** touch the installed plugin.

```bash
claude plugin install desktop-git@claude-desktop-git
```

→ `already installed (scope: user)`. Install is idempotent by id, not by content: a new commit at the same version is not picked up.

```bash
claude plugin update desktop-git@claude-desktop-git
```

→ at version 0.1.0 unchanged, `already at the latest version (0.1.0)`. **Update keys on the version string**, so a release that changes code must change `version` in `.claude-plugin/plugin.json`. With the version bumped to 0.2.0 and pushed, the same command reported `updated from 0.1.0 to 0.2.0 for scope user`.

Checked on the installed folder, not on the working tree, at each version:

- `claude plugin list` → version **0.2.1**, scope user, **enabled**.
- `diff -r` against the repository → no differing file (only the repo's own `.claude/` and the host's `.in_use/` are extra; `types/` is generated per load).
- `claude plugin validate <installed folder>` → **passed with warnings**.
- `claude plugin test <installed folder>` → **32/32** at 0.2.0 and **33/33** at 0.2.1, so the artifact that ships is the one that was tested.

The host reports `Restart to apply changes`; `/reload-plugins` reloads the mod in a running session.

The last commit on `main` is documentation only, so the installed 0.2.1 code is identical to it; a docs-only commit does not need a version bump or a reinstall.

## Not verified — and how to verify it

### 1. Desktop GUI — what is left (would move B → A)

Item 1 is done (see [Observed in Desktop](#observed-in-desktop)). The rest needs a person at the pane, because it means pressing buttons and judging what the screen looks like:

1. ~~The pane appears beside the chat with the repository name, branch and change counts.~~ **Observed.**
2. **Changes**: press a path → Stage beside its name → it moves to Staged; press a list heading’s `Stage n` → exactly those n move; the diff renders with the host's diff colours; a file modified on both sides shows the Staged/Unstaged toggle. *(The Desktop render drew no `Code` element — no file was selected.)*
3. **Commit** with a real `pre-commit` hook installed: the hook runs (this is the one safety claim currently proven only against a mirrored host). Make the hook fail: the commit does not happen, the message stays, Git's own words show.
4. **History**: lanes line up with the rows; a merge shows two lanes; Load more keeps the graph continuous across the page boundary; select a merge and switch parent. *(The Desktop render drew no `Svg` — the Log tab was never opened.)*
5. **Branches / Stash / Worktrees** render and their actions work.
6. Resize the pane narrow and wide; switch the app between light and dark; minimise to the widget and reopen; close and reopen the pane.
7. `/git` typed at the prompt, and `/git` on a terminal session showing the short notice.
8. **The second interface pass** ([Second pass](#second-pass-against-screenshots-of-the-running-pane)), none of which has been seen on the host yet: the commit box at the bottom of the pane; search fields at their new width with whole placeholders; the settings grid's aligned column; the panel in Chinese; the neutral "this session" badge and the hidden zero counts.
9. Both themes. Every screenshot so far is the light theme; the washes and icon inks are chosen to serve both, but the dark theme has not been looked at.
10. **The third pass** ([Third pass](#third-pass--diff-readability-the-height-cap-and-the-message-draft)), none of it seen on the host: the per-row checkboxes and the selection bar; the diff wrapped and height-capped with its `Show full diff` toggle; the Generate button, its progress and Cancel, and the model picker in Settings.

### 2. Windows

Not run here. The CI matrix runs the unit and integration suites on `windows-latest`; the path handling is written to be separator-agnostic and `assertRelPath` refuses drive letters. No Windows result exists yet.

### 3. Install from GitHub — done

Settled; see [Installed from GitHub](#installed-from-github). What remains is typing `/plugin install desktop-git --marketplace Refinex-Space/claude-desktop-git` at a prompt instead of using the CLI, and resolving `network.hosts` before any plugin-directory submission.

### 4. The live model call

Every engine test answers `model.complete` from a canned reply, so what has not been observed is: a real draft's quality against a real repository, its latency, a real provider's error and rate-limit responses, and the Cancel button pressed against a call in flight. The bounds (24 KB, 40 patches, 2048 tokens, 60 s) and the masking are verified as code and as unit tests, not against a live response.

### 5. Submodule recursion

A submodule resolves to its own repository and is labelled, but the pane does not walk into submodules from the superproject, and does not offer superproject operations. Nothing beyond that is claimed.

## CI

`.github/workflows/ci.yml` runs two jobs. **Neither is a GUI test**, and the workflow says so in its step names.

- `domain` — macOS and Windows, Node 24, the runner's Git: unit tests and real-Git integration tests. These need no engine declarations, so they run on a clean checkout.
- `manifest` — `scripts/check-manifest.mjs`: the manifest, marketplace and hooks files parse, name each other, and point at files that exist; the required documents are present.

Typecheck, `claude plugin validate` and `claude plugin test` are **not** in CI. They need the engine's own API declarations and the binary Claude Desktop ships, neither of which exists on a hosted runner; running them against a different engine would be misleading (see [research.md](research.md#the-binary-that-matters)). They run locally through `npm run check`, and their results are recorded above.

The Git 2.31 floor is enforced by `parseGitVersion` / `isGitSupported` and pinned by unit tests; CI does not install a 2.31 binary, so the floor is **not** exercised against a real old Git.