import { execFile } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync, readdirSync, rmSync, existsSync, chmodSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * The Node side of the host adapter, for tests against real repositories.
 *
 * It mirrors what the mod's `$.process.run` does on the host, including the
 * host's own `core.hooksPath=/dev/null` injection, so a test exercises the same
 * Git semantics the panel meets in Claude Desktop.
 */

export const HOST_HOOKS_OVERRIDE = ['-c', 'core.hooksPath=/dev/null']

export function nodeExec(request) {
  const argv = [...request.argv]
  if (argv[0] === 'git') argv.splice(1, 0, ...HOST_HOOKS_OVERRIDE)
  return new Promise((resolve, reject) => {
    const child = execFile(
      argv[0],
      argv.slice(1),
      {
        cwd: request.cwd,
        env: { ...process.env, ...(request.env ?? {}) },
        timeout: request.timeoutMs ?? 30_000,
        maxBuffer: 64 * 1024 * 1024,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (error && error.killed) {
          reject(new Error(`$.process.run(git) aborted: still running after ${request.timeoutMs}ms`))
          return
        }
        if (error && error.code === 'ENOENT') {
          reject(new Error(`failed to start: ENOENT: Executable not found in $PATH: "${argv[0]}"`))
          return
        }
        resolve({
          exitCode: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout: stdout ?? '',
          stderr: stderr ?? '',
          isStdoutTruncated: false,
          isStderrTruncated: false,
        })
      },
    )
    if (request.stdin !== undefined) child.stdin?.end(request.stdin)
    else child.stdin?.end()
  })
}

export const nodeFs = {
  async list(path) {
    try {
      return readdirSync(path, { withFileTypes: true }).map(entry => ({
        name: entry.name,
        kind: entry.isDirectory() ? 'dir' : entry.isFile() ? 'file' : 'other',
      }))
    } catch {
      return []
    }
  },
  async read(path) {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null
    }
  },
  async mtimeMs(path) {
    try {
      return statSync(path).mtimeMs
    } catch {
      return null
    }
  },
}

/** An isolated repository under the system temp dir, removed by `cleanup`. */
export class Fixture {
  constructor(prefix = 'cdg-test-') {
    this.root = mkdtempSync(join(tmpdir(), prefix))
    this.extra = []
  }

  /** Run git directly, outside the mod's policy, to build the fixture. */
  git(args, cwd = this.root) {
    return new Promise((resolve, reject) => {
      execFile('git', args, { cwd, env: { ...process.env, GIT_EDITOR: 'true' }, encoding: 'utf8' }, (error, stdout, stderr) => {
        if (error) reject(new Error(`git ${args.join(' ')} failed: ${stderr || error.message}`))
        else resolve(stdout)
      })
    })
  }

  async init({ branch = 'main', bare = false } = {}) {
    await this.git(['init', '-q', ...(bare ? ['--bare'] : []), '-b', branch, this.root])
    if (!bare) {
      await this.git(['config', 'user.email', 'tester@example.invalid'])
      await this.git(['config', 'user.name', 'Tester'])
      await this.git(['config', 'commit.gpgsign', 'false'])
      await this.git(['config', 'core.hooksPath', '.git/hooks'])
    }
    return this
  }

  write(rel, text) {
    const full = join(this.root, rel)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, text)
    return full
  }

  read(rel) {
    return readFileSync(join(this.root, rel), 'utf8')
  }

  exists(rel) {
    return existsSync(join(this.root, rel))
  }

  async commit(message, files = { 'file.txt': `${message}\n` }) {
    for (const [rel, text] of Object.entries(files)) this.write(rel, text)
    await this.git(['add', '-A'])
    await this.git(['commit', '-q', '-m', message])
    return (await this.git(['rev-parse', 'HEAD'])).trim()
  }

  /** A hook that records that it ran, and optionally refuses the commit. */
  installHook(name, body) {
    const path = join(this.root, '.git', 'hooks', name)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, `#!/bin/sh\n${body}\n`)
    chmodSync(path, 0o755)
    return path
  }

  tempDir(prefix) {
    const dir = mkdtempSync(join(tmpdir(), prefix))
    this.extra.push(dir)
    return dir
  }

  cleanup() {
    for (const dir of this.extra) rmSync(dir, { recursive: true, force: true })
    rmSync(this.root, { recursive: true, force: true })
  }
}
/** Canonicalise a path the way the host's `$.fs.stat(..., { resolve: true })` does. */
export async function nodeResolvePath(path) {
  return realpathSync(path)
}
