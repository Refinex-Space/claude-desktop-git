import type { EngineInterface } from 'claude-code'
import type { ExecFn, ExecRequest, ExecResult } from '../src/git/types.ts'
import type { FsAdapter } from '../src/git/repo.ts'

/**
 * Host adapter.
 *
 * The only place that touches `$`. The Git domain receives these two functions
 * and nothing else, so it runs unchanged under Node in the integration harness.
 */

export function execAdapter($: EngineInterface): ExecFn {
  return async (request: ExecRequest): Promise<ExecResult> => {
    const result = await $.process.run(request.argv, {
      cwd: request.cwd,
      env: request.env,
      stdin: request.stdin,
      timeoutMs: request.timeoutMs,
    })
    return {
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      isStdoutTruncated: result.isStdoutTruncated,
      isStderrTruncated: result.isStderrTruncated,
    }
  }
}

export function fsAdapter($: EngineInterface): FsAdapter {
  return {
    async list(path) {
      try {
        const entries = await $.fs.list(path)
        return entries.map(entry => ({ name: entry.name, kind: entry.kind }))
      } catch {
        return []
      }
    },
    async read(path) {
      try {
        return await $.fs.read(path)
      } catch {
        return null
      }
    },
    async mtimeMs(path) {
      try {
        const stat = await $.fs.stat(path)
        return stat.mtimeMs
      } catch {
        return null
      }
    },
  }
}

/** True when this session draws on Claude Desktop's Code tab. */
export function isDesktopSurface(surfaces: readonly string[]): boolean {
  return surfaces.includes('desktop')
}