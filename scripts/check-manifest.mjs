#!/usr/bin/env node
/**
 * The manifest checks that need no engine: the files parse, the names agree,
 * and every path they point at exists. This is what CI can check on a hosted
 * runner; `claude plugin validate` is the real check and runs locally against
 * the binary Claude Desktop ships.
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const problems = []

function readJson(relative) {
  const path = join(ROOT, relative)
  if (!existsSync(path)) {
    problems.push(`${relative}: missing`)
    return null
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    problems.push(`${relative}: ${error.message}`)
    return null
  }
}

const plugin = readJson('.claude-plugin/plugin.json')
const marketplace = readJson('.claude-plugin/marketplace.json')
const hooks = readJson('hooks/hooks.json')

if (plugin) {
  if (plugin.name !== 'desktop-git') problems.push(`plugin.json: name is "${plugin.name}", expected "desktop-git"`)
  if (plugin.license !== 'MIT') problems.push(`plugin.json: license is "${plugin.license}", expected MIT`)
  if (!plugin.types || !existsSync(join(ROOT, plugin.types))) problems.push('plugin.json: types points at a file that does not exist')
  for (const [key, field] of Object.entries(plugin.userConfig ?? {})) {
    if (field.options && !field.options.includes(field.default)) {
      problems.push(`plugin.json: userConfig.${key}.default is not one of its options`)
    }
  }
}

if (marketplace) {
  if (marketplace.name !== 'claude-desktop-git') problems.push(`marketplace.json: name is "${marketplace.name}"`)
  const entry = (marketplace.plugins ?? []).find(item => item.name === 'desktop-git')
  if (!entry) problems.push('marketplace.json: no entry named desktop-git')
  else if (entry.source !== './') problems.push(`marketplace.json: source is "${entry.source}", expected "./"`)
}

if (hooks) {
  for (const module of hooks.modules ?? []) {
    const path = join(ROOT, 'hooks', module)
    if (!existsSync(path)) problems.push(`hooks.json: module ${module} does not exist`)
  }
}

for (const file of ['README.md', 'LICENSE', 'types/index.d.ts', 'docs/research.md', 'docs/architecture.md', 'docs/verification.md', 'THIRD_PARTY.md']) {
  if (!existsSync(join(ROOT, file))) problems.push(`${file}: missing`)
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`✖ ${problem}`)
  process.exit(1)
}
console.log('manifest, marketplace, hooks and required documents are consistent')