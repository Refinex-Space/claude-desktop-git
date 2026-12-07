# Claude Desktop Git

An IDE-grade Git source control panel for Claude Desktop, powered by the Claude Code Mods API.

`desktop-git` adds a **Git** pane beside the chat in Claude Desktop's Code tab: changes and diffs, branches and tags, a real commit graph, stash, worktrees and sync — all driven by local `git` through the official Mods API. No model calls, no quota, no external service, and no GitHub API: browsing and operating a repository are deterministic local programs.

```
/plugin install desktop-git --marketplace Refinex-Space/claude-desktop-git
```

Answer `y` to add the marketplace, then pick a scope. Open the pane with `/git` (or `/git branches`, `/git log`, `/git stash`, `/git worktrees`).

To pick up a later release, refresh the marketplace and update — `install` is idempotent by id and will not pull new code at the same version:

```bash
claude plugin marketplace update claude-desktop-git && claude plugin update desktop-git@claude-desktop-git
```

Then `/reload-plugins` in a running session, or restart the app.

## What it is, and what it is not

- **A Claude Desktop mod.** It uses Function Hooks and the Mod UI API only. It does not patch the Desktop installer, inject into Electron, use private IPC, run a separate app, or open an external web page.
- **Desktop-only.** On a surface that is not Claude Desktop it stays quiet at session start and shows one short notice if the pane is opened. There is no terminal TUI version.
- **Local sessions only.** WSL, SSH, remote and cloud sessions are out of scope for this version.
- **Not a file explorer.** Claude Desktop already has Files. This pane covers what Files does not: change lists, commit file lists, diffs and conflicts.

## Requirements

| | |
|---|---|
| Host | Claude Desktop, local Code session (macOS Apple Silicon or Windows) |
| Engine | Claude Code 2.1.335 or newer (the build this was verified against) |
| Git | 2.31 or newer on `PATH` |
| Node | 24 or newer — **development only**, for the test suites; the mod itself needs no Node |

## The pane

**Changes** — staged and unstaged lists kept apart, so one file can appear on both sides. Press a path to select it and read its diff; Stage, Unstage and Discard sit beside that file’s name. Each list heading carries one bulk action scoped to the paths it currently shows, with the count in its label. The diff renders through the host's own code element with `format="diff"`. Untracked files show their full text as an addition; conflicted files offer Working / Base / Ours / Theirs. The commit box takes a message you write, shows whether repository hooks will run, and keeps your message when a commit fails.

**Branches** — local, remote and tag groups with search and collapse, ahead/behind, upstream and gone-upstream markers, and which worktree holds a branch. Create, switch, track, rename, delete, set upstream, compare, merge, rebase.

**History** — a real parent-child DAG drawn as vector lanes, one SVG per row so the graph lines up at any row height. Pagination, current-branch/all-refs scope, message and hash search, commit detail with per-parent diff selection for merges, cherry-pick, revert, branch and tag from any commit.

**Stash** — list with selector and message, per-stash file list and diff, apply, pop and drop.

**Worktrees** — every linked worktree with its branch and HEAD, add and remove. The session's own working tree can never be removed.

**Sync** — fetch, pull and push from the toolbar. Pull is fast-forward-only by default; merge and rebase are explicit choices when the branch has diverged. Push always asks first and never forces.

An in-progress merge, rebase, cherry-pick or revert raises a bar with Continue / Skip / Abort.

## Safety

The panel is built so that a click can only do what you saw.

- Every write re-reads Git immediately before it runs and refuses if HEAD, the working tree or the selected paths have moved.
- Writes are serialised inside the session; a second press while one runs is refused, not queued. Git's own locks are respected and never deleted.
- Operations that change the working tree or the index baseline wait until Claude is idle. Index-only and ref/network operations do not.
- Every Git call is an argument vector — never a shell string. Revisions, refs, remotes and pathspecs are validated before they become arguments.
- Reads run with `GIT_OPTIONAL_LOCKS=0`; diffs run with `--no-ext-diff --no-textconv`, so a repository's own diff drivers and filters are not executed.
- Credentials in remote URLs are masked before anything is drawn, including a token used as the username.
- Nothing runs `add -A`, `reset --hard`, `clean`, `push --force`, `branch -D`, or an automatic stash, pop or conflict resolution. Discard, delete and push ask first and say what will be lost.
- Automatic fetch is **off** by default. Nothing prunes, and nothing pushes on its own.

### Repository hooks

The host's process API disables repository hooks for every child process (`-c core.hooksPath=/dev/null`). A Git panel that silently skipped your `pre-commit` hook would be wrong, so this mod restores the repository's own resolved hooks path for **user-initiated writes** by default (`repoHooks: "repo"`). Set it to `"host"` to keep the host's policy. The commit box always shows which is in effect. Signing is never disabled. See [docs/architecture.md](docs/architecture.md) for the full reasoning.

## Configuration

Set in the mod's settings, or in the pane's Settings dialog:

| Key | Default | Meaning |
|---|---|---|
| `repoHooks` | `repo` | `repo` runs the repository's own hooks on user-initiated writes; `host` keeps the host's hooks-off policy |
| `autoRefresh` | `turn` | Refresh when a turn ends (`turn`), also on file tools (`tool`), or only on demand (`off`) |
| `autoFetch` | `false` | Background fetch of the current remote, rate-limited to once per 5 minutes, never pruning |
| `pageSize` | `120` | Commits per page in the History view |
| `openOnStart` | `false` | Open the pane when a Desktop session starts |

## Verification status

Every feature is labelled with how it was verified in [docs/verification.md](docs/verification.md). In short: the Git domain is tested against **real repositories** (58 integration tests), the pure logic against fixed inputs (59 unit tests), and the mod's hooks and drawing under the **real engine** (32 tests via `claude plugin test`). The mod has been **loaded and drawn in a live Claude Desktop session**, with its change counts cross-checked against `git status`, and **installed from this repository** through the marketplace. What still needs a person at the pane: the graph and diff rendering, the other tabs, theme and width, and a commit with a real `pre-commit` hook.

## Development

```bash
node scripts/setup-types.mjs
```

```bash
npm run check
```

`npm run check` runs, in order: typecheck, `claude plugin validate`, unit tests, real-Git integration tests, and `claude plugin test`. Individual steps:

```bash
npm run typecheck
```

```bash
npm run test:node
```

```bash
npm run test:mod
```

`scripts/mod-cli.mjs` runs the `claude` binary the desktop app actually ships, not whatever is on `PATH`; override with `CLAUDE_BIN`.

To load the working copy in a Desktop session, symlink this folder into the session's dev-mods folder, or start a session with `--plugin-dir <this folder>`.

Performance baseline on a synthetic 100k-commit repository:

```bash
node scripts/bench.mjs --commits 100000 --dirty 1000
```

## Upgrade and uninstall

Upgrade with `/plugin` → update the marketplace, or reinstall with the install line above. Uninstall with `/plugin uninstall desktop-git`. The mod writes only its own preferences under `desktop-git.prefs.v1` in the host's plugin store; it never writes into your repository, your Git config, or another mod's state.

## Documents

- [docs/research.md](docs/research.md) — API sources, versions, probes and open-source comparison
- [docs/architecture.md](docs/architecture.md) — components, hooks policy, concurrency, limits
- [docs/verification.md](docs/verification.md) — acceptance matrix, commands, results, gaps
- [THIRD_PARTY.md](THIRD_PARTY.md) — researched projects, their licences and what was taken

## Licence

MIT. See [LICENSE](LICENSE).