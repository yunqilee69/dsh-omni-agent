import { BoardError, projectSnapshot } from './board.js'
import { DOC_KINDS, docIds, docPath, sha256, writeDocFile } from './docs.js'

/** Epic statuses, in lifecycle order. */
export const EPIC_STATUSES = [
  'requirement_draft',
  'requirement_confirmed',
  'design_draft',
  'design_ready',
  'done',
  'aborted',
]

const TERMINAL = new Set(['done', 'aborted'])
const ACTIVE = new Set(['requirement_draft', 'requirement_confirmed', 'design_draft', 'design_ready'])
const TASK_ID = /^[a-z0-9][a-z0-9-]{0,39}$/
const VERDICTS = ['confirm', 'changes']

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key)

function epicId(board, title) {
  const base = String(title ?? '').toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'epic'
  const taken = (id) => own(board.epics ?? {}, id)
  if (!taken(base)) return base
  for (let index = 2; ; index += 1) {
    const candidate = `${base}-${index}`
    if (!taken(candidate)) return candidate
  }
}

/**
 * Read one epic or fail with a stable error code.
 * @param board - board holding `epics`.
 * @param id - epic id.
 * @returns the epic.
 */
export function getEpic(board, id) {
  const epic = board.epics?.[id]
  if (epic === undefined) throw new BoardError('epic-not-found', `no epic "${id}"`)
  return epic
}

function requireRevision(epic, expected) {
  if (!Number.isSafeInteger(expected)) throw new BoardError('revision-required', 'expected_revision is required')
  if (expected !== epic.revision) {
    throw new BoardError(
      'revision-conflict',
      `epic ${epic.id} is at revision ${epic.revision}, not ${expected}; read it again with feature_epic_get`,
    )
  }
}

function touch(epic, action, from, to, actor, note) {
  const at = Date.now()
  epic.revision += 1
  epic.updatedAt = at
  epic.history.push({
    at,
    from,
    to,
    actor: actor?.name ?? actor ?? 'lead',
    action,
    ...(note === undefined || note === '' ? {} : { note: String(note).slice(0, 500) }),
  })
}

function requireText(value, code, message) {
  if (typeof value !== 'string' || value.trim() === '') throw new BoardError(code, message)
  return value
}

function requireAnswer(answer) {
  return requireText(answer, 'answer-required', 'answer must record the user’s own conclusion')
}

function requireVerdict(verdict) {
  if (!VERDICTS.includes(verdict)) throw new BoardError('verdict-invalid', 'verdict must be confirm or changes')
  return verdict
}

function docMeta(path, content, version, at) {
  return { path, version, sha256: sha256(content), updatedAt: at }
}

function repoOf(epic) {
  return epic.project?.repo ?? ''
}

/**
 * Create one epic and write its requirement document.
 * @param board - mutable board.
 * @param input - title, requirement Markdown, sessionId, project, actor.
 * @returns the new epic.
 */
export function createEpic(board, { title, requirement, sessionId, project, actor }) {
  const cleanTitle = requireText(title, 'epic-title-required', 'an epic needs a title')
  const content = requireText(requirement, 'requirement-required', 'an epic needs a requirement document')
  const id = epicId(board, cleanTitle)
  const repo = project?.repo ?? ''
  const path = docPath(repo, id, 'requirement')
  const at = Date.now()
  const written = writeDocFile(path, content)
  const epic = {
    id,
    title: cleanTitle.trim(),
    sessionId: sessionId ?? null,
    projectId: project?.id ?? null,
    project: projectSnapshot(project ?? {}),
    status: 'requirement_draft',
    revision: 1,
    requirement: { ...docMeta(written.path, content, 1, at) },
    design: null,
    test: null,
    docIds: { requirement: docIds(content, 'requirement'), design: [], test: [] },
    tasks: [],
    tickets: [],
    abortReason: null,
    history: [{ at, from: null, to: 'requirement_draft', actor: actor?.name ?? 'lead', action: 'epic-create' }],
    createdAt: at,
    updatedAt: at,
  }
  board.epics ??= {}
  board.epics[id] = epic
  return epic
}

/**
 * Rewrite the requirement document. Any earlier confirmation is cleared.
 */
export function updateRequirement(board, id, expectedRevision, requirement, actor) {
  const epic = getEpic(board, id)
  requireRevision(epic, expectedRevision)
  if (epic.status === 'design_ready' || epic.status === 'done' || epic.status === 'aborted') {
    throw new BoardError('epic-locked', `epic ${epic.id} is ${epic.status}; its documents are frozen`)
  }
  const content = requireText(requirement, 'requirement-required', 'the requirement document cannot be empty')
  const from = epic.status
  const version = epic.requirement.version + 1
  const at = Date.now()
  const written = writeDocFile(epic.requirement.path, content)
  epic.requirement = { ...docMeta(written.path, content, version, at) }
  epic.docIds = { ...epic.docIds, requirement: docIds(content, 'requirement') }
  epic.status = 'requirement_draft'
  touch(epic, 'requirement-update', from, epic.status, actor)
  return epic
}

/**
 * Record the user's verdict on the requirement document. `changes` keeps the
 * draft open so the lead can rewrite it and ask again.
 */
export function confirmRequirement(board, id, expectedRevision, { verdict, answer, actor }) {
  const epic = getEpic(board, id)
  requireRevision(epic, expectedRevision)
  requireAnswer(answer)
  requireVerdict(verdict)
  if (epic.status !== 'requirement_draft') {
    throw new BoardError('epic-not-confirmed', `epic ${epic.id} is ${epic.status}; requirement confirmation needs requirement_draft`)
  }
  const from = epic.status
  if (verdict === 'confirm') {
    epic.requirement = {
      ...epic.requirement,
      confirmedAt: Date.now(),
      confirmedBy: actor?.name ?? actor ?? 'lead',
      confirmedAnswer: answer,
    }
    epic.status = 'requirement_confirmed'
  }
  touch(epic, verdict === 'confirm' ? 'requirement-confirm' : 'requirement-changes', from, epic.status, actor, answer)
  return epic
}

function overlapScope(left, right) {
  const clean = (value) => String(value).replace(/\/+$/, '').replace(/\/\*\*$/, '').replace(/\/\*$/, '').replace(/\*$/, '')
  const a = clean(left)
  const b = clean(right)
  if (a === '' || b === '') return false
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`) || (a.endsWith('*') && b.startsWith(a.slice(0, -1)))
}

function dependencyClosure(tasks, id) {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const seen = new Set()
  const stack = [...(byId.get(id)?.dependsOn ?? [])]
  while (stack.length > 0) {
    const current = stack.pop()
    if (seen.has(current)) continue
    seen.add(current)
    for (const next of byId.get(current)?.dependsOn ?? []) stack.push(next)
  }
  return seen
}

function validateTasks(board, epic, design, test, input) {
  if (!Array.isArray(input) || input.length === 0) {
    throw new BoardError('task-invalid', 'tasks must be a non-empty array')
  }
  const requirementIds = new Set(epic.docIds?.requirement ?? [])
  const designIds = new Set(docIds(design, 'design'))
  const testIds = new Set(docIds(test, 'test'))
  const ids = new Set()
  const tasks = []
  for (const raw of input) {
    if (raw === null || typeof raw !== 'object') throw new BoardError('task-invalid', 'each task must be an object')
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    if (!TASK_ID.test(id)) throw new BoardError('task-invalid', `task id "${raw.id}" must be kebab-case`)
    if (ids.has(id)) throw new BoardError('task-invalid', `task id "${id}" is repeated`)
    ids.add(id)
    const title = requireText(raw.title, 'task-invalid', `task ${id} needs a title`)
    const acceptance = Array.isArray(raw.acceptance) ? raw.acceptance.map((item) => String(item ?? '').trim()).filter(Boolean) : []
    if (acceptance.length === 0) {
      throw new BoardError('task-acceptance-required', `task ${id} needs at least one acceptance criterion`)
    }
    const list = (value) => (Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean) : [])
    const dependsOn = list(raw.dependsOn)
    if (dependsOn.includes(id)) throw new BoardError('task-cycle', `task ${id} depends on itself`)
    const refs = (value, allowed, docName) => {
      const values = list(value)
      if (values.length === 0) throw new BoardError('doc-ref-unknown', `task ${id} needs at least one ${docName} ref`)
      for (const ref of values) {
        if (!allowed.has(ref)) {
          throw new BoardError('doc-ref-unknown', `task ${id} references ${docName} item ${ref}, which does not exist`)
        }
      }
      return values
    }
    tasks.push({
      id,
      title: title.trim(),
      ticketId: `${epic.id}-${id}`,
      dependsOn,
      files: list(raw.files),
      acceptance,
      requirementRefs: refs(raw.requirementRefs, requirementIds, 'requirement'),
      designRefs: refs(raw.designRefs, designIds, 'design'),
      testRefs: refs(raw.testRefs, testIds, 'test'),
    })
  }
  const byId = new Map(tasks.map((task) => [task.id, task]))
  for (const task of tasks) {
    for (const dependency of task.dependsOn) {
      if (!byId.has(dependency)) {
        throw new BoardError('task-dependency-unknown', `task ${task.id} depends on unknown task ${dependency}`)
      }
    }
  }
  // Cycle detection through depth-first search over the dependency edges.
  const visiting = new Set()
  const visited = new Set()
  const visit = (id) => {
    if (visited.has(id)) return
    if (visiting.has(id)) throw new BoardError('task-cycle', `task dependencies form a cycle at ${id}`)
    visiting.add(id)
    for (const dependency of byId.get(id).dependsOn) visit(dependency)
    visiting.delete(id)
    visited.add(id)
  }
  for (const task of tasks) visit(task.id)

  for (const task of tasks) {
    if (board.tickets?.[task.ticketId] !== undefined) {
      throw new BoardError('ticket-id-conflict', `ticket id ${task.ticketId} already exists`)
    }
  }

  const referenced = {
    requirement: new Set(tasks.flatMap((task) => task.requirementRefs)),
    design: new Set(tasks.flatMap((task) => task.designRefs)),
    test: new Set(tasks.flatMap((task) => task.testRefs)),
  }
  const warnings = []
  for (const kind of DOC_KINDS) {
    for (const id of kind === 'requirement' ? requirementIds : kind === 'design' ? designIds : testIds) {
      if (!referenced[kind].has(id)) warnings.push({ code: `uncovered-${kind}`, ref: id })
    }
  }
  for (let left = 0; left < tasks.length; left += 1) {
    for (let right = left + 1; right < tasks.length; right += 1) {
      const a = tasks[left]
      const b = tasks[right]
      const closureA = dependencyClosure(tasks, a.id)
      const closureB = dependencyClosure(tasks, b.id)
      if (closureA.has(b.id) || closureB.has(a.id)) continue
      const shared = []
      for (const fileA of a.files) {
        for (const fileB of b.files) {
          if (overlapScope(fileA, fileB)) shared.push(fileA === fileB ? fileA : `${fileA} ↔ ${fileB}`)
        }
      }
      if (shared.length > 0) {
        warnings.push({ code: 'overlapping-scope', tasks: [a.id, b.id], files: [...new Set(shared)] })
      }
    }
  }
  return { tasks, warnings, requirementIds: [...requirementIds], designIds: [...designIds], testIds: [...testIds] }
}

/**
 * Write the design and test documents and split the design into tasks. No
 * ticket is created here: the task package is shown to the user for design
 * confirmation first.
 */
export function designDraft(board, id, expectedRevision, { design, test, tasks }, actor) {
  const epic = getEpic(board, id)
  requireRevision(epic, expectedRevision)
  if (epic.status === 'design_ready' || epic.status === 'done' || epic.status === 'aborted') {
    throw new BoardError('epic-locked', `epic ${epic.id} is ${epic.status}; its documents are frozen`)
  }
  if (epic.status !== 'requirement_confirmed' && epic.status !== 'design_draft') {
    throw new BoardError('epic-not-confirmed', `epic ${epic.id} needs a confirmed requirement before design`)
  }
  const designText = requireText(design, 'design-required', 'a design document is required')
  const testText = requireText(test, 'test-required', 'a test document is required')
  const validated = validateTasks(board, epic, designText, testText, tasks)
  const at = Date.now()
  const designPath = epic.design?.path ?? docPath(repoOf(epic), epic.id, 'design')
  const testPath = epic.test?.path ?? docPath(repoOf(epic), epic.id, 'test')
  const designVersion = (epic.design?.version ?? 0) + 1
  const testVersion = (epic.test?.version ?? 0) + 1
  const writtenDesign = writeDocFile(designPath, designText)
  const writtenTest = writeDocFile(testPath, testText)
  const from = epic.status
  epic.design = docMeta(writtenDesign.path, designText, designVersion, at)
  epic.test = docMeta(writtenTest.path, testText, testVersion, at)
  epic.docIds = {
    requirement: [...validated.requirementIds],
    design: [...validated.designIds],
    test: [...validated.testIds],
  }
  epic.tasks = validated.tasks
  epic.tickets = []
  epic.warnings = validated.warnings
  epic.status = 'design_draft'
  touch(epic, from === 'design_draft' ? 'design-revise' : 'design-draft', from, epic.status, actor)
  return { epic, warnings: validated.warnings }
}

/**
 * Record the user's verdict on the design package. Only `confirm` creates the
 * task tickets; `changes` leaves the design editable for another redesign.
 */
export function confirmDesign(board, id, expectedRevision, { verdict, answer, actor }) {
  const epic = getEpic(board, id)
  requireRevision(epic, expectedRevision)
  requireAnswer(answer)
  requireVerdict(verdict)
  if (epic.status !== 'design_draft') {
    throw new BoardError('design-not-ready', `epic ${epic.id} is ${epic.status}; design confirmation needs design_draft`)
  }
  const from = epic.status
  if (verdict === 'confirm') {
    epic.design = {
      ...epic.design,
      confirmedAt: Date.now(),
      confirmedBy: actor?.name ?? actor ?? 'lead',
      confirmedAnswer: answer,
    }
    epic.tickets = epic.tasks.map((task) => task.ticketId)
    epic.status = 'design_ready'
  }
  touch(epic, verdict === 'confirm' ? 'design-confirm' : 'design-changes', from, epic.status, actor, answer)
  return epic
}

/** Abort one epic. The caller cascades the abort to its open tickets. */
export function abortEpic(board, id, expectedRevision, reason, actor) {
  const epic = getEpic(board, id)
  requireRevision(epic, expectedRevision)
  if (TERMINAL.has(epic.status)) {
    throw new BoardError('epic-terminal', `epic ${epic.id} is already ${epic.status}`)
  }
  const from = epic.status
  epic.status = 'aborted'
  epic.abortReason = String(reason ?? '')
  touch(epic, 'epic-abort', from, epic.status, actor, reason)
  return epic
}

/** Mark the epic done when its last task ticket merges. */
export function afterTicketMerged(board, ticketId) {
  const ticket = board.tickets?.[ticketId]
  if (ticket?.epicId == null) return null
  const epic = board.epics?.[ticket.epicId]
  if (epic === undefined || epic.status !== 'design_ready') return null
  if (epic.tickets.length === 0) return null
  const merged = epic.tickets.every((id) => board.tickets[id]?.phase === 'merged')
  if (!merged) return null
  const from = epic.status
  epic.status = 'done'
  touch(epic, 'epic-done', from, 'done', 'omniagent')
  return epic
}

/** Task ids whose tickets are not yet merged, with the ticket phase. */
export function dependencyBlockers(board, ticket) {
  if (ticket?.epicId == null || !Array.isArray(ticket.dependsOn) || ticket.dependsOn.length === 0) return []
  const blockers = []
  for (const taskId of ticket.dependsOn) {
    const dependency = Object.values(board.tickets ?? {}).find(
      (candidate) => candidate.epicId === ticket.epicId && candidate.taskId === taskId,
    )
    if (dependency === undefined) {
      blockers.push({ taskId, ticketId: null, phase: null })
    } else if (dependency.phase !== 'merged') {
      blockers.push({ taskId, ticketId: dependency.id, phase: dependency.phase })
    }
  }
  return blockers
}

/** Throw the proper dependency error when a task cannot be dispatched yet. */
export function assertDispatchable(board, ticket) {
  const blockers = dependencyBlockers(board, ticket)
  if (blockers.length === 0) return
  const aborted = blockers.find((blocker) => blocker.phase === 'aborted')
  if (aborted !== undefined) {
    throw new BoardError(
      'dependency-aborted',
      `task ${ticket.taskId} depends on ${aborted.taskId}, whose ticket ${aborted.ticketId ?? '(missing)'} is aborted`,
      blockers,
    )
  }
  throw new BoardError(
    'dependencies-open',
    `task ${ticket.taskId} waits for ${blockers.map((blocker) => `${blocker.taskId} (${blocker.phase ?? 'missing'})`).join(', ')}`,
    blockers,
  )
}

/** Document snapshot frozen on each task ticket. */
export function docsSnapshot(epic) {
  const pick = (doc) => (doc === null || doc === undefined
    ? null
    : { path: doc.path, version: doc.version, sha256: doc.sha256 })
  return { requirement: pick(epic.requirement), design: pick(epic.design), test: pick(epic.test) }
}

/** Model-facing view of one epic, including the live ticket phase of each task. */
export function viewEpic(board, epic) {
  const tasks = epic.tasks.map((task) => {
    const ticket = board.tickets?.[task.ticketId]
    const blockedBy = ticket === undefined
      ? []
      : dependencyBlockers(board, ticket)
    return {
      id: task.id,
      title: task.title,
      ticketId: task.ticketId,
      ticketPhase: ticket?.phase ?? null,
      dependsOn: task.dependsOn,
      blockedBy,
      files: task.files,
      acceptance: task.acceptance,
      requirementRefs: task.requirementRefs,
      designRefs: task.designRefs,
      testRefs: task.testRefs,
    }
  })
  return {
    id: epic.id,
    title: epic.title,
    sessionId: epic.sessionId ?? null,
    projectId: epic.projectId ?? null,
    status: epic.status,
    revision: epic.revision,
    requirement: epic.requirement,
    design: epic.design,
    test: epic.test,
    docIds: epic.docIds,
    tasks,
    tickets: epic.tickets,
    warnings: epic.warnings ?? [],
    abortReason: epic.abortReason ?? null,
    history: epic.history.slice(-6),
    createdAt: epic.createdAt,
    updatedAt: epic.updatedAt,
  }
}

/** Epic summaries for a session. */
export function listEpics(board, filter = {}) {
  return Object.values(board.epics ?? {})
    .filter((epic) => (filter.sessionId === undefined || epic.sessionId === filter.sessionId)
      && (filter.status === undefined || epic.status === filter.status)
      && (filter.epicId === undefined || epic.id === filter.epicId))
    .sort((left, right) => left.createdAt - right.createdAt)
}

/** Compact epic summary for release status and lists. */
export function epicSummary(board, epic) {
  const tickets = epic.tickets.map((id) => board.tickets?.[id]).filter(Boolean)
  return {
    id: epic.id,
    title: epic.title,
    status: epic.status,
    tasks: epic.tasks.length,
    merged: tickets.filter((ticket) => ticket.phase === 'merged').length,
    open: tickets.filter((ticket) => !['merged', 'aborted'].includes(ticket.phase)).map((ticket) => ({
      id: ticket.id,
      taskId: ticket.taskId,
      phase: ticket.phase,
    })),
  }
}

export { ACTIVE, TERMINAL }
