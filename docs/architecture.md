# Architecture

## Layers

```
hooks/                      the mod: everything that touches the host
  register.tsx              hook registration, the render hook, the widget
  state.ts                  atoms + every $.state read/write (function declarations)
  host.ts                   $.process.run → ExecFn, $.fs → FsAdapter, surface test
  controller.ts             refresh, debounce, log paging, runOperation (the write gate)
  actions.ts                one function per user intent; builds guards, calls the domain
  ui/                       pane, changes, branches, log, misc, dialogs — pure drawing
  ui/icons.ts               the icon set, its inks and the hairline
  ui/kit.tsx                shared surfaces: row, heading, inset, empty state, figure, checkbox, glyph, menu
  ui/strings.ts             every interface message, en + zh; Git output is never translated

src/                        the Git domain: no host imports at all
  git/exec.ts               argv construction, validation, credential masking, error kinds
  git/parse.ts              every machine-readable Git format → plain data
  git/repo.ts               repository/worktree resolution, hooks path, operation detection
  git/read.ts               status, refs, log, diffs, stash, conflicts, compare
  git/write.ts              guarded write operations
  git/message.ts            the commit-draft request: budgets, masking, reply cleaning
  graph/lanes.ts            DAG lane allocation and per-row SVG

types/index.d.ts            the state contract: every plain shape, self-contained
```

The boundary is enforced by imports, not by convention: nothing under `src/` imports `claude-code`. `src/git/exec.ts` takes an `ExecFn`; `src/git/repo.ts` takes an `FsAdapter`. The host adapters in `hooks/host.ts` and the Node adapters in `tests/integration/harness.mjs` are the only two implementations, and the harness mirrors the host's process policy so both exercise the same Git semantics.

Because the domain is plain TypeScript with no build step, Node 24's type stripping runs it directly. That is what makes real-repository tests cheap enough to be the main safety net.

## State

Six atoms, all under the `desktop-git` plugin, all carrying the same shape tag:

Every atom's tag is exported from `hooks/state.ts` and used by both the writing atoms there and the pane's own view atoms in `register.tsx`. One definition matters: the tag is how new code declines a value an older build stored, and two copies of it let the reading and writing sides accept different things — which is exactly what happened when the tag was first bumped. It is bumped when the *meaning* of a value changes, not only its fields: `dg-2` marked the move from a set of ticked paths to one selected path, and `dg-5` the move from a height-capped diff (`diffExpanded`) to a file view of its own. Settings survive a bump because `session.start` reads them from `$.store`.

| Atom | Holds | Written by |
|---|---|---|
| `snapshot` | repository, status, refs, log page, worktrees, stash, conflicts, in-progress operation | `refresh` |
| `ui` | tab, selection, filters, collapsed groups, log scope and limit, dialog | press handlers |
| `detail` | the diff / commit / compare / conflict-stage panel | `openDiff`, `openCommit`, `runCompare` |
| `activity` | running label, last result, session-busy flag | `runOperation` |
| `prefs` | the five settings | `session.start`, `setPref` |
| `draft` | commit message and dialog field values | input handlers |

A shape tag means a value stored by an older version is declined rather than half-read. Preferences also persist across sessions in `$.store` under `desktop-git.prefs.v1`, coerced field by field on load, so a bad stored value falls back to the manifest default instead of breaking the pane.

The render hook declares its own atoms and reads them; that read is what subscribes the drawing instance. Render hooks never write.

## Refresh

`refresh($, opts)` reads Git and replaces `snapshot` in one write. It carries a generation counter and a repository key: a result that arrives after a newer refresh started, or after the session moved to another repository, is dropped instead of overwriting newer state.

Triggers: session start (full), `/git`, the Refresh button, after every write, and — depending on `autoRefresh` — turn completion and file tools. Event-driven refreshes go through a 700 ms debounce (`$.clock.after`), cancelled on pane close and session end.

The opt-in background fetch (`autoFetch`, off by default) runs at session start and on turn completion, at most once every five minutes. It is skipped while another operation runs or Claude is not idle, never prunes, and fails quietly. Its rate limiter is a module variable, so a hot reload resets it — in development that means a fetch may follow each reload.

Reads run in parallel where they are independent. `loadRefs` alone fires five Git calls concurrently.

## The write path

Every user intent becomes: **build a guard from what is on screen → `runOperation` → `verify` → argv → re-read**.

`runOperation` is the gate:

1. If another operation is running, refuse with a message naming it. Writes are serialised inside the session; a second press is refused, not queued.
2. If the operation is marked `requiresIdle`, read `$.session.info().state.status`. Anything but `idle` refuses, with a message that says why.
3. Run the body, catch `GitError` into a typed result, store the outcome, refresh.

`verify(context, guard)` re-reads `status --porcelain=v2 --branch -z` immediately before the command and compares:

- `headOid` and `headBranch` — always;
- the whole-tree `fingerprint` — for operations that move the baseline;
- per-path expectations (staged code, unstaged code, untracked, conflict kind) — for index operations.

A mismatch throws `GitError('stale')` and nothing runs. This is what makes a stale selection or a double click harmless.

### Which operations wait for idle

| Waits for idle (`requiresIdle`) | Runs while Claude works |
|---|---|
| commit, amend, switch, detach, merge, rebase, cherry-pick, revert, stash push/apply/pop, discard, pull, worktree add/remove, delete branch | stage, unstage, fetch, push, branch create/rename, tag create/delete/push, set upstream |

The rule is: **anything that can change the working tree or move the index baseline waits**; anything confined to the index's staging area, to refs, or to the network does not. Staging a file Claude is about to edit is recoverable and does not change the file; checking out a branch under it is not. This is a deliberate reading of the brief's "reliable idle detection" requirement, and it is stated here rather than hidden.

### Locks

The mod never creates, inspects or deletes Git lock files. Git's own locking is the concurrency control against other clients; `runOperation` only stops the panel from racing itself. A `index.lock` failure surfaces as `GitError('lock')` with Git's own words.

## Process policy

Every call is `['git', '--no-pager', ...config, ...args]`.

| | Reads | Writes |
|---|---|---|
| config | `core.quotePath=false`, `color.ui=never`, `core.fsmonitor=false` | `core.quotePath=false`, `color.ui=never` |
| env | `GIT_OPTIONAL_LOCKS=0`, `GIT_PAGER=cat`, `GIT_TERMINAL_PROMPT=0` | `GIT_PAGER=cat`, `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=true` |
| timeout | 20 s | 60 s (120 s for network) |

`GIT_OPTIONAL_LOCKS=0` keeps browsing from taking the index lock — a panel must not block the user's own `git` commands, or Claude's.

Diffs add `--no-color --no-ext-diff --no-textconv --find-renames`. A repository's config can name external diff drivers and textconv filters that execute programs; a browsing panel must not run them. For the same reason the mod never sets `safe.directory=*`, never disables signing, and never passes `--no-verify`.

`GIT_EDITOR=true` prevents an operation from opening an editor and hanging; every message the mod commits is supplied by the user through `-F -` on stdin with `--cleanup=whitespace`, so nothing is silently rewritten.

Output truncation is checked (`isStdoutTruncated`) and becomes `GitError('truncated')` rather than a half-parsed snapshot. Patches over 120,000 characters are cut at a line boundary and the cut is shown in the panel.

### Repository hooks — the decision

**The conflict.** The host documents that `$.process.run` runs Git with repo hooks off. The brief requires that commits not skip hooks. Both cannot hold by default.

**What was chosen.** `repoHooks` defaults to `"repo"`. For user-initiated writes the mod resolves the repository's own hooks path — `core.hooksPath` from `config --list --show-scope -z`, ignoring the `command` scope the host itself injected, falling back to `<commonDir>/hooks` — and passes it as an explicit `-c core.hooksPath=<path>` in the argv. Git takes the last `-c`, so this restores normal Git behaviour. `"host"` keeps the host's policy for people who want it.

**Why this is the right default.** A commit that silently skipped a `pre-commit` lint or a `commit-msg` check would misrepresent what happened, and the user would find out from CI. The host's policy exists to keep *model-driven* tool calls from triggering arbitrary repository programs; a person pressing Commit in a Git panel is asking for exactly the Git behaviour they get in a terminal. The mod restores hooks only on that path, never on reads, and never for background work.

**The cost, stated plainly.** Repository hooks are programs the repository controls, and they run with the user's privileges. That is true of Git itself, and it is why the setting exists, why the commit box always shows `Repository hooks: on/off`, and why `"host"` is one click away. Signing is untouched in both modes.

**Evidence.** `tests/integration/operations.test.mjs` installs a real `pre-commit` hook that records its run and can refuse the commit, under a harness that mirrors the host's injection. Both the "hook ran" and "hook refused, commit did not happen, message kept" paths pass. The same check on the real Desktop host is listed as pending in [verification.md](verification.md).

## Argument safety

`src/git/exec.ts` validates before anything becomes an argument:

- `assertRevision` — no leading hyphen, no whitespace, no `: ? * [ \ @ { }` (after stripping `@{n}` for `stash@{0}`), no shell metacharacters or control bytes, no `....`. Revisions are also passed after `--end-of-options`.
- `assertBranchName` / `assertRefName` — Git's `check-ref-format` rules: no `..`, `@{`, trailing `.` or `.lock`, no empty components, no leading/trailing `/`, no `refs/` prefix on a branch name.
- `assertRelPath` — repo-relative only: no absolute path, no drive letter, no `..` component, no `:` pathspec magic, no `./`, `//` or trailing `/`, no control bytes.
- `assertRemoteName` — a name, not a URL or a flag.
- `maskUrl` — the whole userinfo is replaced with `***@` (a token is often the *username*), and any query string or fragment is cut, before a URL is stored or drawn.

Pathspecs are always passed after `--`. Commit messages go through stdin, never argv.

## The one model call

Everything else in this mod is a deterministic local Git program. Generate is the single exception, and it is bounded so that it cannot become a second write path:

- **Pressed, never automatic.** No hook, refresh or timer calls a model. `$.model.complete` appears once, in `generateCommitMessage`.
- **Text out, text in.** The reply is cleaned and written to `draft.commitMessage`. Nothing stages, commits or touches the working tree; committing the draft goes through the same guard as a message the person typed.
- **Scope is what was on screen.** The ticked paths, or every change when nothing is ticked. All patches are read *before* the call, so the draft describes one consistent moment of the repository.
- **Bounded.** 4 KB per file, 24 KB for the whole request, 40 patches read, 2048 output tokens, 60 s. Whatever did not fit is named without its patch and the panel says the context was cut, so a partial draft is never passed off as a complete one.
- **Masked.** `redactSecrets` runs over every patch on its way out: private-key blocks, the common token formats, URL userinfo and assignments to names that mean a secret. Best effort and deliberately narrow — it can miss an unusual shape, and it may mask an ordinary value named `token`, which costs a word of context rather than correctness. The diff on screen is never altered. The count is reported.
- **Cancellable.** An `AbortController` in the module, as the API's own documentation shows; a second press cuts the call and no draft arrives.
- **Yours to choose.** `commitModel` is `session` (this session's own model), an alias, or `custom` with a full id — so a model newer than the panel's list is still reachable.

The request carries the branch, the scoped paths with their Git status letters, the recent commit subjects and the patches. The subjects come first in the instructions: follow the repository's own convention, and only fall back to Conventional Commits when there is no history to follow. That is the same context the official `commit-commands` plugin gathers (`git status`, the combined diff, the branch, a short log), narrowed to the scope the person chose.

`src/git/message.ts` holds the budgets, the masking and the reply cleaning as pure functions, so all of it is tested without a repository or an API.

## Drawing

`paneView` composes header → tabs → operation bar → dialog → body → result bar. From `isWide(ctx)` (84 columns) Changes puts the list and an open file side by side; below it the file is a view of its own. History does the same with a commit's detail at 110 columns, since a commit row needs more room than a change row. Settings hide the tab strip, so they never read as part of whichever tab was in front.

Every view composes `ui/kit.tsx` rather than hand-rolling a row, a heading or an empty state, so spacing, alignment and state treatment are decided once. Two facts about the element table shape all of it:

- **`Space` steps, not numbers.** A number is a character cell on every surface; `xs`…`xl` take each surface’s own scale. The kit uses steps throughout, which is what makes the pane follow the desktop’s rhythm instead of the terminal’s.
- **`Box` sizes are cells; `Svg` sizes are pixels.** A row’s height comes from its content, never from a number that would be read as lines. A hairline is therefore a 1 px `Svg` wider than any pane, cut by an `overflow="hidden"` Box — the same technique the reference filetree mod uses.

Selection and hover live on the row’s `Box` (`backgroundColor` plus `hover`), with the pressable `Button` inside it, because `Svg` passes no press through. Washes are translucent neutrals and icon inks are mid-tones, so one value serves the light and the dark theme: an `Svg` cannot read theme tokens and `$.theme` only sets them.

**A `Button` takes only strings and `Text`.** The engine refuses any other child outright — `Button … holds strings and Text, not <Box>` — and skips the whole render hook when it sees one. That decides two things: an icon sits *beside* its Button inside a keyed Box (`Action`), never inside it; and a checkbox is a `Text` glyph (`☐` / `☑`), not a drawn box, so it can be a Button's own child and take the press. A bordered Box would fail twice over, since a border spends a cell on each side of a one-cell box.

### Three targets on one row

A change row carries three independent presses: `pick:<side>:<path>` ticks the path into `selection.paths`, `<side>:<path>` opens the file, and `quick:<side>:<path>` (`+` / `−`) stages or unstages that one file. None disturbs the others, so ticking a few files while reading a fourth is one gesture each — the IDE arrangement, without modifier keys the press event does not carry. The ticked set spans sections; a group heading's checkbox ticks the group, the toolbar's ticks everything shown, and `Stage N` / `Unstage N` act on exactly the set. The toolbar is always drawn, so the first tick never pushes the list down a row.

### The file view

Opening a file makes it a view of its own. In a narrow pane it replaces the list and the commit box, with Back, its place in the list (`2 / 7`) and previous / next (`file-prev` / `file-next`, wrapping, in the order the list draws). In a wide pane it sits beside the list, and the commit box follows the list in the left column instead of the window's bottom.

This replaces the earlier height cap. A desktop pane scrolls its whole tree — `overflowY="scroll"` is terminal-only — so there is no inner scroller to give the diff, and a cap computed from `scroll.bodyRows` had to guess how tall the chrome above it draws; on a real window it guessed short and the commit box still slid off. With the file view nothing competes with the patch: it is drawn whole and the pane scrolls it. After a stage, unstage, discard or commit that touched the open file, the view follows it to the side it still has, or closes when the change is gone.

### Ref menus

A ref row opens a menu under itself — from the name or the `⋯` at the end of the row. Entries name the refs they act on (`Merge into main…`), run in the order an IDE's branch popup uses (move there, make from it, relate it to the current branch, manage it), and put the destructive ones last in the danger ink. The menu draws in place rather than floating because neither primitive a popover needs exists for a pane: see *Known limits*.

The graph is one `<Svg>` per commit row, beside that row's `Button`. `drawGraph` produces shapes with `top`/`bottom` pixel spans; `graphRowSvg(drawing, i)` filters the shapes crossing row *i* and emits a standalone SVG with `viewBox="0 i*26 width 26"`. The image's height sets the row height, so no cell→pixel assumption exists, and a long edge appears in every row it crosses — adjacent pages line up.

Diffs use the host's `Code` element with `format="diff"`, so highlighting, wrapping and theme come from the host rather than from a reimplementation. `wrap="wrap"` keeps a long line readable instead of cutting its end, and the patch is cut *between* hunks when it is cut at all: a hunk cut in half parses as no hunks, which drops the whole drawing back to plain uncoloured text.

### Language

Every interface string goes through `ui/strings.ts`, a `[en, zh]` table keyed by message id, selected by the `language` pref. Three rules keep it honest: Git's own output is never translated; element keys never depend on the language, so a control's address is stable; and the domain under `src/` stays language-free — an in-progress operation's label is mapped to a message id in the drawing layer, not rewritten in the domain.

### Sizing a field, and pinning a footer

`Input` and `Select` have no width prop: each takes the width of the Box it sits in. `flexGrow` sizes the box but not the field, so a field that should fill its row needs an explicit cell width on that Box (`fieldWidth`).

The pane root claims the body's window with `minHeight={scroll.bodyRows}` and the view grows into it, which puts the commit box at the bottom of the pane rather than under a short list. Transient notices are drawn above the view so they never move the footer.

## Known limits

| Limit | Cause | Consequence |
|---|---|---|
| No hunk-level staging | The desktop table has no per-line selection or range primitive; `Code` renders, it does not edit | Whole-file staging: the ticked set, or one list’s visible paths |
| No shift/cmd-click | `UiPressArgument` carries no modifier state | A per-row checkbox is the multi-select; ticks span sections |
| No right-click menu on a pane row | `ContextMenu` props name transcript content (`row`, `link`, `selection`, `code`), never an element inside a plugin pane (checked against the 2.1.339 API) | A ref row's name or `⋯` opens its menu in place |
| No floating popover | `ThemeKey` has no surface token and nothing reads the theme, so an opaque menu would be one colour in both looks | Menus draw in place, on the same translucent inset as every other panel |
| A long change list still pushes the commit box down | A desktop pane scrolls its whole tree; `overflowY="scroll"` is terminal-only | Groups fold (`fold:<group>`); the filter appears from nine changes |
| No inline conflict editor | Same: no editable text surface with per-line control | Base/Ours/Theirs/Working views; the user edits in their editor, then stages |
| Change lists cap at 200 rows per section | Keeps the tree small enough to redraw quickly | A "+N more — narrow the filter" line, never a silent cut |
| Commit detail caps at 2000 files | Same | `isTruncated` shown |
| Patches cap at 90,000 characters | One `Code` drawing takes 100,000 in all, so the cut stays under the host's ceiling | Cut between hunks, cut shown |
| A draft reads 40 patches, 24 KB | One request has to stay bounded | The rest named without a patch; "context cut to fit" shown |
| Local sessions only | Brief scope | No WSL/SSH/remote/cloud handling |

## Performance

Measured on this machine (macOS Apple Silicon, Git 2.50.1), synthetic repositories built with `fast-import`, `node scripts/bench.mjs`:

| Call | 20,300 commits / 101 branches / 300 dirty | 101,500 commits / 501 branches / 1000 dirty |
|---|---|---|
| `resolveRepo` | 49.7 ms | 45.8 ms |
| `loadStatus` | 29.8 ms | 52.8 ms |
| `loadRefs` | 101.2 ms | 496.2 ms |
| `loadWorktrees` | 17.3 ms | 16.0 ms |
| `loadLog` (first 120) | 88.2 ms | 388.8 ms |
| `loadLog` (skip ≈ end) | 87.6 ms | 383.2 ms |
| `layoutGraph` + `drawGraph` + 120 row SVGs | 1.2 ms | 1.2 ms |
| `loadFileDiff` (one file) | 18.1 ms | 17.2 ms |

Two things follow. Graph rendering is free — the cost is entirely Git's, so pagination size is a network-of-processes question, not a drawing one. And `loadRefs` grows with branch count (the `--merged=HEAD` walk dominates), which is why refresh is debounced and why the reads run in parallel rather than in sequence. Deep pagination costs the same as the first page: `--skip` does not degrade into a full walk here.