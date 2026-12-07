#!/usr/bin/env node
/**
 * Lay the engine's API declarations for the editor and `tsc` when the mod has
 * not been loaded from a hot-reloaded folder yet.
 *
 * The engine writes the same files itself on every load; this only bridges the
 * gap before the first load (a fresh clone, CI, `claude -p`).
 *
 *   node scripts/setup-types.mjs <path to claude-code.d.ts>
 *
 * The declaration ships with the plugin-authoring skill, under that skill's
 * `types/claude-code.d.ts`.
 */
import { mkdirSync, writeFileSync, copyFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Find the declaration the plugin-authoring skill wrote for this build. */
function discover() {
  const base = join(tmpdir(), 'claude-502', 'bundled-skills')
  const found = []
  let versions = []
  try {
    versions = readdirSync(base)
  } catch {
    return null
  }
  for (const version of versions) {
    const buildsDir = join(base, version)
    let builds = []
    try {
      builds = readdirSync(buildsDir)
    } catch {
      continue
    }
    for (const build of builds) {
      const candidate = join(buildsDir, build, 'plugin-authoring', 'types', 'claude-code.d.ts')
      if (existsSync(candidate)) found.push({ path: candidate, mtime: statSync(candidate).mtimeMs })
    }
  }
  found.sort((a, b) => b.mtime - a.mtime)
  return found[0]?.path ?? null
}

const source = process.argv[2] ?? discover()
if (!source) {
  console.error('usage: node scripts/setup-types.mjs [path to claude-code.d.ts]')
  console.error('No plugin-authoring declaration was found. Load the plugin-authoring skill in a')
  console.error('Claude Code session, or pass the path to its types/claude-code.d.ts.')
  process.exit(2)
}
if (!existsSync(source)) {
  console.error(`no such file: ${source}`)
  process.exit(2)
}
const dir = join(root, '.claude-plugin', 'types')
mkdirSync(join(dir, 'claude-code'), { recursive: true })
copyFileSync(source, join(dir, 'claude-code', 'index.d.ts'))
writeFileSync(
  join(dir, 'tsconfig.json'),
  JSON.stringify(
    {
      compilerOptions: {
        target: 'es2023',
        lib: ['es2023'],
        types: [],
        module: 'esnext',
        moduleResolution: 'bundler',
        strict: true,
        noUncheckedIndexedAccess: true,
        noEmit: true,
        skipLibCheck: true,
        jsx: 'react',
        jsxFactory: 'h',
        jsxFragmentFactory: 'Fragment',
      },
    },
    null,
    2,
  ) + '\n',
)
writeFileSync(join(dir, '.gitignore'), '*\n')
console.log(`laid ${dir}`)
