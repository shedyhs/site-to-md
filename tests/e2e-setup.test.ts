import { describe, it, expect } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { stat, readFile } from 'node:fs/promises'
import { join } from 'node:path'

const exec = promisify(execFile)
const ROOT = join(import.meta.dirname, '..')
const DIST_INDEX = join(ROOT, 'dist', 'index.js')

/**
 * P0: Initial Setup — E2E verification
 *
 * These tests verify the project setup works from a user perspective:
 * building, linting, typechecking, and the resulting build artifacts.
 */

describe('E2E: Project setup (P0)', () => {
  it('bun run build exits cleanly', async () => {
    // If exec rejects, the command failed — that's enough to catch errors
    await exec('bun', ['run', 'build'], { cwd: ROOT })
  }, 30_000)

  it('build produces dist/index.js', async () => {
    const info = await stat(DIST_INDEX)
    expect(info.isFile()).toBe(true)
  })

  it('dist/index.js has a node shebang line', async () => {
    const content = await readFile(DIST_INDEX, 'utf-8')
    expect(content.startsWith('#!/usr/bin/env node')).toBe(true)
  })

  it('bun run typecheck exits cleanly', async () => {
    await exec('bun', ['run', 'typecheck'], { cwd: ROOT })
  }, 30_000)

  it('bun run lint exits cleanly', async () => {
    await exec('bun', ['run', 'lint'], { cwd: ROOT })
  }, 30_000)

  it('converter module exports the convert function', async () => {
    const mod = await import('../src/converter.js')
    expect(typeof mod.convert).toBe('function')
  })

  it('package.json bin entry points to dist/index.js', async () => {
    const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf-8'))
    expect(pkg.bin['site-to-md']).toBe('./dist/index.js')
  })
})
