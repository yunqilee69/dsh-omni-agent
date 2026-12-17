/**
 * Wiring tests for the Host plugin: notices reach the role agent that must act
 * next, a failed delivery parks only that ticket, role gates hold, and the
 * panel API answers. Uses a fake Cordis context so no agent or network runs.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
function mockSession(id, preset = 'omniagent', workspace) {
  return { id, workspace, header: { agentPreset: preset }, ownEvents: () => [] }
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
  if (options.agentDefaultModel !== undefined) services.set('agentDefaultModel', options.agentDefaultModel)
  services.set('workingDirectory', { get: (session) => options.workingDirectory?.(session) ?? session?.workspace })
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
    addSession(id, preset, workspace) {
      const session = mockSession(id, preset, workspace)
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
    // 提交即自动拉起验收代理，主代理不必再 dispatch 一次
    const submitted = await harness.call('feature_submit', { ticket_id: ticket.id, expected_revision: 2, summary: 's', self_test: 't' }, DEV)
    assert.equal(submitted.ticket.phase, 'review_pending')
    assert.ok(submitted.agent, 'the submit started a reviewer')
    assert.equal(submitted.ticket.reviewer, submitted.agent.name)
    assert.notEqual(submitted.ticket.reviewer, LEAD.name, 'the lead is never bound as the reviewer')

    await harness.call('feature_reject', {
      ticket_id: ticket.id, expected_revision: submitted.ticket.revision, failed: ['works'], evidence: 'drill',
    }, LEAD)
    const reopened = await harness.call('feature_claim', { ticket_id: ticket.id, expected_revision: submitted.ticket.revision + 1 }, DEV)
    const resubmitted = await harness.call('feature_submit', {
      ticket_id: ticket.id, expected_revision: reopened.ticket.revision, summary: 's', self_test: 't',
    }, DEV)
    assert.equal(resubmitted.ticket.phase, 'review_pending')
    assert.equal(resubmitted.ticket.reviewer, submitted.agent.name, 'the same reviewer is woken again')
    const dispatched = await harness.call('feature_dispatch', { ticket_id: ticket.id, role: 'reviewer' }, LEAD)
    const targets = harness.deliveries.map(({ targetId }) => targetId)
    assert.ok(targets.includes(DEV.id), 'a rejection wakes the developer on the same worktree')
    assert.ok(!targets.includes(LEAD.id), 'the lead is never woken to dispatch a reviewer')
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
    agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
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
    let body = ''
    const res = { writeHead: () => {}, end: (chunk) => { body = chunk } }
    const request = Readable.from([Buffer.from(JSON.stringify({ sessionId: LEAD.id }))])
    request.method = 'POST'
    request.url = '/omniagent/api/aux'
    request.socket = { remoteAddress: '127.0.0.1' }
    await handler(request, res)
    const result = JSON.parse(body)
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
    assert.equal(created.meta.cwd, repo, 'the copy starts in the source working directory')
    assert.equal(created.meta.isSeeded, true)
    assert.deepEqual(created.agentOptions, { provider: 'p', model: 'm' }, 'the copy inherits the model selection')
    await created.setup({})
    assert.deepEqual(mounted, ['omniagent'], 'the copy mounts the same preset composition')
    assert.deepEqual(attached, [result.childId], 'the copy joins the source workspace')
    assert.deepEqual(result.board.auxiliary.map((row) => row.id), [result.childId])
  } finally {
    harness.dispose()
  }
})

test('an auxiliary conversation needs a live source session', async () => {
  const { root, repo } = makeRepo()
  const harness = fakeCtx({ agents: () => undefined })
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
    let body = ''
    let status = 0
    const res = { writeHead: (code) => { status = code }, end: (chunk) => { body = chunk } }
    const request = Readable.from([Buffer.from(JSON.stringify({ sessionId: LEAD.id }))])
    request.method = 'POST'
    request.url = '/omniagent/api/aux'
    request.socket = { remoteAddress: '127.0.0.1' }
    await handler(request, res)
    assert.equal(status, 409)
    assert.equal(JSON.parse(body).error, 'session-not-live')
    assert.deepEqual(harness.sessions.created, [], 'nothing is created without a live source')
    assert.deepEqual(harness.spawned, [], 'no subagent activation is attempted')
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
    assert.deepEqual(developerView.body().team, { id: 'default', name: '默认项目', version: 1 }, 'the child sees the team used by its owning board')
    assert.equal(developerView.body().sessionId, LEAD.id, 'the payload names the board it resolved to')
    assert.equal(developerView.body().requestedSessionId, developerSession)

    // A conversation with no ticket of its own still sees an empty board.
    const stranger = read()
    await handler({ method: 'GET', url: '/omniagent/api/board?session=nobody', socket: { remoteAddress: '127.0.0.1' } }, stranger.res)
    assert.deepEqual(stranger.body().tickets, [])
    assert.equal(stranger.body().team, null, 'an unbound session does not inherit a misleading default team label')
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

test('feature_delegate hands a task to a helper without touching the board', async () => {
  const { root, repo } = makeRepo()
  const harness = fakeCtx({ agents: () => LEAD })
  applyBoard(harness.ctx, {
    repo,
    baseBranch: 'main',
    integrationBranch: 'develop',
    worktreeRoot: join(root, 'wt'),
    boardFile: join(root, 'board.json'),
  })
  applyTools(harness.ctx)
  try {
    const before = await harness.call('feature_list', {}, LEAD)
    const delegated = await harness.call('feature_delegate', {
      role: 'search', task: 'Which branch protects main? Cite the docs.',
    }, LEAD)
    assert.equal(delegated.role, 'search')
    assert.match(delegated.agent.name, /^search-/)
    const spec = harness.spawned.at(-1)
    assert.equal(spec.label, 'search task')
    assert.match(spec.prompt[0].text, /Which branch protects main/)
    assert.match(spec.prompt[0].text, /research agent/, 'the role prompt is prefixed')
    const after = await harness.call('feature_list', {}, LEAD)
    assert.deepEqual(after, before, 'delegating creates no ticket')

    await assert.rejects(
      () => harness.call('feature_delegate', { role: 'developer', task: 'x' }, LEAD),
      /cannot delegate to role developer/,
    )
  } finally {
    harness.dispose()
  }
})

test('a conversation opened in a repository derives its repo, worktree root, and ignore rule', async () => {
  const { root, repo } = makeRepo()
  const harness = fakeCtx()
  applyBoard(harness.ctx, {
    baseBranch: 'main',
    integrationBranch: 'develop',
    boardFile: join(root, 'board.json'),
  })
  applyTools(harness.ctx)
  try {
    // No repo or worktreeRoot configuration: both come from the Session.
    const lead = harness.addSession('workspace-lead', 'omniagent', repo)
    const ticket = await harness.call('feature_specify', {
      title: 'Workspace paths', acceptance: ['paths follow the conversation'],
    }, lead)
    const toplevel = execFileSync('git', ['-C', repo, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
    const project = JSON.parse(readFileSync(join(root, 'board.json'), 'utf8'))
      .sessionProjects['workspace-lead'].project
    assert.equal(project.repo, toplevel)
    assert.equal(project.worktreeRoot, join(toplevel, '.omniagent', 'worktrees'))

    const dispatched = await harness.call('feature_dispatch', { ticket_id: ticket.id }, lead)
    assert.equal(dispatched.ticket.phase, 'developing')
    assert.equal(dispatched.ticket.worktree, join(toplevel, '.omniagent', 'worktrees', `feat-${ticket.id}`))
    assert.equal(harness.spawned.at(-1).cwd, dispatched.ticket.worktree, 'the developer starts in its worktree')
    assert.match(readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf8'), /^\.omniagent\/$/m)
    assert.equal(
      execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' }),
      '',
      'the worktree root does not pollute the repository status',
    )
  } finally {
    harness.dispose()
  }
})

test('the board defaults to $DSH_HOME/omniagent/board.json', () => {
  const dshHome = mkdtempSync(join(tmpdir(), 'omniagent-home-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dshHome
  const harness = fakeCtx()
  try {
    applyBoard(harness.ctx, { notifyRetryMs: 60000 })
    harness.addSession('home-lead', 'omniagent')
    assert.ok(existsSync(join(dshHome, 'omniagent', 'board.json')))
  } finally {
    harness.dispose()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(dshHome, { recursive: true, force: true })
  }
})

/** Assert a tool call fails with one stable board error code. */
async function rejectsCode(run, code) {
  await assert.rejects(run, (error) => {
    assert.equal(error.code, code, String(error.message))
    return true
  })
}

test('three-document workflow waits for design confirmation, then merges task tickets into a done epic', async () => {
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
  const requirement = '## R1 CSV parser\nParse rows into cells.\n'
  const design = '## D1 Parser\nTokenise cells.\n\n## D2 Export\nWrite the CSV file.\n'
  const test = '## T1 Parser test\nRound-trip a row.\n\n## T2 Export test\nCheck the exported bytes.\n'
  const tasks = [
    {
      id: 'parser', title: 'CSV parser', acceptance: ['parses a row'],
      requirement_refs: ['R1'], design_refs: ['D1'], test_refs: ['T1'],
    },
    {
      id: 'export', title: 'CSV export', acceptance: ['exports a row'], depends_on: ['parser'],
      requirement_refs: ['R1'], design_refs: ['D2'], test_refs: ['T2'],
    },
  ]
  try {
    const created = await harness.call('feature_epic_create', { title: 'CSV export', requirement }, LEAD)
    const epicId = created.epic.id
    assert.equal(epicId, 'csv-export')
    assert.equal(created.epic.status, 'requirement_draft')
    const listed = await harness.call('feature_epic_list', {}, LEAD)
    assert.equal(listed.count, 1)
    const loaded = await harness.call('feature_epic_get', { epic_id: epicId, include_docs: true }, LEAD)
    assert.match(loaded.documents.requirement, /R1 CSV parser/)
    assert.equal(loaded.documents.design, null)

    await rejectsCode(() => harness.call('feature_epic_design', {
      epic_id: epicId, expected_revision: created.epic.revision, design, test, tasks,
    }, LEAD), 'epic-not-confirmed')

    const requirementConfirmed = await harness.call('feature_requirement_confirm', {
      epic_id: epicId, expected_revision: created.epic.revision, verdict: 'confirm', answer: '需求确认',
    }, LEAD)
    assert.equal(requirementConfirmed.epic.status, 'requirement_confirmed')
    const designed = await harness.call('feature_epic_design', {
      epic_id: epicId, expected_revision: requirementConfirmed.epic.revision, design, test, tasks,
    }, LEAD)
    assert.equal(designed.epic.status, 'design_draft')
    assert.equal(designed.epic.tickets.length, 0)
    assert.deepEqual(designed.warnings, [])
    assert.equal((await harness.call('feature_list', {}, LEAD)).count, 0, 'design draft creates no tickets')

    const designChanged = await harness.call('feature_design_confirm', {
      epic_id: epicId, expected_revision: designed.epic.revision, verdict: 'changes', answer: '请补充导出的细节',
    }, LEAD)
    assert.equal(designChanged.epic.status, 'design_draft')
    assert.equal(designChanged.epic.tickets.length, 0)
    assert.equal((await harness.call('feature_list', {}, LEAD)).count, 0)

    const revised = await harness.call('feature_epic_design', {
      epic_id: epicId,
      expected_revision: designChanged.epic.revision,
      design: `${design}\nRevision after user feedback.\n`,
      test,
      tasks,
    }, LEAD)
    assert.equal(revised.epic.status, 'design_draft')
    assert.equal(revised.epic.design.version, 2)

    const confirmed = await harness.call('feature_design_confirm', {
      epic_id: epicId, expected_revision: revised.epic.revision, verdict: 'confirm', answer: '设计确认',
    }, LEAD)
    assert.equal(confirmed.epic.status, 'design_ready')
    assert.deepEqual(confirmed.tickets.map((ticket) => ticket.id), ['csv-export-parser', 'csv-export-export'])
    assert.deepEqual(confirmed.tickets[0].dependsOn, [])
    assert.deepEqual(confirmed.tickets[1].dependsOn, ['parser'])
    assert.equal(confirmed.tickets[0].epicId, epicId)
    assert.equal(confirmed.tickets[0].taskId, 'parser')
    assert.equal(confirmed.tickets[0].docs.design.sha256, revised.epic.design.sha256)
    assert.equal((await harness.call('feature_list', { epic_id: epicId }, LEAD)).count, 2)

    await rejectsCode(
      () => harness.call('feature_dispatch', { ticket_id: 'csv-export-export' }, LEAD),
      'dependencies-open',
    )

    const dispatched = await harness.call('feature_dispatch', { ticket_id: 'csv-export-parser' }, LEAD)
    assert.equal(dispatched.ticket.phase, 'developing')
    assert.match(harness.spawned.at(-1).prompt[0].text, /Documents \(read all three/)
    const owner = { id: dispatched.agent.sessionId, name: dispatched.agent.name }
    writeFileSync(join(dispatched.ticket.worktree, 'parser.txt'), 'parser\n')

    await rejectsCode(() => harness.call('feature_submit', {
      ticket_id: 'csv-export-parser', expected_revision: dispatched.ticket.revision,
      summary: 'parsed rows', self_test: 'node --test test/parser',
    }, owner), 'test-report-required')

    const submitted = await harness.call('feature_submit', {
      ticket_id: 'csv-export-parser', expected_revision: dispatched.ticket.revision,
      summary: 'parsed rows', self_test: 'node --test test/parser',
      test_report: [{ id: 'T1', result: 'pass', evidence: 'round-trip test passed' }],
    }, owner)
    assert.equal(submitted.ticket.phase, 'review_pending')
    assert.match(harness.spawned.at(-1).prompt[0].text, /feature_accept also needs evidence/)

    const designPath = dispatched.ticket.docs.design.path
    const originalDesign = readFileSync(designPath, 'utf8')
    writeFileSync(designPath, `${originalDesign}\nmanual edit\n`)
    await rejectsCode(() => harness.call('feature_get', { ticket_id: 'csv-export-parser' }, LEAD), 'doc-modified')
    writeFileSync(designPath, originalDesign)

    await rejectsCode(() => harness.call('feature_accept', {
      ticket_id: 'csv-export-parser', expected_revision: submitted.ticket.revision,
    }, LEAD), 'accept-evidence-required')
    const accepted = await harness.call('feature_accept', {
      ticket_id: 'csv-export-parser', expected_revision: submitted.ticket.revision,
      evidence: 'R1 parsed; D1 tokeniser implemented; T1 round-trip passed.',
    }, LEAD)
    assert.equal(accepted.ticket.phase, 'accepted')
    assert.match(accepted.ticket.acceptanceEvidence.evidence, /T1 round-trip passed/)

    const merged = await harness.call('feature_merge', {
      ticket_id: 'csv-export-parser', expected_revision: accepted.ticket.revision,
    }, LEAD)
    assert.equal(merged.merged, true)
    assert.equal((await harness.call('feature_epic_get', { epic_id: epicId }, LEAD)).epic.status, 'design_ready')

    const unblocked = await harness.call('feature_get', { ticket_id: 'csv-export-export' }, LEAD)
    assert.deepEqual(unblocked.epic.blockedBy, [])
    const dispatchedExport = await harness.call('feature_dispatch', { ticket_id: 'csv-export-export' }, LEAD)
    writeFileSync(join(dispatchedExport.ticket.worktree, 'export.txt'), 'a,b\n')
    const exportOwner = { id: dispatchedExport.agent.sessionId, name: dispatchedExport.agent.name }
    const submittedExport = await harness.call('feature_submit', {
      ticket_id: 'csv-export-export', expected_revision: dispatchedExport.ticket.revision,
      summary: 'exported rows', self_test: 'node --test test/export',
      test_report: [{ id: 'T2', result: 'pass', evidence: 'bytes matched' }],
    }, exportOwner)
    const acceptedExport = await harness.call('feature_accept', {
      ticket_id: 'csv-export-export', expected_revision: submittedExport.ticket.revision,
      evidence: 'R1 exported; D2 file writer implemented; T2 bytes matched.',
    }, LEAD)
    const mergedExport = await harness.call('feature_merge', {
      ticket_id: 'csv-export-export', expected_revision: acceptedExport.ticket.revision,
    }, LEAD)
    assert.equal(mergedExport.merged, true)
    assert.match(mergedExport.lead.join(' '), /is done/)
    const done = await harness.call('feature_epic_get', { epic_id: epicId }, LEAD)
    assert.equal(done.epic.status, 'done')
    assert.deepEqual((await harness.call('feature_epic_list', { status: 'done' }, LEAD)).epics.map((row) => row.id), [epicId])
  } finally {
    harness.dispose()
  }
})

test('requirement changes reopen the draft, and aborting an epic closes its task tickets', async () => {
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
    const created = await harness.call('feature_epic_create', {
      title: 'Gate test', requirement: '## R1 Thing\nDo the thing.\n',
    }, LEAD)
    const epicId = created.epic.id
    const changed = await harness.call('feature_requirement_confirm', {
      epic_id: epicId, expected_revision: created.epic.revision, verdict: 'changes', answer: '需求还要改',
    }, LEAD)
    assert.equal(changed.epic.status, 'requirement_draft')
    const updated = await harness.call('feature_requirement_update', {
      epic_id: epicId, expected_revision: changed.epic.revision,
      requirement: '## R1 Thing\nDo the thing better.\n',
    }, LEAD)
    assert.equal(updated.epic.requirement.version, 2)
    const confirmed = await harness.call('feature_requirement_confirm', {
      epic_id: epicId, expected_revision: updated.epic.revision, verdict: 'confirm', answer: '需求确认',
    }, LEAD)
    const designed = await harness.call('feature_epic_design', {
      epic_id: epicId, expected_revision: confirmed.epic.revision,
      design: '## D1 Thing\nDesign the thing.\n',
      test: '## T1 Thing\nTest the thing.\n',
      tasks: [{
        id: 'thing', title: 'Thing', acceptance: ['thing works'],
        requirement_refs: ['R1'], design_refs: ['D1'], test_refs: ['T1'],
      }],
    }, LEAD)
    const ready = await harness.call('feature_design_confirm', {
      epic_id: epicId, expected_revision: designed.epic.revision, verdict: 'confirm', answer: '设计确认',
    }, LEAD)
    const ticketId = ready.tickets[0].id
    const aborted = await harness.call('feature_epic_abort', {
      epic_id: epicId, expected_revision: ready.epic.revision, reason: 'superseded',
    }, LEAD)
    assert.equal(aborted.epic.status, 'aborted')
    assert.equal(aborted.epic.abortReason, 'superseded')
    assert.equal(aborted.tickets[0].phase, 'aborted')
    const ticket = await harness.call('feature_get', { ticket_id: ticketId }, LEAD)
    assert.equal(ticket.phase, 'aborted')
  } finally {
    harness.dispose()
  }
})

test('the panel epic-doc endpoint serves a document and flags stale content', async () => {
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
    const created = await harness.call('feature_epic_create', {
      title: 'Doc endpoint', requirement: '## R1 Thing\nDo the thing.\n',
    }, LEAD)
    const epicId = created.epic.id
    const confirmed = await harness.call('feature_requirement_confirm', {
      epic_id: epicId, expected_revision: created.epic.revision, verdict: 'confirm', answer: '需求确认',
    }, LEAD)
    await harness.call('feature_epic_design', {
      epic_id: epicId, expected_revision: confirmed.epic.revision,
      design: '## D1 Thing\nDesign the thing.\n',
      test: '## T1 Thing\nTest the thing.\n',
      tasks: [{
        id: 'thing', title: 'Thing', acceptance: ['thing works'],
        requirement_refs: ['R1'], design_refs: ['D1'], test_refs: ['T1'],
      }],
    }, LEAD)
    const handler = harness.routes[0].handler
    const request = async (url) => {
      let body = ''
      const res = { writeHead: () => {}, end: (chunk) => { body = chunk } }
      await handler({ method: 'GET', url, socket: { remoteAddress: '127.0.0.1' } }, res)
      return JSON.parse(body)
    }
    const doc = await request(`/omniagent/api/epic-doc?epicId=${epicId}&doc=design`)
    assert.match(doc.content, /D1 Thing/)
    assert.equal(doc.version, 1)
    assert.equal(doc.stale, false)
    writeFileSync(doc.path, `${doc.content}\nmanual edit\n`)
    const stale = await request(`/omniagent/api/epic-doc?epicId=${epicId}&doc=design`)
    assert.equal(stale.stale, true)
  } finally {
    harness.dispose()
  }
})
