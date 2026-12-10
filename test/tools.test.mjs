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

/** The stored session behind a live agent, when the test supplies one. */
function liveSession(agent) {
  return agent === undefined ? undefined : { id: agent.id, header: agent.session.header, ownEvents: () => [] }
}

/** One stored Session as the panel and the preset wiring see it. */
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
  const created = []
  const flushed = []
  const services = new Map()
  // The union of what the board needs: panel resolution and copy flows read the
  // session service, while the preset wiring reads agentPresets and events.
  const sessionsService = {
    get: (id) => (id === LEAD.id && options.liveAgent !== undefined ? liveSession(options.liveAgent) : sessions.get(id)),
    list: () => [...sessions.values()],
    flush: async (session) => { flushed.push(session) },
  }
  services.set('sessions', sessionsService)
  services.set('agentPresets', options.agentPresets)
  if (options.workspaceRegistry !== undefined) services.set('workspaceRegistry', options.workspaceRegistry)
  const agents = {
    get: options.agents ?? ((id) => leads.get(id)),
    create: async (request) => { created.push(request); return { agent: { id: request.sessionId } } },
  }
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
    agents,
    agentPresets: {
      presetForSession: (session) => options.agentPresets?.presetForSession?.(session) ?? session?.header?.agentPreset ?? null,
    },
    sessions: sessionsService,
    get: (name) => services.get(name),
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
    sessions: { created, flushed, get: sessionsService.get, list: sessionsService.list },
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

test('the auxiliary conversation copies the context and sends nothing', async () => {
  const { root, repo } = makeRepo()
  const mounted = []
  const liveAgent = {
    id: LEAD.id,
    name: 'lead',
    session: {
      header: { cwd: repo },
      ownEvents: () => [],
      snapshotEvents: () => [
        { type: 'session/start', seq: 0, time: 1, data: {} },
        { type: 'user/message', seq: 1, time: 2, data: { id: 'm-1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] } },
        { type: 'turn/start', seq: 2, time: 3, data: { turn: 1 } },
        { type: 'step/start', seq: 3, time: 4, data: { turn: 1, step: 1 } },
        { type: 'assistant/message', seq: 4, time: 5, data: { turn: 1, step: 1, stream: [], message: { id: 'a-1', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' }, content: [{ type: 'text', text: 'hi' }] } } },
        { type: 'step/end', seq: 5, time: 6, data: { turn: 1, step: 1 } },
        { type: 'turn/end', seq: 6, time: 7, data: { turn: 1 } },
      ],
    },
  }
  const attached = []
  const harness = fakeCtx({
    agents: () => liveAgent,
    liveAgent,
    agentPresets: {
      presetForSession: () => 'omniagent',
      resolve: async (id) => ({ id }),
      mount: async (agentCtx, id) => { mounted.push(id) },
    },
    workspaceRegistry: {
      list: () => [{ sessionIds: [LEAD.id], attachSession: async (id) => { attached.push(id) } }],
    },
  })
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
    const [created] = harness.sessions.created
    assert.equal(created.sessionId, result.childId, 'the panel opens the created session')
    assert.deepEqual(harness.sessions.flushed, [liveAgent.session], 'the live log is durable before the copy')
    assert.deepEqual(harness.spawned, [], 'no subagent activation runs, so no prompt is sent')
    assert.deepEqual(harness.deliveries, [], 'the copy is never woken by a message')
    assert.equal(created.seed.find((event) => event.type === 'turn/end').seq, 6, 'the copy stops at the last completed turn')
    assert.equal(created.seed.find((event) => event.type === 'user/message').data.content[0].text, 'hello', 'the copied history keeps the context')
    const marker = created.seed.find((event) => event.type === 'session/end-seed')
    assert.equal(marker?.data.inherited, true, 'the copy marks the inherited cut')
    assert.deepEqual(created.seed.slice(0, 7).map((event) => event.seq), [0, 1, 2, 3, 4, 5, 6], 'history is copied verbatim')
    assert.equal(created.inheritedEventCount, 7)
    assert.equal(created.meta.parentSession, LEAD.id)
    assert.equal(created.meta.agentPreset, 'omniagent', 'the copy keeps the source mode')
    await created.setup({})
    assert.deepEqual(mounted, ['omniagent'], 'the copy mounts the same preset composition')
    assert.deepEqual(attached, [result.childId], 'the copy joins the source workspace')
    assert.deepEqual(result.board.auxiliary.map((row) => row.id), [result.childId])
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

/** A ticket whose branch, worktree, and one commit exist, taken to `accepted`. */
async function acceptedTicket(harness) {
  const ticket = await harness.call('feature_specify', { title: 'Add CSV', acceptance: ['exports'] }, LEAD)
  const dispatched = await harness.call('feature_dispatch', { ticket_id: ticket.id }, LEAD)
  writeFileSync(join(dispatched.ticket.worktree, 'export.txt'), 'a,b\n')
  const owner = { id: dispatched.agent.sessionId, name: dispatched.agent.name }
  const submitted = await harness.call('feature_submit', {
    ticket_id: ticket.id, expected_revision: dispatched.ticket.revision, summary: 'wrote the export', self_test: 'node --test',
  }, owner)
  const accepted = await harness.call('feature_accept', {
    ticket_id: ticket.id, expected_revision: submitted.ticket.revision,
  }, LEAD)
  return { id: ticket.id, phase: accepted.ticket.phase, revision: accepted.ticket.revision }
}

test('feature_abort ends one ticket, and only the lead may call it', async () => {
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
    await assert.rejects(
      () => harness.call('feature_abort', { ticket_id: ticket.id, expected_revision: 2, reason: 'x' }, DEV),
      /lead action/,
    )
    const aborted = await harness.call('feature_abort', {
      ticket_id: ticket.id, expected_revision: 2, reason: 'superseded by the init ticket',
    }, LEAD)
    assert.equal(aborted.ticket.phase, 'aborted')
    assert.equal(aborted.ticket.abortReason, 'superseded by the init ticket')
    assert.equal(harness.deliveries.at(-1).targetId, DEV.id, 'the developer is told to stop')
    assert.match(harness.deliveries.at(-1).text, /aborted.*superseded by the init ticket/)
  } finally {
    harness.dispose()
  }
})

test('the host serves the file after another writer changes it', async () => {
  const { root, repo } = makeRepo()
  const harness = fakeCtx()
  const boardFile = join(root, 'board.json')
  applyBoard(harness.ctx, {
    repo,
    baseBranch: 'main',
    integrationBranch: 'develop',
    worktreeRoot: join(root, 'wt'),
    boardFile,
  })
  applyTools(harness.ctx)
  try {
    const ticket = await harness.call('feature_specify', { title: 'Add CSV', acceptance: ['exports'] }, LEAD)
    // A second writer (an editor, a script, another host) ends the ticket on disk.
    const external = board.loadBoard(boardFile)
    board.transition(external, ticket.id, 'abort', {
      actor: { sessionId: 's-other', name: 'another host', isLead: true },
      expectedRevision: external.tickets[ticket.id].revision,
      payload: { reason: 'ended outside this host' },
    })
    board.saveBoard(boardFile, external)

    const read = await harness.call('feature_get', { ticket_id: ticket.id }, LEAD)
    assert.equal(read.phase, 'aborted', 'the tool reports the file, not the stale memory')
    assert.equal(read.abortReason, 'ended outside this host')

    const listed = await harness.call('feature_list', {}, LEAD)
    assert.equal(listed.tickets[0].phase, 'aborted', 'and so does the panel list')
  } finally {
    harness.dispose()
  }
})

test('a merge that cannot create its integration worktree puts the ticket back to accepted', async () => {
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
    const ticket = await acceptedTicket(harness)
    assert.equal(ticket.phase, 'accepted')
    // The integration branch is live in the main checkout, so `worktree add` refuses.
    execFileSync('git', ['-C', repo, 'checkout', '-q', 'develop'])
    await assert.rejects(
      () => harness.call('feature_merge', { ticket_id: ticket.id, expected_revision: ticket.revision }, LEAD),
      /already checked out in .*repo.*back to accepted/s,
    )
    const after = await harness.call('feature_get', { ticket_id: ticket.id }, LEAD)
    assert.equal(after.phase, 'accepted', 'a refused merge is retryable instead of stranded in merging')

    // Releasing the branch makes the same call succeed.
    execFileSync('git', ['-C', repo, 'checkout', '-q', 'main'])
    const merged = await harness.call('feature_merge', { ticket_id: ticket.id, expected_revision: after.revision }, LEAD)
    assert.equal(merged.merged, true)
    assert.equal(merged.ticket.phase, 'merged')
    assert.match(merged.ticket.mergeCommit, /^[0-9a-f]{7,}$/)
  } finally {
    harness.dispose()
  }
})

test('feature_merge_complete closes a merge that was left in merging', async () => {
  const { root, repo } = makeRepo()
  const harness = fakeCtx()
  const boardFile = join(root, 'board.json')
  applyBoard(harness.ctx, {
    repo,
    baseBranch: 'main',
    integrationBranch: 'develop',
    worktreeRoot: join(root, 'wt'),
    boardFile,
  })
  applyTools(harness.ctx)
  try {
    const ticket = await acceptedTicket(harness)
    // An interrupted run left the file in `merging`, with the work already landed.
    const stranded = board.loadBoard(boardFile)
    const started = board.transition(stranded, ticket.id, 'merge_start', {
      actor: { sessionId: LEAD.id, name: 'lead', isLead: true },
      expectedRevision: stranded.tickets[ticket.id].revision,
    })
    board.saveBoard(boardFile, stranded)

    const back = await harness.call('feature_merge_complete', {
      ticket_id: ticket.id, expected_revision: started.ticket.revision, outcome: 'accepted',
    }, LEAD)
    assert.equal(back.ticket.phase, 'accepted', 'accepted returns the ticket so feature_merge can retry')

    const strandedAgain = board.loadBoard(boardFile)
    const restarted = board.transition(strandedAgain, ticket.id, 'merge_start', {
      actor: { sessionId: LEAD.id, name: 'lead', isLead: true },
      expectedRevision: strandedAgain.tickets[ticket.id].revision,
    })
    board.saveBoard(boardFile, strandedAgain)
    const done = await harness.call('feature_merge_complete', {
      ticket_id: ticket.id, expected_revision: restarted.ticket.revision, outcome: 'merged', commit: 'deadbeef',
    }, LEAD)
    assert.equal(done.ticket.phase, 'merged')
    assert.equal(done.ticket.mergeCommit, 'deadbeef')

    await assert.rejects(
      () => harness.call('feature_merge_complete', {
        ticket_id: ticket.id, expected_revision: done.ticket.revision, outcome: 'merged',
      }, LEAD),
      /cannot merge_ok a ticket in phase merged/,
      'a ticket that already landed cannot be closed twice',
    )
  } finally {
    harness.dispose()
  }
})

test('opening a subagent conversation still serves the board that holds its ticket', async () => {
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
    const dispatched = await harness.call('feature_dispatch', { ticket_id: ticket.id }, LEAD)
    const developerSession = dispatched.agent.sessionId
    assert.notEqual(developerSession, LEAD.id)

    const handler = harness.routes[0].handler
    const read = () => {
      let body = ''
      const res = { writeHead: (_status) => {}, end: (chunk) => { body = chunk } }
      return { res, body: () => JSON.parse(body) }
    }

    // The developer's own conversation resolves to the board that owns the ticket.
    const developerView = read()
    await handler({ method: 'GET', url: `/omniagent/api/board?session=${developerSession}`, socket: { remoteAddress: '127.0.0.1' } }, developerView.res)
    assert.deepEqual(developerView.body().tickets.map((entry) => entry.id), [ticket.id], 'a subagent sees its ticket')
    assert.equal(developerView.body().sessionId, LEAD.id, 'the payload names the board it resolved to')
    assert.equal(developerView.body().requestedSessionId, developerSession)

    // A conversation with no ticket of its own still sees an empty board.
    const stranger = read()
    await handler({ method: 'GET', url: '/omniagent/api/board?session=nobody', socket: { remoteAddress: '127.0.0.1' } }, stranger.res)
    assert.deepEqual(stranger.body().tickets, [])
  } finally {
    harness.dispose()
  }
})

test('the panel merges an accepted ticket itself, and refuses the others', async () => {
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
    const accepted = await acceptedTicket(harness)
    const pending = await harness.call('feature_specify', { title: 'Later', acceptance: ['x'] }, LEAD)

    const handler = harness.routes[0].handler
    const post = (payload) => {
      let body = ''
      let status = 0
      const request = Readable.from([Buffer.from(JSON.stringify(payload))])
      request.method = 'POST'
      request.url = '/omniagent/api/merge'
      request.socket = { remoteAddress: '127.0.0.1' }
      const res = { writeHead: (code) => { status = code }, end: (chunk) => { body = chunk } }
      return { request, res, status: () => status, body: () => JSON.parse(body) }
    }

    const refused = post({ ticketId: pending.id })
    await handler(refused.request, refused.res)
    assert.equal(refused.status(), 409)
    assert.match(refused.body().message, /cannot merge a ticket in phase specified/)

    const merged = post({ ticketId: accepted.id })
    await handler(merged.request, merged.res)
    assert.equal(merged.body().ok, true)
    assert.equal(merged.body().merged, true)
    assert.equal(merged.body().board.tickets.find((entry) => entry.id === accepted.id).phase, 'merged')
  } finally {
    harness.dispose()
  }
})
