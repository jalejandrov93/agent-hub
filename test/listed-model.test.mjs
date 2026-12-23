import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

const BIN = path.join(import.meta.dirname, '..', 'bin', 'agent-hub')

test('delegate and task_assign refuse a model the agent does not list, before any job exists', async () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-listed-')))
  const home = path.join(base, 'hub')
  const bin = path.join(base, 'bin')
  const catalog = path.join(base, 'catalog')
  fs.mkdirSync(bin)
  fs.writeFileSync(catalog, 'gemini-4-hydrogen-high\tHydrogen (High)\ngemini-helium-low\tHelium (Low)\ngemini-helium-high\tHelium (High)\n')
  fs.writeFileSync(path.join(bin, 'agy'), `#!/bin/sh\ncase "$1" in models) cat "${catalog}";; --version) echo 1.0.0;; *) echo ran;; esac\n`, { mode: 0o755 })
  const env = { PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: base, AGENT_HUB_HOME: home, AGENT_HUB_AGY_BIN: path.join(bin, 'agy') }
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [BIN, 'mcp'], env, stderr: 'ignore' }))
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: { agent: 'agy', task: 't', cwd: base, ...(name === 'task_assign' ? { title: 't' } : {}), ...args } })
    return { failed: result.isError === true, text: result.content[0].text }
  }
  const jobs = () => (fs.existsSync(path.join(home, 'runs')) ? fs.readdirSync(path.join(home, 'runs')).filter((name) => !name.startsWith('.')).length : 0)
  const catalogNow = () => JSON.parse(fs.readFileSync(path.join(home, 'discovery.json'), 'utf8')).agy
  try {
    // The hub reads the catalogs on its own when it starts.
    for (let i = 0; i < 200 && !fs.existsSync(path.join(home, 'discovery.json')); i++) await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(catalogNow().models.length, 3)

    for (const tool of ['delegate', 'task_assign']) {
      const refused = await call(tool, { model: 'gemini-4-helium-high' })
      assert.equal(refused.failed, true, refused.text)
      assert.match(refused.text, /agy does not list the model "gemini-4-helium-high"\. Closest: gemini-helium-high,/)
    }
    assert.equal(jobs(), 0)

    assert.equal((await call('delegate', { model: 'gemini-helium-high' })).failed, false)

    // Released after the catalog was read: asked again before refusing.
    fs.appendFileSync(catalog, 'gemini-5-neon\tNeon\n')
    assert.equal((await call('delegate', { model: 'gemini-5-neon' })).failed, false)

    // No catalog to compare with proves nothing about the model.
    fs.writeFileSync(catalog, '')
    assert.equal((await call('delegate', { model: 'something-else' })).failed, false)
    assert.equal(jobs(), 3)
  } finally {
    await client.close()
  }
})
