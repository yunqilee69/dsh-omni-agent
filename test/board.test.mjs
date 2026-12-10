/**
 * Board and git behaviour tests: the phase machine, compare-and-set, role
 * checks, the notice outbox, and an all-or-nothing merge. Run with
 * `node --test test/`.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import * as board from '../lib/board.js'
import * as git from '../lib/git.js'

const LEAD = { sessionId: 's-lead', name: 'lead', isLead: true }
const DEV = { sessionId: 's-dev', name: 'lead/dev-csv', isLead: false }
const REV = { sessionId: 's-rev', name: 'lead/rev-csv', isLead: false }

/** A board with one ticket in `developing`, claimed by DEV. */
function claimed() {
  const b = board.emptyBoard({})
  const created = board.specify(b, { title: 'CSV export', acceptance: ['exports file', 'roundtrips values'] })
  board.transition(b, created.id, 'claim', { actor: DEV, expectedRevision: 1 })
  return { b, id: created.id }
}

test('specify assigns stable criterion ids and unique ticket ids', () => {
  const b = board.emptyBoard({})
  const first = board.specify(b, { title: 'CSV export', acceptance: ['exports file', 'roundtrips values'] })
  const second = board.specify(b, { title: 'CSV export', acceptance: ['exports file'] })
  assert.deepEqual(first.acceptance.map((c) => c.id), ['exports-file', 'roundtrips-values'])
  assert.equal(first.phase, 'specified')
  assert.equal(first.revision, 1)
  assert.notEqual(second.id, first.id)
})

test('tickets belong to the session that created them', () => {
  const b = board.emptyBoard({})
  const first = board.specify(b, { title: 'Alpha work', acceptance: ['alpha'], sessionId: 'session-a' })
  const second = board.specify(b, { title: 'Beta work', acceptance: ['beta'], sessionId: 'session-b' })
  assert.equal(first.sessionId, 'session-a')
  assert.deepEqual(board.listTickets(b, { sessionId: 'session-a' }).map((t) => t.id), [first.id])
  assert.deepEqual(board.listTickets(b, { sessionId: 'session-b' }).map((t) => t.id), [second.id])
  assert.deepEqual(board.listTickets(b, { sessionId: 'session-c' }), [])
  assert.equal(board.listTickets(b).length, 2)
})

test('auxiliary conversations are recorded per parent session', () => {
  const b = board.emptyBoard({})
  assert.deepEqual(board.listAux(b, 'session-a'), [])
  board.recordAux(b, 'session-a', 'aux-1')
  board.recordAux(b, 'session-a', 'aux-2')
  board.recordAux(b, 'session-b', 'aux-3')
  assert.deepEqual(board.listAux(b, 'session-a').map((row) => row.id), ['aux-1', 'aux-2'])
  assert.deepEqual(board.listAux(b, 'session-b').map((row) => row.id), ['aux-3'])
  board.recordAux(b, 'session-a', 'aux-1')
  assert.equal(board.listAux(b, 'session-a').length, 2, 'recording twice keeps one row')
})

test('a ticket needs at least one acceptance criterion', () => {
  const b = board.emptyBoard({})
  assert.throws(() => board.specify(b, { title: 'empty', acceptance: [] }), { code: 'acceptance-required' })
})

test('claim binds the owner, and the lead may not claim', () => {
  const { b, id } = claimed()
  assert.equal(board.getTicket(b, id).owner.name, DEV.name)
  const fresh = board.specify(b, { title: 'Lead tries', acceptance: ['a'] })
  assert.throws(
    () => board.transition(b, fresh.id, 'claim', { actor: LEAD, expectedRevision: 1 }),
    { code: 'role-conflict' },
  )
})

test('a stale revision is refused instead of overwriting', () => {
  const { b, id } = claimed()
  assert.throws(
    () => board.transition(b, id, 'submit', { actor: DEV, expectedRevision: 1, payload: { summary: 'x', selfTest: 'y' } }),
    { code: 'revision-conflict' },
  )
})

test('an illegal transition is refused', () => {
  const b = board.emptyBoard({})
  const t = board.specify(b, { title: 'CSV export', acceptance: ['a'] })
  assert.throws(
    () => board.transition(b, t.id, 'submit', { actor: DEV, expectedRevision: 1, payload: {} }),
    { code: 'illegal-transition' },
  )
})

test('submit pages nobody: the Host starts the reviewer itself', () => {
  const { b, id } = claimed()
  const { ticket, notices, lead } = board.transition(b, id, 'submit', {
    actor: DEV, expectedRevision: 2, payload: { summary: 'wrote it', selfTest: 'npm test' },
  })
  assert.equal(ticket.phase, 'review_pending')
  assert.equal(notices.length, 0, 'no reviewer is bound yet, so no agent is woken')
  assert.deepEqual(lead, [], 'the lead is no longer asked to spawn a reviewer')
})

test('reject needs criterion ids from the ticket and queues a notice to the owner', () => {
  const { b, id } = claimed()
  board.transition(b, id, 'submit', { actor: DEV, expectedRevision: 2, payload: { summary: 's', selfTest: 't' } })
  assert.throws(
    () => board.transition(b, id, 'reject', { actor: REV, expectedRevision: 3, payload: { failed: ['made-up'], evidence: 'x' } }),
    { code: 'unknown-criterion' },
  )
  const { ticket, notices } = board.transition(b, id, 'reject', {
    actor: REV, expectedRevision: 3, payload: { failed: ['roundtrips-values'], evidence: 'empty input returns []' },
  })
  assert.equal(ticket.phase, 'changes_requested')
  assert.equal(ticket.reviewer.name, REV.name)
  assert.equal(notices[0].targetSessionId, DEV.sessionId)
  assert.match(notices[0].text, /roundtrips-values/)
})

test('the owner cannot review its own ticket', () => {
  const { b, id } = claimed()
  board.transition(b, id, 'submit', { actor: DEV, expectedRevision: 2, payload: { summary: 's', selfTest: 't' } })
  assert.throws(
    () => board.transition(b, id, 'reject', { actor: DEV, expectedRevision: 3, payload: { failed: ['exports-file'], evidence: 'x' } }),
    { code: 'self-review' },
  )
})

test('a rejected ticket reopens the same owner on claim', () => {
  const { b, id } = claimed()
  board.transition(b, id, 'submit', { actor: DEV, expectedRevision: 2, payload: { summary: 's', selfTest: 't' } })
  board.transition(b, id, 'reject', { actor: REV, expectedRevision: 3, payload: { failed: ['exports-file'], evidence: 'e' } })
  const { ticket } = board.transition(b, id, 'claim', { actor: DEV, expectedRevision: 4 })
  assert.equal(ticket.phase, 'developing')
  assert.equal(ticket.owner.name, DEV.name)
  assert.throws(
    () => board.transition(b, id, 'claim', { actor: REV, expectedRevision: 5 }),
    { code: 'illegal-transition' },
  )
})

test('a failed delivery moves the ticket to the human queue, and the answer resumes it', () => {
  const { b, id } = claimed()
  board.transition(b, id, 'submit', { actor: DEV, expectedRevision: 2, payload: { summary: 's', selfTest: 't' } })
  const incident = board.raiseDeliveryIncident(b, id, { role: 'reviewer', error: 'not-resumable' })
  assert.equal(board.getTicket(b, id).phase, 'awaiting_human')
  assert.equal(board.humanQueue(b).length, 1)
  assert.match(incident.lead[0], /not-resumable/)
  const revision = board.getTicket(b, id).revision
  const { ticket } = board.transition(b, id, 'answer', {
    actor: LEAD, expectedRevision: revision, payload: { answer: 'respawn the reviewer' },
  })
  assert.equal(ticket.phase, 'review_pending')
  assert.equal(board.humanQueue(b).length, 0)
})

test('an escalated ticket blocks only itself', () => {
  const { b, id } = claimed()
  const other = board.specify(b, { title: 'Second task', acceptance: ['works'] })
  board.transition(b, other.id, 'claim', { actor: { ...DEV, sessionId: 's-dev2', name: 'lead/dev-2' }, expectedRevision: 1 })
  board.transition(b, id, 'escalate', { actor: DEV, expectedRevision: 2, payload: { question: 'Which encoding?' } })
  assert.equal(board.getTicket(b, id).phase, 'awaiting_human')
  assert.equal(board.getTicket(b, other.id).phase, 'developing')
  const status = board.releaseStatus(b)
  assert.equal(status.ready, false)
  assert.deepEqual(status.open.map((t) => t.id).sort(), [id, other.id].sort())
})

test('merge serialises, succeeds with a merge commit, and a conflict leaves the branch untouched', () => {
  const root = mkdtempSync(join(tmpdir(), 'omnidsh-git-'))
  const repo = join(root, 'repo')
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'test@example.com'])
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'Test'])
  writeFileSync(join(repo, 'app.txt'), 'base\n')
  execFileSync('git', ['-C', repo, 'add', '.'])
  execFileSync('git', ['-C', repo, 'commit', '-qm', 'base'])
  execFileSync('git', ['-C', repo, 'branch', 'develop'])
  const worktreeRoot = join(root, 'wt')

  const wtA = git.createWorktree({ repo, worktreeRoot, branch: 'feat-a', path: join(worktreeRoot, 'feat-a'), base: 'develop' })
  writeFileSync(join(wtA, 'a.txt'), 'a\n')
  execFileSync('git', ['-C', wtA, 'add', '.'])
  execFileSync('git', ['-C', wtA, 'commit', '-qm', 'feat a'])

  const integration = git.ensureIntegrationWorktree({
    repo, worktreeRoot, branch: 'develop', path: join(worktreeRoot, '_integration'),
  })
  const before = git.headOf(integration)
  const ok = git.mergeBranch({ worktree: integration, branch: 'feat-a', message: 'merge a' })
  assert.equal(ok.ok, true)
  assert.notEqual(ok.commit, before)
  assert.match(execFileSync('git', ['-C', integration, 'log', '--pretty=%s', '-1'], { encoding: 'utf8' }), /merge a/)

  // Conflicting ticket rewrites the same file the merged branch created.
  const wtB = git.createWorktree({ repo, worktreeRoot, branch: 'feat-b', path: join(worktreeRoot, 'feat-b'), base: 'develop' })
  writeFileSync(join(wtB, 'app.txt'), 'conflict\n')
  execFileSync('git', ['-C', wtB, 'add', '.'])
  execFileSync('git', ['-C', wtB, 'commit', '-qm', 'feat b'])
  execFileSync('git', ['-C', integration, 'config', 'user.email', 'test@example.com'])
  execFileSync('git', ['-C', integration, 'config', 'user.name', 'Test'])
  writeFileSync(join(integration, 'app.txt'), 'integration side\n')
  execFileSync('git', ['-C', integration, 'add', '.'])
  execFileSync('git', ['-C', integration, 'commit', '-qm', 'integration side'])

  const head = git.headOf(integration)
  const conflict = git.mergeBranch({ worktree: integration, branch: 'feat-b', message: 'merge b' })
  assert.equal(conflict.ok, false)
  assert.equal(conflict.unchanged, true)
  assert.equal(git.headOf(integration), head)
  assert.equal(execFileSync('git', ['-C', integration, 'status', '--porcelain'], { encoding: 'utf8' }).trim(), '')
})

/** A ticket parked in `merging`, the phase an interrupted merge leaves behind. */
function merging() {
  const { b, id } = claimed()
  board.transition(b, id, 'submit', { actor: DEV, expectedRevision: 2, payload: { summary: 's', selfTest: 't' } })
  board.transition(b, id, 'accept', { actor: LEAD, expectedRevision: 3 })
  board.transition(b, id, 'merge_start', { actor: LEAD, expectedRevision: 4 })
  return { b, id }
}

test('abort ends a working ticket, keeps the reason, and tells the owner to stop', () => {
  const { b, id } = claimed()
  const { ticket, notices } = board.transition(b, id, 'abort', {
    actor: LEAD, expectedRevision: 2, payload: { reason: 'superseded by the init ticket' },
  })
  assert.equal(ticket.phase, 'aborted')
  assert.equal(ticket.abortReason, 'superseded by the init ticket')
  assert.equal(board.getTicket(b, id).history.at(-1).note, 'superseded by the init ticket')
  assert.equal(notices.length, 1, 'the developer still holding the worktree is told to stop')
  assert.equal(notices[0].targetSessionId, DEV.sessionId)
  assert.equal(notices[0].kind, 'aborted')
  assert.match(notices[0].text, /superseded by the init ticket/)
  assert.deepEqual(board.releaseStatus(b).open, [])
})

test('abort drops notices queued for the aborted ticket', () => {
  const { b, id } = claimed()
  board.transition(b, id, 'submit', { actor: DEV, expectedRevision: 2, payload: { summary: 's', selfTest: 't' } })
  board.transition(b, id, 'reject', { actor: REV, expectedRevision: 3, payload: { failed: ['exports-file'], evidence: 'e' } })
  assert.equal(board.getTicket(b, id).outbox.length, 1, 'the rejection notice is queued for the owner')
  board.transition(b, id, 'abort', { actor: LEAD, expectedRevision: 4, payload: { reason: 'plan changed' } })
  assert.equal(board.getTicket(b, id).outbox.length, 1, 'only the stop notice survives')
  assert.equal(board.getTicket(b, id).outbox[0].kind, 'aborted')
})

test('abort closes a ticket stranded in merging, without waking anyone', () => {
  const { b, id } = merging()
  assert.equal(board.getTicket(b, id).phase, 'merging')
  const { ticket, notices } = board.transition(b, id, 'abort', {
    actor: LEAD, expectedRevision: 5, payload: { reason: 'the merge never completed and the branch is dead' },
  })
  assert.equal(ticket.phase, 'aborted')
  assert.deepEqual(notices, [], 'the work was already submitted, so nobody has work to stop')
})

test('a finished ticket cannot be aborted twice', () => {
  const { b, id } = claimed()
  board.transition(b, id, 'submit', { actor: DEV, expectedRevision: 2, payload: { summary: 's', selfTest: 't' } })
  board.transition(b, id, 'accept', { actor: LEAD, expectedRevision: 3 })
  board.transition(b, id, 'merge_start', { actor: LEAD, expectedRevision: 4 })
  board.transition(b, id, 'merge_ok', { actor: LEAD, expectedRevision: 5, payload: { commit: 'abc1234' } })
  assert.equal(board.getTicket(b, id).mergeCommit, 'abc1234')
  assert.throws(
    () => board.transition(b, id, 'abort', { actor: LEAD, expectedRevision: 6, payload: { reason: 'late' } }),
    { code: 'illegal-transition' },
  )
})

test('merge_ok refuses an empty commit and leaves the phase alone', () => {
  const { b, id } = merging()
  assert.throws(
    () => board.transition(b, id, 'merge_ok', { actor: LEAD, expectedRevision: 5, payload: {} }),
    { code: 'commit-required' },
  )
  assert.equal(board.getTicket(b, id).phase, 'merging')
})

test('the file stamp moves when another writer saves, and adopt keeps the object identity', () => {
  const dir = mkdtempSync(join(tmpdir(), 'omnidsh-file-'))
  const file = join(dir, 'board.json')
  assert.equal(board.fileStamp(file), '', 'a missing file has no stamp')

  const first = board.emptyBoard({})
  board.specify(first, { title: 'Alpha', acceptance: ['a'] })
  board.saveBoard(file, first)
  const afterFirst = board.fileStamp(file)
  assert.notEqual(afterFirst, '')

  const second = board.loadBoard(file)
  board.specify(second, { title: 'Beta', acceptance: ['b'] })
  board.saveBoard(file, second)
  assert.notEqual(board.fileStamp(file), afterFirst, 'a rewrite changes the stamp')

  const live = board.emptyBoard({})
  board.adopt(live, board.loadBoard(file))
  assert.deepEqual(live.tickets, second.tickets, 'the live board now holds what the file holds')
  assert.deepEqual(Object.keys(live.tickets).length, 2)
})

test('the board ships helper roles beside developer and reviewer', () => {
  const roles = board.defaultRoles()
  assert.deepEqual(Object.keys(roles).sort(), ['developer', 'general', 'reviewer', 'search'])
  assert.match(roles.general.prompt, /short result/)
  assert.match(roles.search.prompt, /evidence/)
  for (const role of board.HELPER_ROLES) {
    assert.ok(roles[role], `${role} is a helper role`)
    assert.equal(roles[role].provider, '', 'a helper inherits the lead route until configured')
  }
})
