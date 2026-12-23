import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { closeDb, getDb, insertWorkflowNode, listWorkflowNodes } from '../src/storage/index.mjs'
import { runWorkflow } from '../src/workflow/engine.mjs'

/** The database as a scheduler sees it when it looked right before another one created the nodes. */
function lookedTooEarly(ctx) {
  let first = true
  const db = new Proxy(ctx.db, {
    get(target, key) {
      if (key !== 'prepare') return typeof target[key] === 'function' ? target[key].bind(target) : target[key]
      return (sql) => {
        if (first && sql.startsWith('SELECT * FROM workflow_nodes WHERE workflow_id = ?') && !sql.includes('step_id')) {
          first = false
          return { all: () => [] }
        }
        return target.prepare(sql)
      }
    },
  })
  return { ...ctx, db }
}

test('two schedulers that start the same workflow at once run each step once', async () => {
  const env = { AGENT_HUB_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-double-')) }
  const ctx = getDb(env)
  assert.equal(ctx.backend, 'sqlite')
  const workflow = { id: 'wf', name: 'wf', nodes: [{ id: 'n1', type: 'delegate', task: 't' }, { id: 'n2', type: 'delegate', task: 't', dependsOn: ['n1'] }] }
  const ran = []
  let second
  const start = (claimedBy, on) => runWorkflow({
    workflow, env, ctx: on, claimedBy, pollIntervalMs: 5,
    dispatchFn: async ({ workflowStep }) => {
      ran.push(workflowStep)
      second ??= start('b', lookedTooEarly(ctx))
      await new Promise((resolve) => setTimeout(resolve, 100))
      return { ok: true }
    },
  })
  try {
    const first = await start('a', ctx)
    assert.deepEqual([first.status, (await second).status], ['succeeded', 'succeeded'])
    assert.deepEqual(ran, ['n1', 'n2'])
  } finally { closeDb(env) }
})

test('creating a workflow node leaves an existing one as it is, in both stores', () => {
  const env = { AGENT_HUB_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-insert-')) }
  try {
    for (const ctx of [getDb(env), { db: null, backend: 'json', stateHome: env.AGENT_HUB_HOME }]) {
      const row = { workflow_id: 'wf', step_id: 'n1', attempt: 1, updated_at: new Date().toISOString() }
      assert.equal(insertWorkflowNode(ctx, { ...row, status: 'running', claimed_by: 'a' }), true)
      assert.equal(insertWorkflowNode(ctx, { ...row, status: 'pending' }), false)
      const [node] = listWorkflowNodes(ctx, 'wf')
      assert.deepEqual([node.status, node.claimed_by], ['running', 'a'])
    }
  } finally { closeDb(env) }
})
