/**
 * Three-document work package unit tests: document storage and hashes, task
 * validation, the design confirmation gate, and epic locking.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import * as board from '../lib/board.js'
import * as docs from '../lib/docs.js'
import * as epic from '../lib/epic.js'

const LEAD = { sessionId: 's-lead', name: 'lead', isLead: true }
const REPO = () => mkdtempSync(join(tmpdir(), 'omniagent-epic-'))
const REQUIREMENT = '## R1 CSV parser\nParse rows.\n'
const DESIGN = '## D1 Parser\nTokenise cells.\n\n## D2 Export\nWrite the file.\n'
const TEST = '## T1 Parser test\nRound-trip a row.\n\n## T2 Export test\nCheck the bytes.\n'
const TASKS = [
  {
    id: 'parser',
    title: 'Parser',
    acceptance: ['parses a row'],
    requirementRefs: ['R1'],
    designRefs: ['D1'],
    testRefs: ['T1'],
  },
  {
    id: 'export',
    title: 'Export',
    acceptance: ['exports a row'],
    dependsOn: ['parser'],
    requirementRefs: ['R1'],
    designRefs: ['D2'],
    testRefs: ['T2'],
  },
]

function readyEpic() {
  const repo = REPO()
  const b = board.emptyBoard({ repo })
  const created = epic.createEpic(b, {
    title: 'CSV export',
    requirement: REQUIREMENT,
    sessionId: 's-lead',
    project: { id: 'team', repo },
    actor: LEAD,
  })
  epic.confirmRequirement(b, created.id, created.revision, { verdict: 'confirm', answer: '确认需求', actor: LEAD })
  const designed = epic.designDraft(b, created.id, b.epics[created.id].revision, { design: DESIGN, test: TEST, tasks: TASKS }, LEAD)
  return { b, repo, epic: b.epics[created.id], warnings: designed.warnings }
}

test('documents live under .omniagent/specs and expose stable ids', () => {
  const repo = REPO()
  assert.equal(docs.docPath(repo, 'csv', 'design'), join(repo, '.omniagent', 'specs', 'csv', 'design.md'))
  assert.deepEqual(docs.docIds(REQUIREMENT, 'requirement'), ['R1'])
  assert.deepEqual(docs.docIds(DESIGN, 'design'), ['D1', 'D2'])
  assert.throws(() => docs.docIds('## R1 one\n## R1 two\n', 'requirement'), { code: 'doc-id-duplicate' })
  assert.throws(() => docs.docPath('', 'csv', 'requirement'), { code: 'repo-required' })
})

test('writing a document is atomic and verifyDoc catches an external edit', () => {
  const repo = REPO()
  const path = docs.docPath(repo, 'csv', 'requirement')
  const written = docs.writeDocFile(path, REQUIREMENT)
  assert.equal(existsSync(path), true)
  assert.equal(readFileSync(path, 'utf8'), REQUIREMENT)
  assert.equal(written.sha256, docs.sha256(REQUIREMENT))
  docs.verifyDoc({ path, sha256: written.sha256 }, docs.readDocFile(path))
  writeFileSync(path, `${REQUIREMENT}\nmanual edit\n`)
  assert.throws(() => docs.verifyDoc({ path, sha256: written.sha256 }, docs.readDocFile(path)), { code: 'doc-modified' })
})

test('an epic needs a confirmed requirement before design, and design creates no tickets', () => {
  const repo = REPO()
  const b = board.emptyBoard({ repo })
  const created = epic.createEpic(b, {
    title: 'CSV export',
    requirement: REQUIREMENT,
    sessionId: 's-lead',
    project: { id: 'team', repo },
    actor: LEAD,
  })
  assert.equal(created.status, 'requirement_draft')
  assert.deepEqual(created.docIds.requirement, ['R1'])
  assert.throws(() => epic.designDraft(b, created.id, created.revision, { design: DESIGN, test: TEST, tasks: TASKS }, LEAD), {
    code: 'epic-not-confirmed',
  })
  epic.confirmRequirement(b, created.id, created.revision, { verdict: 'confirm', answer: '确认', actor: LEAD })
  const designed = epic.designDraft(b, created.id, b.epics[created.id].revision, { design: DESIGN, test: TEST, tasks: TASKS }, LEAD)
  assert.equal(b.epics[created.id].status, 'design_draft')
  assert.equal(b.epics[created.id].tickets.length, 0)
  assert.deepEqual(Object.keys(b.tickets), [])
  assert.equal(designed.warnings.length, 0)
  assert.equal(b.epics[created.id].tasks[1].dependsOn[0], 'parser')
  assert.equal(b.epics[created.id].tasks[0].ticketId, 'csv-export-parser')
})

test('task refs, ids, cycles, and ticket collisions are refused', () => {
  const { b, epic: record } = readyEpic()
  const revision = record.revision
  assert.throws(
    () => epic.designDraft(b, record.id, revision, {
      design: DESIGN, test: TEST,
      tasks: [{ ...TASKS[0], testRefs: ['T9'] }],
    }, LEAD),
    { code: 'doc-ref-unknown' },
  )
  assert.throws(
    () => epic.designDraft(b, record.id, revision, {
      design: DESIGN, test: TEST,
      tasks: [TASKS[0], { ...TASKS[1], dependsOn: ['parser', 'export'] }],
    }, LEAD),
    { code: 'task-cycle' },
  )
  board.specify(b, { id: 'csv-export-parser', title: 'clash', acceptance: ['x'] })
  assert.throws(
    () => epic.designDraft(b, record.id, revision, { design: DESIGN, test: TEST, tasks: TASKS }, LEAD),
    { code: 'ticket-id-conflict' },
  )
})

test('design confirmation changes keeps the draft; confirm freezes the package', () => {
  const { b, epic: record } = readyEpic()
  const draft = epic.confirmDesign(b, record.id, record.revision, { verdict: 'changes', answer: '补充导出细节', actor: LEAD })
  assert.equal(draft.status, 'design_draft')
  assert.equal(draft.tickets.length, 0)
  const ready = epic.confirmDesign(b, record.id, draft.revision, { verdict: 'confirm', answer: '设计确认', actor: LEAD })
  assert.equal(ready.status, 'design_ready')
  assert.deepEqual(ready.tickets, ['csv-export-parser', 'csv-export-export'])
  assert.ok(ready.design.confirmedAt)
  assert.throws(
    () => epic.updateRequirement(b, ready.id, ready.revision, REQUIREMENT, LEAD),
    { code: 'epic-locked' },
  )
  assert.throws(
    () => epic.designDraft(b, ready.id, ready.revision, { design: DESIGN, test: TEST, tasks: TASKS }, LEAD),
    { code: 'epic-locked' },
  )
})

test('uncovered document items and overlapping parallel scopes are warnings', () => {
  const repo = REPO()
  const b = board.emptyBoard({ repo })
  const created = epic.createEpic(b, {
    title: 'Warn',
    requirement: `${REQUIREMENT}\n## R2 Uncovered\n`,
    sessionId: 's-lead',
    project: { id: 'team', repo },
    actor: LEAD,
  })
  epic.confirmRequirement(b, created.id, created.revision, { verdict: 'confirm', answer: 'ok', actor: LEAD })
  const design = `${DESIGN}\n## D3 Uncovered\n`
  const result = epic.designDraft(b, created.id, b.epics[created.id].revision, {
    design,
    test: TEST,
    tasks: [
      { ...TASKS[0], files: ['src/**'] },
      { ...TASKS[1], dependsOn: [], files: ['src/parser.js'] },
    ],
  }, LEAD)
  assert.ok(result.warnings.some((warning) => warning.code === 'uncovered-requirement' && warning.ref === 'R2'))
  assert.ok(result.warnings.some((warning) => warning.code === 'uncovered-design' && warning.ref === 'D3'))
  assert.ok(result.warnings.some((warning) => warning.code === 'overlapping-scope'))
})

test('task tickets require a complete test report and accept document-level failures', () => {
  const b = board.emptyBoard({})
  const created = board.specify(b, {
    title: 'Task',
    acceptance: ['works'],
    epicId: 'csv-export',
    taskId: 'parser',
    taskRefs: { requirement: ['R1'], design: ['D1'], test: ['T1'] },
    docIds: { requirement: ['R1'], design: ['D1'], test: ['T1'] },
  })
  const ticket = b.tickets[created.id]
  assert.equal(board.validateTestReport({ epicId: null }, undefined), null, 'legacy tickets need no report')
  assert.equal(board.validateTestReport(ticket, [{ id: 'T1', result: 'pass', evidence: 'ok' }]).length, 1)
  assert.throws(() => board.validateTestReport(ticket, undefined), { code: 'test-report-required' })
  assert.throws(() => board.validateTestReport(ticket, [{ id: 'T1', result: 'pass', evidence: 'ok' }, { id: 'T1', result: 'pass', evidence: 'again' }]), { code: 'test-report-incomplete' })
  assert.throws(() => board.validateTestReport(ticket, [{ id: 'T9', result: 'pass', evidence: 'ok' }]), { code: 'test-report-unknown' })
  assert.throws(() => board.validateTestReport(ticket, [{ id: 'T1', result: 'maybe', evidence: 'ok' }]), { code: 'test-report-invalid' })

  const dev = { sessionId: 's-dev', name: 'dev', isLead: false }
  board.transition(b, ticket.id, 'claim', { actor: dev, expectedRevision: 1 })
  const submitted = board.transition(b, ticket.id, 'submit', {
    actor: dev,
    expectedRevision: 2,
    payload: { testReport: [{ id: 'T1', result: 'fail', evidence: 'failed' }] },
  })
  assert.throws(
    () => board.transition(b, ticket.id, 'accept', {
      actor: LEAD, expectedRevision: submitted.ticket.revision, payload: { evidence: 'checked' },
    }),
    { code: 'test-not-passed' },
  )
  assert.throws(
    () => board.transition(b, ticket.id, 'reject', {
      actor: LEAD,
      expectedRevision: submitted.ticket.revision,
      payload: { failed: [], evidence: 'x', docFailures: [{ doc: 'design', ref: 'D9', evidence: 'x' }] },
    }),
    { code: 'doc-failure-unknown' },
  )
  const rejected = board.transition(b, ticket.id, 'reject', {
    actor: LEAD,
    expectedRevision: submitted.ticket.revision,
    payload: {
      failed: [],
      evidence: 'design mismatch',
      docFailures: [{ doc: 'design', ref: 'D1', evidence: 'layout wrong' }],
    },
  })
  assert.equal(rejected.ticket.phase, 'changes_requested')
  assert.deepEqual(rejected.ticket.rejections.at(-1).docFailures, [{ doc: 'design', ref: 'D1', evidence: 'layout wrong' }])
})
