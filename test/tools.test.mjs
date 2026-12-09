/**
 * Wiring tests for the Host plugin: notices reach the role agent that must act
 * next, a failed delivery parks only that ticket, role gates hold, and the
 * panel API answers. Uses a fake Cordis context so no agent or network runs.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'

import { apply as applyTools } from '../tools.js'
import { apply as applyBoard } from '../index.js'
import * as board from '../lib/board.js'

/** A git repository with `main` and `develop`, suitable for worktree operations. */
function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), 'omniagent-tools-'))
  const repo = join(root, 'repo')
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'test@example.com'])
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'Test'])
  writeFileSync(join(repo, 'app.txt'), 'base\n')
  execFileSync('git', ['-C', repo, 'add', '.'])
  execFileSync('git', ['-C', repo, 'commit', '-qm', 'base'])
  execFileSync('git', ['-C', repo, 'branch', 'develop'])
  return { root, repo }
}

const LEAD = { id: 's-lead', name: 'lead', root: true }
const DEV = { id: 's-dev', name: 'lead/dev' }

function mockSession(id, preset = 'omniagent') {
  return { id, header: { agentPreset: preset }, ownEvents: () => [] }
}

/** A context stub that records tool registrations, deliveries, and the panel route. */
function fakeCtx(options = {}) {
  const tools = new Map()
  const deliveries = []
  const routes = []
  const disposers = []
  const spawned = []
  const eventHandlers = new Map()
  const leads = new Map([[LEAD.id, LEAD]])
  const sessions = new Map([[LEAD.id, mockSession(LEAD.id)]])
  const ctx = {
    tools: { register: (definition) => { tools.set(definition.name, definition); return () => {} } },
    systemPrompt: { section: () => () => {} },
    subagents: {
      rootOf: (agent) => agent?.root === true ? agent : LEAD,
      namesOf: (agent) => ({ self: agent.name ?? agent.id }),
      startActivation: async (spec) => {
        spawned.push(spec)
        return { childId: 's-spawned', name: spec.name, result: Promise.resolve(), dispose: async () => {} }
      },
      sendMessage: async (_sender, targetId, content) => {
        if (options.failDelivery === true || options.failDelivery === targetId || targetId === _sender.id) {
          const error = new Error(`cannot reach ${targetId}`)
          error.code = 'subagent/not-resumable'
          throw error
        }
        deliveries.push({ targetId, text: content[0].text })
        return 'm-1'
      },
    },
    agents: {
      get: options.agents ?? ((id) => leads.get(id)),
    },
    agentPresets: {
      presetForSession: (session) => session.header?.agentPreset ?? null,
    },
    sessions: {
      get: (id) => sessions.get(id),
      list: () => [...sessions.values()],
    },
    on: (event, callback) => {
      const callbacks = eventHandlers.get(event) ?? []
      callbacks.push(callback)
      eventHandlers.set(event, callbacks)
      return () => {}
    },
    webServer: { register: (route) => { routes.push(route); return () => {} } },
    // Cordis defers a plugin's callback until the named services exist.
    inject: (names, callback) => {
      if (names.includes('webServer')) disposers.push(callback({ webServer: ctx.webServer }))
      return () => {}
    },
    effect: (callback) => { disposers.push(callback()) },
  }
  const call = (name, args, agent) => tools.get(name).execute(args, { agent, signal: new AbortController().signal })
  return {
    ctx, tools, deliveries, routes, spawned, call,
    addSession(id, preset) {
      const session = mockSession(id, preset)
      const agent = { id, name: id, root: true }
      sessions.set(id, session)
      leads.set(id, agent)
      this.emit('session/created', session)
      return agent
    },
    selectPreset(id, preset) {
      const session = sessions.get(id)
      session.header.agentPreset = preset
      this.emit('agent-preset/selected', id, preset)
    },
    emit: (event, ...args) => { for (const callback of eventHandlers.get(event) ?? []) callback(...args) },
    dispose: () => disposers.forEach((fn) => fn()),
  }
}

test('submit wakes the bound reviewer and reject wakes the owner', async () => {
  const { root, repo } = makeRepo()
  const harness = fakeCtx()
  applyBoard(harness.ctx, {
    repo,
    baseBranch: 'main',
    integrationBranch: 'develop',
    worktreeRoot: join(root, 'wt'),
    boardFile: join(root, 'board.json'),
  })
  applyTools(harness.ctx)
  try {
    const ticket = await harness.call('feature_specify', { title: 'Add CSV', acceptance: ['exports', 'empty'] }, LEAD)
    await harness.call('feature_claim', { ticket_id: ticket.id, expected_revision: 1 }, DEV)
    await harness.call('feature_dispatch', { ticket_id: ticket.id, role: 'reviewer' }, LEAD)

    const submitted = await harness.call('feature_submit', {
      ticket_id: ticket.id, expected_revision: 3, summary: 'added it', self_test: 'npm test',
    }, DEV)
    assert.equal(submitted.ticket.phase, 'review_pending')
    assert.equal(harness.deliveries.at(-1).targetId, 's-spawned')
    assert.match(harness.deliveries.at(-1).text, /ready for acceptance/)

    const rejected = await harness.call('feature_reject', {
      ticket_id: ticket.id, expected_revision: 4, failed: ['empty'], evidence: 'returns "\\n"',
    }, LEAD)
    assert.equal(rejected.ticket.phase, 'changes_requested')
    assert.equal(harness.deliveries.at(-1).targetId, DEV.id)
    assert.match(harness.deliveries.at(-1).text, /empty/)
  } finally {
    harness.dispose()
  }
})

test('an undeliverable notice parks only that ticket', async () => {
  const { root, repo } = makeRepo()
  const harness = fakeCtx({ failDelivery: true })
  applyBoard(harness.ctx, {
    repo,
    baseBranch: 'main',
    integrationBranch: 'develop',
    worktreeRoot: join(root, 'wt'),
    boardFile: join(root, 'board.json'),
  })
  applyTools(harness.ctx)
  try {
    const ticket = await harness.call('feature_specify', { title: 'Add CSV', acceptance: ['exports'] }, LEAD)
    await harness.call('feature_claim', { ticket_id: ticket.id, expected_revision: 1 }, DEV)
    await harness.call('feature_dispatch', { ticket_id: ticket.id, role: 'reviewer' }, LEAD)
    const other = await harness.call('feature_specify', { title: 'Second', acceptance: ['works'] }, LEAD)
    await harness.call('feature_claim', { ticket_id: other.id, expected_revision: 1 }, { id: 's-dev2', name: 'lead/dev2' })

    const submitted = await harness.call('feature_submit', {
      ticket_id: ticket.id, expected_revision: 3, summary: 's', self_test: 't',
    }, DEV)
    assert.equal(submitted.ticket.phase, 'awaiting_human')
    assert.match(submitted.ticket.human.question, /not-resumable/)

    const list = await harness.call('feature_list', {}, LEAD)
    assert.equal(list.tickets.find((row) => row.id === other.id).phase, 'developing')
  } finally {
    harness.dispose()
  }
})

test('role configuration updates only the selected session template for future sessions', async () => {
  const { root, repo } = makeRepo()
  const harness = fakeCtx()
  applyBoard(harness.ctx, {
    repo,
    baseBranch: 'main',
    integrationBranch: 'develop',
    worktreeRoot: join(root, 'wt'),
    boardFile: join(root, 'board.json'),
  })
  applyTools(harness.ctx)
  try {
    const ticket = await harness.call('feature_specify', { title: 'Add CSV', acceptance: ['exports'] }, LEAD)
    await harness.call('feature_config', {
      role: 'developer',
      provider: 'omnigate',
      model: 'deepseek-v4.1-flash',
      reasoning_effort: 'high',
      prompt: 'Custom developer persona.',
    }, LEAD)
    const original = await harness.call('feature_dispatch', { ticket_id: ticket.id, role: 'developer' }, LEAD)
    assert.equal(original.ticket.phase, 'developing')
    assert.equal(harness.spawned.length, 1)
    assert.equal(harness.spawned[0].agentOptions, undefined, 'the already pinned ticket uses its captured default role')
    assert.doesNotMatch(harness.spawned[0].prompt[0].text, /Custom developer persona\./)

    const lead2 = harness.addSession('s-lead-2')
    const future = await harness.call('feature_specify', { title: 'Future CSV', acceptance: ['exports'] }, lead2)
    const updated = await harness.call('feature_dispatch', { ticket_id: future.id, role: 'developer' }, lead2)
    assert.equal(updated.ticket.phase, 'developing')
    assert.deepEqual(harness.spawned[1].agentOptions, {
      provider: 'omnigate', model: 'deepseek-v4.1-flash', reasoningEffort: 'high',
    })
    assert.match(harness.spawned[1].prompt[0].text, /Custom developer persona\./)
  } finally {
    harness.dispose()
  }
})

test('a lead review never becomes the reviewer binding', () => {
  const b = board.emptyBoard({})
  const created = board.specify(b, { title: 'Drill', acceptance: ['works'] })
  const developer = { sessionId: DEV.id, name: DEV.name }
  board.transition(b, created.id, 'claim', { actor: developer, expectedRevision: 1 })
  board.transition(b, created.id, 'submit', { actor: developer, expectedRevision: 2, payload: { summary: 's', selfTest: 't' } })
  const rejected = board.transition(b, created.id, 'reject', {
    actor: { sessionId: LEAD.id, name: LEAD.name, isLead: true },
    expectedRevision: 3, payload: { failed: ['works'], evidence: 'drill' },
  })
  assert.equal(rejected.ticket.reviewer, null)
})

test('dispatching a reviewer after a lead review starts a new reviewer instead of waking the lead', async () => {
  const { root, repo } = makeRepo()
  const harness = fakeCtx()
  applyBoard(harness.ctx, {
    repo,
    baseBranch: 'main',
    integrationBranch: 'develop',
    worktreeRoot: join(root, 'wt'),
    boardFile: join(root, 'board.json'),
  })
  applyTools(harness.ctx)
  try {
    const ticket = await harness.call('feature_specify', { title: 'Drill', acceptance: ['works'] }, LEAD)
    await harness.call('feature_claim', { ticket_id: ticket.id, expected_revision: 1 }, DEV)
    await harness.call('feature_submit', { ticket_id: ticket.id, expected_revision: 2, summary: 's', self_test: 't' }, DEV)
    await harness.call('feature_reject', {
      ticket_id: ticket.id, expected_revision: 3, failed: ['works'], evidence: 'drill',
    }, LEAD)
    const reopened = await harness.call('feature_claim', { ticket_id: ticket.id, expected_revision: 4 }, DEV)
    const resubmitted = await harness.call('feature_submit', {
      ticket_id: ticket.id, expected_revision: reopened.ticket.revision, summary: 's', self_test: 't',
    }, DEV)
    assert.equal(resubmitted.ticket.phase, 'review_pending')
    const dispatched = await harness.call('feature_dispatch', { ticket_id: ticket.id, role: 'reviewer' }, LEAD)
    assert.deepEqual(harness.deliveries.map(({ targetId }) => targetId), [DEV.id])
    assert.equal(dispatched.agent.role, 'reviewer')
    assert.equal(dispatched.ticket.reviewer, dispatched.agent.name)
  } finally {
    harness.dispose()
  }
})

test('a reviewer delivery incident resumes review without sending the answer to the developer', async () => {
  const { root, repo } = makeRepo()
  const harness = fakeCtx({ failDelivery: 's-spawned' })
  applyBoard(harness.ctx, {
    repo,
    baseBranch: 'main',
    integrationBranch: 'develop',
    worktreeRoot: join(root, 'wt'),
    boardFile: join(root, 'board.json'),
  })
  applyTools(harness.ctx)
  try {
    const ticket = await harness.call('feature_specify', { title: 'Loop', acceptance: ['works'] }, LEAD)
    await harness.call('feature_claim', { ticket_id: ticket.id, expected_revision: 1 }, DEV)
    await harness.call('feature_dispatch', { ticket_id: ticket.id, role: 'reviewer' }, LEAD)
    const submitted = await harness.call('feature_submit', {
      ticket_id: ticket.id, expected_revision: 3, summary: 's', self_test: 't',
    }, DEV)
    assert.equal(submitted.ticket.phase, 'awaiting_human')
    const parked = await harness.call('feature_get', { ticket_id: ticket.id }, LEAD)
    assert.equal(parked.pendingNotices, 0, 'the unusable notice is dropped, not retried forever')
    const answered = await harness.call('feature_human_answer', {
      ticket_id: ticket.id, answer: 'resume', verdict: 'resume',
    }, LEAD)
    assert.equal(answered.ticket.phase, 'review_pending')
    assert.equal(answered.ticket.human.answer, 'resume')
    assert.deepEqual(harness.deliveries, [])
    assert.match(answered.lead.join(' '), /feature_dispatch role=reviewer/)
  } finally {
    harness.dispose()
  }
})

test('a saved reviewer incident with a lead binding can dispatch an independent reviewer', async () => {
  const { root, repo } = makeRepo()
  const file = join(root, 'board.json')
  const saved = board.emptyBoard({ repo })
  const ticket = board.specify(saved, { title: 'Saved drill', acceptance: ['works'] })
  const owner = { sessionId: DEV.id, name: DEV.name }
  board.transition(saved, ticket.id, 'claim', { actor: owner, expectedRevision: 1 })
  board.bindReviewer(saved, ticket.id, { sessionId: LEAD.id, name: LEAD.name })
  board.transition(saved, ticket.id, 'submit', { actor: owner, expectedRevision: 3 })
  board.raiseDeliveryIncident(saved, ticket.id, { role: 'reviewer', error: 'UNAUTHORIZED' })
  board.saveBoard(file, saved)

  const harness = fakeCtx()
  applyBoard(harness.ctx, { boardFile: file })
  applyTools(harness.ctx)
  try {
    const restored = await harness.call('feature_get', { ticket_id: ticket.id }, LEAD)
    assert.equal(restored.phase, 'review_pending')
    assert.equal(restored.reviewer, null)
    assert.equal(restored.pendingNotices, 0)
    const dispatched = await harness.call('feature_dispatch', { ticket_id: ticket.id, role: 'reviewer' }, LEAD)
    assert.equal(dispatched.ticket.reviewer, dispatched.agent.name)
    const accepted = await harness.call('feature_accept', {
      ticket_id: ticket.id, expected_revision: dispatched.ticket.revision,
    }, { id: dispatched.agent.sessionId, name: dispatched.agent.name })
    assert.equal(accepted.ticket.phase, 'accepted')
    assert.deepEqual(harness.deliveries, [])
  } finally {
    harness.dispose()
  }
})

test('the panel API scopes tickets to one session and lists every board', async () => {
  const { root, repo } = makeRepo()
  const harness = fakeCtx()
  const secondLead = harness.addSession('s-lead-2')
  applyBoard(harness.ctx, {
    repo,
    baseBranch: 'main',
    integrationBranch: 'develop',
    worktreeRoot: join(root, 'wt'),
    boardFile: join(root, 'board.json'),
  })
  applyTools(harness.ctx)
  try {
    const mine = await harness.call('feature_specify', { title: 'Mine', acceptance: ['a'] }, LEAD)
    const theirs = await harness.call('feature_specify', { title: 'Theirs', acceptance: ['b'] }, secondLead)
    assert.equal(mine.sessionId, LEAD.id)
    assert.equal(theirs.sessionId, secondLead.id)

    const handler = harness.routes[0].handler
    const read = () => {
      let body = ''
      const res = { writeHead: () => {}, end: (chunk) => { body = chunk } }
      return { res, body: () => JSON.parse(body) }
    }
    const scoped = read()
    await handler({ method: 'GET', url: `/omniagent/api/board?session=${LEAD.id}`, socket: { remoteAddress: '127.0.0.1' } }, scoped.res)
    assert.deepEqual(scoped.body().tickets.map((t) => t.id), [mine.id])

    const all = read()
    await handler({ method: 'GET', url: '/omniagent/api/boards', socket: { remoteAddress: '127.0.0.1' } }, all.res)
    assert.deepEqual(all.body().boards.map((b) => b.sessionId).sort(), [LEAD.id, secondLead.id].sort())
    assert.equal(all.body().boards.find((b) => b.sessionId === LEAD.id).total, 1)
  } finally {
    harness.dispose()
  }
})

test('the escalate tool asks for the user’s language', () => {
  const harness = fakeCtx()
  applyBoard(harness.ctx, { repo: '/tmp/x', baseBranch: 'main', integrationBranch: 'develop' })
  applyTools(harness.ctx)
  try {
    const tool = harness.tools.get('feature_escalate')
    assert.match(tool.description, /language the user is currently using/)
    assert.match(tool.parameters.properties.question.description, /user’s language/)
    assert.match(tool.parameters.properties.options.description, /Chinese/)
  } finally {
    harness.dispose()
  }
})

test('continue resumes a delivery incident and starts the reviewer again', async () => {
  const { root, repo } = makeRepo()
  const harness = fakeCtx({ failDelivery: 's-spawned' })
  applyBoard(harness.ctx, {
    repo,
    baseBranch: 'main',
    integrationBranch: 'develop',
    worktreeRoot: join(root, 'wt'),
    boardFile: join(root, 'board.json'),
  })
  applyTools(harness.ctx)
  try {
    const ticket = await harness.call('feature_specify', { title: 'Retry', acceptance: ['works'] }, LEAD)
    await harness.call('feature_claim', { ticket_id: ticket.id, expected_revision: 1 }, DEV)
    await harness.call('feature_dispatch', { ticket_id: ticket.id, role: 'reviewer' }, LEAD)
    const submitted = await harness.call('feature_submit', {
      ticket_id: ticket.id, expected_revision: 3, summary: 's', self_test: 't',
    }, DEV)
    assert.equal(submitted.ticket.phase, 'awaiting_human')

    const handler = harness.routes[0].handler
    let body = ''
    const response = { writeHead: () => {}, end: (chunk) => { body = chunk } }
    const request = Readable.from([Buffer.from(JSON.stringify({ ticketId: ticket.id, sessionId: LEAD.id }))])
    request.method = 'POST'
    request.url = '/omniagent/api/continue'
    request.socket = { remoteAddress: '127.0.0.1' }
    await handler(request, response)
    const result = JSON.parse(body)
    assert.equal(result.ok, true)
    assert.equal(result.ticket.phase, 'review_pending')
    assert.equal(result.board.tickets[0].phase, 'review_pending')
  } finally {
    harness.dispose()
  }
})

test('the auxiliary conversation is a continuable fork of the live conversation', async () => {
  const { root, repo } = makeRepo()
  const liveAgent = { id: LEAD.id, name: 'lead' }
  const harness = fakeCtx({ agents: () => liveAgent })
  applyBoard(harness.ctx, {
    repo,
    baseBranch: 'main',
    integrationBranch: 'develop',
    worktreeRoot: join(root, 'wt'),
    boardFile: join(root, 'board.json'),
  })
  applyTools(harness.ctx)
  try {
    const handler = harness.routes[0].handler
    const read = () => {
      let body = ''
      const res = { writeHead: () => {}, end: (chunk) => { body = chunk } }
      return { res, body: () => JSON.parse(body) }
    }
    const request = Readable.from([Buffer.from(JSON.stringify({ sessionId: LEAD.id }))])
    request.method = 'POST'
    request.url = '/omniagent/api/aux'
    request.socket = { remoteAddress: '127.0.0.1' }
    const response = read()
    await handler(request, response.res)
    const result = response.body()
    assert.equal(result.ok, true)
    assert.equal(result.childId, 's-spawned')
    assert.equal(harness.spawned.at(-1).provider, 'fork', 'the child inherits the parent conversation')
    assert.equal(harness.spawned.at(-1).parent, liveAgent)
    assert.deepEqual(result.board.auxiliary.map((row) => row.id), ['s-spawned'])
  } finally {
    harness.dispose()
  }
})

test('the owner cannot accept its own work through the tools', async () => {
  const { root, repo } = makeRepo()
  const harness = fakeCtx()
  applyBoard(harness.ctx, {
    repo,
    baseBranch: 'main',
    integrationBranch: 'develop',
    worktreeRoot: join(root, 'wt'),
    boardFile: join(root, 'board.json'),
  })
  applyTools(harness.ctx)
  try {
    const ticket = await harness.call('feature_specify', { title: 'Add CSV', acceptance: ['exports'] }, LEAD)
    await harness.call('feature_claim', { ticket_id: ticket.id, expected_revision: 1 }, DEV)
    await harness.call('feature_submit', { ticket_id: ticket.id, expected_revision: 2, summary: 's', self_test: 't' }, DEV)
    await assert.rejects(
      () => harness.call('feature_accept', { ticket_id: ticket.id, expected_revision: 3 }, DEV),
      /owner of a ticket cannot accept/,
    )
  } finally {
    harness.dispose()
  }
})

test('the panel API serves the board and records a user decision', async () => {
  const { root, repo } = makeRepo()
  const harness = fakeCtx()
  applyBoard(harness.ctx, {
    repo,
    baseBranch: 'main',
    integrationBranch: 'develop',
    worktreeRoot: join(root, 'wt'),
    boardFile: join(root, 'board.json'),
  })
  applyTools(harness.ctx)
  try {
    const ticket = await harness.call('feature_specify', { title: 'Add CSV', acceptance: ['exports'] }, LEAD)
    await harness.call('feature_claim', { ticket_id: ticket.id, expected_revision: 1 }, DEV)
    await harness.call('feature_escalate', {
      ticket_id: ticket.id, expected_revision: 2, question: 'Which delimiter?', options: ['comma', 'semicolon'],
    }, DEV)

    const handler = harness.routes[0].handler
    const read = () => {
      let body = ''
      const res = {
        writeHead: (_status, headers) => { res.headers = headers },
        end: (chunk) => { body = chunk },
      }
      return { res, body: () => JSON.parse(body) }
    }
    const get = read()
    await handler({ method: 'GET', url: '/omniagent/api/board', socket: { remoteAddress: '127.0.0.1' } }, get.res)
    const board = get.body()
    assert.equal(board.human.length, 1)
    assert.deepEqual(board.human[0].options, ['comma', 'semicolon'])

    const post = read()
    const request = Readable.from([Buffer.from(JSON.stringify({ ticketId: ticket.id, action: 'answer', answer: 'semicolon' }))])
    request.method = 'POST'
    request.url = '/omniagent/api/decide'
    request.socket = { remoteAddress: '127.0.0.1' }
    await handler(request, post.res)
    assert.equal(post.body().ok, true)
    assert.equal(post.body().board.tickets[0].phase, 'developing')
    assert.equal(harness.deliveries.at(-1).targetId, DEV.id)
  } finally {
    harness.dispose()
  }
})
