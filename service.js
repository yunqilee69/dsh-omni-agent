/**
 * OmniAgent board Host row: owns the durable board, the panel API, notice
 * delivery, worktree spawning, and the merge queue. It lives in the Host so the
 * board and its panel stay available whether or not a session is in OmniAgent
 * mode; the mode itself only contributes tools through `index.js`.
 */
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { isAbsolute, join, resolve } from 'node:path'
import { homedir } from 'node:os'

import * as board from './lib/board.js'
import * as docs from './lib/docs.js'
import * as epic from './lib/epic.js'
import * as git from './lib/git.js'
import { runtime } from './lib/runtime.js'

/** Cordis plugin name. */
export const name = 'omniagent-board'

/** Host services the board needs. The web server is awaited separately. */
export const inject = ['subagents', 'agents', 'sessions', 'agentPresets', 'workingDirectory']

/**
 * Fork-seed construction over an exact prefix: copy the source events, mark the
 * inherited cut, and close an open tail with `forked` closers. Mirrors
 * `buildForkSeed` in `@deepseek-ai/dsh-session`, which is not importable from a
 * bundle that does not depend on it; a copied child owns no inbox, so its own
 * log starts with this marker and the closers.
 */
function forkSeed(events, boundary) {
  const seed = events.slice(0, boundary + 1)
  const last = seed[seed.length - 1]
  seed.push({ type: 'session/end-seed', seq: last.seq + 1, time: last.time, data: { inherited: true } })
  const open = openTail(seed)
  if (open === null) return seed
  let seq = last.seq + 2
  if (open.step !== null) seed.push({ type: 'step/end', seq: seq++, time: last.time, data: { turn: open.turn, step: open.step } })
  seed.push({ type: 'turn/end', seq, time: last.time, data: { turn: open.turn, reason: { kind: 'forked' } } })
  return seed
}

/** Cached fork-seed builder: the Harness's own when this row can resolve it. */
let forkSeedBuilder

/**
 * Build a fork seed, preferring the Harness's `buildForkSeed` so the copy keeps
 * the exact contract of an ordinary fork. A bundle has no dependency edge on
 * `@deepseek-ai/dsh-session`, so resolution can fail; the local `forkSeed`
 * above is byte-identical for the balanced and open-tail cases.
 * @returns the seed builder to use.
 */
async function resolveForkSeed() {
  if (forkSeedBuilder !== undefined) return forkSeedBuilder
  try {
    const module = await import('@deepseek-ai/dsh-session/fork')
    forkSeedBuilder = typeof module.buildForkSeed === 'function' ? module.buildForkSeed : forkSeed
  } catch {
    forkSeedBuilder = forkSeed
  }
  return forkSeedBuilder
}

/** The turn and step a prefix leaves open, or null when its tail is balanced. */
function openTail(events) {
  let turn = null
  let step = null
  for (const event of events) {
    if (event.type === 'turn/start') { turn = event.data.turn; step = null }
    else if (event.type === 'turn/end') { turn = null; step = null }
    else if (event.type === 'step/start') step = event.data.step
    else if (event.type === 'step/end') step = null
  }
  return turn === null ? null : { turn, step }
}

/** Route the child starts on: the host default selection, as an ordinary fork does. */
function defaultSelection(ctx) {
  const selection = ctx.get('agentDefaultModel')?.currentSelection()
  return selection === undefined
    ? {}
    : { provider: selection.provider, model: selection.model }
}

/**
 * Setup for a copied conversation: the same preset composition as the source
 * session, so the copy keeps that mode's tools, prompt, and model selection.
 * @param ctx - host context.
 * @param presetId - preset id recorded for the source session.
 * @returns the agent setup callback, or undefined when no preset registry is composed.
 */
async function composeAuxSetup(ctx, presetId) {
  const presets = ctx.get('agentPresets')
  if (presets === undefined) return undefined
  const resolved = (await presets.resolve(presetId)).id
  return async (agentCtx) => { await presets.mount(agentCtx, resolved) }
}

/** JSON body read from one panel request. */
async function readJson(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
}

// JSON-only writes require a same-origin browser request. Cross-origin JSON
// requests preflight, and the Origin check also covers proxied requests.
async function readProjectJson(request) {
  const origin = request.headers?.origin
  const host = request.headers?.host
  if ((origin !== undefined && origin !== `http://${host}` && origin !== `https://${host}`)
    || request.headers?.['content-type']?.split(';')[0]?.trim() !== 'application/json') {
    throw new board.BoardError('invalid-project-request', 'expected a same-origin JSON request')
  }
  const value = await readJson(request)
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new board.BoardError('invalid-project-request', 'expected a JSON object')
  }
  return value
}

/** Loopback-only gate: the panel is a local page, so nothing else may drive the board. */
function fromLoopback(request) {
  const address = request.socket?.remoteAddress ?? ''
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

/**
 * Build the board, publish it for the preset row, and keep it reachable.
 * @param ctx - host context with subagents, agents, and (usually) a web server.
 * @param config - optional branches, board file, and MR command overrides.
 */
export function apply(ctx, config = {}) {
  const configured = {
    repo: config.repo ?? '',
    baseBranch: config.baseBranch || 'develop',
    integrationBranch: config.integrationBranch || config.baseBranch || 'develop',
    worktreeRoot: config.worktreeRoot ?? '',
    boardFile: config.boardFile ?? '',
    mrCommand: config.mrCommand ?? '',
  }
  // Board state belongs beside the rest of the Harness user data, not inside a
  // workspace: one Host owns one board for every conversation it serves. Tests
  // and unusual deployments can still override the path explicitly.
  const dshHome = (process.env.DSH_HOME ?? '') !== '' ? resolve(process.env.DSH_HOME) : join(homedir(), '.dsh')
  const file = configured.boardFile !== '' ? resolve(configured.boardFile) : join(dshHome, 'omniagent', 'board.json')
  const data = board.loadBoard(file, configured)
  // The file is the record, not a copy of this process's memory: an editor, a
  // script, or a second host can rewrite it while this one runs. Every entry
  // point reloads it first, so the panel and the tools never serve a stale board
  // and a write can never quietly undo somebody else's edit.
  let stamp = board.fileStamp(file)
  /** Reload the file when another writer touched it; true when memory changed. */
  const refresh = () => {
    const current = board.fileStamp(file)
    if (current === stamp) return false
    board.adopt(data, board.loadBoard(file, configured))
    stamp = current
    return true
  }
  /** One board operation, run against whatever the file says right now. */
  const freshened = (work) => (...args) => {
    refresh()
    return work(...args)
  }
  const save = () => {
    if (board.fileStamp(file) !== stamp) {
      throw new Error(
        `omniagent: ${file} changed on disk while this change was being applied; nothing was written. `
          + 'Re-read the ticket with feature_get and retry',
      )
    }
    board.saveBoard(file, data)
    stamp = board.fileStamp(file)
  }

  const lifetime = new AbortController()
  /** The live lead agent, learned from tool calls; notices need a sender in the tree. */
  let leadAgent

  const defaultProject = () => data.projects[data.defaultProjectId] ?? data.projects[Object.keys(data.projects)[0]]
  const legacyProject = { ...data.projects.default, ...data.settings, version: 1 }

  /** Effective directory of one Session, from the live service or its header. */
  const workspaceOf = (sessionId) => {
    if (sessionId === undefined) return undefined
    const session = ctx.sessions.get(sessionId)
    if (session === undefined) return undefined
    const service = ctx.workingDirectory ?? ctx.get?.('workingDirectory')
    try {
      const directory = service?.get?.(session)
      if (typeof directory === 'string' && directory !== '') return directory
    } catch { /* fall back to the recorded original directory */ }
    const recorded = session.header?.cwd
    return typeof recorded === 'string' && recorded !== '' ? recorded : undefined
  }

  /**
   * Fill the two filesystem paths a project binding needs. They follow the
   * Session's working directory, so a conversation opened inside a repository
   * needs no directory configuration; an explicit value from an older board
   * still wins.
   */
  const deriveProject = (project, sessionId) => {
    const snapshot = board.projectSnapshot(project ?? {})
    if (!snapshot.repo && sessionId !== undefined) {
      const workspace = workspaceOf(sessionId)
      if (workspace !== undefined) snapshot.repo = git.toplevel(workspace) ?? ''
    }
    if (!snapshot.worktreeRoot && snapshot.repo) {
      snapshot.worktreeRoot = join(snapshot.repo, '.omniagent', 'worktrees')
    }
    return snapshot
  }

  const projectFor = (sessionId) => {
    const binding = sessionId === undefined ? undefined : data.sessionProjects[sessionId]
    const project = binding?.project ?? defaultProject()
    if (binding?.project?.repo && binding.project.worktreeRoot) return binding.project
    return deriveProject(project, sessionId)
  }
  const ticketProject = (ticket) => {
    if (ticket.project !== null && ticket.project !== undefined) {
      return ticket.project.repo && ticket.project.worktreeRoot
        ? ticket.project
        : deriveProject(ticket.project, ticket.sessionId)
    }
    const binding = ticket.sessionId === undefined ? undefined : data.sessionProjects[ticket.sessionId]
    if (binding?.project !== undefined) {
      return binding.project.repo && binding.project.worktreeRoot
        ? binding.project
        : deriveProject(binding.project, ticket.sessionId)
    }
    return deriveProject(legacyProject, ticket.sessionId)
  }
  const ticketLead = (ticket) => ticket.sessionId
    ? ctx.agents.get(ticket.sessionId)
    : leadAgent
  const repo = (project = defaultProject()) => {
    const value = project?.repo
    if (!value) {
      throw new Error(
        'omniagent: no git repository for this conversation. Open the conversation inside a git repository, '
          + 'or set the team repository explicitly.',
      )
    }
    return isAbsolute(value) ? value : resolve(value)
  }
  const worktreeRoot = (project = defaultProject()) => {
    const value = project?.worktreeRoot
    if (value) return resolve(value)
    return join(repo(project), '.omniagent', 'worktrees')
  }
  const integrationWorktree = (project) => {
    const repository = repo(project)
    const branch = project.integrationBranch
    const root = worktreeRoot(project)
    const key = createHash('sha256').update(`${repository}\0${branch}`).digest('hex').slice(0, 12)
    const directory = `_integration-${key}`
    const records = git.git(repository, ['worktree', 'list', '--porcelain', '-z']).split('\0\0')
    for (const record of records.slice(1)) {
      const [worktree, ...fields] = record.split('\0')
      if (!fields.includes(`branch refs/heads/${branch}`) || fields.some((field) => field.startsWith('prunable'))) continue
      const path = worktree.slice('worktree '.length)
      if (path.endsWith(`/${directory}`) || path === join(root, '_integration')) return path
    }
    return git.ensureIntegrationWorktree({ repo: repository, worktreeRoot: root, branch, path: join(root, directory) })
  }

  /** Read and hash-check the three documents frozen on a task ticket. */
  const verifyTicketDocs = (ticket) => {
    if (ticket.docs === null || ticket.docs === undefined) return
    for (const kind of docs.DOC_KINDS) {
      const ref = ticket.docs[kind]
      if (ref === null || ref === undefined) {
        throw new board.BoardError('doc-modified', `ticket ${ticket.id} has no ${kind} document snapshot`)
      }
      docs.verifyDoc(ref, docs.readDocFile(ref.path))
    }
  }

  /** Read and hash-check every document the epic has written so far. */
  const verifyEpicDocs = (record) => {
    for (const kind of docs.DOC_KINDS) {
      const ref = record[kind]
      if (ref === null || ref === undefined) continue
      docs.verifyDoc(ref, docs.readDocFile(ref.path))
    }
  }

  /** Dispatch gate for one task ticket: epic ready, docs intact, dependencies merged. */
  const assertTaskGate = (ticket) => {
    if (ticket.epicId == null) return
    const record = epic.getEpic(data, ticket.epicId)
    if (record.status !== 'design_ready') {
      throw new board.BoardError(
        'epic-not-ready',
        `epic ${record.id} is ${record.status}; task ticket ${ticket.id} cannot be dispatched`,
      )
    }
    verifyTicketDocs(ticket)
    epic.assertDispatchable(data, ticket)
  }

  /** Append the completion notice when the last task ticket of an epic merges. */
  const noteEpicDone = (ticketId, lead) => {
    const completed = epic.afterTicketMerged(data, ticketId)
    if (completed !== null) {
      lead.push(
        `[omniagent] epic ${completed.id} (${completed.title}) is done: every task ticket is merged. `
        + 'Run the integration checks from the test document on the integration branch, then call feature_release_status.',
      )
    }
    return lead
  }

  const isOmniAgentSession = (session) => session !== undefined && ctx.agentPresets.presetForSession(session) === 'omniagent'
  const admitsMessage = (event) => event.type === 'user/message'
    || (event.type === 'agent/inbox/spliced' && event.data.inserted.length > 0)
  const ensureSessionProject = (sessionId, { locked = false } = {}) => {
    const session = ctx.sessions.get(sessionId)
    if (!isOmniAgentSession(session)) {
      throw new board.BoardError('session-not-omniagent', 'project settings are only available in OmniAgent sessions')
    }
    locked ||= (session.ownEvents?.() ?? []).some(admitsMessage)
    let binding = data.sessionProjects[sessionId]
    if (binding === undefined) {
      const parentId = session?.header?.parentSession
      let parent = parentId ? data.sessionProjects[parentId] : undefined
      // A subagent Session inherits the conversation that dispatched it. Resolve
      // that binding first when startup order put the child ahead of its parent,
      // so the child does not mistake its own worktree for the repository.
      if (parent === undefined && parentId !== undefined) {
        const parentSession = ctx.sessions.get(parentId)
        if (parentSession !== undefined && isOmniAgentSession(parentSession)) {
          parent = ensureSessionProject(parentId)
        }
      }
      locked ||= parent !== undefined
      const project = parent?.project ?? defaultProject()
      binding = { projectId: project.id, project: deriveProject(project, sessionId), locked: false }
      data.sessionProjects[sessionId] = binding
    } else {
      binding.project = deriveProject(binding.project, sessionId)
    }
    if (locked) board.lockSessionProject(data, sessionId)
    return binding
  }
  const initializeSession = (session) => {
    if (!isOmniAgentSession(session)) return
    const previous = data.sessionProjects[session.id]
    const wasLocked = previous?.locked === true
    const before = previous?.project
    const binding = ensureSessionProject(session.id)
    const changedPaths = before === undefined
      || before.repo !== binding.project.repo
      || before.worktreeRoot !== binding.project.worktreeRoot
    if (previous === undefined || wasLocked !== (binding.locked === true) || changedPaths) save()
  }
  ctx.on('session/created', initializeSession)
  ctx.on('agent-preset/selected', (sessionId, preset) => {
    const session = ctx.sessions.get(sessionId)
    if (preset === 'omniagent') initializeSession(session)
  })
  ctx.on('session/event', (session, event) => {
    if (!isOmniAgentSession(session) || data.sessionProjects[session.id]?.locked) return
    if (admitsMessage(event)) {
      ensureSessionProject(session.id, { locked: true })
      save()
    }
  })
  for (const session of ctx.sessions.list()) initializeSession(session)

  /** Deliver every queued notice; a notice nobody can receive parks its ticket. */
  const flush = async (signal) => {
    refresh()
    const pending = board.pendingNotices(data)
    if (pending.length === 0) return []
    const outcomes = []
    for (const { ticketId, notice } of pending) {
      const target = notice.targetSessionId
      if (target === null || target === undefined) {
        board.ackNotice(data, ticketId, notice.id)
        const incident = board.raiseDeliveryIncident(data, ticketId, {
          role: notice.role,
          error: 'no agent is bound to that role',
        })
        outcomes.push({ ticketId, noticeId: notice.id, delivered: false, reason: 'no-target', lead: incident.lead })
        continue
      }
      try {
        const ticket = board.getTicket(data, ticketId)
        const sender = ticketLead(ticket)
        if (sender === undefined) {
          outcomes.push({ ticketId, noticeId: notice.id, delivered: false, reason: 'no-live-parent' })
          continue
        }
        await ctx.subagents.sendMessage(sender, target, [{ type: 'text', text: notice.text }], { signal })
        board.ackNotice(data, ticketId, notice.id)
        outcomes.push({ ticketId, noticeId: notice.id, delivered: true })
      } catch (error) {
        const reason = error?.code ?? error?.message ?? String(error)
        const permanent = error?.code === 'subagent/not-resumable'
          || error?.code === 'NOT_RESUMABLE'
          || error?.code === 'UNAUTHORIZED'
          || error?.code === 'subagent/unauthorized'
        board.failNotice(data, ticketId, notice.id)
        const attempts = board.getTicket(data, ticketId).outbox.find((entry) => entry.id === notice.id)?.attempts ?? 0
        // Dropping the notice is what breaks the loop: keeping an unreachable
        // target queued would re-park the ticket on every human answer.
        if (permanent || attempts >= 3) board.ackNotice(data, ticketId, notice.id)
        const ticket = board.getTicket(data, ticketId)
        const incident = ticket.phase === 'awaiting_human'
          ? { lead: [] }
          : board.raiseDeliveryIncident(data, ticketId, { role: notice.role, error: String(reason) })
        outcomes.push({ ticketId, noticeId: notice.id, delivered: false, reason: String(reason), lead: incident.lead })
      }
    }
    save()
    return outcomes
  }

  /** Start one role agent on one ticket, honouring the configured model. */
  const spawn = async (role, ticket, promptText) => {
    const project = ticketProject(ticket)
    const roleConfig = project.roles[role] ?? {}
    const agentOptions = {}
    if (roleConfig.provider) agentOptions.provider = roleConfig.provider
    if (roleConfig.model) agentOptions.model = roleConfig.model
    if (roleConfig.reasoningEffort) agentOptions.reasoningEffort = roleConfig.reasoningEffort
    ticket.spawns = (ticket.spawns ?? 0) + 1
    const slug = `${role === 'developer' ? 'dev' : 'rev'}-${ticket.id}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 26)
    const requested = ticket.spawns > 1 ? `${slug}-${ticket.spawns}` : slug
    const activation = await ctx.subagents.startActivation({
      provider: 'spawn',
      label: `${role} ${ticket.id}`,
      name: requested,
      prompt: [{ type: 'text', text: promptText }],
      parent: ticketLead(ticket),
      cwd: ticket.worktree ?? repo(project),
      signal: lifetime.signal,
      delivery: 'caller',
      ...(Object.keys(agentOptions).length === 0 ? {} : { agentOptions }),
    })
    activation.result.catch(() => {})
    return { sessionId: activation.childId, name: activation.name }
  }

  /** Ask a still-live child to continue; false when it cannot be reached. */
  const wake = async (parent, targetSessionId, text, signal) => {
    try {
      if (parent === undefined || targetSessionId === parent.id) return false
      await ctx.subagents.sendMessage(parent, targetSessionId, [{ type: 'text', text }], { signal })
      return true
    } catch {
      return false
    }
  }

  const docLines = (ticket) => {
    if (ticket.docs === null || ticket.docs === undefined) return []
    const rows = ['requirement', 'design', 'test'].map((kind) => {
      const ref = ticket.docs[kind]
      return ref === null || ref === undefined
        ? null
        : `- ${kind}: ${ref.path} (v${ref.version}, sha256 ${String(ref.sha256).slice(0, 12)})`
    }).filter(Boolean)
    const refs = ticket.taskRefs ?? { requirement: [], design: [], test: [] }
    return [
      'Documents (read all three before starting; they are the contract):',
      ...rows,
      `Your task refs: requirement ${(refs.requirement ?? []).join(', ') || '—'}; `
        + `design ${(refs.design ?? []).join(', ') || '—'}; test ${(refs.test ?? []).join(', ') || '—'}.`,
    ]
  }

  const developerPrompt = (ticket) => {
    const role = ticketProject(ticket).roles.developer ?? {}
    const criteria = ticket.acceptance.map((criterion) => `- ${criterion.id}: ${criterion.text}`).join('\n')
    return [
      role.prompt ?? '',
      '',
      `Ticket: ${ticket.id} — ${ticket.title}`,
      `Worktree (your only write scope): ${ticket.worktree}`,
      `Branch: ${ticket.branch} (based on ${ticket.baseCommit})`,
      '',
      ...docLines(ticket),
      ticket.docs ? '' : null,
      'Acceptance criteria:',
      criteria,
      ticket.files.length > 0 ? `Expected file scope: ${ticket.files.join(', ')}` : '',
      '',
      `Start by calling feature_get with ticket_id="${ticket.id}" to read the current revision.`,
      'Work inside the worktree only, then call feature_submit with ticket_id, expected_revision (the revision you just read), '
        + 'a one-paragraph summary, and the exact self-test command you ran with its result. '
        + 'Commit your work if you like; the board also commits anything left uncommitted at submit time.',
      ticket.docs
        ? 'This is a task ticket: feature_submit also requires test_report: [{ id, result, evidence }] covering every test ref.'
        : null,
      'If the work cannot be finished without a human decision, call feature_escalate with a precise question.',
    ].filter((line) => line !== null && line !== undefined && line !== '').join('\n')
  }

  const reviewerPrompt = (ticket) => {
    const role = ticketProject(ticket).roles.reviewer ?? {}
    const criteria = ticket.acceptance.map((criterion) => `- ${criterion.id}: ${criterion.text}`).join('\n')
    return [
      role.prompt ?? '',
      '',
      `Ticket under review: ${ticket.id} — ${ticket.title}`,
      `Worktree: ${ticket.worktree}`,
      `Branch: ${ticket.branch}; review the diff against ${ticket.baseCommit}.`,
      '',
      ...docLines(ticket),
      ticket.docs ? '' : null,
      'Acceptance criteria:',
      criteria,
      '',
      `Call feature_get with ticket_id="${ticket.id}" first. Inspect the diff and, when the project supports it, run the tests.`,
      'Judge every criterion. If all hold, call feature_accept with the current expected_revision.',
      'If any fails, call feature_reject with those criterion ids and concrete evidence (command output, file and line, or missing behaviour).',
      ticket.docs
        ? 'For a task ticket, feature_accept also needs evidence covering all three documents, and the latest test_report must be all pass. '
          + 'feature_reject may add doc_failures: [{ doc, ref, evidence }] plus the failed criterion ids.'
        : null,
      'You may not edit code and you may not accept work you wrote.',
    ].filter((line) => line !== null && line !== undefined && line !== '').join('\n')
  }

  // One writer at a time touches the integration branch.
  let mergeChain = Promise.resolve()
  const serialized = (work) => {
    const next = mergeChain.then(work, work)
    mergeChain = next.then(() => undefined, () => undefined)
    return next
  }

  /**
   * The conversation whose board a viewer should see. A ticket records the agent
   * Session of its owner and reviewer, so opening a developer's or reviewer's
   * conversation still finds the board that holds the ticket instead of an empty
   * one.
   */
  const boardSessionOf = (sessionId) => {
    if (sessionId === undefined) return undefined
    if (board.listTickets(data, { sessionId }).length > 0) return sessionId
    const linked = board.listTickets(data).find((ticket) =>
      ticket.owner?.sessionId === sessionId || ticket.reviewer?.sessionId === sessionId)
    return linked?.sessionId ?? sessionId
  }

  /**
   * The project binding one conversation carries, for the project panel.
   */
  const projectPayload = (sessionId) => {
    const binding = data.sessionProjects[sessionId]
    if (binding === undefined) return null
    const { mrCommand, ...project } = board.projectSnapshot(binding.project)
    return {
      sessionId,
      locked: binding.locked,
      projectId: binding.projectId,
      project,
      templateVersion: data.projects[binding.projectId]?.version ?? null,
      templateUpdated: (data.projects[binding.projectId]?.version ?? 0) > (binding.project?.version ?? 0),
      defaultProjectId: data.defaultProjectId,
    }
  }

  const panelPayload = (requestedSessionId) => {
    refresh()
    // A subagent conversation resolves to the board that owns its ticket, and
    // that board's project supplies the settings the panel reads.
    const sessionId = boardSessionOf(requestedSessionId)
    const activeProject = projectFor(sessionId)
    const boundProject = data.sessionProjects[sessionId]?.project
    return {
      settings: {
        repo: activeProject.repo,
        baseBranch: activeProject.baseBranch,
        integrationBranch: activeProject.integrationBranch,
        worktreeRoot: activeProject.worktreeRoot,
        mrCommand: activeProject.mrCommand,
        boardFile: file,
      },
      roles: activeProject.roles,
      team: boundProject === undefined ? null : {
        id: boundProject.id, name: boundProject.name, version: boundProject.version ?? 1,
      },
      sessionId: sessionId ?? null,
      requestedSessionId: requestedSessionId ?? null,
      auxiliary: board.listAux(data, sessionId),
      release: board.releaseStatus(data, sessionId),
      epics: epic.listEpics(data, { sessionId }).map((record) => {
        const view = epic.viewEpic(data, record)
        return {
          id: view.id,
          title: view.title,
          status: view.status,
          revision: view.revision,
          requirement: view.requirement,
          design: view.design,
          test: view.test,
          tasks: view.tasks,
          warnings: view.warnings,
          abortReason: view.abortReason,
          createdAt: view.createdAt,
          updatedAt: view.updatedAt,
        }
      }),
      human: board.humanQueue(data, sessionId).map((ticket) => ({
        id: ticket.id,
        title: ticket.title,
        question: ticket.human?.question ?? '',
        options: ticket.human?.options ?? [],
        kind: ticket.human?.kind ?? 'decision',
        owner: ticket.owner?.name ?? null,
        resumeTo: ticket.human?.resumeTo ?? null,
        revision: ticket.revision,
      })),
      tickets: board.listTickets(data, { sessionId }).map((ticket) => ({
        id: ticket.id,
        title: ticket.title,
        phase: ticket.phase,
        revision: ticket.revision,
        owner: ticket.owner?.name ?? null,
        ownerSessionId: ticket.owner?.sessionId ?? null,
        reviewer: ticket.reviewer?.name ?? null,
        reviewerSessionId: ticket.reviewer?.sessionId ?? null,
        branch: ticket.branch,
        worktree: ticket.worktree,
        acceptance: ticket.acceptance,
        epicId: ticket.epicId ?? null,
        taskId: ticket.taskId ?? null,
        dependsOn: ticket.dependsOn ?? [],
        docs: ticket.docs ?? null,
        taskRefs: ticket.taskRefs ?? null,
        acceptanceEvidence: ticket.acceptanceEvidence ?? null,
        blockedBy: ticket.epicId ? epic.dependencyBlockers(data, ticket) : [],
        pendingNotices: ticket.outbox.length,
        mergeCommit: ticket.mergeCommit,
        lastSubmission: ticket.submissions.at(-1) ?? null,
        lastRejection: ticket.rejections.at(-1) ?? null,
        history: ticket.history.slice(-6),
      })),
    }
  }

  /** One row per conversation that owns at least one ticket. */
  const boardSummaries = () => {
    refresh()
    const bySession = new Map()
    for (const ticket of board.listTickets(data)) {
      const key = ticket.sessionId ?? null
      const row = bySession.get(key) ?? { sessionId: key, total: 0, merged: 0, open: 0, awaitingHuman: 0, updatedAt: 0 }
      row.total += 1
      row.updatedAt = Math.max(row.updatedAt, ticket.updatedAt)
      if (ticket.phase === 'merged' || ticket.phase === 'aborted') row.merged += 1
      else row.open += 1
      if (ticket.phase === 'awaiting_human') row.awaitingHuman += 1
      bySession.set(key, row)
    }
    return [...bySession.values()].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /**
   * One auxiliary conversation: a session copy that inherits the current
   * context and sends nothing. `ctx.subagents.startActivation` is not used on
   * purpose: DSH's subagent API admits an initial prompt into the child's inbox
   * and wakes it, so every auxiliary chat would open with an unsolicited turn.
   * A copied session has no inbox, so the child stays idle until the user
   * writes. It is an ordinary session (not a subagent child) so the panel opens
   * it as a normal chat.
   */
  const startAux = async ({ sessionId, signal }) => {
    refresh()
    const agent = ctx.agents.get(sessionId)
    if (agent === undefined) {
      const error = new Error('该会话当前没有在运行的智能体，无法开辅助对话')
      error.code = 'session-not-live'
      throw error
    }
    const sessions = ctx.get('sessions')
    if (sessions === undefined) {
      const error = new Error('当前 Host 没有会话存储，无法复制上下文')
      error.code = 'sessions-unavailable'
      throw error
    }
    const source = sessions.get(sessionId) ?? agent.session
    // Durable first: the copy is built from the live log, so anything appended
    // since the last checkpoint must land before the child adopts the prefix.
    await sessions.flush?.(agent.session)
    const events = agent.session.snapshotEvents()
    // Copy through the last completed turn, as a fork does, so an in-flight turn
    // never leaks a half-written step into the copy.
    const end = events.findLastIndex((event) => event.type === 'turn/end')
    const presetId = ctx.get('agentPresets')?.presetForSession(source)
    const buildSeed = await resolveForkSeed()
    const childId = `session-${randomUUID()}`
    await ctx.agents.create({
      sessionId: childId,
      ...(end < 0 ? {} : { seed: buildSeed(events, end), inheritedEventCount: end + 1 }),
      meta: {
        ...(source.header.cwd === undefined ? {} : { cwd: source.header.cwd }),
        parentSession: sessionId,
        isSeeded: end >= 0,
        ...(presetId === undefined || presetId === null ? {} : { agentPreset: presetId }),
      },
      agentOptions: defaultSelection(ctx),
      setup: await composeAuxSetup(ctx, presetId),
      signal: signal ?? lifetime.signal,
    })
    // Same workspace as the source, so the copy is listed and reopenable like
    // any other session; the panel still tracks it as an auxiliary conversation.
    const workspaces = ctx.get('workspaceRegistry')
    const workspace = workspaces?.list().find((candidate) => candidate.sessionIds.includes(sessionId))
    if (workspace !== undefined) {
      try {
        await workspace.attachSession(childId)
      } catch { /* the copy still opens even when the workspace refuses it */ }
    }
    // The created agent's loop is owned by the agent registry; this row only
    // records the identity, so a restart resumes it like any other session.
    board.recordAux(data, sessionId, childId)
    save()
    return { childId }
  }

  const userActor = { sessionId: 'user', name: 'you (panel)', isLead: true }

  /** Everything the preset row's tools and the panel route need. */
  const api = {
    file,
    /** Record the live lead agent a transition learned about. */
    setLead(agent) {
      try {
        const root = ctx.subagents.rootOf(agent)
        if (root !== undefined) leadAgent = root
      } catch { /* a child without a live root leaves the recorded lead in place */ }
      return leadAgent
    },
    specify: freshened((input) => {
      const project = input.sessionId ? ensureSessionProject(input.sessionId, { locked: true }).project : defaultProject()
      const ticket = board.specify(data, { ...input, project })
      save()
      return board.view(ticket)
    }),
    createEpic: freshened(({ title, requirement, sessionId, actor }) => {
      const resolvedSession = sessionId ?? leadAgent?.id
      const project = resolvedSession !== undefined
        ? ensureSessionProject(resolvedSession, { locked: true }).project
        : defaultProject()
      const record = epic.createEpic(data, {
        title,
        requirement,
        sessionId: resolvedSession ?? null,
        project,
        actor,
      })
      save()
      return { epic: epic.viewEpic(data, record) }
    }),
    getEpic: freshened(({ epicId, includeDocs = false }) => {
      const record = epic.getEpic(data, epicId)
      verifyEpicDocs(record)
      const view = epic.viewEpic(data, record)
      if (includeDocs !== true) return { epic: view }
      const documents = {}
      for (const kind of docs.DOC_KINDS) {
        const ref = record[kind]
        documents[kind] = ref === null || ref === undefined ? null : docs.readDocFile(ref.path)
      }
      return { epic: view, documents }
    }),
    listEpics: freshened(({ sessionId, status } = {}) => {
      const epics = epic.listEpics(data, { sessionId, status }).map((record) => ({
        ...epic.epicSummary(data, record),
        revision: record.revision,
        updatedAt: record.updatedAt,
      }))
      return { epics, count: epics.length }
    }),
    updateRequirement: freshened(({ epicId, expectedRevision, requirement, actor }) => {
      const record = epic.updateRequirement(data, epicId, expectedRevision, requirement, actor)
      save()
      return { epic: epic.viewEpic(data, record) }
    }),
    confirmRequirement: freshened(({ epicId, expectedRevision, verdict, answer, actor }) => {
      const record = epic.confirmRequirement(data, epicId, expectedRevision, { verdict, answer, actor })
      save()
      return { epic: epic.viewEpic(data, record) }
    }),
    designEpic: freshened(({ epicId, expectedRevision, design, test, tasks, actor }) => {
      const result = epic.designDraft(data, epicId, expectedRevision, { design, test, tasks }, actor)
      save()
      return { epic: epic.viewEpic(data, result.epic), warnings: result.warnings }
    }),
    confirmDesign: freshened(({ epicId, expectedRevision, verdict, answer, actor }) => {
      if (verdict === 'confirm') verifyEpicDocs(epic.getEpic(data, epicId))
      const record = epic.confirmDesign(data, epicId, expectedRevision, { verdict, answer, actor })
      const ticketIds = [...record.tickets]
      if (verdict === 'confirm') {
        const snapshot = epic.docsSnapshot(record)
        for (const task of record.tasks) {
          board.specify(data, {
            id: task.ticketId,
            title: task.title,
            acceptance: task.acceptance,
            files: task.files,
            sessionId: record.sessionId,
            project: record.project,
            epicId: record.id,
            taskId: task.id,
            dependsOn: task.dependsOn,
            docs: snapshot,
            taskRefs: {
              requirement: task.requirementRefs,
              design: task.designRefs,
              test: task.testRefs,
            },
            docIds: {
              requirement: [...record.docIds.requirement],
              design: [...record.docIds.design],
              test: [...record.docIds.test],
            },
          })
        }
      }
      save()
      return {
        epic: epic.viewEpic(data, record),
        tickets: ticketIds.map((id) => board.view(board.getTicket(data, id))),
        lead: verdict === 'confirm' ? [`epic ${record.id} design confirmed: ${ticketIds.length} task ticket(s) created`] : [],
      }
    }),
    abortEpic: freshened(({ epicId, expectedRevision, reason, actor }) => {
      const record = epic.getEpic(data, epicId)
      if (epic.TERMINAL.has(record.status)) {
        throw new board.BoardError('epic-terminal', `epic ${record.id} is already ${record.status}`)
      }
      const lead = []
      for (const ticketId of [...record.tickets]) {
        const ticket = board.getTicket(data, ticketId)
        if (['merged', 'aborted'].includes(ticket.phase)) continue
        const result = board.transition(data, ticket.id, 'abort', {
          actor,
          expectedRevision: ticket.revision,
          payload: { reason: `epic ${record.id} aborted${reason ? `: ${reason}` : ''}` },
        })
        lead.push(...(result.lead ?? []))
      }
      const aborted = epic.abortEpic(data, epicId, expectedRevision, reason, actor)
      save()
      return {
        epic: epic.viewEpic(data, aborted),
        tickets: record.tickets.map((id) => board.view(board.getTicket(data, id))),
        lead,
      }
    }),
    get: freshened((id) => {
      const ticket = board.getTicket(data, id)
      if (ticket.epicId != null) verifyTicketDocs(ticket)
      const view = board.view(ticket)
      if (ticket.epicId != null) {
        const record = epic.getEpic(data, ticket.epicId)
        view.epic = {
          id: record.id,
          title: record.title,
          status: record.status,
          taskId: ticket.taskId,
          dependsOn: ticket.dependsOn ?? [],
          requirementRefs: ticket.taskRefs?.requirement ?? [],
          designRefs: ticket.taskRefs?.design ?? [],
          testRefs: ticket.taskRefs?.test ?? [],
          docs: ticket.docs ?? null,
          blockedBy: epic.dependencyBlockers(data, ticket),
          designConfirmedAt: record.design?.confirmedAt ?? null,
        }
      }
      return view
    }),
    list: freshened((filter = {}) => board.listTickets(data, filter).map((ticket) => board.view(ticket))),
    transition: freshened((id, action, options) => {
      const ticket = board.getTicket(data, id)
      if (ticket.epicId != null) {
        if (action === 'claim') assertTaskGate(ticket)
        if (['accept', 'reject', 'submit'].includes(action)) verifyTicketDocs(ticket)
      }
      const result = board.transition(data, id, action, options)
      const lead = [...(result.lead ?? [])]
      if (action === 'merge_ok') noteEpicDone(id, lead)
      save()
      return { ticket: board.view(result.ticket), lead }
    }),
    bindReviewer: freshened((id, reviewer) => {
      const ticket = board.bindReviewer(data, id, reviewer)
      save()
      return board.view(ticket)
    }),
    view: freshened((id) => board.view(board.getTicket(data, id))),
    /**
     * Commit whatever the developer left behind, record the submission, and
     * start the reviewer. The lead is not asked to dispatch one, so a finished
     * developer turn does not need another lead turn to move the ticket on.
     */
    submit: freshened(async ({ ticketId, expectedRevision, actor, summary, selfTest, testReport }) => {
      const ticket = board.getTicket(data, ticketId)
      if (ticket.epicId != null) {
        verifyTicketDocs(ticket)
        board.validateTestReport(ticket, testReport)
      }
      let commit = null
      if (ticket.worktree !== null) {
        const made = git.commitWorktree({
          worktree: ticket.worktree,
          message: `${ticket.id}: ${String(summary).split('.')[0] ?? ticket.id}`,
        })
        commit = made.commit
      }
      const result = board.transition(data, ticketId, 'submit', {
        actor,
        expectedRevision,
        payload: { summary, selfTest, commit, testReport },
      })
      save()
      if (result.ticket.phase !== 'review_pending') {
        return { ticket: board.view(result.ticket), commit, lead: result.lead }
      }
      try {
        const dispatched = await api.dispatch({ ticketId, role: 'reviewer', signal: lifetime.signal })
        return {
          ticket: dispatched.ticket,
          commit,
          agent: dispatched.agent,
          lead: [...(result.lead ?? []), ...(dispatched.lead ?? [])],
        }
      } catch (error) {
        // Without a reviewer the ticket would wait forever, so park it where the
        // user can see it and start one from the panel.
        const incident = board.raiseDeliveryIncident(data, ticketId, {
          role: 'reviewer',
          error: `submitted work has no reviewer and none could be started: ${String(error?.message ?? error)}`,
        })
        save()
        return {
          ticket: board.view(board.getTicket(data, ticketId)),
          commit,
          lead: [...(result.lead ?? []), ...incident.lead],
        }
      }
    }),
    /** Record the human decision on a parked ticket. */
    answer: freshened(({ ticketId, answer, verdict, actor }) => {
      const ticket = board.getTicket(data, ticketId)
      const result = board.transition(data, ticketId, 'answer', {
        actor,
        expectedRevision: ticket.revision,
        payload: { answer, verdict },
      })
      save()
      return { ticket: board.view(result.ticket), lead: result.lead }
    }),
    flush,
    dispatch: freshened(async ({ ticketId, role, signal }) => {
      const ticket = board.getTicket(data, ticketId)
      const project = ticketProject(ticket)
      const parent = ticketLead(ticket)
      if (parent === undefined) throw new Error('no live parent agent for this ticket')
      if (ticket.epicId != null) {
        if (role === 'reviewer') verifyTicketDocs(ticket)
        else assertTaskGate(ticket)
      }
      if (role === 'reviewer') {
        const bound = ticket.reviewer
        // sendMessage can also restore a continuable child that is not resident.
        if (bound !== null && bound.name !== 'lead' && bound.sessionId !== parent.id) {
          const woke = await wake(parent, bound.sessionId, `[omniagent] ticket ${ticket.id} needs your review again.`, signal)
          if (woke) {
            return {
              ticket: board.view(ticket),
              agent: { name: bound.name, sessionId: bound.sessionId, role },
              lead: [`ticket ${ticket.id} already has reviewer ${bound.name}; it was woken instead of respawned`],
            }
          }
        }
        const agent = await spawn('reviewer', ticket, reviewerPrompt(ticket))
        if (bound === null) board.bindReviewer(data, ticket.id, agent)
        else board.rebindReviewer(data, ticket.id, agent)
        save()
        return {
          ticket: board.view(board.getTicket(data, ticket.id)),
          agent: { ...agent, role },
          ...(bound === null ? {} : { lead: [`ticket ${ticket.id} reviewer ${bound.name} was replaced by ${agent.name}`] }),
        }
      }

      if (!['specified', 'changes_requested'].includes(ticket.phase)) {
        throw new Error(`cannot dispatch a ticket in phase ${ticket.phase}`)
      }
      if (ticket.owner !== null) {
        const woke = await wake(
          parent,
          ticket.owner.sessionId,
          `[omniagent] ticket ${ticket.id} is yours again (phase ${ticket.phase}). `
            + `Call feature_get, then feature_claim with the current revision to reopen ${ticket.worktree}, `
            + 'make the fix, and call feature_submit again.',
          signal,
        )
        if (woke) {
          return {
            ticket: board.view(ticket),
            agent: { name: ticket.owner.name, sessionId: ticket.owner.sessionId, role },
            lead: [`ticket ${ticket.id} already had owner ${ticket.owner.name}; it was woken instead of respawned`],
          }
        }
      }

      if (ticket.branch === null) {
        const branch = `feat-${ticket.id}`
        const base = project.integrationBranch
        const root = worktreeRoot(project)
        const worktree = join(root, branch)
        git.createWorktree({ repo: repo(project), worktreeRoot: root, branch, path: worktree, base })
        board.bindWorktree(data, ticket.id, { branch, worktree, baseCommit: git.revParse(repo(project), base) })
        save()
      }
      const refreshed = board.getTicket(data, ticket.id)
      const agent = await spawn('developer', refreshed, developerPrompt(refreshed))
      board.transition(data, refreshed.id, 'claim', {
        actor: { sessionId: agent.sessionId, name: agent.name, isLead: false },
        expectedRevision: refreshed.revision,
      })
      save()
      return { ticket: board.view(board.getTicket(data, ticket.id)), agent: { ...agent, role } }
    }),
    /**
     * Start a helper agent on one ad-hoc task. The board is untouched: the helper
     * reads, edits, or researches and then reports back, which keeps the lead's
     * own context small enough to stay sharp over a long run.
     */
    delegate: freshened(async ({ role, task, signal }) => {
      if (!board.HELPER_ROLES.includes(role)) {
        throw new Error(`cannot delegate to role ${role}; use ${board.HELPER_ROLES.join(' or ')}`)
      }
      const project = projectFor(leadAgent?.id)
      const roleConfig = project?.roles?.[role] ?? {}
      const agentOptions = {}
      if (roleConfig.provider) agentOptions.provider = roleConfig.provider
      if (roleConfig.model) agentOptions.model = roleConfig.model
      if (roleConfig.reasoningEffort) agentOptions.reasoningEffort = roleConfig.reasoningEffort
      const activation = await ctx.subagents.startActivation({
        provider: 'spawn',
        label: `${role} task`,
        name: `${role}-${Date.now().toString(36).slice(-4)}`,
        prompt: [{ type: 'text', text: `${roleConfig.prompt ?? ''}\n\nTask:\n${task}`.trim() }],
        ...(leadAgent === undefined ? {} : { parent: leadAgent }),
        ...(project?.repo ? { cwd: repo(project) } : {}),
        signal: signal ?? lifetime.signal,
        delivery: 'caller',
        ...(Object.keys(agentOptions).length === 0 ? {} : { agentOptions }),
      })
      activation.result.catch(() => {})
      return { role, agent: { sessionId: activation.childId, name: activation.name } }
    }),
    merge: freshened(({ ticketId, expectedRevision, actor }) => {
      return serialized(async () => {
        const started = board.transition(data, ticketId, 'merge_start', { actor, expectedRevision })
        save()
        const ticket = started.ticket
        const project = ticketProject(ticket)
        const current = () => board.getTicket(data, ticket.id).revision
        /**
         * `merging` is only legal as a moment inside this call. Any failure
         * before the terminal transition would leave a durable phase that no
         * tool can act on, so every escape path puts the ticket back first.
         */
        const restore = (error, advice = '') => {
          const stranded = board.getTicket(data, ticketId)
          if (stranded.phase !== 'merging') return error
          board.transition(data, ticketId, 'merge_fail', { actor, expectedRevision: stranded.revision })
          save()
          const wrapped = new Error(`${String(error?.message ?? error)}${advice}`)
          wrapped.code = error?.code ?? 'merge-failed'
          return wrapped
        }
        try {
          if (ticket.branch === null) throw new Error(`ticket ${ticket.id} has no branch to merge`)
          const ahead = git.commitsAhead(repo(project), ticket.baseCommit, ticket.branch)
          if (ahead.length === 0) {
            throw new Error(
              `ticket ${ticket.id} has no commits on ${ticket.branch} beyond ${String(ticket.baseCommit).slice(0, 12)}; `
              + 'the work was never committed, so there is nothing to merge',
            )
          }
          let integration
          try {
            integration = integrationWorktree(project)
          } catch (error) {
            throw restore(
              error,
              ` — ticket ${ticketId} is back to accepted; free the integration worktree `
                + 'and call feature_merge again',
            )
          }
          const result = git.mergeBranch({
            worktree: integration,
            branch: ticket.branch,
            message: `${ticket.id}: ${ticket.title}`,
          })
          if (result.ok) {
            const done = board.transition(data, ticket.id, 'merge_ok', {
              actor,
              expectedRevision: current(),
              payload: { commit: result.commit },
            })
            const lead = noteEpicDone(ticket.id, [...(done.lead ?? [])])
            save()
            return {
              ticket: board.view(done.ticket),
              merged: true,
              commit: result.commit,
              head: git.headOf(integration),
              lead,
            }
          }
          const failed = board.transition(data, ticket.id, 'merge_fail', { actor, expectedRevision: current() })
          const incident = board.raiseDeliveryIncident(data, ticket.id, {
            role: 'integration branch',
            error: `merge conflict, branch restored to ${String(result.head).slice(0, 12)}: ${result.reason.split('\n')[0] ?? ''}`,
          })
          save()
          return {
            ticket: board.view(board.getTicket(data, ticket.id)),
            merged: false,
            commit: null,
            head: result.head ?? null,
            reason: result.reason,
            lead: [...failed.lead, ...incident.lead],
          }
        } catch (error) {
          throw restore(error)
        }
      })
    }),
    release: freshened((createMr = false, sessionId, epicId) => {
      const project = projectFor(sessionId)
      const status = board.releaseStatus(data, sessionId, epicId)
      let head = null
      let log = []
      try {
        const integration = integrationWorktree(project)
        head = git.headOf(integration)
        log = git.log(integration, `${project.baseBranch}..HEAD`)
      } catch { /* nothing merged yet, or no repository configured */ }
      const title = `Merge ${project.integrationBranch} into ${project.baseBranch}: ${status.merged} merged ticket(s)`
      const body = [
        '## Tickets',
        ...status.tickets.map((ticket) => `- **${ticket.id}** — ${ticket.phase}${ticket.mergeCommit ? ` (${ticket.mergeCommit.slice(0, 12)})` : ''}\n  - self-test: ${ticket.selfTest || '—'}\n  - ${ticket.summary || '—'}`),
        '',
        '## Commits',
        ...log.map((line) => `- ${line}`),
      ].join('\n')
      let output = null
      if (createMr === true && status.ready && project.mrCommand) {
        try {
          output = execFileSync('bash', ['-lc', project.mrCommand], { cwd: repo(project), encoding: 'utf8' }).trim()
        } catch (error) {
          output = `failed: ${String(error.stderr ?? error.message).trim()}`
        }
      }
      return { ...status, head, title, body, command: project.mrCommand || null, output }
    }),
    configure: freshened((args, sessionId) => {
      const binding = ensureSessionProject(sessionId)
      const template = data.projects[binding.projectId]
      if (Object.keys(args).length === 0) {
        return { settings: { ...binding.project, boardFile: file }, locked: binding.locked }
      }
      const settings = board.projectSnapshot(template)
      if (args.repo !== undefined) settings.repo = args.repo
      if (args.worktree_root !== undefined) settings.worktreeRoot = args.worktree_root
      if (args.base_branch !== undefined) settings.baseBranch = args.base_branch
      if (args.integration_branch !== undefined) settings.integrationBranch = args.integration_branch
      if (args.mr_command !== undefined) settings.mrCommand = args.mr_command
      if (args.role !== undefined) {
        const role = { ...settings.roles[args.role] }
        if (args.provider !== undefined) role.provider = args.provider
        if (args.model !== undefined) role.model = args.model
        if (args.reasoning_effort !== undefined) role.reasoningEffort = args.reasoning_effort
        if (args.prompt !== undefined) role.prompt = args.prompt
        settings.roles[args.role] = role
      }
      const project = board.saveProject(data, settings)
      save()
      return { template: project, settings: { ...binding.project, boardFile: file }, locked: binding.locked }
    }),
    /** Read one epic document for the panel; `stale` reports hash drift instead of throwing. */
    epicDoc: freshened(({ epicId, doc }) => {
      const record = epic.getEpic(data, epicId)
      const kind = docs.docKind(doc)
      const ref = record[kind]
      if (ref === null || ref === undefined) {
        throw new board.BoardError('doc-missing', `epic ${record.id} has no ${kind} document yet`)
      }
      const content = docs.readDocFile(ref.path)
      return {
        content,
        version: ref.version,
        sha256: ref.sha256,
        path: ref.path,
        stale: docs.sha256(content) !== ref.sha256,
        confirmedAt: ref.confirmedAt ?? null,
      }
    }),
    panelPayload,
    boardSummaries,
    /**
     * Re-dispatch the agent that should act on a ticket now: wake it when it is
     * alive, start a fresh one when it is gone, and resume a delivery incident.
     */
    continueTicket: freshened(async ({ ticketId, signal }) => {
      const ticket = board.getTicket(data, ticketId)
      if (board.resumeIncident(data, ticketId) !== undefined) save()
      const current = board.getTicket(data, ticketId)
      const role = current.phase === 'review_pending' ? 'reviewer'
        : ['developing', 'changes_requested', 'specified'].includes(current.phase) ? 'developer'
          : undefined
      if (role === undefined) return { ok: false, ticket: board.view(current), lead: [] }
      return api.dispatch({ ticketId, role, signal })
    }),
    /**
     * Merge one accepted ticket on the user's behalf. Same writer as
     * `feature_merge`, so a panel merge and a lead merge can never interleave.
     */
    mergeFromPanel: freshened(async ({ ticketId }) => {
      const ticket = board.getTicket(data, ticketId)
      if (ticket.phase !== 'accepted') {
        throw new Error(`cannot merge a ticket in phase ${ticket.phase}; only an accepted ticket can merge`)
      }
      const result = await api.merge({ ticketId, expectedRevision: ticket.revision, actor: userActor })
      save()
      const notices = await flush(lifetime.signal)
      return { ...result, notices }
    }),
    /** Apply one human decision posted by the panel. */
    decide: freshened(async (body) => {
      const ticket = board.getTicket(data, body.ticketId)
      if (body.action === 'answer') {
        board.transition(data, ticket.id, 'answer', {
          actor: userActor,
          expectedRevision: ticket.revision,
          payload: { answer: String(body.answer ?? ''), verdict: body.verdict ?? 'resume' },
        })
      } else if (body.action === 'accept') {
        board.transition(data, ticket.id, 'accept', { actor: userActor, expectedRevision: ticket.revision })
      } else if (body.action === 'reject') {
        board.transition(data, ticket.id, 'reject', {
          actor: userActor,
          expectedRevision: ticket.revision,
          payload: { failed: body.failed ?? [], evidence: String(body.evidence ?? 'rejected in the panel') },
        })
      } else if (body.action === 'abort') {
        board.transition(data, ticket.id, 'abort', {
          actor: userActor,
          expectedRevision: ticket.revision,
          payload: { reason: String(body.reason ?? 'ended from the panel') },
        })
      } else {
        throw new Error(`unknown action ${String(body.action)}`)
      }
      save()
      const notices = await flush(lifetime.signal)
      return { ok: true, notices, board: panelPayload(body.sessionId ?? undefined) }
    }),
  }

  runtime.board = api

  const send = (response, status, value) => {
    response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    response.end(JSON.stringify(value))
  }

  ctx.inject(['webServer'], (webCtx) => {
    const disposeRoute = webCtx.webServer.register({
      kind: 'prefix',
      path: '/omniagent/api',
      handler: async (request, response) => {
        const url = request.url ?? ''
        if (!fromLoopback(request)) {
          send(response, 403, { error: 'loopback-only' })
          return
        }
        try {
          const { pathname, searchParams } = new URL(url, 'http://localhost')
          if (request.method === 'GET' && pathname === '/omniagent/api/projects') {
            const sessionId = searchParams.get('session')
            const live = sessionId === null ? undefined : ctx.sessions.get(sessionId)
            if (live !== undefined) initializeSession(live)
            send(response, 200, {
              projects: Object.values(data.projects).map(({ mrCommand, ...project }) => project),
              defaultProjectId: data.defaultProjectId,
              binding: sessionId === null || !isOmniAgentSession(live) ? null : projectPayload(sessionId),
            })
            return
          }
          if (request.method === 'POST' && pathname === '/omniagent/api/projects') {
            const input = await readProjectJson(request)
            const { mrCommand, ...fields } = input
            if (!Number.isSafeInteger(fields.version) || fields.version < 0) {
              throw new board.BoardError('invalid-project-version', 'include the current template version or 0 for a new template')
            }
            const { mrCommand: savedCommand, ...project } = board.saveProject(data, fields)
            save()
            send(response, 200, { project })
            return
          }
          if (request.method === 'POST' && pathname === '/omniagent/api/session-project') {
            const { sessionId, projectId } = await readProjectJson(request)
            const session = typeof sessionId === 'string' ? ctx.sessions.get(sessionId) : undefined
            if (!isOmniAgentSession(session)) throw new board.BoardError('unknown-session', 'project selection requires a live OmniAgent session')
            initializeSession(session)
            board.selectSessionProject(data, sessionId, projectId)
            // The selected template carries roles and branches only; the
            // repository and worktree root belong to this conversation.
            ensureSessionProject(sessionId)
            save()
            send(response, 200, { binding: projectPayload(sessionId) })
            return
          }
          if (request.method === 'GET' && pathname === '/omniagent/api/epic-doc') {
            const epicId = searchParams.get('epicId') ?? searchParams.get('epic_id')
            const doc = searchParams.get('doc')
            if (epicId === null || doc === null) {
              throw new board.BoardError('doc-invalid', 'epicId and doc are required')
            }
            send(response, 200, api.epicDoc({ epicId, doc }))
            return
          }
          if (request.method === 'GET' && pathname === '/omniagent/api/boards') {
            send(response, 200, { boards: boardSummaries() })
            return
          }
          if (request.method === 'GET' && url.startsWith('/omniagent/api/board')) {
            const session = new URL(url, 'http://x').searchParams.get('session') ?? undefined
            send(response, 200, panelPayload(session))
            return
          }
          if (request.method === 'POST' && url.startsWith('/omniagent/api/aux')) {
            const body = await readJson(request)
            const aux = await startAux({ sessionId: body.sessionId, signal: lifetime.signal })
            send(response, 200, { ok: true, ...aux, board: panelPayload(body.sessionId) })
            return
          }
          if (request.method === 'POST' && url.startsWith('/omniagent/api/continue')) {
            const body = await readJson(request)
            const result = await api.continueTicket({ ticketId: body.ticketId, signal: lifetime.signal })
            send(response, 200, { ok: true, ...result, board: panelPayload(body.sessionId ?? undefined) })
            return
          }
          if (request.method === 'POST' && url.startsWith('/omniagent/api/merge')) {
            const body = await readJson(request)
            const result = await api.mergeFromPanel({ ticketId: body.ticketId })
            send(response, 200, { ok: true, ...result, board: panelPayload(body.sessionId ?? undefined) })
            return
          }
          if (request.method === 'POST' && url.startsWith('/omniagent/api/decide')) {
            send(response, 200, await api.decide(await readJson(request)))
            return
          }
          send(response, 404, { error: 'not found' })
        } catch (error) {
          send(response, 409, { error: error?.code ?? 'error', message: String(error?.message ?? error) })
        }
      },
    })
    return () => disposeRoute()
  })

  const retryMs = Number(config.notifyRetryMs ?? 20000)
  const timer = setInterval(() => {
    if (board.pendingNotices(data).length === 0) return
    flush(lifetime.signal).catch(() => {})
  }, Number.isFinite(retryMs) && retryMs >= 1000 ? retryMs : 20000)

  ctx.effect(() => () => {
    clearInterval(timer)
    lifetime.abort()
    runtime.board = null
  })
}
