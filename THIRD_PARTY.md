# Third-party material

No third-party source file is included in this repository. The projects below were cloned **outside** the working tree and read during research; what carried over is technique and convention, not code. They are listed here so the provenance of those ideas is on the record, and so anyone re-running the research reads the same revisions.

Research checkout location used during development: `../.claude-desktop-git-reference/` (not part of this repository, not shipped with the mod).

## Projects read

### bpor92/claude-git-tree

- Repository: https://github.com/bpor92/claude-git-tree
- Revision read: `7fb0a65ed78ea4acfd428df6fa3dc91aa5ebf017`
- Licence: MIT — Copyright (c) 2026 Bartek
- What was taken: the **per-row SVG technique** for drawing a commit graph in a Mod pane. Each commit row gets its own `<Svg>` beside that row's `Button`, so the image's pixel height sets the row height and no cell-to-pixel assumption is needed; and the related observation that an `Svg` passes no click through, so it must sit beside the button rather than inside it. Both are visible in that project's `hooks/register.tsx` and its test's "one lanes slice per row" comment.
- What was not taken: its GitHub/PR integration, its band-first presentation, its data model, and any source file.

### data-goblin/claude-code-filetree

- Repository: https://github.com/data-goblin/claude-code-filetree
- Revision read: `ed9ef590ccbeda26515eafa2309ab036dc971a7b`
- Licence: MIT — Copyright (c) 2026 Kurt Buhler
- What was taken: the discipline of gating on the render surface, of keeping platform-specific process handling in one place, and of running one test body across several surfaces. From the interface pass, three more techniques, all visible in its `hooks/` folder: **a hairline drawn as a 1 px `Svg` far wider than the pane inside an `overflow="hidden"` Box** (`columns.tsx`, `lineSvg`), since a `Box` height counts in character cells and cannot ask for one pixel; **translucent-neutral washes and explicitly-inked mid-tone icons** so one colour value serves the light and the dark theme, an `Svg` being unable to read theme tokens; and **row height driven by the icon's pixel height** rather than by a number on the Box.
- What was not taken: the file tree itself, its palette values, its icon paths, or any source file. Claude Desktop already has Files, and rebuilding a generic explorer is explicitly out of scope.

### anthropics/claude-code-playground

- Repository: https://github.com/anthropics/claude-code-playground
- Revision read: `569c5283d9a0a7ee7938df85bb32e4f48cbb8c86`
- Licence: Apache License 2.0
- What was taken: reading of official element-usage and pane-composition examples.
- What was not taken: no code.

### davila7/claude-code-templates

- Repository: https://github.com/davila7/claude-code-templates
- Revision read: `c4901015d985919a0403cd4c2c3ad122535f05c5`
- Licence: MIT — Copyright (c) 2025 Daniel (San) Ávila
- What was taken: marketplace and packaging conventions.
- What was not taken: templates, agents, commands, or any source file.

## Anthropic material

The Claude Code Mods API declarations (`claude-code.d.ts`) and the `plugin-authoring` skill's examples are written by the engine on the local machine when that skill loads. They are read as documentation and are **not** redistributed here. `.claude-plugin/types/` is generated, git-ignored, and rewritten by the engine on every mod load; `scripts/setup-types.mjs` copies it from the local skill folder for typechecking before the first load.

## Git

Git is invoked as an external program that the user already has installed. No Git source is included or linked.

## This project

MIT. See [LICENSE](LICENSE).