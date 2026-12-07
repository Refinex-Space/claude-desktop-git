#!/usr/bin/env node
/**
 * Performance baseline on a real, synthetic repository.
 *
 * Builds a history with `git fast-import` (linear main line plus periodic side
 * branches merged back, so the DAG has real lanes), then times the same domain
 * calls the panel makes. Nothing here touches the user's repository: the repo
 * lives in a fresh temp directory and is removed at the end.
 *
 *   node scripts/bench.mjs [--commits 20000] [--dirty 300] [--page 120] [--keep]
 */
import { execFile } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'

import { Git } from '../src/git/exec.ts'
import { resolveRepo } from '../src/git/repo.ts'
import { loadLog, loadRefs, loadStatus, loadWorktrees, loadFileDiff } from '../src/git/read.ts'
import { drawGraph, graphRowSvg, layoutGraph } from '../src/graph/lanes.ts'

const HOST_HOOKS_OVERRIDE = ['-c', 'core.hooksPath=/dev/null']

function nodeExec(request) {
  const argv = [...request.argv]
  if (argv[0] === 'git') argv.splice(1, 0, ...HOST_HOOKS_OVERRIDE)
  return new Promise((done, fail) => {
    const child = execFile(
      argv[0],
      argv.slice(1),
      { cwd: request.cwd, env: { ...process.env, ...(request.env ?? {}) }, maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error && error.code === 'ENOENT') return fail(error)
        done({ exitCode: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout: stdout ?? '', stderr: stderr ?? '', isStdoutTruncated: false, isStderrTruncated: false })
      },
    )
    child.stdin?.end(request.stdin ?? '')
  })
}

const nodeFs = {
  async list() {
    return []
  },
  async read() {
    return null
  },
  async mtimeMs() {
    return null
  },
}

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : Number(process.argv[index + 1])
}

const COMMITS = arg('commits', 20_000)
const DIRTY = arg('dirty', 300)
const PAGE = arg('page', 120)
const KEEP = process.argv.includes('--keep')

const root = mkdtempSync(join(tmpdir(), 'cdg-bench-'))
const git = (args, stdin) =>
  new Promise((done, fail) => {
    const child = execFile('git', args, { cwd: root, maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' }, (error, stdout, stderr) =>
      error ? fail(new Error(`git ${args.join(' ')}: ${stderr || error.message}`)) : done(stdout),
    )
    child.stdin?.on('error', () => {})
    if (stdin !== undefined) child.stdin?.end(stdin)
    else child.stdin?.end()
  })

/** A fast-import stream: main line, with a 3-commit side branch every 200. */
function stream(count) {
  const parts = []
  const person = 'Bench <bench@example.invalid>'
  let mark = 0
  let clock = 1_600_000_000
  const blob = (text, path) => `M 100644 inline ${path}\ndata ${Buffer.byteLength(text)}\n${text}\n`
  const message = text => `data ${Buffer.byteLength(text)}\n${text}\n`

  for (let i = 1; i <= count; i += 1) {
    mark += 1
    clock += 60
    const isMergePoint = i > 1 && i % 200 === 0
    let from = mark - 1
    let mergeMark = null

    if (isMergePoint) {
      // Three commits on a side branch, branched from the commit before this one.
      const base = mark - 1
      let sideFrom = base
      for (let s = 1; s <= 3; s += 1) {
        mark += 1
        clock += 60
        parts.push(
          `commit refs/heads/side-${i}\nmark :${mark}\ncommitter ${person} ${clock} +0000\n${message(`side ${i}.${s}`)}` +
            (sideFrom ? `from :${sideFrom}\n` : '') +
            blob(`side ${i}.${s}\n`, `side/${i}.txt`),
        )
        sideFrom = mark
      }
      mergeMark = mark
      mark += 1
      from = base
    }

    const head = `commit refs/heads/main\nmark :${mark}\ncommitter ${person} ${clock} +0000\n${message(`commit ${i}`)}` + (from > 0 ? `from :${from}\n` : '')
    parts.push(head + (mergeMark ? `merge :${mergeMark}\n` : '') + blob(`line ${i}\n`, 'file.txt'))
  }
  parts.push('done\n')
  return parts.join('\n')
}

async function time(label, body) {
  const started = performance.now()
  const value = await body()
  const ms = performance.now() - started
  rows.push({ label, ms })
  return value
}

const rows = []

try {
  await git(['init', '-q', '-b', 'main', root])
  await git(['config', 'user.email', 'bench@example.invalid'])
  await git(['config', 'user.name', 'Bench'])
  await git(['config', 'commit.gpgsign', 'false'])
  await git(['config', 'gc.auto', '0'])

  const buildStart = performance.now()
  await git(['fast-import', '--quiet', '--done'], stream(COMMITS))
  await git(['reset', '--hard', 'refs/heads/main'])
  const buildMs = performance.now() - buildStart

  // A dirty working tree of the size a real refactor leaves behind.
  for (let i = 0; i < DIRTY; i += 1) {
    const path = join(root, 'src', `mod${i % 20}`, `file${i}.ts`)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, `export const value${i} = ${i}\n`)
  }
  await git(['add', '--', 'src'])
  for (let i = 0; i < DIRTY; i += 2) {
    writeFileSync(join(root, 'src', `mod${i % 20}`, `file${i}.ts`), `export const value${i} = ${i + 1}\n`)
  }

  const domain = new Git(nodeExec, root)
  const repo = await time('resolveRepo', () => resolveRepo(nodeExec, root))
  const status = await time(`loadStatus (${DIRTY} dirty paths)`, () => loadStatus(domain))
  const refs = await time('loadRefs', () => loadRefs(domain, repo, nodeFs, 'main'))
  await time('loadWorktrees', () => loadWorktrees(domain, repo))
  const page = await time(`loadLog (first ${PAGE})`, () => loadLog(domain, repo, { scope: { kind: 'head' }, skip: 0, limit: PAGE }))
  const deep = await time(`loadLog (skip ${COMMITS - PAGE})`, () =>
    loadLog(domain, repo, { scope: { kind: 'head' }, skip: Math.max(0, COMMITS - PAGE), limit: PAGE }),
  )
  await time(`layoutGraph (${PAGE} rows)`, () => layoutGraph(page.commits))
  const drawing = await time(`drawGraph (${PAGE} rows)`, () => drawGraph(page.commits, status.head.kind === 'branch' ? status.head.oid : null))
  await time(`graphRowSvg x${PAGE}`, () => {
    for (let i = 0; i < page.commits.length; i += 1) graphRowSvg(drawing, i)
  })
  const dirtyPath = status.entries.find(entry => entry.unstaged !== undefined)?.path
  if (dirtyPath) await time('loadFileDiff (one file)', () => loadFileDiff(domain, nodeFs, repo, { kind: 'unstaged', path: dirtyPath }))

  const totalCommits = Number((await git(['rev-list', '--count', 'HEAD'])).trim())
  const branches = refs.local.length

  process.stdout.write(`\nrepository: ${root}\n`)
  process.stdout.write(`commits: ${totalCommits} · local branches: ${branches} · dirty paths: ${status.entries.length}\n`)
  process.stdout.write(`fast-import build: ${(buildMs / 1000).toFixed(1)}s\n\n`)
  process.stdout.write('call'.padEnd(38) + 'ms\n')
  for (const row of rows) process.stdout.write(row.label.padEnd(38) + row.ms.toFixed(1) + '\n')
  process.stdout.write(`\ndeep page returned ${deep.commits.length} commits, isEnd=${deep.isEnd}\n`)
} finally {
  if (KEEP) process.stdout.write(`\nkept: ${root}\n`)
  else rmSync(root, { recursive: true, force: true })
}