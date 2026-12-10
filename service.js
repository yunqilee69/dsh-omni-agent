/**
 * OmniAgent board Host row: owns the durable board, the panel API, notice
 * delivery, worktree spawning, and the merge queue. It lives in the Host so the
 * board and its panel stay available whether or not a session is in OmniAgent
 * mode; the mode itself only contributes tools through `index.js`.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { isAbsolute, join, resolve } from 'node:path'
import { homedir } from 'node:os'

import * as board from './lib/board.js'
import * as git from './lib/git.js'
import { runtime } from './lib/runtime.js'

/** Cordis plugin name. */
export const name = 'omniagent-board'

/** Host services the board needs. The web server is awaited separately. */
export const inject = ['subagents', 'agents']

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

/** Loopback-only gate: the panel is a local page, so nothing else may drive the board. */
function fromLoopback(request) {
  const address = request.socket?.remoteAddress ?? ''
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

/**
 * Build the board, publish it for the preset row, and keep it reachable.
 * @param ctx - host context with subagents, agents, and (usually) a web server.
 * @param config - repository, branches, worktree root, board file, MR command.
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
  const file = configured.boardFile !== '' ? resolve(configured.boardFile) : join(homedir(), '.omniagent', 'board.json')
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

  const repo = () => {
    const value = data.settings.repo
    if (!value) throw new Error('omniagent: no repository configured. Set `repo` on the omniagent-board row or with feature_config.')
    return isAbsolute(value) ? value : resolve(value)
  }
  const worktreeRoot = () => {
    const value = data.settings.worktreeRoot
    return value && value !== '' ? (isAbsolute(value) ? value : resolve(value)) : join(repo(), '..', '.omniagent-worktrees')
  }
  const integrationPath = () => join(worktreeRoot(), '_integration')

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
        if (leadAgent === undefined) throw new Error('no live lead agent to send from')
        await ctx.subagents.sendMessage(leadAgent, target, [{ type: 'text', text: notice.text }], { signal })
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
    const roleConfig = data.settings.roles[role] ?? {}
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
      parent: leadAgent,
      cwd: ticket.worktree ?? repo(),
      signal: lifetime.signal,
      delivery: 'caller',
      ...(Object.keys(agentOptions).length === 0 ? {} : { agentOptions }),
    })
    activation.result.catch(() => {})
    return { sessionId: activation.childId, name: activation.name }
  }

  /** Ask a still-live child to continue; false when it cannot be reached. */
  const wake = async (targetSessionId, text, signal) => {
    try {
      if (leadAgent === undefined) return false
      // A notice addressed to the lead itself is a rebound binding, not a wake.
      if (targetSessionId === leadAgent.id) return false
      await ctx.subagents.sendMessage(leadAgent, targetSessionId, [{ type: 'text', text }], { signal })
      return true
    } catch {
      return false
    }
  }

  const developerPrompt = (ticket) => {
    const role = data.settings.roles.developer ?? {}
    const criteria = ticket.acceptance.map((criterion) => `- ${criterion.id}: ${criterion.text}`).join('\n')
    return [
      role.prompt ?? '',
      '',
      `Ticket: ${ticket.id} — ${ticket.title}`,
      `Worktree (your only write scope): ${ticket.worktree}`,
      `Branch: ${ticket.branch} (based on ${ticket.baseCommit})`,
      '',
      'Acceptance criteria:',
      criteria,
      ticket.files.length > 0 ? `Expected file scope: ${ticket.files.join(', ')}` : '',
      '',
      `Start by calling feature_get with ticket_id="${ticket.id}" to read the current revision.`,
      'Work inside the worktree only, then call feature_submit with ticket_id, expected_revision (the revision you just read), '
        + 'a one-paragraph summary, and the exact self-test command you ran with its result. '
        + 'Commit your work if you like; the board also commits anything left uncommitted at submit time.',
      'If the work cannot be finished without a human decision, call feature_escalate with a precise question.',
    ].filter((line) => line !== '').join('\n')
  }

  const reviewerPrompt = (ticket) => {
    const role = data.settings.roles.reviewer ?? {}
    const criteria = ticket.acceptance.map((criterion) => `- ${criterion.id}: ${criterion.text}`).join('\n')
    return [
      role.prompt ?? '',
      '',
      `Ticket under review: ${ticket.id} — ${ticket.title}`,
      `Worktree: ${ticket.worktree}`,
      `Branch: ${ticket.branch}; review the diff against ${ticket.baseCommit}.`,
      '',
      'Acceptance criteria:',
      criteria,
      '',
      `Call feature_get with ticket_id="${ticket.id}" first. Inspect the diff and, when the project supports it, run the tests.`,
      'Judge every criterion. If all hold, call feature_accept with the current expected_revision.',
      'If any fails, call feature_reject with those criterion ids and concrete evidence (command output, file and line, or missing behaviour).',
      'You may not edit code and you may not accept work you wrote.',
    ].filter((line) => line !== '').join('\n')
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

  const panelPayload = (requestedSessionId) => {
    refresh()
    const sessionId = boardSessionOf(requestedSessionId)
    return {
      settings: {
        repo: data.settings.repo,
        baseBranch: data.settings.baseBranch,
        integrationBranch: data.settings.integrationBranch,
        worktreeRoot: data.settings.worktreeRoot,
        mrCommand: data.settings.mrCommand,
        boardFile: file,
      },
      roles: data.settings.roles,
      sessionId: sessionId ?? null,
      requestedSessionId: requestedSessionId ?? null,
      auxiliary: board.listAux(data, sessionId),
      release: board.releaseStatus(data, sessionId),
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
   * One auxiliary conversation: a session fork that copies the current context
   * and sends nothing. `ctx.subagents.startActivation` is not used on purpose:
   * DSH's subagent API admits an initial prompt into the child's inbox and wakes
   * it, so every auxiliary chat would open with an unsolicited turn. A copied
   * session has no inbox, so the child stays idle until the user writes.
   * It is an ordinary session (not a subagent child) so its agent stays live and
   * the panel opens it as a normal chat.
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
    const end = events.findLastIndex((event) => event.type === 'turn/end')
    // Copy through the last completed turn, as a fork does, so an in-flight turn
    // never leaks a half-written step into the copy.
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
    // any other fork; the panel still tracks it as an auxiliary conversation.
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
    settings: () => data.settings,
    specify: freshened((input) => {
      const ticket = board.specify(data, input)
      save()
      return board.view(ticket)
    }),
    get: freshened((id) => board.view(board.getTicket(data, id))),
    list: freshened((filter = {}) => board.listTickets(data, filter).map((ticket) => board.view(ticket))),
    transition: freshened((id, action, options) => {
      const result = board.transition(data, id, action, options)
      save()
      return { ticket: board.view(result.ticket), lead: result.lead }
    }),
    bindReviewer: freshened((id, reviewer) => {
      const ticket = board.bindReviewer(data, id, reviewer)
      save()
      return board.view(ticket)
    }),
    view: freshened((id) => board.view(board.getTicket(data, id))),
    /** Commit whatever the developer left behind, then record the submission. */
    submit: freshened(({ ticketId, expectedRevision, actor, summary, selfTest }) => {
      const ticket = board.getTicket(data, ticketId)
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
        payload: { summary, selfTest, commit },
      })
      save()
      return { ticket: board.view(result.ticket), commit, lead: result.lead }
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
      if (role === 'reviewer') {
        const bound = ticket.reviewer
        // sendMessage can also restore a continuable child that is not resident.
        if (bound !== null && bound.name !== 'lead' && bound.sessionId !== leadAgent?.id) {
          const woke = await wake(bound.sessionId, `[omniagent] ticket ${ticket.id} needs your review again.`, signal)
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
        const base = data.settings.integrationBranch
        const worktree = join(worktreeRoot(), branch)
        git.createWorktree({ repo: repo(), worktreeRoot: worktreeRoot(), branch, path: worktree, base })
        board.bindWorktree(data, ticket.id, { branch, worktree, baseCommit: git.revParse(repo(), base) })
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
    merge: freshened(({ ticketId, expectedRevision, actor }) => {
      return serialized(async () => {
        const started = board.transition(data, ticketId, 'merge_start', { actor, expectedRevision })
        save()
        const ticket = started.ticket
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
        let integration
        try {
          if (ticket.branch === null) throw new Error(`ticket ${ticket.id} has no branch to merge`)
          const ahead = git.commitsAhead(repo(), ticket.baseCommit, ticket.branch)
          if (ahead.length === 0) {
            throw new Error(
              `ticket ${ticket.id} has no commits on ${ticket.branch} beyond ${String(ticket.baseCommit).slice(0, 12)}; `
              + 'the work was never committed, so there is nothing to merge',
            )
          }
          try {
            integration = git.ensureIntegrationWorktree({
              repo: repo(),
              worktreeRoot: worktreeRoot(),
              branch: data.settings.integrationBranch,
              path: integrationPath(),
            })
          } catch (error) {
            throw restore(
              error,
              ` — ticket ${ticketId} is back to accepted; free the integration worktree `
                + `(${integrationPath()}) and call feature_merge again`,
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
              expectedRevision: board.getTicket(data, ticketId).revision,
              payload: { commit: result.commit },
            })
            save()
            return {
              ticket: board.view(done.ticket),
              merged: true,
              commit: result.commit,
              head: git.headOf(integration),
              lead: done.lead,
            }
          }
          const failed = board.transition(data, ticket.id, 'merge_fail', {
            actor,
            expectedRevision: board.getTicket(data, ticketId).revision,
          })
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
    release: freshened((createMr = false) => {
      const status = board.releaseStatus(data)
      let head = null
      let log = []
      try {
        const integration = git.ensureIntegrationWorktree({
          repo: repo(),
          worktreeRoot: worktreeRoot(),
          branch: data.settings.integrationBranch,
          path: integrationPath(),
        })
        head = git.headOf(integration)
        log = git.log(integration, `${data.settings.baseBranch}..HEAD`)
      } catch { /* nothing merged yet, or no repository configured */ }
      const title = `Merge ${data.settings.integrationBranch} into ${data.settings.baseBranch}: ${status.merged} merged ticket(s)`
      const body = [
        '## Tickets',
        ...status.tickets.map((ticket) => `- **${ticket.id}** — ${ticket.phase}${ticket.mergeCommit ? ` (${ticket.mergeCommit.slice(0, 12)})` : ''}\n  - self-test: ${ticket.selfTest || '—'}\n  - ${ticket.summary || '—'}`),
        '',
        '## Commits',
        ...log.map((line) => `- ${line}`),
      ].join('\n')
      let output = null
      if (createMr === true && status.ready && data.settings.mrCommand) {
        try {
          output = execFileSync('bash', ['-lc', data.settings.mrCommand], { cwd: repo(), encoding: 'utf8' }).trim()
        } catch (error) {
          output = `failed: ${String(error.stderr ?? error.message).trim()}`
        }
      }
      return { ...status, head, title, body, command: data.settings.mrCommand || null, output }
    }),
    configure: freshened((args) => {
      const settings = data.settings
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
      save()
      return { settings: { ...settings, boardFile: file } }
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
          if (request.method === 'GET' && url.startsWith('/omniagent/api/boards')) {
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
    if (leadAgent === undefined) return
    if (board.pendingNotices(data).length === 0) return
    flush(lifetime.signal).catch(() => {})
  }, Number.isFinite(retryMs) && retryMs >= 1000 ? retryMs : 20000)

  ctx.effect(() => () => {
    clearInterval(timer)
    lifetime.abort()
    runtime.board = null
  })
}
