#!/usr/bin/env node
/**
 * Run `claude plugin validate` / `claude plugin test` against the binary the
 * desktop app actually ships, so the mod is checked on the engine that will
 * load it rather than on whatever `claude` happens to be on PATH.
 *
 * Resolution order:
 *   1. CLAUDE_BIN — an explicit path, for CI and for a pinned build
 *   2. the Claude desktop app's bundled claude-code binary, newest version
 *   3. `claude` on PATH
 *
 * No shell is involved: the binary is spawned with an argument vector.
 */
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

/** Every place the desktop app keeps its bundled engine, per platform. */
function bundleRoots() {
  const home = homedir()
  switch (platform()) {
    case 'darwin':
      return [
        join(home, 'Library', 'Application Support', 'Claude-3p', 'claude-code'),
        join(home, 'Library', 'Application Support', 'Claude', 'claude-code'),
      ]
    case 'win32':
      return [
        join(process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'Claude-3p', 'claude-code'),
        join(process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'Claude', 'claude-code'),
      ]
    default:
      return [join(home, '.config', 'Claude', 'claude-code')]
  }
}

function isFile(path) {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** Newest bundled binary, by version directory then by build directory mtime. */
function bundledBinary() {
  const found = []
  for (const root of bundleRoots()) {
    if (!existsSync(root)) continue
    for (const version of readdirSync(root)) {
      const versionDir = join(root, version)
      let builds = []
      try {
        builds = readdirSync(versionDir)
      } catch {
        continue
      }
      for (const build of builds) {
        const candidate =
          platform() === 'win32'
            ? join(versionDir, build, 'claude.exe')
            : join(versionDir, build, 'claude.app', 'Contents', 'MacOS', 'claude')
        if (isFile(candidate)) found.push({ path: candidate, version, mtime: statSync(candidate).mtimeMs })
        const plain = join(versionDir, build, platform() === 'win32' ? 'claude.exe' : 'claude')
        if (isFile(plain)) found.push({ path: plain, version, mtime: statSync(plain).mtimeMs })
      }
    }
  }
  found.sort((a, b) => b.mtime - a.mtime)
  return found[0]?.path ?? null
}

export function resolveClaude() {
  if (process.env.CLAUDE_BIN) {
    if (!isFile(process.env.CLAUDE_BIN)) {
      throw new Error(`CLAUDE_BIN points at a file that does not exist: ${process.env.CLAUDE_BIN}`)
    }
    return process.env.CLAUDE_BIN
  }
  return bundledBinary() ?? 'claude'
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMain) {
  const command = process.argv[2]
  if (!['validate', 'test'].includes(command ?? '')) {
    console.error('usage: node scripts/mod-cli.mjs <validate|test> [extra args...]')
    process.exit(2)
  }

  const binary = resolveClaude()
  const args = ['plugin', command, ROOT, ...process.argv.slice(3)]
  console.log(`[mod-cli] ${binary} plugin ${command} ${ROOT}`)

  const child = spawn(binary, args, { stdio: 'inherit', cwd: ROOT })
  child.on('error', error => {
    console.error(`[mod-cli] could not start ${binary}: ${error.message}`)
    console.error('[mod-cli] set CLAUDE_BIN to the claude binary the desktop app ships.')
    process.exit(1)
  })
  child.on('exit', code => process.exit(code ?? 1))
}