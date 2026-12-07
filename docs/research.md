# Research

What was read, what was run, and what each decision rests on. Everything here was checked on this machine; anything not checked is marked **unverified**.

## 1. The host and its API

### Sources actually read

| Source | Where | What it gave |
|---|---|---|
| Claude Code Mods API declarations, build 2.1.335 | `/private/tmp/claude-502/bundled-skills/2.1.335/a272263e37a6bd84750ec1adcee05262/plugin-authoring/types/claude-code.d.ts` (~14,000 lines, written when the `plugin-authoring` skill loaded) | Every event's input and result, every `$` noun and method, every element's props per surface. This is the authority used throughout, not memory of an older API. |
| `plugin-authoring` skill body and `reference.md` | same folder | Mod layout, state contracts, `userConfig`, hot reload, `claude plugin validate` / `claude plugin test`, the marketplace road. |
| Example mods | `plugin-authoring/examples/` (`pane.tsx`, `pane-state.d.ts`, `menu.test.tsx`, …) | The shape of a pane, its contract, and a test that mounts a component on a named surface. |

### The binary that matters

The `claude` on `PATH` here is **2.1.332**; the desktop app ships **2.1.335** at

```
~/Library/Application Support/Claude-3p/claude-code/2.1.335/<build>/claude.app/Contents/MacOS/claude
```

They are not interchangeable. `claude plugin validate` on 2.1.332 **refused `session.state`** as an unknown event; 2.1.335 accepted it. Every validate/test run in this project therefore goes through the bundled binary — `scripts/mod-cli.mjs` resolves it by platform, and `CLAUDE_BIN` overrides it. This is the single most important environment fact in the project: checking a mod against a different engine than the one that loads it produces both false failures and false confidence.

A headless run of the bundled binary (`--plugin-dir … -p …`) exits with `Not logged in · Please run /login` **before plugins load**, so it yields no evidence about this mod. `claude plugin test` is the engine-level check that does work without a login.

### API facts that shaped the design

Each of these was read in the declarations or produced by a real validate/test run:

1. **Desktop-only elements.** `Svg`, `Code` (with `format: 'diff'`), `Client` and `Shader` exist in the desktop element table. A pane that must draw a commit graph and a diff should use them rather than approximate with text.
2. **`$.process.run` is argv-only and disables repo hooks.** Its doc says: *"Runs a command on the host by its argument vector (no shell) … Git runs with repo hooks off."* Output is capped at 4,194,304 bytes per stream with `isStdoutTruncated` / `isStderrTruncated` flags; default timeout 30 s, ten minutes maximum.
3. **`UiPressArgument` carries no modifier keys.** Its fields are `plugin`, `element`, `component`, `requestId`, `surface`, and `link` for Markdown. There is no shift/cmd state. Multi-select therefore cannot be shift-click; it needs an explicit affordance.
4. **`SessionState.status` is `'busy' | 'waiting' | 'idle'`.** A background shell alone leaves the session `idle`. Idle gating keys off this, not off a guess.
5. **A state contract must be self-contained.** `claude plugin validate` refused a `types/index.d.ts` that imported its shapes from `src/`. All plain data shapes now live in the contract; the domain re-exports them type-only, which erases at runtime.
6. **`$` is followed only into function declarations across an import.** Arrow-const accessors in another module were refused; `export function` accessors were accepted. All `$.state` reads and writes live in `hooks/state.ts` as function declarations.
7. **A drawing subscribes by reading an atom declared in its own module.** `hooks/register.tsx` declares its own `view*` atoms for the render hook; the handler side uses the accessors.
8. **No dynamic `import()`.** A module holding one does not load. Everything is a static import.
9. **`session.state`'s `e` *is* the `SessionState`.** `e.state.status` threw at runtime; `e.status` is correct.
10. **The test kit mounts on a named surface.** `$.ui.mount({ plugin, component, requestId, props, surface })`, then `press` / `input` / `find` by key. `mock.clock(on)` holds `$.clock` waits so a test can `settle()` fire-and-forget work.

## 2. Git behaviour, checked against real Git

Not from memory — each of these was run:

| Question | How it was settled | Answer |
|---|---|---|
| Field order of a rename in `diff --numstat -z` | a real repo, `git mv` + edit, `od -c` on the output | `adds \t dels \t NUL oldpath NUL newpath NUL` — **old first** |
| Does `config --list --show-scope -z` include the host's own override? | integration fixture with `core.hooksPath` set | Yes, at scope `command`. The resolver must filter `scope !== 'command'` or it resolves the host's `/dev/null` as the repository's hooks path. |
| Record separators in `for-each-ref` / `log` with `%00` formats | integration fixtures | Git puts a newline **between** records; it lands on the front of the next record's first field. `splitRecords` strips leading `[\r\n]+` from field 0 only, so a subject's own newlines survive. |
| Separator shape of `config --list -z` | integration fixture | NUL-separated pairs `<scope> NUL <key> \n <value> NUL`, not tabs. |
| Path canonicalisation for worktree self-removal | macOS temp dirs | `/var/...` vs `/private/var/...`. Comparing the spelled path lets a worktree remove itself; the guard resolves through `$.fs.stat(path, { resolve: true }).realPath` (Node tests use `realpathSync`). |
| Does an explicit `-c core.hooksPath=<repo>` override the host's injection? | integration harness that mirrors the host by splicing `-c core.hooksPath=/dev/null` in at argv index 1, then a real `pre-commit` hook | Yes — the later `-c` wins, and the hook runs. **The mirror is a mirror**: the same check on the real host is part of the pending Desktop verification. |

Git floor: **2.31**, for `--path-format=absolute` on `rev-parse` and `--diff-merges=first-parent` on `show`. `parseGitVersion` refuses anything older with a clear message rather than failing later in a confusing way.

## 3. Open-source comparison

Four projects were cloned and read. They live **outside** this repository (`../.claude-desktop-git-reference/`) so nothing third-party ships inside the mod and `claude plugin test` does not walk their test files.

| Project | Commit read | Licence | What was taken | What was not |
|---|---|---|---|---|
| [`bpor92/claude-git-tree`](https://github.com/bpor92/claude-git-tree) | `7fb0a65ed78ea4acfd428df6fa3dc91aa5ebf017` | MIT | **The per-row SVG technique.** Its own test comments it as "one lanes slice per row": each commit row gets its own `<Svg>` beside that row's `Button`, so the image's pixel height sets the row height and no cell→pixel assumption is needed. Also the observation that an `Svg` passes no click through, so it must sit beside the button, not inside it. | Its GitHub/PR integration (out of scope: no GitHub API here), its band-first presentation, its data model. |
| [`data-goblin/claude-code-filetree`](https://github.com/data-goblin/claude-code-filetree) | `ed9ef590ccbeda26515eafa2309ab036dc971a7b` | MIT | Surface gating, cross-platform opener handling, and the discipline of testing the same body on several surfaces. | The file tree itself — Claude Desktop already has Files, and the brief forbids rebuilding it. |
| [`anthropics/claude-code-playground`](https://github.com/anthropics/claude-code-playground) | `569c5283d9a0a7ee7938df85bb32e4f48cbb8c86` | Apache-2.0 | Official examples of element usage and pane composition. | No code copied. |
| [`davila7/claude-code-templates`](https://github.com/davila7/claude-code-templates) | `c4901015d985919a0403cd4c2c3ad122535f05c5` | MIT | Marketplace and packaging conventions. | Templates, agents and commands unrelated to a Git pane. |

No source file was copied into this repository. What carried over is technique and convention, attributed in [THIRD_PARTY.md](../THIRD_PARTY.md). The lane allocator, the parsers, the guard model and the operation set were written here against the Git documentation and real Git output.

## 4. Decisions that came out of the research

**Per-row SVG instead of one tall graph image.** A single image would need the pane's row height in pixels to line up with the rows beside it, and the Mod API gives columns and rows, not pixels. One image per row makes alignment structural. Edges are stored as vertical spans so a windowed page draws only the shapes crossing the rows it shows, and adjacent pages meet.

**A pure domain under `src/`, host adapters under `hooks/`.** `src/git/*` imports nothing from `claude-code`; it takes an `ExecFn` and an `FsAdapter`. That is what lets 56 tests run against real repositories under plain Node, with no engine and no model, and it is why the same code paths are exercised by both suites.

**Restore repository hooks by default.** The host turns them off for every child process. A source-control panel that silently skipped `pre-commit` would misrepresent what a commit did. The mod passes the repository's own resolved hooks path explicitly on user-initiated writes, and says so in the commit box. Reasoning and the alternative in [architecture.md](architecture.md).

**Explicit checkboxes instead of shift-click.** `UiPressArgument` has no modifiers, so multi-select is a `☐`/`☑` button per row plus a selection bar. This is a UI consequence of an API fact, not a preference.

**Whole-file staging, not hunk staging.** The desktop element table has no per-line selection or range primitive, and `Code` is a renderer, not an editor. Hunk-level staging would need a custom `Client` surface with its own hit-testing and a patch synthesiser. It is left out of this version and labelled as such rather than faked.

## 5. Open questions

- **Desktop GUI behaviour.** Partly settled: the mod loaded and drew in a live Desktop session, and its change counts matched `git status` exactly. The graph, the diff renderer, the other tabs, theme/width and a real-hook commit were not exercised there. The remaining checks are listed in [verification.md](verification.md).
- **Windows.** The domain is written to be path-separator agnostic and the CI matrix covers Windows, but no Windows machine was available here; every result in this document is macOS Apple Silicon.
- **The host's exact hooks argv.** The override is proven against a faithful mirror of the host's injection, not against the host itself. The Desktop check includes committing with a real `pre-commit` hook.