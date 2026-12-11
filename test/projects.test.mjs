/** Project template revisioning and immutable per-session project selection. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import * as board from '../lib/board.js'
import { apply as applyBoard } from '../index.js'

function context(t) {
  const root = mkdtempSync(join(tmpdir(), 'omniagent-project-tests-'))
  const disposers = []
  t.after(() => {
    for (const dispose of disposers.reverse()) dispose()
    rmSync(root, { recursive: true, force: true })
  })
  const handlers = new Map()
  const sessions = new Map()
  const workspaces = new Map()
  const routes = []
  const ctx = {
    agents: { get: () => undefined },
    agentPresets: { presetForSession: (session) => session.header?.agentPreset ?? null },
    sessions: { get: (id) => sessions.get(id), list: () => [...sessions.values()] },
    workingDirectory: { get: (session) => workspaces.get(session.id) },
    subagents: {},
    on: (event, callback) => {
      handlers.set(event, [...(handlers.get(event) ?? []), callback])
      return () => {}
    },
    inject: (_names, callback) => { callback({ webServer: { register: (route) => { routes.push(route); return () => {} } } }); return () => {} },
    effect: (callback) => { disposers.push(callback()); return () => {} },
  }
  applyBoard(ctx, { boardFile: join(root, 'board.json'), notifyRetryMs: 60000 })
  const invoke = (event, ...args) => { for (const callback of handlers.get(event) ?? []) callback(...args) }
  function request(method, url, body) {
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
    const input = {
      method, url,
      headers: body === undefined ? {} : { host: '127.0.0.1:3080', origin: 'http://127.0.0.1:3080', 'content-type': 'application/json' },
      socket: { remoteAddress: '127.0.0.1' },
      async *[Symbol.asyncIterator]() { yield* chunks },
    }
    let status
    let result
    return routes[0].handler(input, {
      writeHead: (code) => { status = code },
      end: (value) => { result = JSON.parse(value) },
    }).then(() => ({ status, result }))
  }
  return {
    root, sessions, workspaces, invoke, request,
    selectPreset(id, preset) {
      const session = sessions.get(id)
      session.header.agentPreset = preset
      invoke('agent-preset/selected', id, preset)
    },
  }
}

const fresh = (id, preset = 'omniagent', events = []) => ({
  id,
  header: { agentPreset: preset, parentSession: undefined },
  ownEvents: () => events,
})

test('project saves validate versions, IDs, and partial role fields', () => {
  const data = board.emptyBoard({})
  const created = board.saveProject(data, { id: 'alpha', name: 'Alpha', version: 0 })
  assert.equal(created.version, 1)
  assert.equal(created.roles.developer.prompt.length > 0, true)
  const changed = board.saveProject(data, { id: 'alpha', name: 'Alpha', version: 1, roles: { developer: { model: 'model-x' } } })
  assert.equal(changed.version, 2)
  assert.equal(changed.roles.developer.model, 'model-x')
  assert.ok(changed.roles.developer.prompt)
  assert.throws(() => board.saveProject(data, { id: 'alpha', name: 'stale', version: 1 }), { code: 'project-version-conflict' })
  assert.throws(() => board.saveProject(data, { id: '__proto__', name: 'bad', version: 0 }), { code: 'invalid-project-id' })
  assert.throws(() => board.saveProject(data, { id: 'alpha', name: 'bad', version: 2, repo: {} }), { code: 'invalid-project-field' })
})

test('draft sessions can switch projects; first user input locks the captured version', async (t) => {
  const harness = context(t)
  const draft = fresh('draft')
  harness.sessions.set(draft.id, draft)
  harness.invoke('session/created', draft)
  let response = await harness.request('POST', '/omniagent/api/projects', { id: 'alpha', name: 'Alpha', version: 0, repo: '/tmp/alpha' })
  assert.equal(response.status, 200)
  const alpha = response.result.project
  response = await harness.request('POST', '/omniagent/api/session-project', { sessionId: draft.id, projectId: 'alpha' })
  assert.equal(response.status, 200)
  assert.equal(response.result.binding.project.repo, '/tmp/alpha')

  response = await harness.request('POST', '/omniagent/api/projects', { ...alpha, name: 'Alpha updated', version: 1 })
  assert.equal(response.status, 200)
  response = await harness.request('GET', `/omniagent/api/projects?session=${draft.id}`)
  assert.equal(response.result.binding.project.name, 'Alpha')
  assert.equal(response.result.binding.templateUpdated, true)
  const boardView = await harness.request('GET', `/omniagent/api/board?session=${draft.id}`)
  assert.deepEqual(boardView.result.team, { id: 'alpha', name: 'Alpha', version: 1 }, 'the board uses the session snapshot, even after the team is edited')
  response = await harness.request('POST', '/omniagent/api/session-project', { sessionId: draft.id, projectId: 'alpha' })
  assert.equal(response.result.binding.project.name, 'Alpha', 'reselecting the same project must not refresh its snapshot')

  harness.invoke('session/event', draft, { type: 'user/message', data: { content: [] } })
  response = await harness.request('POST', '/omniagent/api/session-project', { sessionId: draft.id, projectId: 'default' })
  assert.equal(response.status, 409)
  assert.equal(response.result.error, 'session-config-locked')
  response = await harness.request('POST', '/omniagent/api/projects', { id: 'alpha', name: 'stale edit', version: 1 })
  assert.equal(response.status, 409)
  assert.equal(response.result.error, 'project-version-conflict')
})

test('preset changes bind only OmniAgent sessions and never replace locked snapshots', async (t) => {
  const harness = context(t)
  const session = fresh('changing', 'standard')
  harness.sessions.set(session.id, session)
  harness.invoke('session/created', session)
  assert.equal((await harness.request('GET', '/omniagent/api/projects?session=changing')).result.binding, null)

  harness.selectPreset('changing', 'omniagent')
  let response = await harness.request('POST', '/omniagent/api/projects', { id: 'p', name: 'P', version: 0, repo: '/tmp/p' })
  assert.equal(response.status, 200)
  await harness.request('POST', '/omniagent/api/session-project', { sessionId: 'changing', projectId: 'p' })
  harness.selectPreset('changing', 'standard')
  assert.equal((await harness.request('GET', '/omniagent/api/projects?session=changing')).result.binding, null)
  harness.selectPreset('changing', 'omniagent')
  response = await harness.request('GET', '/omniagent/api/projects?session=changing')
  assert.equal(response.result.binding.projectId, 'p', 'switching modes must not erase a draft session snapshot')
  harness.invoke('session/event', session, {
    type: 'agent/inbox/spliced', data: { inserted: [{ role: 'user', source: { kind: 'user' } }] },
  })
  harness.selectPreset('changing', 'standard')
  assert.equal((await harness.request('GET', '/omniagent/api/projects?session=changing')).result.binding, null)
  harness.selectPreset('changing', 'omniagent')
  response = await harness.request('GET', '/omniagent/api/projects?session=changing')
  assert.equal(response.result.binding.locked, true)
  assert.equal(response.result.binding.projectId, 'p')
})

test('project API rejects non-Omni sessions and templates do not override private MR commands', async (t) => {
  const harness = context(t)
  harness.sessions.set('ordinary', fresh('ordinary', 'standard'))
  let response = await harness.request('POST', '/omniagent/api/projects', {
    id: 'safe', name: 'Safe', version: 0, repo: '/tmp/repo', mrCommand: 'do-not-save',
  })
  assert.equal(response.status, 200)
  assert.equal(Object.hasOwn(response.result.project, 'mrCommand'), false)
  assert.equal((await harness.request('GET', '/omniagent/api/projects?session=ordinary')).result.binding, null)
  response = await harness.request('POST', '/omniagent/api/session-project', { sessionId: 'ordinary', projectId: 'safe' })
  assert.equal(response.status, 409)
  assert.equal(response.result.error, 'unknown-session')
})

test('a team without repository paths binds to the session workspace', async (t) => {
  const harness = context(t)
  const repo = join(harness.root, 'repo')
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'test@example.com'])
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'Test'])
  writeFileSync(join(repo, 'a.txt'), 'base\n')
  execFileSync('git', ['-C', repo, 'add', '.'])
  execFileSync('git', ['-C', repo, 'commit', '-qm', 'base'])

  const draft = fresh('workspace-draft')
  harness.sessions.set(draft.id, draft)
  harness.workspaces.set(draft.id, repo)
  harness.invoke('session/created', draft)

  const response = await harness.request('GET', `/omniagent/api/projects?session=${draft.id}`)
  assert.equal(response.status, 200)
  const toplevel = execFileSync('git', ['-C', repo, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  assert.equal(response.result.binding.project.repo, toplevel)
  assert.equal(response.result.binding.project.worktreeRoot, join(toplevel, '.omniagent', 'worktrees'))
})
