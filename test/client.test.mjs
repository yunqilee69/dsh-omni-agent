/**
 * Client-module regression tests for the Session panel section and sidebar surfaces.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { emptyBoard, raiseDeliveryIncident, specify } from '../lib/board.js'

let renderedStates = []
const requested = []
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}
globalThis.fetch = async (url) => {
  requested.push(String(url))
  const target = String(url)
  return {
    ok: true,
    status: 200,
    json: async () => target.includes('/boards')
      ? { boards: [{ sessionId: 'session-a', total: 2, merged: 1, open: 1, awaitingHuman: 0 }] }
      : target.endsWith('/omniagent/api/aux')
        ? { ok: true, childId: 'session-copy', board: { tickets: [], human: [] } }
        : { tickets: [], human: [], release: { ready: false, merged: 0, total: 0 } },
  }
}
const source = readFileSync(join(import.meta.dirname, '..', 'client.js'), 'utf8')

function flattenText(node) {
  if (Array.isArray(node)) return node.map(flattenText).join(' ')
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  const resolved = typeof node.type === 'function'
    ? node.type({ ...node.props, children: node.children })
    : node
  return (resolved.children ?? []).map(flattenText).join(' ')
}

function findNode(node, predicate) {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findNode(child, predicate)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (node === null || typeof node !== 'object') return undefined
  if (predicate(node)) return node
  return findNode(node.children, predicate)
}

/** Load the client module through a stub module loader. */
function loadClient({ onStateChange = () => {} } = {}) {
  const registrations = { tabs: [], slots: [] }
  let factory
  const window = {
    __ModuleLoader__: {
      load: (entry) => { factory = entry.factory },
    },
  }
  const require = (name) => {
    if (name === 'react') {
      return {
        createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
        useState: (initial) => [renderedStates.shift() ?? (typeof initial === 'function' ? initial() : initial), (value) => onStateChange(initial, value)],
        useCallback: (fn) => fn,
        useEffect: (fn) => { fn() },
        useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
      }
    }
    if (name === '@deepseek-ai/dsh-client-locale/client') return {}
    throw new Error(`unexpected import ${name}`)
  }
  // eslint-disable-next-line no-new-func
  const run = new Function('window', 'require', `${source}\nreturn window.__ModuleLoader__.load`)
  run(window, require)
  assert.equal(typeof factory, 'function', 'the module registers a lazy factory')
  const mod = factory(require)
  return { mod, registrations }
}

/** Render the board body the official Session panel mounts for one session. */
function panelBoard(slots, t, { payload, states, props = {}, sessionId = 'session-a', preset = 'omniagent' } = {}) {
  const section = slots.find((entry) => entry.registration.name === 'conversation.session.panel.section')
  assert.ok(section, 'the Session panel section registers')
  const useSessions = (selector) => selector({
    byId: sessionId === undefined
      ? {}
      : { [sessionId]: { id: sessionId, projectionValues: { agentPreset: preset } } },
  })
  const element = section.component({ sessionId, useSessions, presentation: 'docked', dismissOverlay: () => {} })
  const boardElement = element?.type?.name === 'Board'
    ? element
    : findNode(element, (node) => node?.type?.name === 'Board')
  assert.ok(boardElement, 'the section mounts the board')
  renderedStates = states ?? (payload === undefined ? [] : [payload])
  return boardElement.type({ ...boardElement.props, t, ...props })
}

test('the client module registers the board surfaces it draws', () => {
  const { mod } = loadClient()
  assert.deepEqual(mod.inject, ['locale', 'remote', 'sessions', 'uiWorkspace', 'slots', 'sidebarRight', 'layout'])
  assert.equal(typeof mod.apply, 'function')
})

test('one conversation asks for its own board, and the overview lists every board', async () => {
  const { mod } = loadClient()
  const slots = []
  const dictionaries = []
  const opened = []
  const compacted = []
  const resources = []
  const order = []
  const addressLookups = []
  const ctx = {
    effect: (setup) => setup(),
    sessions: {
      list: { getSnapshot: () => ({ ids: ['session-a'], byId: { 'session-a': { id: 'session-a', projectionValues: { agentPreset: 'omniagent' } } } }), subscribe: () => () => {} },
      subagentAddress: (id) => {
        addressLookups.push(id)
        return { parentSessionId: 'session-a', childSessionId: id, mode: 'continuable' }
      },
      refresh: async () => { order.push('refresh') },
    },
    remote: { commands: { execute: async (childId, text) => { compacted.push([childId, text]); return { ok: true } } } },
    uiWorkspace: { openSession: (target) => { opened.push(target); order.push('openSession') } },
    locale: {
      register: (namespace, values) => { dictionaries.push({ namespace, values }); return () => {} },
      bind: (namespace) => (key, values = {}) => {
        const entry = dictionaries.find((candidate) => candidate.namespace === namespace)
        const template = entry?.values.en[key] ?? key
        return template.replace(/\{(\w+)\}/g, (match, name) => name in values ? String(values[name]) : match)
      },
    },
    sidebarRight: {
      mounted: { getSnapshot: () => 'session-a', subscribe: () => () => {} },
      openResource: (resource, options) => { resources.push([resource, options]); order.push('openResource') },
    },
    slots: {
      inject: (name, callback) => callback(),
      register: (registration, component) => { slots.push({ registration, component }); return () => {} },
    },
  }
  mod.apply(ctx)
  const t = ctx.locale.bind('omniagent.board')

  // 右栏 tab 已经不再注册：看板由中栏的窄栏和总览页两处承载
  assert.equal(slots.filter((entry) => entry.registration.name === 'sidebar.right.pane.tab').length, 0)
  requested.length = 0
  panelBoard(slots, t, { payload: { tickets: [], human: [], release: { ready: false, merged: 0, total: 0 } } })
  assert.ok(requested.includes('/omniagent/api/board?session=session-a'))

  // 辅助对话：Host 复制会话（不自动发消息）→ 以根会话地址开在右侧边栏的会话聊天标签，不压缩
  const rootChatAddress = 'dsh-resource://subagentchat/session/session-copy'
  const sidebarOpen = [[rootChatAddress, { kind: 'subagentchat', preferNewPane: true }]]
  const resetAuxObservations = () => {
    requested.length = 0
    opened.length = 0
    resources.length = 0
    order.length = 0
    addressLookups.length = 0
  }
  const auxBoard = panelBoard(slots, t, { payload: { tickets: [], human: [], release: { ready: false, merged: 0, total: 0 } } })
  const auxButton = findNode(auxBoard, (node) => node.type === 'button' && node.props['data-open-auxiliary'] !== undefined)

  assert.ok(auxButton, 'the panel offers an auxiliary conversation')
  resetAuxObservations()
  await auxButton.props.onClick()
  assert.ok(requested.some((url) => url.endsWith('/omniagent/api/aux')), 'the panel asks the Host for a context copy')
  assert.deepEqual(order, ['refresh', 'openResource'], 'the session list refreshes first, then the copy opens in the right sidebar')
  assert.deepEqual(resources, sidebarOpen, 'the copy opens as a root Session chat tab with no parent/mode query')
  assert.equal(resources[0][0].includes('?'), false, 'the sidebar address carries no subagent query string')
  assert.deepEqual(opened, [], 'the copy never replaces the main conversation area')
  assert.deepEqual(addressLookups, [], 'the copy is not resolved through sessions.subagentAddress')
  assert.deepEqual(compacted, [], 'opening a copy never compacts it, so the context stays complete')

  // 面板里的「辅助对话（副本）」列表点「打开」走同一条右侧栏路径，不会再次复制
  const auxListBoard = panelBoard(slots, t, {
    payload: {
      tickets: [], human: [], release: { ready: false, merged: 0, total: 0 },
      auxiliary: [{ id: 'session-copy', createdAt: 1 }],
    },
  })
  const auxOpen = findNode(auxListBoard, (node) => node.type === 'button' && flattenText(node).trim() === t('aux.open'))
  assert.ok(auxOpen, 'the auxiliary copies list offers an open action')
  resetAuxObservations()
  await auxOpen.props.onClick()
  assert.deepEqual(requested, [], 'reopening a listed copy does not ask the Host for another copy')
  assert.deepEqual(order, ['refresh', 'openResource'], 'a listed copy refreshes first and opens in the right sidebar too')
  assert.deepEqual(resources, sidebarOpen, 'a listed copy opens with the same query-less root Session chat address')
  assert.deepEqual(opened, [], 'a listed copy never opens in the main conversation area')
  assert.deepEqual(addressLookups, [], 'a listed copy is not resolved through sessions.subagentAddress')
  assert.deepEqual(compacted, [], 'reopening a listed copy never compacts it')


  const main = slots.find((entry) => entry.registration.name === 'main')
  const icon = slots.find((entry) => entry.registration.name === 'sidebar.panellist')
  // 会话行标记落在行尾（时间后面），不是标题前的蓝点
  const mark = slots.find((entry) => entry.registration.name === 'sidebar.session.row.trailing')
  assert.ok(mark, 'sessions with a board get a row marker')
  assert.equal(mark.registration.id, '@omniagent/omni-agent/board')
  renderedStates = []
  assert.equal(mark.component({ sessionId: 'session-a' }), null, 'a session without a cached board draws nothing')
  renderedStates = []
  const marked = mark.component({ sessionId: 'session-a' })
  assert.equal(marked, null, 'the cache starts empty, so nothing draws yet')
  assert.ok(main, 'the overview page registers into the main panel')
  assert.ok(icon, 'the overview gets a sidebar panel entry')
  assert.equal(icon.registration.id, '@omniagent/omni-agent/board')

  renderedStates = [{ loading: false, boards: [
    { sessionId: 'session-a', total: 2, merged: 1, open: 1, awaitingHuman: 0 },
    { sessionId: 'session-b', total: 1, merged: 0, open: 1, awaitingHuman: 1 },
  ] }]
  const overview = main.component({ t, openSession: (id) => opened.push(id), sessionTitle: (id) => `Title ${id}` })
  const text = flattenText(overview)
  assert.ok(text.includes('Title session-a'))
  assert.ok(text.includes('Title session-b'))
  const row = findNode(overview, (node) => node.props?.['data-board-session-id'] === 'session-b')
  row.props.onClick()
  assert.deepEqual(opened.slice(-1), ['session-b'])
})

test('the board team link opens the resolved session’s team and the picker can switch sessions', () => {
  const { mod } = loadClient()
  const slots = []
  const panels = []
  const panelListeners = new Set()
  let activePanelId = null
  const byId = {
    child: { id: 'child', projectionValues: { agentPreset: 'omniagent' } },
    parent: { id: 'parent', projectionValues: { agentPreset: 'omniagent' } },
    standard: { id: 'standard', projectionValues: { agentPreset: 'standard' } },
  }
  const sessions = { ids: Object.keys(byId), byId, phase: 'ready' }
  const layout = {
    panelInfo: {
      getSnapshot: () => ({ activePanelId }),
      subscribe: (listener) => { panelListeners.add(listener); return () => panelListeners.delete(listener) },
    },
    selectPanel: (id) => { activePanelId = id; panels.push(id); for (const listener of panelListeners) listener() },
  }
  mod.apply({
    effect: (setup) => setup(),
    sessions: { list: { getSnapshot: () => sessions, subscribe: () => () => {} } },
    sidebarRight: { mounted: { getSnapshot: () => 'child', subscribe: () => () => {} } },
    locale: { register: () => () => {}, bind: () => (key) => key },
    layout,
    slots: { inject: (_name, register) => register(), register: (registration, component) => slots.push({ registration, component }) },
  })

  const team = { id: 'alpha', name: 'Alpha', version: 2 }
  const board = panelBoard(slots, (key) => key, { payload: { sessionId: 'parent', team } })
  const link = findNode(board, (node) => node.props?.['data-open-team'] === team.id)
  assert.match(flattenText(link), /Alpha/)
  link.props.onClick()
  const panelId = '@omniagent/omni-agent/projects'
  assert.deepEqual(panels, [panelId])
  const entry = slots.find(({ registration }) => registration.name === 'sidebar.panellist' && registration.id === panelId)
  assert.ok(entry, 'team management is also available from the sidebar')

  // Leaving through a different sidebar panel clears the board-originated pin;
  // reopening team management follows the currently active conversation.
  layout.selectPanel('@omniagent/omni-agent/board')
  layout.selectPanel(panelId)
  const panel = slots.find(({ registration }) => registration.name === 'main' && registration.key === panelId)
  const props = { ...panel.registration.inject(), t: (key) => key, useSessions: (select) => select(sessions) }
  const panelEntry = panel.component(props)
  assert.equal(findNode(panelEntry, (node) => node.type === 'select').props.value, 'child')
  const header = findNode(panelEntry, (node) => node.type === 'header')
  assert.equal(header.props.style.position, 'sticky')
  const returnButton = findNode(header, (node) => node.props?.['data-return-conversation'] !== undefined)
  assert.ok(returnButton, 'the return button stays in the sticky header')
  returnButton.props.onClick()
  assert.equal(activePanelId, null, 'returning restores the normal conversation panel')
  // The return action clears the pinned team selection; reopen from the board
  // before asserting that a child click targets its resolved owner.
  link.props.onClick()
  const render = () => {
    renderedStates = []
    return panel.component(props)
  }
  // Even if the resolved owner has fallen out of the live list, keep the
  // requested id visible instead of silently showing another session.
  const temporarilyMissingSessions = {
    ids: ['child', 'standard'],
    byId: { child: byId.child, standard: byId.standard },
    phase: 'ready',
  }
  const temporarilyMissingProps = {
    ...props,
    t: (key, values) => values?.sessionId === undefined ? key : `${key}: ${values.sessionId}`,
    useSessions: (select) => select(temporarilyMissingSessions),
  }
  const temporarilyMissing = panel.component(temporarilyMissingProps)
  const missingPicker = findNode(temporarilyMissing, (node) => node.type === 'select')
  assert.equal(missingPicker.props.value, 'parent')
  assert.ok(missingPicker.children.some((option) => option?.props.value === 'parent' && option.children.includes('projects.unavailableSession: parent')))
  const missingSnapshot = findNode(temporarilyMissing, (node) => node.type?.name === 'ProjectSnapshot')
  assert.equal(missingSnapshot.props.sessionId, 'parent')

  const first = render()
  const picker = findNode(first, (node) => node.type === 'select')
  assert.equal(picker.props.value, 'parent')
  assert.deepEqual(picker.children.filter(Boolean).map((option) => option.props.value), ['child', 'parent'])
  const snapshot = findNode(first, (node) => node.type?.name === 'ProjectSnapshot')
  assert.equal(snapshot.props.sessionId, 'parent')
  const roles = Object.fromEntries(['developer', 'reviewer', 'general', 'search'].map((role) => [role, { model: `${role}-model`, prompt: `${role}-prompt` }]))
  renderedStates = [{ binding: { project: { ...team, roles }, locked: true } }]
  const text = flattenText(snapshot.type(snapshot.props))
  assert.match(text, /Alpha · v2/)
  for (const [role, { model, prompt }] of Object.entries(roles)) {
    assert.ok(text.includes(`project.${role}`))
    assert.ok(text.includes(model))
    assert.ok(text.includes(prompt))
  }
  const project = { ...team, roles }
  renderedStates = ['idle', { projects: [project], defaultProjectId: project.id, error: null }, 0, project.id]
  const withEditor = panel.component(props)
  const editor = findNode(withEditor, (node) => node.type?.name === 'ProjectEditor')
  assert.equal(editor.props.project.name, 'Alpha')
  renderedStates = []
  const form = editor.type(editor.props)
  assert.ok(findNode(form, (node) => node.type === 'input' && node.props.value === 'Alpha'))
  for (const { model, prompt } of Object.values(roles)) {
    assert.ok(findNode(form, (node) => node.type === 'input' && node.props.value === model))
    assert.ok(findNode(form, (node) => node.type === 'textarea' && node.props.value === prompt))
  }
  picker.props.onChange({ target: { value: 'child' } })
  assert.equal(findNode(render(), (node) => node.type === 'select').props.value, 'child')
})

test('team panel retries pending sessions and reports an unsuccessful refresh', async () => {
  let retryState = 'idle'
  let refreshCalls = 0
  const { mod } = loadClient({ onStateChange: (initial, value) => { if (initial === 'idle') retryState = value } })
  const slots = []
  const sessions = { ids: [], byId: {}, phase: 'pending' }
  mod.apply({
    effect: (setup) => setup(),
    sessions: {
      list: { getSnapshot: () => sessions, subscribe: () => () => {} },
      refresh: async () => { if (++refreshCalls === 2) sessions.phase = 'ready' },
    },
    sidebarRight: { mounted: { getSnapshot: () => undefined, subscribe: () => () => {} } },
    locale: { register: () => () => {}, bind: () => (key) => key },
    layout: { selectPanel: () => {} },
    slots: { inject: (_name, register) => register(), register: (registration, component) => slots.push({ registration, component }) },
  })
  const panel = slots.find(({ registration }) => registration.name === 'main' && registration.key === '@omniagent/omni-agent/projects')
  const props = { ...panel.registration.inject(), t: (key) => key, useSessions: (select) => select(sessions) }
  const render = () => {
    renderedStates = [retryState]
    return panel.component(props)
  }
  const hasText = (node, key, role) => findNode(node, (entry) => entry.props?.role === role && entry.children.includes(key))
  const retryButton = (node, key) => findNode(node, (entry) => entry.type === 'button' && entry.children.includes(key))
  const pending = render()
  assert.ok(hasText(pending, 'projects.loadingSessions', 'status'))
  const refreshing = retryButton(pending, 'projects.retrySessions').props.onClick()
  assert.equal(retryButton(render(), 'projects.retryingSessions').props.disabled, true)
  await refreshing
  const failed = render()
  assert.ok(hasText(failed, 'projects.sessionsLoadError', 'alert'))
  await retryButton(failed, 'projects.retrySessions').props.onClick()
  assert.equal(refreshCalls, 2)
  const ready = render()
  assert.equal(hasText(ready, 'projects.sessionsLoadError', 'alert'), undefined)
  assert.match(flattenText(ready), /projects.noSessions/)
})

test('a session row with a board shows a board glyph after its time', async () => {
  const { mod } = loadClient()
  const slots = []
  const dictionaries = []
  const ctx = {
    effect: (setup) => setup(),
    sessions: { list: { getSnapshot: () => ({ ids: ['session-a'], byId: { 'session-a': { id: 'session-a', projectionValues: { agentPreset: 'omniagent' } } } }), subscribe: () => () => {} }, subagentAddress: () => undefined, refresh: async () => {} },
    uiWorkspace: { openSession: () => {} },
    sidebarRight: { mounted: { getSnapshot: () => undefined, subscribe: () => () => {} }, openResource: () => {} },
    locale: {
      register: (namespace, values) => { dictionaries.push({ namespace, values }); return () => {} },
      bind: (namespace) => (key) => dictionaries.find((c) => c.namespace === namespace)?.values.en[key] ?? key,
    },
    slots: { inject: (name, callback) => callback(), register: (registration, component) => { slots.push({ registration, component }); return () => {} } },
  }
  mod.apply(ctx)
  const mark = slots.find((entry) => entry.registration.name === 'sidebar.session.row.trailing')
  renderedStates = [true]
  const drawn = mark.component({ sessionId: 'session-a' })
  assert.ok(drawn, 'a cached board draws the glyph')
  assert.equal(drawn.props['data-omniagent-mark'], '')
  assert.equal(drawn.props.style.display, 'inline-flex', 'an inline glyph, not a leading dot')
  assert.equal(drawn.props.style.width, undefined, 'the marker is no longer a 6px dot')
  assert.equal(drawn.children[0].type, 'svg')
})

test('the board localizes ticket rows and opens the matching child conversation', async () => {
  const { mod } = loadClient()
  const slots = []
  const dictionaries = []
  const activeLocale = { value: 'zh' }
  const developerAddress = { parentSessionId: 'parent-a', childSessionId: 'child-a', mode: 'continuable' }
  const reviewerAddress = { parentSessionId: 'parent-b', childSessionId: 'child-b', mode: 'unknown' }
  const addresses = new Map([['child-a', developerAddress]])
  const opened = []
  let refreshes = 0
  const ctx = {
    sessions: {
      list: { getSnapshot: () => ({ ids: ['session-a'], byId: { 'session-a': { id: 'session-a', projectionValues: { agentPreset: 'omniagent' } } } }), subscribe: () => () => {} },
      subagentAddress: (id) => addresses.get(id),
      refresh: async () => { refreshes++; addresses.set('child-b', reviewerAddress) },
    },
    uiWorkspace: { openSession: (address) => opened.push(address) },
    effect: (setup) => setup(),
    locale: {
      register: (namespace, values) => { dictionaries.push({ namespace, values }); return () => {} },
      bind: (namespace) => (key, values = {}) => {
        const entry = dictionaries.find((candidate) => candidate.namespace === namespace)
        const template = entry?.values[activeLocale.value]?.[key] ?? entry?.values.en[key] ?? key
        return template.replace(/\{(\w+)\}/g, (match, name) => name in values ? String(values[name]) : match)
      },
    },
    sidebarRight: { mounted: { getSnapshot: () => 'session-a', subscribe: () => () => {} }, openResource: () => {} },
    slots: {
      inject: (name, callback) => callback(),
      register: (registration, component) => { slots.push({ registration, component }); return () => {} },
    },
  }
  mod.apply(ctx)
  assert.equal(dictionaries.length, 1)
  assert.equal(dictionaries[0].namespace, 'omniagent.board')
  assert.equal(dictionaries[0].values.zh['phase.review_pending'], '待验收')
  assert.equal(dictionaries[0].values.en['phase.review_pending'], 'In review')
  assert.equal(dictionaries[0].values.zh['panel.refresh'], '刷新')
  assert.equal(dictionaries[0].values.zh['ticket.owner'], '开发者')
  assert.equal(dictionaries[0].values.en['panel.refresh'], 'Refresh')
  assert.deepEqual(Object.keys(dictionaries[0].values.zh).sort(), Object.keys(dictionaries[0].values.en).sort())
  const zhT = ctx.locale.bind('omniagent.board')
  const enT = (...args) => {
    const saved = activeLocale.value
    activeLocale.value = 'en'
    try { return zhT(...args) } finally { activeLocale.value = saved }
  }
  const storedBoard = emptyBoard()
  const storedTicket = specify(storedBoard, { title: 'Encoding choice', acceptance: ['Encoding is recorded'] })
  raiseDeliveryIncident(storedBoard, storedTicket.id, { role: 'reviewer', error: 'NOT_RESUMABLE' })
  const sampleBoard = {
    tickets: [{
      id: 'csv-export', title: 'Add CSV export', phase: 'review_pending', revision: 4,
      owner: 'developer-agent', ownerSessionId: 'child-a',
      createdAt: Date.UTC(2026, 11, 8, 1, 2), updatedAt: Date.UTC(2026, 11, 8, 3, 4),
      reviewer: 'reviewer-agent', reviewerSessionId: 'child-b', branch: 'feat-csv-export',
      worktree: '/repo/worktrees/feat-csv-export', mergeCommit: null, lastRejection: null,
    }],
    human: [{
      id: 'encoding-choice', title: 'Choose encoding', kind: 'decision',
      question: 'Fix the wording now, or leave it stale?',
      resumeTo: 'developing', owner: 'dev-encoding', options: ['Fix now', 'Leave stale'],
    }],
    release: { ready: false, merged: 1, total: 2 },
    epics: [{
      id: 'csv-pack', title: 'CSV package', status: 'design_draft', revision: 2,
      requirement: { version: 1 }, design: { version: 1 }, test: null,
      tasks: [{
        id: 'parser', title: 'CSV parser', ticketId: 'csv-pack-parser',
        ticketPhase: null, dependsOn: [], blockedBy: [],
      }],
      warnings: [{ code: 'uncovered-requirement', ref: 'R2' }],
      updatedAt: Date.UTC(2026, 11, 8, 4, 5),
    }],
  }
  const boardNode = panelBoard(slots, zhT, { payload: sampleBoard })
  const zhText = flattenText(boardNode)
  const enText = flattenText(panelBoard(slots, enT, { payload: sampleBoard }))
  const section = slots.find((entry) => entry.registration.name === 'conversation.session.panel.section')
  activeLocale.value = 'zh'
  assert.equal(section.registration.label(), 'OmniAgent 看板')
  activeLocale.value = 'en'
  assert.equal(section.registration.label(), 'OmniAgent board')
  activeLocale.value = 'zh'
  assert.ok(zhText.includes('已合并 1/2'))
  assert.ok(zhText.includes('待验收'))
  assert.ok(zhText.includes('待你处理'))
  assert.ok(zhText.includes('验收者'), zhText)
  assert.ok(zhText.includes('reviewer-agent'))
  assert.ok(zhText.includes('需求 / 设计 / 测试工作包'))
  assert.ok(zhText.includes('CSV package'))
  assert.ok(zhText.includes('设计待确认'))
  assert.ok(zhText.includes('CSV parser'))
  assert.ok(zhText.includes('需求项未被任务覆盖：R2'))
  const ticketNode = findNode(boardNode, (node) => node?.type?.name === 'TicketRow')
  const retried = []
  const ticketRow = ticketNode.type({ ...ticketNode.props, t: zhT, onContinue: (id) => retried.push(id) })
  assert.ok(flattenText(ticketRow).includes('2026'))
  const continueButton = findNode(ticketRow, (node) => node.type === 'button' && node.props['data-continue-ticket-id'])
  assert.ok(continueButton, 'each ticket offers a continue action')
  continueButton.props.onClick()
  assert.deepEqual(retried, ['csv-export'])
  const agentButtons = []
  findNode(ticketRow, (node) => {
    if (node.type === 'button' && node.props['data-agent-session-id']) agentButtons.push(node)
    return false
  })
  assert.equal(agentButtons.length, 2)
  await agentButtons[0].props.onClick()
  assert.deepEqual(opened, [developerAddress])
  await agentButtons[1].props.onClick()
  assert.deepEqual(opened, [developerAddress, reviewerAddress])
  assert.equal(refreshes, 1)
  assert.ok(zhText.includes('需要人工决定'))
  assert.ok(zhText.includes('开发/验收代理需要你拍板才能继续。'), zhText)
  assert.ok(zhText.includes('答复会回传给 dev-encoding'), zhText)
  assert.ok(zhText.includes('工单回到「开发中」'))
  assert.ok(enText.includes('Merged 1/2'))
  assert.ok(enText.includes('In review'))
  assert.ok(enText.includes('Waiting on you'))
  assert.ok(enText.includes('Reviewer reviewer-agent'))
  assert.ok(enText.includes('Needs a human decision'))
  assert.ok(enText.includes('A developer or reviewer agent needs your decision'))
  assert.ok(zhText.includes('Add CSV export'))
  assert.ok(zhText.includes('feat-csv-export'))
  renderedStates = [{ release: { ready: true, merged: 1, total: 2 } }]
  const finishedText = flattenText(panelBoard(slots, zhT, { payload: { release: { ready: true, merged: 1, total: 2 } } }))
  assert.ok(finishedText.includes('所有工单均已处理，其中 1 张已终止。'))
  assert.ok(!finishedText.includes('所有工单都已合并'))
  renderedStates = [{ release: { ready: true, merged: 0, total: 2 } }]
  const abortedText = flattenText(panelBoard(slots, zhT, { payload: { release: { ready: true, merged: 0, total: 2 } } }))
  assert.ok(abortedText.includes('2 张已终止'))
  assert.ok(!abortedText.includes('可准备合并请求'))
  for (const [error, expected] of [
    [{ key: 'panel.loadError' }, '无法加载看板'],
    [{ key: 'panel.httpError', params: { status: 503 } }, '看板服务返回 HTTP 503'],
  ]) {
    const text = flattenText(panelBoard(slots, zhT, { states: [{ loading: false }, error] }))
    assert.ok(text.includes(expected), text)
    assert.ok(!text.includes('还没有工单'))
  }
  renderedStates = [sampleBoard]
  const humanSection = boardNode.children.find((child) => child?.type?.name === 'Section' && child.props.title === '待你处理')
  const humanCard = humanSection.children[0]
  renderedStates = ['', '']
  const zhHumanNode = humanCard.type({ ...humanCard.props, t: zhT, onDone: () => {} })
  const zhHumanText = flattenText(zhHumanNode)
  renderedStates = ['', '']
  const enHumanNode = humanCard.type({ ...humanCard.props, t: enT, onDone: () => {} })
  const enHumanText = flattenText(enHumanNode)
  assert.ok(zhHumanText.includes('1. Fix now'), zhHumanText)
  assert.ok(zhHumanText.includes('2. Leave stale'), zhHumanText)
  assert.ok(zhHumanText.includes('答复'))
  assert.ok(zhHumanText.includes('终止工单'))
  assert.ok(enHumanText.includes('Answer'))
  assert.ok(enHumanText.includes('Abort ticket'))
  const zhInput = findNode(zhHumanNode, (node) => node.type === 'input')
  const enInput = findNode(enHumanNode, (node) => node.type === 'input')
  assert.equal(zhInput.props.placeholder, '输入你的决定…')
  assert.equal(enInput.props.placeholder, 'Your decision…')
  const diagnostic = 'cannot answer a ticket in phase merged'
  renderedStates = ['', diagnostic]
  const failedAction = humanCard.type({ ...humanCard.props, t: zhT })
  const details = findNode(failedAction, (node) => node.type === 'details' && node.props?.['data-human-error'] !== undefined)
  assert.ok(details, 'the service error is kept as expandable diagnostic detail')
  assert.equal(flattenText(details.children[0]), '查看错误详情')
  assert.ok(flattenText(details).includes(diagnostic))
  assert.ok(requested.some((url) => url === '/omniagent/api/board?session=session-a'), 'the section asks for its own board')
})

test('the panel presents the board as cards: a meter, a phase strip and collapsible groups', () => {
  const { mod } = loadClient()
  const slots = []
  const dictionaries = []
  const ctx = {
    effect: (setup) => setup(),
    sessions: { list: { getSnapshot: () => ({ ids: ['session-a'], byId: { 'session-a': { id: 'session-a', projectionValues: { agentPreset: 'omniagent' } } } }), subscribe: () => () => {} }, subagentAddress: () => undefined, refresh: async () => {} },
    uiWorkspace: { openSession: () => {} },
    sidebarRight: { mounted: { getSnapshot: () => 'session-a', subscribe: () => () => {} }, openResource: () => {} },
    locale: {
      register: (namespace, values) => { dictionaries.push({ namespace, values }); return () => {} },
      bind: (namespace) => (key, values = {}) => {
        const entry = dictionaries.find((candidate) => candidate.namespace === namespace)
        const template = entry?.values.zh[key] ?? entry?.values.en[key] ?? key
        return template.replace(/\{(\w+)\}/g, (match, name) => name in values ? String(values[name]) : match)
      },
    },
    sidebarRightTabs: { register: () => () => {} },
    slots: {
      inject: (name, callback) => callback(),
      register: (registration, component) => { slots.push({ registration, component }); return () => {} },
    },
  }
  mod.apply(ctx)
  const t = ctx.locale.bind('omniagent.board')
  const ticket = (id, phase, extra = {}) => ({
    id, title: `Ticket ${id}`, phase, revision: 1, owner: 'dev', ownerSessionId: 'child-dev',
    reviewer: 'rev', reviewerSessionId: 'child-rev', createdAt: 0, updatedAt: 0,
    branch: `feat/${id}`, worktree: `/repo/${id}`, mergeCommit: null, lastRejection: null, ...extra,
  })

  const tree = panelBoard(slots, t, {
    payload: {
      tickets: [ticket('live-ticket', 'developing'), ticket('done-ticket', 'merged', { mergeCommit: 'abcdef0123' })],
      human: [],
      release: { ready: false, merged: 1, total: 2 },
    },
  })

  const byName = (name) => {
    const found = []
    findNode(tree, (node) => { if (node?.type?.name === name) found.push(node); return false })
    return found
  }

  const meter = byName('Meter')[0]
  assert.ok(meter, 'the summary draws a merge meter')
  assert.ok(findNode(meter.type(meter.props), (node) => node.props?.['data-meter'] !== undefined))

  const distribution = byName('Distribution')[0]
  assert.ok(distribution, 'the summary draws a phase strip')
  const slices = findNode(distribution.type(distribution.props), (node) => node.props?.['data-distribution'] !== undefined)
  assert.equal(slices.children.length, 2, 'one strip segment per phase in play')

  const cards = byName('PhaseCard')
  assert.equal(cards.length, 2)
  const stateOf = (card) => {
    const rendered = card.type({ ...card.props, children: card.children })
    const toggle = findNode(rendered, (node) => node.type === 'button' && node.props?.['data-phase-toggle'] !== undefined)
    return { toggle, expanded: toggle.props['aria-expanded'], body: rendered.children.length }
  }
  const live = stateOf(cards.find((card) => card.props.label === '开发中'))
  const done = stateOf(cards.find((card) => card.props.label === '已合并'))
  assert.equal(live.expanded, true, 'work still in flight starts expanded')
  assert.equal(done.expanded, false, 'finished work starts folded')
  assert.ok(done.toggle, 'a folded group still exposes its toggle')
})

test('the board registers as a gated section of the official Session panel', () => {
  const { mod } = loadClient()
  const slots = []
  const dictionaries = []
  const ctx = {
    effect: (setup) => setup(),
    sessions: {
      list: { getSnapshot: () => ({ ids: ['session-a'], byId: {} }), subscribe: () => () => {} },
      subagentAddress: () => undefined,
      refresh: async () => {},
    },
    uiWorkspace: { openSession: () => {} },
    sidebarRight: { mounted: { getSnapshot: () => 'session-a', subscribe: () => () => {} } },
    locale: {
      register: (namespace, values) => { dictionaries.push({ namespace, values }); return () => {} },
      bind: (namespace) => (key, values = {}) => {
        const entry = dictionaries.find((candidate) => candidate.namespace === namespace)
        const template = entry?.values.zh[key] ?? entry?.values.en[key] ?? key
        return template.replace(/\{(\w+)\}/g, (match, name) => name in values ? String(values[name]) : match)
      },
    },
    sidebarRightTabs: { register: () => () => {} },
    slots: {
      inject: (name, callback) => callback(),
      register: (registration, component) => { slots.push({ registration, component }); return () => {} },
    },
  }
  mod.apply(ctx)
  const t = ctx.locale.bind('omniagent.board')

  const section = slots.find((entry) => entry.registration.name === 'conversation.session.panel.section')
  assert.ok(section, 'the board is a section of the official Session panel')
  assert.equal(section.registration.id, '@omniagent/omni-agent/board')
  assert.equal(section.registration.order, 50, 'it sits after Environment and before Change requests')
  assert.equal(section.registration.label(), 'OmniAgent 看板')
  assert.equal(dictionaries[0].values.en['panel.title'], 'OmniAgent board')

  const readsPreset = (preset, sessionId) => section.component({
    sessionId,
    useSessions: (selector) => selector({
      byId: sessionId === undefined ? {} : { [sessionId]: { id: sessionId, projectionValues: { agentPreset: preset } } },
    }),
  })
  const board = readsPreset('omniagent', 'session-a')
  assert.equal(board?.type?.name, 'Board', 'an OmniAgent Session mounts the board body')
  assert.equal(board.props.sessionId, 'session-a')

  requested.length = 0
  for (const otherPreset of ['standard', 'minimal', undefined]) {
    assert.equal(readsPreset(otherPreset, 'session-a'), null, `no section content for ${otherPreset}`)
  }
  assert.equal(readsPreset('omniagent', undefined), null, 'no Session means no board')
  assert.deepEqual(requested, [], 'other presets never mount the polling board')
})

test('the board leaves its title and collapse control to the official Session panel', () => {
  const { mod } = loadClient()
  const slots = []
  const dictionaries = []
  const ctx = {
    effect: (setup) => setup(),
    sessions: { list: { getSnapshot: () => ({ ids: ['session-a'], byId: {} }), subscribe: () => () => {} }, subagentAddress: () => undefined, refresh: async () => {} },
    uiWorkspace: { openSession: () => {} },
    sidebarRight: { mounted: { getSnapshot: () => 'session-a', subscribe: () => () => {} } },
    locale: {
      register: (namespace, values) => { dictionaries.push({ namespace, values }); return () => {} },
      bind: (namespace) => (key, values = {}) => {
        const entry = dictionaries.find((candidate) => candidate.namespace === namespace)
        const template = entry?.values.zh[key] ?? entry?.values.en[key] ?? key
        return template.replace(/\{(\w+)\}/g, (match, name) => name in values ? String(values[name]) : match)
      },
    },
    sidebarRightTabs: { register: () => () => {} },
    slots: { inject: (name, callback) => callback(), register: (registration, component) => { slots.push({ registration, component }); return () => {} } },
  }
  mod.apply(ctx)
  const t = ctx.locale.bind('omniagent.board')
  const tree = panelBoard(slots, t, {
    payload: { tickets: [], human: [], release: { ready: false, merged: 0, total: 2 } },
  })

  assert.equal(findNode(tree, (node) => node.props?.['data-rail-collapse'] !== undefined), undefined,
    'the Session panel owns the collapse control')
  assert.equal(findNode(tree, (node) => node.type === 'strong' && flattenText(node) === 'OmniAgent 看板'), undefined,
    'the Session panel owns the section title')
  const toolbar = findNode(tree, (node) => node.props?.role === 'toolbar')
  assert.ok(toolbar, 'the board keeps a compact toolbar for its own actions')
  assert.equal(toolbar.props['aria-label'], 'OmniAgent 看板')
  assert.ok(flattenText(toolbar).includes('已合并'), 'the summary count moves into the toolbar')
  assert.ok(findNode(toolbar, (node) => node.type === 'button' && node.props?.['data-open-auxiliary'] !== undefined))
  assert.ok(findNode(toolbar, (node) => node.type === 'button' && node.props?.['data-refresh'] !== undefined))
  assert.notEqual(tree.props.style.height, '100%', 'the panel scrolls the section, not the board')
  assert.notEqual(tree.props.style.overflow, 'auto')
})

test('a ticket row paints the pipeline and offers the one manual action for its phase', () => {
  const { mod } = loadClient()
  const slots = []
  const dictionaries = []
  const ctx = {
    effect: (setup) => setup(),
    sessions: { list: { getSnapshot: () => ({ ids: ['session-a'], byId: { 'session-a': { id: 'session-a', projectionValues: { agentPreset: 'omniagent' } } } }), subscribe: () => () => {} }, subagentAddress: () => undefined, refresh: async () => {} },
    uiWorkspace: { openSession: () => {} },
    sidebarRight: { mounted: { getSnapshot: () => 'session-a', subscribe: () => () => {} } },
    locale: {
      register: (namespace, values) => { dictionaries.push({ namespace, values }); return () => {} },
      bind: (namespace) => (key, values = {}) => {
        const entry = dictionaries.find((candidate) => candidate.namespace === namespace)
        const template = entry?.values.zh[key] ?? entry?.values.en[key] ?? key
        return template.replace(/\{(\w+)\}/g, (match, name) => name in values ? String(values[name]) : match)
      },
    },
    sidebarRightTabs: { register: () => () => {} },
    slots: { inject: (name, callback) => callback(), register: (registration, component) => { slots.push({ registration, component }); return () => {} } },
  }
  mod.apply(ctx)
  const t = ctx.locale.bind('omniagent.board')

  const ticket = (id, phase) => ({
    id, title: `Ticket ${id}`, phase, revision: 1, owner: 'dev', ownerSessionId: 'child-dev',
    reviewer: 'rev', reviewerSessionId: 'child-rev', createdAt: 0, updatedAt: 0,
    branch: `feat/${id}`, worktree: `/repo/${id}`, mergeCommit: null, lastRejection: null,
  })
  const board = panelBoard(slots, t, {
    payload: {
      tickets: ['specified', 'developing', 'review_pending', 'accepted', 'merged', 'aborted', 'changes_requested']
        .map((phase, index) => ticket(`t${index}`, phase)),
      human: [],
      release: { ready: false, merged: 1, total: 6 },
    },
  })
  const rows = []
  findNode(board, (node) => { if (node?.type?.name === 'TicketRow') rows.push(node); return false })

  const renderRow = (phase, handlers = {}) => {
    const row = rows.find((entry) => entry.props.ticket.phase === phase)
    assert.ok(row, `a row for ${phase}`)
    renderedStates = []
    return row.type({ ...row.props, t, ...handlers })
  }
  const actionOf = (row) => findNode(row, (node) => node.type === 'button' && node.props?.['data-ticket-action'] !== undefined)
  const segmentsOf = (row) => {
    const progress = findNode(row, (node) => node?.type?.name === 'TicketProgress')
    assert.ok(progress, 'the row paints a pipeline')
    return progress.type(progress.props).children
  }

  // 每一张单都画出 6 段流水线：绿=已完成，蓝=进行中，红=失败，灰=还没到
  const calls = []
  const developing = renderRow('developing', { onContinue: (id) => calls.push(['continue', id]) })
  const developingSegments = segmentsOf(developing)
  assert.equal(developingSegments.length, 6)
  assert.match(developingSegments[0].props.style.background, /state-success/)
  assert.match(developingSegments[1].props.style.background, /brand-primary/)
  assert.match(developingSegments[2].props.style.background, /bg-layer-2/)
  assert.equal(developingSegments[0].props.title, '待派发')

  const review = renderRow('review_pending', { onContinue: (id) => calls.push(['continue', id]) })
  assert.equal(flattenText(actionOf(review)), '唤醒验收')
  assert.equal(actionOf(review).props['data-ticket-action'], 'action.review')
  assert.equal(actionOf(review).props['data-continue-ticket-id'], 't2')
  actionOf(review).props.onClick()
  assert.deepEqual(calls, [['continue', 't2']], 'the row wakes the reviewer through the panel')

  const accepted = renderRow('accepted', { onMerge: (id) => calls.push(['merge', id]) })
  assert.equal(flattenText(actionOf(accepted)), '合并')
  assert.equal(actionOf(accepted).props['data-merge-ticket-id'], 't3')
  actionOf(accepted).props.onClick()
  assert.deepEqual(calls.at(-1), ['merge', 't3'], 'an accepted ticket merges from the panel')

  const dispatched = renderRow('specified', { onContinue: () => {} })
  assert.equal(flattenText(actionOf(dispatched)), '派发开发')
  const rework = renderRow('changes_requested', { onContinue: () => {} })
  assert.equal(flattenText(actionOf(rework)), '让开发者返工')
  assert.match(segmentsOf(rework)[1].props.style.background, /state-error/, 'a rejected ticket shows red where it stopped')

  const merged = renderRow('merged')
  assert.equal(actionOf(merged), undefined, 'a finished ticket offers no action')
  assert.ok(segmentsOf(merged).every((segment) => /state-success/.test(segment.props.style.background)))

  const aborted = renderRow('aborted')
  assert.equal(actionOf(aborted), undefined)
  assert.ok(segmentsOf(aborted).every((segment) => /state-error/.test(segment.props.style.background)))
})
