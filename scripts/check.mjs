#!/usr/bin/env node
/**
 * The whole local check, in the order that fails fastest: types, then the
 * manifest and hooks as the engine reads them, then pure logic, then real Git,
 * then the mod's own hooks and drawing under the engine.
 *
 * Every step runs even when an earlier one fails, so one run reports everything
 * that is wrong. The exit code is 1 when any step failed.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveClaude } from './mod-cli.mjs'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

function run(label, command, args) {
  return new Promise(done => {
    process.stdout.write(`\n── ${label}\n`)
    const child = spawn(command, args, { cwd: ROOT, stdio: 'inherit', shell: false })
    child.on('error', error => {
      process.stdout.write(`[${label}] could not start: ${error.message}\n`)
      done({ label, ok: false })
    })
    child.on('exit', code => done({ label, ok: code === 0 }))
  })
}

const typesEntry = resolve(ROOT, '.claude-plugin/types/claude-code/index.d.ts')
if (!existsSync(typesEntry)) {
  await run('lay the engine types', process.execPath, ['scripts/setup-types.mjs'])
}

const claude = resolveClaude()
const results = []
results.push(await run('manifest and documents', process.execPath, ['scripts/check-manifest.mjs']))
results.push(await run('typecheck', process.platform === 'win32' ? 'tsc.cmd' : 'tsc', ['-p', 'tsconfig.json']))
results.push(await run('plugin validate', claude, ['plugin', 'validate', ROOT]))
results.push(await run('unit tests', process.execPath, ['--test', 'tests/unit/*.test.mjs']))
results.push(await run('real-Git integration tests', process.execPath, ['--test', 'tests/integration/*.test.mjs']))
results.push(await run('engine tests', claude, ['plugin', 'test', ROOT]))

process.stdout.write('\n── summary\n')
for (const result of results) process.stdout.write(`${result.ok ? 'pass' : 'FAIL'}  ${result.label}\n`)
process.exit(results.every(result => result.ok) ? 0 : 1)