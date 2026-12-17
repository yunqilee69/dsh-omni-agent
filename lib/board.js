/**
 * Pure board logic for the OmniAgent feature flow: phases, compare-and-set
 * revisions, role checks, and the notice outbox. No Cordis, no git, no I/O
 * beyond the JSON file store, so tests can drive it directly.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** Current stored board format. */
export const BOARD_VERSION = 2

/** Every phase a ticket can hold. */
export const PHASES = [
  'specified',
  'developing',
  'review_pending',
  'changes_requested',
  'accepted',
  'merging',
  'merged',
  'awaiting_human',
  'aborted',
]

/** A rejected board operation; `code` is stable for callers and tests. */
export class BoardError extends Error {
  /** @param code - machine-readable reason. @param message - human-readable detail. */
  constructor(code, message) {
    super(message)
    this.name = 'BoardError'
    this.code = code
  }
}

/** Default role configuration; an empty model/provider inherits the lead's route. */
export function defaultRoles() {
  return {
    developer: {
      provider: '',
      model: '',
      reasoningEffort: '',
      prompt:
        'You are the implementation agent for one ticket. Work only inside your assigned worktree. '
        + 'Implement exactly the acceptance criteria of the ticket, run the tests you can run, then call '
        + 'feature_submit with a short summary and the self-test you executed. Do not touch files outside the ticket scope.',
    },
    reviewer: {
      provider: '',
      model: '',
      reasoningEffort: '',
      prompt:
        'You are the acceptance agent for one ticket. Read the ticket with feature_get, inspect the branch diff in the '
        + 'worktree, and judge every acceptance criterion. Pass only when all of them hold; otherwise call feature_reject '
        + 'with the failed criterion ids and concrete evidence. You never edit code and never accept your own work.',
    },
    general: {
      provider: '',
      model: '',
      reasoningEffort: '',
      prompt:
        'You are a general-purpose helper for the lead agent. Take exactly the task you were given: read the code you '
        + 'need, make the change or answer the question, then reply with a short result — what you found or changed, '
        + 'the file paths and commands that prove it, and what the lead should do next. Do not open or move tickets '
        + 'unless the task says so.',
    },
    search: {
      provider: '',
      model: '',
      reasoningEffort: '',
      prompt:
        'You are the research agent for the lead. Search the web and the repository, then reply with a compact '
        + 'report: the answer first, then the evidence (URLs, file paths, commands and the lines that matter). '
        + 'Quote only what is needed; never paste whole pages or files, because the lead pays for every token.',
    },
  }
}

/** Roles a lead may hand an ad-hoc task to. */
export const HELPER_ROLES = ['general', 'search']

function normalizeProject(project, id, fallback = {}) {
  return {
    id,
    name: project?.name ?? fallback.name ?? (id === 'default' ? '默认项目' : id),
    repo: project?.repo ?? fallback.repo ?? '',
    baseBranch: project?.baseBranch ?? fallback.baseBranch ?? 'develop',
    integrationBranch: project?.integrationBranch ?? fallback.integrationBranch ?? 'develop',
    worktreeRoot: project?.worktreeRoot ?? fallback.worktreeRoot ?? '',
    mrCommand: project?.mrCommand ?? fallback.mrCommand ?? '',
    roles: Object.fromEntries(Object.entries(defaultRoles()).map(([role, defaults]) => [role, {
      ...defaults, ...fallback.roles?.[role], ...project?.roles?.[role],
    }])),
    version: Number.isSafeInteger(project?.version) ? project.version : 1,
    updatedAt: Number.isFinite(project?.updatedAt) ? project.updatedAt : Date.now(),
  }
}

/** A fresh board with the supplied settings over the defaults. */
export function emptyBoard(settings = {}) {
  const legacySettings = {
    repo: '',
    baseBranch: 'develop',
    integrationBranch: 'develop',
    worktreeRoot: '',
    mrCommand: '',
    ...settings,
    roles: { ...defaultRoles(), ...(settings.roles ?? {}) },
  }
  return {
    version: BOARD_VERSION,
    seq: 0,
    settings: legacySettings,
    projects: { __proto__: null, default: normalizeProject({}, 'default', legacySettings) },
    defaultProjectId: 'default',
    sessionProjects: Object.create(null),
    tickets: {},
    epics: {},
    aux: {},
  }
}

/**
 * Read the stored board, filling absent settings from the defaults.
 * @param file - JSON board path.
 * @param settings - configuration defaults for absent keys.
 * @returns the board, or a fresh one when the file does not exist.
 */
export function loadBoard(file, settings = {}) {
  const base = emptyBoard(settings)
  if (!existsSync(file)) return base
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  const board = {
    ...base,
    ...raw,
    settings: { ...base.settings, ...(raw.settings ?? {}), roles: { ...base.settings.roles, ...(raw.settings?.roles ?? {}) } },
    projects: { __proto__: null, ...base.projects },
    defaultProjectId: raw.defaultProjectId ?? 'default',
    sessionProjects: Object.assign(Object.create(null), raw.sessionProjects),
    tickets: raw.tickets ?? {},
    epics: raw.epics ?? {},
    aux: raw.aux ?? {},
  }
  const savedProjects = raw.projects ?? { default: raw.settings ?? base.settings }
  for (const [id, project] of Object.entries(savedProjects)) {
    board.projects[id] = normalizeProject(project, id, id === 'default' ? base.settings : {})
  }
  if (Object.keys(board.projects).length === 0) board.projects.default = normalizeProject({}, 'default', base.settings)
  for (const [id, saved] of Object.entries(board.tickets)) {
    const ticket = {
      sessionId: null,
      outbox: [],
      history: [],
      submissions: [],
      rejections: [],
      files: [],
      epicId: null,
      taskId: null,
      dependsOn: [],
      docs: null,
      taskRefs: null,
      docIds: null,
      acceptanceEvidence: null,
      ...saved,
    }
    board.tickets[id] = ticket
    const reviewer = ticket.reviewer
    if (reviewer?.name !== 'lead') continue
    ticket.reviewer = null
    ticket.outbox = ticket.outbox.filter((notice) =>
      notice.role !== 'reviewer' || notice.targetSessionId !== reviewer.sessionId)
    const previous = ticket.phase
    if (previous === 'awaiting_human' && ticket.human?.kind === 'incident'
      && ticket.human.resumeTo === 'review_pending'
      && /^A reviewer notice could not be delivered: (?:UNAUTHORIZED|subagent\/unauthorized)$/.test(ticket.human.question)) {
      ticket.phase = 'review_pending'
      ticket.human = null
    }
    ticket.revision += 1
    ticket.updatedAt = Date.now()
    ticket.history.push({ at: ticket.updatedAt, from: previous, to: ticket.phase, actor: 'omniagent', action: 'repair-lead-reviewer' })
  }
  return board
}

/** Clone a plain project snapshot so later template edits cannot affect a session or ticket. */
export function projectSnapshot(project) {
  return structuredClone(project)
}

/** Create or update a project template. */
export function saveProject(board, input) {
  const id = typeof input.id === 'string' ? input.id.trim() : ''
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/i.test(id)) {
    throw new BoardError('invalid-project-id', 'project id must use 1-40 letters, numbers, or hyphens')
  }
  if (!name) throw new BoardError('project-name-required', 'project name is required')
  const existing = Object.hasOwn(board.projects, id) ? board.projects[id] : undefined
  if (input.version !== undefined && input.version !== (existing?.version ?? 0)) {
    throw new BoardError('project-version-conflict', 'the project template has changed. Reload it before saving.')
  }
  const value = normalizeProject({ ...input, name }, id, existing)
  for (const key of ['repo', 'worktreeRoot', 'baseBranch', 'integrationBranch', 'mrCommand']) {
    if (typeof value[key] !== 'string') throw new BoardError('invalid-project-field', `${key} must be text`)
  }
  for (const role of Object.values(value.roles)) {
    for (const key of ['provider', 'model', 'reasoningEffort', 'prompt']) {
      if (typeof role[key] !== 'string') throw new BoardError('invalid-project-field', `${key} must be text`)
    }
  }
  value.version = (existing?.version ?? 0) + 1
  value.updatedAt = Date.now()
  board.projects[id] = value
  return value
}

/** Select a project for one blank session; the config is pinned immediately. */
export function selectSessionProject(board, sessionId, projectId) {
  const current = board.sessionProjects[sessionId]
  if (current?.locked === true) throw new BoardError('session-config-locked', 'project selection is locked after the first message')
  const project = typeof projectId === 'string' ? board.projects[projectId] : undefined
  if (project === undefined) throw new BoardError('unknown-project', 'choose an existing project')
  if (current?.projectId === projectId) return current
  const binding = { projectId, project: projectSnapshot(project), locked: false }
  board.sessionProjects[sessionId] = binding
  return binding
}

/** Pin the chosen (or current active) project when the session receives its first user input. */
export function lockSessionProject(board, sessionId, fallbackProjectId = board.defaultProjectId) {
  let binding = board.sessionProjects[sessionId]
  if (binding === undefined) {
    const projectId = fallbackProjectId in board.projects ? fallbackProjectId : Object.keys(board.projects)[0]
    const project = board.projects[projectId]
    binding = { projectId, project: projectSnapshot(project), locked: false }
    board.sessionProjects[sessionId] = binding
  }
  if (binding.locked !== true) {
    binding.locked = true
    binding.lockedAt = Date.now()
  }
  return binding
}

/** Persist the board atomically (write a sibling temp file, then rename).
 * @param file - JSON board path.
 * @param board - complete board value.
 */
export function saveBoard(file, board) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(board, null, 2)}\n`, 'utf8')
  renameSync(tmp, file)
}

/**
 * Cheap identity of the stored board, so a long-running host can tell that
 * somebody else (an editor, a script, another process) rewrote the file.
 * @param file - JSON board path.
 * @returns an opaque stamp, or '' when the file does not exist yet.
 */
export function fileStamp(file) {
  try {
    const stat = statSync(file)
    return `${stat.mtimeMs}:${stat.size}:${stat.ino}`
  } catch {
    return ''
  }
}

/**
 * Copy `source` over `target` in place, keeping the object identity every
 * closure already holds.
 * @param target - board to update.
 * @param source - freshly loaded board.
 */
export function adopt(target, source) {
  target.version = source.version
  target.seq = source.seq
  target.settings = source.settings
  target.projects = source.projects
  target.defaultProjectId = source.defaultProjectId
  target.sessionProjects = source.sessionProjects
  target.tickets = source.tickets
  target.epics = source.epics
  target.aux = source.aux
}

/**
 * Remember one auxiliary conversation opened from a parent session.
 * @param board - mutable board.
 * @param parentSessionId - conversation the auxiliary chat was forked from.
 * @param childId - forked session id.
 */
export function recordAux(board, parentSessionId, childId) {
  if (typeof parentSessionId !== 'string' || typeof childId !== 'string') return
  board.aux ??= {}
  const rows = board.aux[parentSessionId] ?? []
  if (rows.some((row) => row.id === childId)) return
  rows.push({ id: childId, createdAt: Date.now() })
  board.aux[parentSessionId] = rows
}

/**
 * List the auxiliary conversations opened from one session.
 * @param board - board value.
 * @param parentSessionId - parent conversation id.
 * @returns rows in creation order.
 */
export function listAux(board, parentSessionId) {
  if (typeof parentSessionId !== 'string') return []
  return [...(board.aux?.[parentSessionId] ?? [])]
}

/** Kebab-case identity for a ticket, unique within the board. */
function ticketId(board, title) {
  const slug = String(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32)
  let candidate = slug === '' ? 'ticket' : slug
  let n = 1
  while (board.tickets[candidate] !== undefined) {
    n += 1
    candidate = `${slug === '' ? 'ticket' : slug}-${n}`
  }
  return candidate
}

/** Kebab-case identity for one acceptance criterion. */
function criterionId(text, taken) {
  const slug = String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
  let candidate = slug === '' ? 'criterion' : slug
  let n = 1
  while (taken.has(candidate)) {
    n += 1
    candidate = `${slug === '' ? 'criterion' : slug}-${n}`
  }
  taken.add(candidate)
  return candidate
}

/**
 * Create one ticket in `specified`.
 * @param board - mutable board.
 * @param input - title, acceptance criteria text, optional expected file scope.
 * @returns the created ticket.
 */
export function specify(board, input) {
  const criteria = input.acceptance ?? []
  if (criteria.length === 0) throw new BoardError('acceptance-required', 'a ticket needs at least one acceptance criterion')
  const id = input.id === undefined ? ticketId(board, input.title) : String(input.id)
  if (input.id !== undefined && board.tickets[id] !== undefined) {
    throw new BoardError('ticket-id-conflict', `ticket id ${id} already exists`)
  }
  const taken = new Set()
  const ticket = {
    id,
    title: String(input.title),
    sessionId: input.sessionId ?? null,
    projectId: input.projectId ?? input.project?.id ?? null,
    project: input.project === undefined ? null : projectSnapshot(input.project),
    acceptance: criteria.map((text) => ({ id: criterionId(text, taken), text: String(text) })),
    files: input.files ?? [],
    epicId: input.epicId ?? null,
    taskId: input.taskId ?? null,
    dependsOn: input.dependsOn ?? [],
    docs: input.docs ?? null,
    taskRefs: input.taskRefs ?? null,
    docIds: input.docIds ?? null,
    acceptanceEvidence: null,
    phase: 'specified',
    revision: 1,
    owner: null,
    reviewer: null,
    branch: null,
    worktree: null,
    baseCommit: null,
    submissions: [],
    rejections: [],
    human: null,
    outbox: [],
    mergeCommit: null,
    mr: null,
    history: [{ at: Date.now(), from: null, to: 'specified', actor: 'lead', action: 'specify' }],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  board.tickets[id] = ticket
  board.seq += 1
  return ticket
}

/** Read one ticket or fail with `unknown-ticket`. */
export function getTicket(board, id) {
  const ticket = board.tickets[id]
  if (ticket === undefined) throw new BoardError('unknown-ticket', `no ticket "${id}"`)
  return ticket
}

/**
 * List tickets in creation order.
 * @param board - board value.
 * @param filter - optional exact phase and/or owner Session id.
 * @returns matching tickets.
 */
export function listTickets(board, filter = {}) {
  return Object.values(board.tickets)
    .filter((ticket) => (filter.phase === undefined || ticket.phase === filter.phase)
      && (filter.owner === undefined || ticket.owner?.sessionId === filter.owner)
      && (filter.sessionId === undefined || ticket.sessionId === filter.sessionId)
      && (filter.epicId === undefined || ticket.epicId === filter.epicId))
    .sort((a, b) => a.createdAt - b.createdAt)
}

/** Notice text for one transition, before it is queued. */
function noticeFor(ticket, action, opts) {
  const where = `branch=${ticket.branch ?? '-'} worktree=${ticket.worktree ?? '-'} revision=${ticket.revision}`
  switch (action) {
    case 'submit':
      return [{
        role: 'reviewer',
        kind: 'review-requested',
        text: `[omniagent] ticket ${ticket.id} is ready for acceptance (${where}). `
          + 'Call feature_get, inspect the diff, then feature_accept or feature_reject with failed criterion ids and evidence.',
      }]
    case 'reject':
      return [{
        role: 'owner',
        kind: 'changes-requested',
        text: `[omniagent] ticket ${ticket.id} was rejected (${where}). Failed criteria: `
          + `${opts.payload.failed.length === 0 ? 'none' : opts.payload.failed.join(', ')}.`
          + `${(opts.payload.docFailures ?? []).length === 0 ? '' : ` Document failures: ${opts.payload.docFailures.map((item) => `${item.doc}:${item.ref} (${item.evidence})`).join('; ')}.`} `
          + `Evidence: ${opts.payload.evidence}. Call feature_claim to reopen the same worktree, fix, then feature_submit again.`,
      }]
    case 'accept':
      return [{
        role: 'lead',
        kind: 'accepted',
        text: `[omniagent] ticket ${ticket.id} passed acceptance (${where}). Merge it with feature_merge when ready.`,
      }]
    case 'escalate':
      return [{
        role: 'lead',
        kind: 'human-needed',
        text: `[omniagent] ticket ${ticket.id} needs a human decision: ${opts.payload.question} `
          + `Options: ${(opts.payload.options ?? []).join(' / ') || 'free answer'}. `
          + 'Ask the user, then record the answer with feature_human_answer.',
      }]
    case 'incident':
      return [{
        role: 'lead',
        kind: 'delivery-failed',
        text: `[omniagent] ticket ${ticket.id} could not notify its ${opts.payload.role}: ${opts.payload.error}. It waits in the human queue.`,
      }]
    case 'abort':
      // Only an agent that still holds unfinished work needs a stop notice; a
      // ticket aborted from review, acceptance, or a stuck merge has nobody to call off.
      if (ticket.owner === null || !['developing', 'changes_requested'].includes(opts.previous)) return []
      return [{
        role: 'owner',
        kind: 'aborted',
        text: `[omniagent] ticket ${ticket.id} was aborted${ticket.abortReason === '' ? '' : `: ${ticket.abortReason}`}. `
          + 'Stop working on it: do not submit, and do not reopen the worktree. The board will not merge this branch.',
      }]
    default:
      return []
  }
}

/**
 * Queue notices addressed to another agent; a lead-addressed notice is surfaced
 * to the caller instead of queued, because the lead is the agent that just acted.
 * @param ticket - ticket receiving the notices.
 * @param notices - notices produced by one transition.
 * @returns queued outbox entries and lead-facing texts.
 */
function enqueue(ticket, notices) {
  const queued = []
  const lead = []
  for (const notice of notices) {
    if (notice.role === 'lead') {
      lead.push(notice.text)
      continue
    }
    const target = notice.role === 'owner' ? ticket.owner : ticket.reviewer
    const entry = {
      id: `n-${ticket.id}-${ticket.revision}-${ticket.outbox.length + 1}`,
      kind: notice.kind,
      role: notice.role,
      targetSessionId: target?.sessionId ?? null,
      text: notice.text,
      attempts: 0,
      createdAt: Date.now(),
    }
    ticket.outbox.push(entry)
    queued.push(entry)
  }
  return { queued, lead }
}

/** Compare-and-set guard for every mutation. */
function requireRevision(ticket, expected) {
  if (!Number.isSafeInteger(expected)) throw new BoardError('revision-required', 'expected_revision is required')
  if (ticket.revision !== expected) {
    throw new BoardError(
      'revision-conflict',
      `ticket ${ticket.id} is at revision ${ticket.revision}, not ${expected}; re-read it with feature_get`,
    )
  }
}

const TEST_RESULTS = ['pass', 'fail', 'not-run']
const DOC_KINDS = ['requirement', 'design', 'test']

/**
 * Validate the test report of a task ticket against the task's test refs.
 * Legacy tickets (no epic) have no report requirement.
 * @param ticket - ticket holding the refs.
 * @param report - submitted report entries.
 * @returns normalized entries, or null for a legacy ticket.
 */
export function validateTestReport(ticket, report) {
  if (ticket.epicId == null) return null
  if (!Array.isArray(report) || report.length === 0) {
    throw new BoardError('test-report-required', `task ticket ${ticket.id} needs a test_report covering its test refs`)
  }
  const required = ticket.taskRefs?.test ?? []
  const known = new Set([...required, ...(ticket.docIds?.test ?? [])])
  const seen = new Set()
  const normalized = report.map((entry) => {
    if (entry === null || typeof entry !== 'object') {
      throw new BoardError('test-report-invalid', 'each test_report entry needs id, result, and evidence')
    }
    const id = String(entry.id ?? '').trim()
    if (!known.has(id)) {
      throw new BoardError('test-report-unknown', `test_report references ${id || '(empty)'}, which is not in the test document`)
    }
    if (seen.has(id)) throw new BoardError('test-report-incomplete', `test_report reports ${id} more than once`)
    seen.add(id)
    const result = String(entry.result ?? '')
    if (!TEST_RESULTS.includes(result)) {
      throw new BoardError('test-report-invalid', `test ${id} result must be pass, fail, or not-run`)
    }
    const evidence = String(entry.evidence ?? '').trim()
    if (evidence === '') throw new BoardError('test-report-invalid', `test ${id} needs evidence`)
    return { id, result, evidence }
  })
  const missing = required.filter((id) => !seen.has(id))
  if (missing.length > 0) {
    throw new BoardError('test-report-incomplete', `test_report is missing ${missing.join(', ')}`)
  }
  return normalized
}

/**
 * Validate document-level rejection items against the document ids frozen on
 * the ticket at design confirmation.
 */
export function validateDocFailures(ticket, docFailures) {
  if (docFailures === undefined || docFailures === null) return []
  if (!Array.isArray(docFailures)) {
    throw new BoardError('doc-failure-unknown', 'doc_failures must be an array of { doc, ref, evidence }')
  }
  if (docFailures.length > 0 && ticket.epicId == null) {
    throw new BoardError('doc-failure-unknown', 'doc_failures apply only to task tickets with documents')
  }
  return docFailures.map((failure) => {
    if (failure === null || typeof failure !== 'object') {
      throw new BoardError('doc-failure-unknown', 'each doc_failure needs doc, ref, and evidence')
    }
    const doc = String(failure.doc ?? '')
    if (!DOC_KINDS.includes(doc)) {
      throw new BoardError('doc-failure-unknown', `doc_failure doc must be requirement, design, or test`)
    }
    const ref = String(failure.ref ?? '')
    if (!(ticket.docIds?.[doc] ?? []).includes(ref)) {
      throw new BoardError('doc-failure-unknown', `doc_failure references ${doc} item ${ref}, which is not in the frozen document`)
    }
    const evidence = String(failure.evidence ?? '').trim()
    if (evidence === '') throw new BoardError('doc-failure-unknown', `doc_failure ${doc}:${ref} needs evidence`)
    return { doc, ref, evidence }
  })
}

/** Who may run which action. */
function authorize(ticket, action, actor) {
  const isOwner = ticket.owner !== null && ticket.owner.sessionId === actor.sessionId
  const isReviewer = ticket.reviewer !== null && ticket.reviewer.sessionId === actor.sessionId
  switch (action) {
    case 'claim':
      if (actor.isLead) throw new BoardError('role-conflict', 'the lead dispatches or reassigns; it does not claim work')
      if (ticket.owner !== null && !isOwner) {
        throw new BoardError('not-owner', `ticket ${ticket.id} belongs to ${ticket.owner.name}`)
      }
      return
    case 'submit':
    case 'escalate':
      if (!isOwner) throw new BoardError('not-owner', `ticket ${ticket.id} is owned by ${ticket.owner?.name ?? 'nobody'}`)
      return
    case 'accept':
    case 'reject':
      if (isOwner) throw new BoardError('self-review', 'the owner of a ticket cannot accept or reject it')
      if (ticket.reviewer !== null && !isReviewer && !actor.isLead) {
        throw new BoardError('not-reviewer', `ticket ${ticket.id} is reviewed by ${ticket.reviewer.name}`)
      }
      return
    default:
      if (!actor.isLead) throw new BoardError('lead-only', `${action} is a lead action`)
  }
}

/**
 * Legal source phases for one action. `abort` admits `merging` as well: a merge
 * is a multi-step git operation, so a crash or a refused worktree can leave the
 * phase durable with nothing to merge, and the ticket still has to be closable.
 */
const ALLOWED_FROM = {
  claim: ['specified', 'changes_requested'],
  submit: ['developing'],
  accept: ['review_pending'],
  reject: ['review_pending'],
  escalate: ['developing', 'review_pending'],
  answer: ['awaiting_human'],
  merge_start: ['accepted'],
  merge_ok: ['merging'],
  merge_fail: ['merging'],
  abort: ['specified', 'developing', 'review_pending', 'changes_requested', 'accepted', 'merging', 'awaiting_human'],
}

/** Destination phase for one action. */
const NEXT_PHASE = {
  claim: 'developing',
  submit: 'review_pending',
  accept: 'accepted',
  reject: 'changes_requested',
  escalate: 'awaiting_human',
  merge_start: 'merging',
  merge_ok: 'merged',
  merge_fail: 'accepted',
  abort: 'aborted',
}

/**
 * Apply one action with compare-and-set and role checks.
 * @param board - mutable board.
 * @param id - ticket id.
 * @param action - one of the actions in {@link ALLOWED_FROM}.
 * @param opts - actor, expected revision, and action payload.
 * @returns the updated ticket plus the notices queued for delivery.
 */
export function transition(board, id, action, opts) {
  const ticket = getTicket(board, id)
  const actor = opts.actor
  requireRevision(ticket, opts.expectedRevision)
  const allowed = ALLOWED_FROM[action]
  if (allowed === undefined) throw new BoardError('unknown-action', `unknown action "${action}"`)
  if (!allowed.includes(ticket.phase)) {
    throw new BoardError('illegal-transition', `cannot ${action} a ticket in phase ${ticket.phase}`)
  }
  authorize(ticket, action, actor)

  const payload = opts.payload ?? {}
  const previous = ticket.phase
  let next = NEXT_PHASE[action]

  switch (action) {
    case 'claim':
      if (ticket.owner === null) ticket.owner = { sessionId: actor.sessionId, name: actor.name }
      break
    case 'submit': {
      if (ticket.phase !== 'developing') throw new BoardError('illegal-transition', 'submit needs developing')
      const testReport = validateTestReport(ticket, payload.testReport)
      ticket.submissions.push({
        revision: ticket.revision + 1,
        summary: String(payload.summary ?? ''),
        selfTest: String(payload.selfTest ?? ''),
        commit: payload.commit ?? null,
        ...(testReport === null ? {} : { testReport }),
        at: Date.now(),
        by: actor.name,
      })
      break
    }
    case 'accept': {
      // A lead may judge a ticket as a fallback, but it never becomes the bound
      // reviewer: that binding is what a later dispatch tries to wake.
      if (ticket.reviewer === null && !actor.isLead) ticket.reviewer = { sessionId: actor.sessionId, name: actor.name }
      if (ticket.epicId != null) {
        const evidence = String(payload.evidence ?? '').trim()
        if (evidence === '') {
          throw new BoardError('accept-evidence-required', `task ticket ${ticket.id} needs evidence covering the three documents`)
        }
        const report = ticket.submissions.at(-1)?.testReport
        if (!Array.isArray(report) || report.length === 0) {
          throw new BoardError('test-report-required', `task ticket ${ticket.id} has no test report to accept`)
        }
        const normalized = validateTestReport(ticket, report)
        const failed = normalized.filter((entry) => entry.result !== 'pass')
        if (failed.length > 0) {
          throw new BoardError(
            'test-not-passed',
            `test_report is not all pass: ${failed.map((entry) => `${entry.id}=${entry.result}`).join(', ')}`,
          )
        }
        ticket.acceptanceEvidence = { evidence, by: actor.name, at: Date.now() }
      }
      ticket.human = null
      break
    }
    case 'reject': {
      if (ticket.reviewer === null && !actor.isLead) ticket.reviewer = { sessionId: actor.sessionId, name: actor.name }
      const failed = payload.failed ?? []
      const docFailures = validateDocFailures(ticket, payload.docFailures)
      if (failed.length === 0 && docFailures.length === 0) {
        throw new BoardError('failed-required', 'reject needs at least one failed criterion id or doc failure')
      }
      const known = new Set(ticket.acceptance.map((criterion) => criterion.id))
      for (const criterion of failed) {
        if (!known.has(criterion)) {
          throw new BoardError('unknown-criterion', `"${criterion}" is not an acceptance criterion of ${ticket.id}`)
        }
      }
      payload.docFailures = docFailures
      ticket.rejections.push({
        revision: ticket.revision + 1,
        failed,
        ...(docFailures.length === 0 ? {} : { docFailures }),
        evidence: String(payload.evidence ?? ''),
        at: Date.now(),
        by: actor.name,
      })
      break
    }
    case 'escalate': {
      const question = String(payload.question ?? '')
      if (question === '') throw new BoardError('question-required', 'escalate needs a question')
      ticket.human = {
        kind: payload.kind ?? 'decision',
        question,
        options: payload.options ?? [],
        answer: null,
        resumeTo: ticket.phase,
        askedBy: actor.name,
        at: Date.now(),
      }
      break
    }
    case 'answer': {
      if (ticket.human === null) throw new BoardError('no-question', `ticket ${ticket.id} has no open question`)
      ticket.human.answer = String(payload.answer ?? '')
      ticket.human.answeredAt = Date.now()
      if (ticket.human.kind === 'incident') ticket.outbox = []
      next = payload.verdict === 'abort' ? 'aborted' : (ticket.human.resumeTo ?? 'developing')
      if (payload.verdict === 'accept') next = 'accepted'
      if (payload.verdict === 'changes') next = 'changes_requested'
      break
    }
    case 'merge_ok': {
      const commit = String(payload.commit ?? '')
      if (commit === '') throw new BoardError('commit-required', 'merge_ok needs the integration commit it merged into')
      ticket.mergeCommit = commit
      break
    }
    case 'merge_fail':
      break
    case 'abort': {
      // A ticket that ends here must not keep waking anyone: drop whatever is
      // still queued for the old owner, then let the caller's stop notice (if
      // any) be the only thing left in the outbox.
      ticket.human = null
      ticket.outbox = []
      ticket.abortReason = String(payload.reason ?? '')
      break
    }
    default:
      break
  }

  ticket.phase = next
  ticket.revision += 1
  ticket.updatedAt = Date.now()
  ticket.history.push({
    at: Date.now(),
    from: previous,
    to: next,
    actor: actor.name,
    action,
    ...(action === 'abort' && ticket.abortReason !== '' ? { note: ticket.abortReason } : {}),
  })

  let batch
  if (action === 'submit' && ticket.reviewer === null) {
    // The Host starts a reviewer itself on submit, so the lead is not woken to
    // dispatch one; it hears about the ticket again when acceptance lands.
    batch = { queued: [], lead: [] }
  } else if (action === 'answer') {
    const message = `[omniagent] the human answered on ticket ${ticket.id}: ${ticket.human.answer}. `
      + `Ticket is now ${ticket.phase}.`
    if (next === 'review_pending') {
      const needsDispatch = ticket.human.kind === 'incident' || ticket.reviewer === null
      batch = enqueue(ticket, [{
        role: needsDispatch ? 'lead' : 'reviewer',
        kind: 'answer',
        text: needsDispatch ? `${message} Continue with feature_dispatch role=reviewer.` : message,
      }])
    } else {
      batch = enqueue(ticket, [{
        role: next === 'developing' || next === 'changes_requested' ? 'owner' : 'lead',
        kind: 'answer',
        text: message,
      }])
    }
  } else {
    batch = enqueue(ticket, noticeFor(ticket, action, { payload, previous }))
  }

  return { ticket, notices: batch.queued, lead: batch.lead }
}

/**
 * Record which agent reviews this ticket. The lead binds the reviewer when it
 * dispatches one; a reviewer that finds the ticket unassigned binds itself.
 * @param board - mutable board.
 * @param id - ticket id.
 * @param reviewer - Session identity and model-facing name.
 * @returns the updated ticket.
 */
export function bindReviewer(board, id, reviewer) {
  const ticket = getTicket(board, id)
  if (ticket.reviewer !== null && ticket.reviewer.sessionId !== reviewer.sessionId) {
    throw new BoardError('reviewer-taken', `ticket ${ticket.id} is already reviewed by ${ticket.reviewer.name}`)
  }
  ticket.reviewer = { sessionId: reviewer.sessionId, name: reviewer.name }
  ticket.revision += 1
  ticket.updatedAt = Date.now()
  ticket.history.push({ at: Date.now(), from: ticket.phase, to: ticket.phase, actor: reviewer.name, action: 'bind-reviewer' })
  return ticket
}

/**
 * Replace the reviewer binding, for a reviewer that can no longer be reached
 * (a lead that judged as a fallback, or an agent that is gone).
 * @param board - mutable board.
 * @param id - ticket id.
 * @param reviewer - Session identity and model-facing name.
 * @returns the updated ticket.
 */
export function rebindReviewer(board, id, reviewer) {
  const ticket = getTicket(board, id)
  ticket.reviewer = { sessionId: reviewer.sessionId, name: reviewer.name }
  ticket.revision += 1
  ticket.updatedAt = Date.now()
  ticket.history.push({ at: Date.now(), from: ticket.phase, to: ticket.phase, actor: reviewer.name, action: 'rebind-reviewer' })
  return ticket
}

/**
 * Remember the worktree and branch one ticket works in.
 * @param board - mutable board.
 * @param id - ticket id.
 * @param placement - branch, worktree path, and base commit.
 * @returns the updated ticket.
 */
export function bindWorktree(board, id, placement) {
  const ticket = getTicket(board, id)
  ticket.branch = placement.branch
  ticket.worktree = placement.worktree
  ticket.baseCommit = placement.baseCommit
  ticket.revision += 1
  ticket.updatedAt = Date.now()
  ticket.history.push({ at: Date.now(), from: ticket.phase, to: ticket.phase, actor: 'lead', action: 'bind-worktree' })
  return ticket
}

/**
 * Move the ticket into the human queue because a notice could not be delivered.
 * @param board - mutable board.
 * @param id - ticket id.
 * @param detail - which role failed and why.
 * @returns the queued incident notice.
 */
export function raiseDeliveryIncident(board, id, detail) {
  const ticket = getTicket(board, id)
  const previous = ticket.phase
  ticket.human = {
    kind: 'incident',
    question: `A ${detail.role} notice could not be delivered: ${detail.error}`,
    options: [],
    answer: null,
    resumeTo: previous,
    askedBy: 'omniagent',
    at: Date.now(),
  }
  if (ticket.phase !== 'merged' && ticket.phase !== 'aborted') ticket.phase = 'awaiting_human'
  ticket.revision += 1
  ticket.updatedAt = Date.now()
  ticket.history.push({ at: Date.now(), from: previous, to: ticket.phase, actor: 'omniagent', action: 'incident' })
  return enqueue(ticket, noticeFor(ticket, 'incident', { payload: detail }))
}

/**
 * Resume a ticket that was parked only because a notice could not be delivered.
 * @param board - mutable board.
 * @param id - ticket id.
 * @returns the resumed ticket, or undefined when it is not an incident.
 */
export function resumeIncident(board, id) {
  const ticket = getTicket(board, id)
  if (ticket.phase !== 'awaiting_human' || ticket.human?.kind !== 'incident') return undefined
  const previous = ticket.phase
  ticket.phase = ticket.human.resumeTo ?? 'review_pending'
  ticket.human = null
  ticket.outbox = []
  ticket.revision += 1
  ticket.updatedAt = Date.now()
  ticket.history.push({ at: ticket.updatedAt, from: previous, to: ticket.phase, actor: 'you (panel)', action: 'resume-incident' })
  return ticket
}

/** Drop one delivered notice from the ticket outbox. */
export function ackNotice(board, id, noticeId) {
  const ticket = getTicket(board, id)
  ticket.outbox = ticket.outbox.filter((notice) => notice.id !== noticeId)
}

/** Record one failed delivery attempt. */
export function failNotice(board, id, noticeId) {
  const ticket = getTicket(board, id)
  const notice = ticket.outbox.find((entry) => entry.id === noticeId)
  if (notice !== undefined) {
    notice.attempts += 1
    notice.lastError = 'delivery failed'
  }
}

/** Every queued notice across tickets, in creation order. */
export function pendingNotices(board) {
  return Object.values(board.tickets)
    .flatMap((ticket) => ticket.outbox.map((notice) => ({ ticketId: ticket.id, notice })))
    .sort((a, b) => a.notice.createdAt - b.notice.createdAt)
}

/** Human queue: tickets waiting on a person, newest first. */
export function humanQueue(board, sessionId) {
  return listTickets(board, { phase: 'awaiting_human', sessionId }).reverse()
}

/** Release readiness: every ticket finished, or `ready` with the merges that remain. */
export function releaseStatus(board, sessionId, epicId) {
  const tickets = listTickets(board, { sessionId, epicId })
  const open = tickets.filter((ticket) => !['merged', 'aborted'].includes(ticket.phase))
  const epics = Object.values(board.epics ?? {})
    .filter((epic) => (sessionId === undefined || epic.sessionId === sessionId)
      && (epicId === undefined || epic.id === epicId))
    .map((epic) => {
      const mapped = epic.tickets.map((id) => board.tickets[id]).filter(Boolean)
      return {
        id: epic.id,
        title: epic.title,
        status: epic.status,
        tasks: epic.tasks.length,
        merged: mapped.filter((ticket) => ticket.phase === 'merged').length,
        open: mapped
          .filter((ticket) => !['merged', 'aborted'].includes(ticket.phase))
          .map((ticket) => ({ id: ticket.id, taskId: ticket.taskId, phase: ticket.phase })),
      }
    })
  return {
    ready: tickets.length > 0 && open.length === 0,
    total: tickets.length,
    merged: tickets.filter((ticket) => ticket.phase === 'merged').length,
    open: open.map((ticket) => ({ id: ticket.id, phase: ticket.phase })),
    epics,
    tickets: tickets.map((ticket) => ({
      id: ticket.id,
      epicId: ticket.epicId ?? null,
      taskId: ticket.taskId ?? null,
      phase: ticket.phase,
      branch: ticket.branch,
      mergeCommit: ticket.mergeCommit,
      acceptance: ticket.acceptance,
      selfTest: ticket.submissions.at(-1)?.selfTest ?? '',
      summary: ticket.submissions.at(-1)?.summary ?? '',
      testReport: ticket.submissions.at(-1)?.testReport ?? null,
      docFailures: ticket.rejections.at(-1)?.docFailures ?? null,
    })),
  }
}

/** Model-facing projection of one ticket. */
export function view(ticket) {
  return {
    id: ticket.id,
    title: ticket.title,
    sessionId: ticket.sessionId ?? null,
    phase: ticket.phase,
    revision: ticket.revision,
    acceptance: ticket.acceptance,
    files: ticket.files,
    epicId: ticket.epicId ?? null,
    taskId: ticket.taskId ?? null,
    dependsOn: ticket.dependsOn ?? [],
    docs: ticket.docs ?? null,
    taskRefs: ticket.taskRefs ?? null,
    docIds: ticket.docIds ?? null,
    acceptanceEvidence: ticket.acceptanceEvidence ?? null,
    owner: ticket.owner?.name ?? null,
    reviewer: ticket.reviewer?.name ?? null,
    branch: ticket.branch,
    worktree: ticket.worktree,
    pendingNotices: ticket.outbox.length,
    human: ticket.human,
    mergeCommit: ticket.mergeCommit,
    abortReason: ticket.abortReason ?? null,
    mr: ticket.mr,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    lastSubmission: ticket.submissions.at(-1) ?? null,
    lastRejection: ticket.rejections.at(-1) ?? null,
  }
}
