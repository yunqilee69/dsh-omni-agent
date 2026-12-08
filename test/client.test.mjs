/**
 * Client-module smoke test: the browser factory registers one right-Sidebar tab
 * type and its body without touching the DOM, so the panel wiring is checked
 * without a browser.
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
  return {
    ok: true,
    status: 200,
    json: async () => String(url).includes('/boards')
      ? { boards: [{ sessionId: 'session-a', total: 2, merged: 1, open: 1, awaitingHuman: 0 }] }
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
function loadClient() {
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
        useState: (initial) => [renderedStates.shift() ?? (typeof initial === 'function' ? initial() : initial), () => {}],
        useCallback: (fn) => fn,
        useEffect: (fn) => { fn() },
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

test('the client module registers a tab type and its body', () => {
  const { mod } = loadClient()
  assert.deepEqual(mod.inject, ['locale', 'remote', 'sessions', 'uiWorkspace', 'slots', 'sidebarRightTabs', 'sidebarRight'])
  assert.equal(typeof mod.apply, 'function')
})

test('one conversation asks for its own board, and the overview lists every board', async () => {
  const { mod } = loadClient()
  const tabs = []
  const slots = []
  const dictionaries = []
  const opened = []
  const compacted = []
  const resources = []
  const ctx = {
    effect: (setup) => setup(),
    sessions: {
      list: { getSnapshot: () => ({ byId: {} }) },
      subagentAddress: (id) => (id === 'aux-child'
        ? { parentSessionId: 'session-a', childSessionId: 'aux-child', mode: 'continuable' }
        : undefined),
      refresh: async () => {},
    },
    remote: { commands: { execute: async (childId, text) => { compacted.push([childId, text]); return { ok: true } } } },
    uiWorkspace: { openSession: (target) => opened.push(target) },
    sidebarRight: { openResource: (resource, options) => resources.push([resource, options]) },
    locale: {
      register: (namespace, values) => { dictionaries.push({ namespace, values }); return () => {} },
      bind: (namespace) => (key, values = {}) => {
        const entry = dictionaries.find((candidate) => candidate.namespace === namespace)
        const template = entry?.values.en[key] ?? key
        return template.replace(/\{(\w+)\}/g, (match, name) => name in values ? String(values[name]) : match)
      },
    },
    sidebarRightTabs: { register: (definition) => { tabs.push(definition); return () => {} } },
    slots: {
      inject: (name, callback) => callback(),
      register: (registration, component) => { slots.push({ registration, component }); return () => {} },
    },
  }
  mod.apply(ctx)
  const t = ctx.locale.bind('omniagent.board')

  const tab = slots.find((entry) => entry.registration.name === 'sidebar.right.pane.tab')
  requested.length = 0
  renderedStates = [{ tickets: [], human: [], release: { ready: false, merged: 0, total: 0 } }]
  tab.component({ ...tab.registration.inject(), t, sessionId: 'session-a' })
  assert.ok(requested.includes('/omniagent/api/board?session=session-a'))

  // 辅助对话：Host fork 子代理 → 压缩子代理 → 在右侧栏打开官方子会话聊天
  renderedStates = [{ tickets: [], human: [], release: { ready: false, merged: 0, total: 0 } }]
  const auxBoard = tab.component({ ...tab.registration.inject('session-a'), t, sessionId: 'session-a' })
  const auxButton = findNode(auxBoard, (node) => node.type === 'button' && node.props['data-open-auxiliary'] !== undefined)

  assert.ok(auxButton, 'the panel offers an auxiliary conversation')
  await auxButton.props.onClick()


  const main = slots.find((entry) => entry.registration.name === 'main')
  const icon = slots.find((entry) => entry.registration.name === 'sidebar.panellist')
  const mark = slots.find((entry) => entry.registration.name === 'sidebar.session.row.leading')
  assert.ok(mark, 'sessions with a board get a list marker')
  assert.equal(mark.registration.id, tabs[0].id)
  renderedStates = []
  assert.equal(mark.component({ sessionId: 'session-a' }), null, 'a session without a cached board draws nothing')
  assert.ok(main, 'the overview page registers into the main panel')
  assert.ok(icon, 'the overview gets a sidebar panel entry')
  assert.equal(icon.registration.id, tabs[0].id)

  renderedStates = [{ loading: false, boards: [
    { sessionId: 'session-a', total: 2, merged: 1, open: 1, awaitingHuman: 0 },
    { sessionId: 'session-b', total: 1, merged: 0, open: 1, awaitingHuman: 1 },
  ] }]
  const overview = main.component({ t, openSession: (id) => opened.push(id), sessionTitle: (id) => `Title ${id}` })
  const text = flattenText(overview)
  assert.ok(text.includes('Title session-a'))
  assert.ok(text.includes('Title session-b'))
  const row = findNode(overview, (node) => node.type === 'button' && node.props['data-board-session-id'] === 'session-b')
  row.props.onClick()
  assert.deepEqual(opened.slice(-1), ['session-b'])
})

test('the board localizes ticket rows and opens the matching child conversation', async () => {
  const { mod } = loadClient()
  const tabs = []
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
    sidebarRightTabs: { register: (definition) => { tabs.push(definition); return () => {} } },
    slots: {
      inject: (name, callback) => callback(),
      register: (registration, component) => { slots.push({ registration, component }); return () => {} },
    },
  }
  mod.apply(ctx)
  assert.equal(tabs.length, 1)
  assert.equal(tabs[0].kind, 'omniAgentBoard')
  assert.equal(tabs[0].priority, 'extension')
  assert.equal(typeof tabs[0].title(), 'string')
  assert.equal(tabs[0].title(), 'OmniAgent')
  assert.equal(tabs[0].guide.length, 1)
  assert.equal(dictionaries.length, 1)
  assert.equal(dictionaries[0].namespace, 'omniagent.board')
  assert.equal(dictionaries[0].values.zh['phase.review_pending'], '待验收')
  assert.equal(dictionaries[0].values.en['phase.review_pending'], 'In review')
  assert.equal(dictionaries[0].values.zh['panel.refresh'], '刷新')
  assert.equal(dictionaries[0].values.zh['ticket.owner'], '开发者')
  assert.equal(dictionaries[0].values.en['panel.refresh'], 'Refresh')
  const tabSlot = slots.find((entry) => entry.registration.name === 'sidebar.right.pane.tab')
  assert.ok(tabSlot, 'the tab body registers')
  assert.equal(tabSlot.registration.key, tabs[0].id, 'the body registers under the tab id')
  assert.equal(typeof tabSlot.component, 'function')
  assert.equal(tabSlot.registration.locale, 'omniagent.board')
  const injected = tabSlot.registration.inject()
  assert.equal(typeof injected.openAgent, 'function')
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
  }
  renderedStates = [sampleBoard]
  const boardNode = tabSlot.component({ ...tabSlot.registration.inject(), t: zhT })
  const zhText = flattenText(boardNode)
  renderedStates = [sampleBoard]
  const enText = flattenText(tabSlot.component({ ...tabSlot.registration.inject(), t: enT }))
  assert.ok(zhText.includes('OmniAgent 看板'))
  assert.ok(zhText.includes('已合并 1/2'))
  assert.ok(zhText.includes('待验收'))
  assert.ok(zhText.includes('待你处理'))
  assert.ok(zhText.includes('验收者'), zhText)
  assert.ok(zhText.includes('reviewer-agent'))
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
  assert.ok(enText.includes('OmniAgent board'))
  assert.ok(enText.includes('Merged 1/2'))
  assert.ok(enText.includes('In review'))
  assert.ok(enText.includes('Waiting on you'))
  assert.ok(enText.includes('Reviewer reviewer-agent'))
  assert.ok(enText.includes('Needs a human decision'))
  assert.ok(enText.includes('A developer or reviewer agent needs your decision'))
  assert.ok(zhText.includes('Add CSV export'))
  assert.ok(zhText.includes('feat-csv-export'))
  renderedStates = [{ release: { ready: true, merged: 1, total: 2 } }]
  const finishedText = flattenText(tabSlot.component({ ...tabSlot.registration.inject(), t: zhT }))
  assert.ok(finishedText.includes('所有工单均已处理，其中 1 张已终止。'))
  assert.ok(!finishedText.includes('所有工单都已合并'))
  renderedStates = [{ release: { ready: true, merged: 0, total: 2 } }]
  const abortedText = flattenText(tabSlot.component({ ...tabSlot.registration.inject(), t: zhT }))
  assert.ok(abortedText.includes('2 张已终止'))
  assert.ok(!abortedText.includes('可准备合并请求'))
  for (const [error, expected] of [
    [{ key: 'panel.loadError' }, '无法加载看板'],
    [{ key: 'panel.httpError', params: { status: 503 } }, '看板服务返回 HTTP 503'],
  ]) {
    renderedStates = [{ loading: false }, error]
    const text = flattenText(tabSlot.component({ ...tabSlot.registration.inject(), t: zhT }))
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
  const details = findNode(failedAction, (node) => node.type === 'details')
  assert.ok(details, 'the service error is kept as expandable diagnostic detail')
  assert.equal(flattenText(details.children[0]), '查看错误详情')
  assert.ok(flattenText(details).includes(diagnostic))
  assert.ok(requested.some((url) => url === '/omniagent/api/board'), 'the loose tab falls back to the whole board')
  assert.equal(tabs[0].guide[0].title(), '打开 OmniAgent 看板')
  assert.equal(tabs[0].guide[0].description(), '查看工单、验收状态和待人工处理事项。')
  activeLocale.value = 'en'
  assert.equal(tabs[0].guide[0].title(), 'Open OmniAgent board')
  assert.equal(tabs[0].guide[0].description(), 'View tickets, reviews, and items needing human attention.')
})
