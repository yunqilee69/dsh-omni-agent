/**
 * OmniAgent preset row: the tools and the orchestration policy a session gets
 * when it selects the OmniAgent mode. The board itself lives in the Host row
 * (`./service`), so sessions in other modes carry none of this.
 */
import { runtime } from './lib/runtime.js'

/** Cordis plugin name. */
export const name = 'omniagent'

/** Services this row needs; `omniagentBoard` is published by the Host row. */
export const inject = ['tools', 'systemPrompt', 'subagents', 'agents']

/** Model-facing policy for the whole flow. */
const POLICY = `# OmniAgent board

Every ticket moves through one durable board with an explicit phase machine. The board, not the conversation, remembers who owns a ticket, which worktree it lives in, and what still blocks merging.

Phases: specified -> developing -> review_pending -> accepted -> merging -> merged. A rejection sends a ticket to changes_requested, which returns to developing on the next claim. awaiting_human parks a single ticket while the rest of the board keeps moving; aborted ends one. merging only lasts as long as one feature_merge call: if that call fails, the ticket is back on accepted, and a ticket left in merging by an interrupted run is closed with feature_merge_complete.

How to run a cycle:
1. feature_specify turns a request into a ticket whose acceptance criteria carry stable ids.
2. feature_dispatch claims the ticket, creates its branch and worktree, and starts the developer agent for you. It returns the agent name and the worktree path.
3. The developer agent works alone in that worktree and calls feature_submit with a summary and the self-test it ran.
4. The reviewer starts by itself when the developer submits; you never dispatch one. A reviewer that fails a criterion calls feature_reject with the criterion ids and evidence, and the board wakes the same developer on the same worktree. The same reviewer is woken again on the next submit.
5. feature_accept marks one ticket accepted. feature_merge merges exactly one accepted ticket into the integration branch and records the merge commit.
6. feature_release_status reports whether every ticket is merged and returns the integration head for the merge request.
7. feature_abort ends one ticket for good when it is superseded or must not land; feature_merge_complete finishes a merge that feature_merge could not close itself.

Three-document work packages (需求/设计/测试) for non-trivial features:
1. feature_epic_create writes requirement.md and returns an epic in requirement_draft.
2. Show the requirement to the user and ask for confirmation with ask_user (or use the user's own message); then call feature_requirement_confirm with verdict=confirm or changes and the user's answer verbatim. Never invent the user's verdict. On changes, call feature_requirement_update and ask again.
3. Only after requirement_confirmed, call feature_epic_design with design.md, test.md, and the task split. It returns design_draft; it does NOT create tickets yet.
4. Show the design package (design, test, task split) to the user and confirm it with ask_user, because the user may change the design. Then call feature_design_confirm. verdict=confirm creates one ticket per task and locks the documents (design_ready); verdict=changes keeps design_draft so you can revise with feature_epic_design and ask again. Never dispatch work before design confirmation.
5. Dispatch ready task tickets; a task whose dependency ticket is not merged is refused (dependencies-open). Each task has its own branch and worktree.
6. Task tickets require test_report on feature_submit (every test ref, pass|fail|not-run, evidence); feature_accept requires evidence covering requirement/design/test and an all-pass test report; feature_reject accepts doc_failures in addition to failed criteria.
7. After design_ready the documents are frozen: never edit them by hand, and any file drift is reported as doc-modified. feature_epic_get/list show epic state; feature_epic_abort ends the work package and its open tickets.

Rules the board enforces, so do not work around them: a ticket can only move along the arrows above; every mutation carries the expected revision; only the owner submits or escalates; the owner never accepts or rejects its own ticket; a rejection names criteria that already exist.

Do not poll. After you dispatch work, end your turn: the board messages you when a ticket is accepted (then merge it) or needs a human decision. Only start pay attention again when a note arrives or the user writes to you.

Keep your own context small: hand reading, searching, and research to a helper with feature_delegate (role=general for the repository, role=search for the web). The helper does the reading and answers with a short report, so a long run does not fill your window.

Notes arrive as messages from the lead. Act on them rather than polling. When the board reports a ticket in awaiting_human, stop working on that ticket only: the rest of the board is independent.`

/** Canonical output schemas: permissive roots, precise projections. */
const TICKET_SCHEMA = { type: 'object' }
const TICKET_RESULT_SCHEMA = { type: 'object' }
const TICKET_LIST_SCHEMA = { type: 'object' }

/** JSON output helper: one canonical value, rendered as text. */
function jsonOutput(schema) {
  return { schema, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] }
}

/**
 * Build the JSON Schema a tool sends to the model from the compact per-parameter
 * form used below: `required: true` inside a parameter moves to the parent's list.
 * @param spec - parameter name to its schema fields.
 * @returns an object JSON Schema.
 */
function params(spec) {
  const properties = {}
  const required = []
  for (const [key, value] of Object.entries(spec)) {
    const { required: isRequired, ...rest } = value
    properties[key] = rest
    if (isRequired === true) required.push(key)
  }
  return {
    type: 'object',
    properties,
    additionalProperties: false,
    ...(required.length === 0 ? {} : { required }),
  }
}

/**
 * Register the board tools and the flow policy.
 * @param ctx - context carrying tools, prompt, subagents, and agents.
 */
export function apply(ctx) {
  const boardApi = () => {
    const api = runtime.board
    if (api === null) {
      throw new Error('omniagent: the board host row is not running; mount @omniagent/omni-agent/service in the Host')
    }
    return api
  }

  /** Resolve the caller's identity and whether it is the tree root. */
  const actorOf = (agent) => {
    if (agent === undefined) throw new Error('omniagent tools require a calling agent')
    let isLead = false
    try {
      isLead = ctx.subagents.rootOf(agent) === agent
    } catch {
      isLead = false
    }
    let self = agent.id
    try {
      self = ctx.subagents.namesOf(agent).self
    } catch { /* keep the Session id */ }
    return { sessionId: agent.id, name: self, isLead }
  }

  const isLead = (agent) => {
    if (agent === undefined) return false
    return actorOf(agent).isLead
  }

  /** The root conversation id that owns epics and tickets. */
  const rootSessionId = (exec) => {
    try {
      return ctx.subagents.rootOf(exec.agent).id
    } catch {
      return exec.agent?.id ?? null
    }
  }

  /** Register one board tool, then deliver whatever the transition queued. */
  const register = (definition) => {
    const { when, ...tool } = definition
    ctx.tools.register({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      output: jsonOutput(tool.schema),
      execute: async (args, exec) => {
        const api = boardApi()
        api.setLead(exec.agent)
        const value = await tool.run(args, exec, api)
        const notices = await api.flush(exec.signal)
        // A failed delivery can park the ticket, so report the phase the board
        // actually holds after the flush rather than the pre-flush snapshot.
        const current = value !== null && typeof value === 'object' && value.ticket?.id !== undefined
          ? { ...value, ticket: api.view(value.ticket.id) }
          : value
        return notices.length === 0 ? current : { ...current, notices }
      },
    }, when === undefined ? undefined : { when })
  }

  register({
    name: 'feature_specify',
    description: 'Turn a request into one board ticket with stable acceptance-criterion ids.',
    parameters: params({
      title: { type: 'string', required: true, description: 'Short imperative title of the deliverable.' },
      acceptance: {
        type: 'array', required: true, items: { type: 'string' },
        description: 'Acceptance criteria; each becomes a stable id the reviewer must judge by name.',
      },
      files: {
        type: 'array', items: { type: 'string' },
        description: 'Expected workspace-relative file or directory scope. Advisory, used for review and merge checks.',
      },
    }),
    schema: TICKET_SCHEMA,
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => api.specify({
      title: args.title,
      acceptance: args.acceptance,
      files: args.files ?? [],
      sessionId: rootSessionId(exec),
    }),
  })

  register({
    name: 'feature_get',
    description: 'Read one ticket, including its revision; always read before a mutation.',
    parameters: params({
      ticket_id: { type: 'string', required: true, description: 'Ticket id.' },
    }),
    schema: TICKET_SCHEMA,
    run: (args, exec, api) => api.get(args.ticket_id),
  })

  register({
    name: 'feature_list',
    description: 'List tickets with phase, owner, reviewer, worktree, and open notices.',
    parameters: params({
      phase: { type: 'string', description: 'Optional exact phase filter.' },
      epic_id: { type: 'string', description: 'Optional epic id filter.' },
    }),
    schema: TICKET_LIST_SCHEMA,
    run: (args, exec, api) => {
      const tickets = api.list({ phase: args.phase, epicId: args.epic_id })
      return { tickets, count: tickets.length }
    },
  })

  register({
    name: 'feature_dispatch',
    description: 'Create the ticket branch and worktree, then start the developer or reviewer agent for it.',
    parameters: params({
      ticket_id: { type: 'string', required: true, description: 'Ticket id.' },
      role: { type: 'string', enum: ['developer', 'reviewer'], description: 'Which side to start. Defaults to developer.' },
    }),
    schema: TICKET_RESULT_SCHEMA,
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => api.dispatch({ ticketId: args.ticket_id, role: args.role ?? 'developer', signal: exec.signal }),
  })

  register({
    name: 'feature_delegate',
    description: 'Hand one self-contained task to a helper agent so it does not fill your context: role=general reads, '
      + 'edits, or searches the repository; role=search researches the web. The helper works on its own and answers with '
      + 'a short report (wait_agent when you need it now). Use it instead of reading many files yourself, and give the '
      + 'task in full: what to find or change, and what a good answer contains.',
    parameters: params({
      role: { type: 'string', required: true, enum: ['general', 'search'], description: 'Which helper to start.' },
      task: { type: 'string', required: true, description: 'The whole task, including what a good answer looks like.' },
    }),
    schema: { type: 'object' },
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => api.delegate({ role: args.role, task: args.task, signal: exec.signal }),
  })

  register({
    name: 'feature_claim',
    description: 'Claim an unowned ticket, or reopen your own rejected ticket on the same worktree.',
    parameters: params({
      ticket_id: { type: 'string', required: true, description: 'Ticket id.' },
      expected_revision: { type: 'integer', required: true, description: 'Revision read from feature_get.' },
    }),
    schema: TICKET_RESULT_SCHEMA,
    run: (args, exec, api) => api.transition(args.ticket_id, 'claim', {
      actor: actorOf(exec.agent),
      expectedRevision: args.expected_revision,
    }),
  })

  register({
    name: 'feature_submit',
    description: 'Submit finished work for acceptance; the board commits the worktree and wakes the reviewer.',
    parameters: params({
      ticket_id: { type: 'string', required: true, description: 'Ticket id.' },
      expected_revision: { type: 'integer', required: true, description: 'Revision read from feature_get.' },
      summary: { type: 'string', required: true, description: 'What changed, in one paragraph.' },
      self_test: { type: 'string', required: true, description: 'Exact command or check you ran and its result.' },
      test_report: {
        type: 'array',
        description: 'Required for task tickets: one entry per test ref, with result pass|fail|not-run and evidence.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Test item id (T1, T2, ...).' },
            result: { type: 'string', enum: ['pass', 'fail', 'not-run'] },
            evidence: { type: 'string', description: 'Command output or concrete observation.' },
          },
          required: ['id', 'result', 'evidence'],
          additionalProperties: false,
        },
      },
    }),
    schema: TICKET_RESULT_SCHEMA,
    run: (args, exec, api) => api.submit({
      ticketId: args.ticket_id,
      expectedRevision: args.expected_revision,
      actor: actorOf(exec.agent),
      summary: args.summary,
      selfTest: args.self_test,
      testReport: args.test_report,
    }),
  })

  register({
    name: 'feature_accept',
    description: 'Accept a ticket after judging every criterion; the owner cannot accept its own work.',
    parameters: params({
      ticket_id: { type: 'string', required: true, description: 'Ticket id.' },
      expected_revision: { type: 'integer', required: true, description: 'Revision read from feature_get.' },
      note: { type: 'string', description: 'Optional one-line review note.' },
      evidence: {
        type: 'string',
        description: 'Required for task tickets: evidence covering requirement refs, design refs, and every test ref.',
      },
    }),
    schema: TICKET_RESULT_SCHEMA,
    run: (args, exec, api) => api.transition(args.ticket_id, 'accept', {
      actor: actorOf(exec.agent),
      expectedRevision: args.expected_revision,
      payload: args.evidence === undefined ? undefined : { evidence: args.evidence },
    }),
  })

  register({
    name: 'feature_reject',
    description: 'Reject a ticket, naming the failed criterion ids; this wakes the original developer on the same worktree.',
    parameters: params({
      ticket_id: { type: 'string', required: true, description: 'Ticket id.' },
      expected_revision: { type: 'integer', required: true, description: 'Revision read from feature_get.' },
      failed: {
        type: 'array', items: { type: 'string' },
        description: 'Criterion ids that failed, exactly as the ticket lists them. For task tickets, doc_failures may replace this.',
      },
      evidence: { type: 'string', required: true, description: 'Concrete evidence per failed criterion or document failure.' },
      doc_failures: {
        type: 'array',
        description: 'Task tickets: failures against the requirement, design, or test documents.',
        items: {
          type: 'object',
          properties: {
            doc: { type: 'string', enum: ['requirement', 'design', 'test'] },
            ref: { type: 'string', description: 'Document item id, e.g. R1, D2, T3.' },
            evidence: { type: 'string', description: 'Why this documented item is not satisfied.' },
          },
          required: ['doc', 'ref', 'evidence'],
          additionalProperties: false,
        },
      },
    }),
    schema: TICKET_RESULT_SCHEMA,
    run: (args, exec, api) => api.transition(args.ticket_id, 'reject', {
      actor: actorOf(exec.agent),
      expectedRevision: args.expected_revision,
      payload: {
        failed: args.failed ?? [],
        evidence: args.evidence,
        docFailures: args.doc_failures ?? [],
      },
    }),
  })

  register({
    name: 'feature_escalate',
    description: 'Park one ticket on a human decision without stopping the rest of the board. '
      + 'Write the question and every option in the language the user is currently using (Chinese when the user writes Chinese).',
    parameters: params({
      ticket_id: { type: 'string', required: true, description: 'Ticket id.' },
      expected_revision: { type: 'integer', required: true, description: 'Revision read from feature_get.' },
      question: {
        type: 'string', required: true,
        description: 'The decision the human must make, in one sentence, in the user’s language (Chinese for a Chinese user).',
      },
      options: {
        type: 'array', items: { type: 'string' },
        description: 'Candidate answers shown as buttons in the panel; each one short and in the user’s language (Chinese for a Chinese user).',
      },
    }),
    schema: TICKET_RESULT_SCHEMA,
    run: (args, exec, api) => api.transition(args.ticket_id, 'escalate', {
      actor: actorOf(exec.agent),
      expectedRevision: args.expected_revision,
      payload: { question: args.question, options: args.options ?? [] },
    }),
  })

  register({
    name: 'feature_human_list',
    description: 'List the tickets waiting on a human decision, with the question and offered options.',
    parameters: params({}),
    schema: TICKET_LIST_SCHEMA,
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => {
      const tickets = api.list({ phase: 'awaiting_human' }).reverse()
      return { tickets, count: tickets.length }
    },
  })

  register({
    name: 'feature_human_answer',
    description: 'Record the human decision for one parked ticket and resume it.',
    parameters: params({
      ticket_id: { type: 'string', required: true, description: 'Ticket id.' },
      answer: { type: 'string', required: true, description: 'The decision, in the user’s own words when possible.' },
      verdict: {
        type: 'string', enum: ['resume', 'accept', 'changes', 'abort'],
        description: 'resume (default), accept, changes, or abort.',
      },
    }),
    schema: TICKET_RESULT_SCHEMA,
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => api.answer({
      ticketId: args.ticket_id,
      answer: args.answer,
      verdict: args.verdict ?? 'resume',
      actor: actorOf(exec.agent),
    }),
  })

  register({
    name: 'feature_merge',
    description: 'Merge one accepted ticket into the integration branch, or leave the branch untouched on conflict.',
    parameters: params({
      ticket_id: { type: 'string', required: true, description: 'Ticket id.' },
      expected_revision: { type: 'integer', required: true, description: 'Revision read from feature_get.' },
    }),
    schema: TICKET_RESULT_SCHEMA,
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => api.merge({
      ticketId: args.ticket_id,
      expectedRevision: args.expected_revision,
      actor: actorOf(exec.agent),
    }),
  })

  register({
    name: 'feature_merge_complete',
    description: 'Close a ticket that is still in merging because a merge was interrupted, by recording the commit '
      + 'it landed in (outcome=merged) or putting it back to accepted (outcome=accepted). '
      + 'Never run this on a correct merge: use feature_merge first and read the result.',
    parameters: params({
      ticket_id: { type: 'string', required: true, description: 'Ticket id.' },
      expected_revision: { type: 'integer', required: true, description: 'Revision read from feature_get.' },
      outcome: {
        type: 'string', required: true, enum: ['merged', 'accepted'],
        description: 'merged records the integration commit; accepted returns the ticket so feature_merge can be retried.',
      },
      commit: { type: 'string', description: 'Integration commit the branch landed in; required when outcome is merged.' },
    }),
    schema: TICKET_RESULT_SCHEMA,
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => (args.outcome === 'merged'
      ? api.transition(args.ticket_id, 'merge_ok', {
        actor: actorOf(exec.agent),
        expectedRevision: args.expected_revision,
        payload: { commit: args.commit ?? '' },
      })
      : api.transition(args.ticket_id, 'merge_fail', {
        actor: actorOf(exec.agent),
        expectedRevision: args.expected_revision,
      })),
  })

  register({
    name: 'feature_abort',
    description: 'End one ticket for good, with the reason, when it is superseded or must not land. '
      + 'Its branch and worktree stay on disk. Write the reason in the language the user is currently using '
      + '(Chinese when the user writes Chinese).',
    parameters: params({
      ticket_id: { type: 'string', required: true, description: 'Ticket id.' },
      expected_revision: { type: 'integer', required: true, description: 'Revision read from feature_get.' },
      reason: {
        type: 'string', required: true,
        description: 'Why this ticket is abandoned; kept in the board history, in the user’s language.',
      },
    }),
    schema: TICKET_RESULT_SCHEMA,
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => api.transition(args.ticket_id, 'abort', {
      actor: actorOf(exec.agent),
      expectedRevision: args.expected_revision,
      payload: { reason: args.reason },
    }),
  })

  register({
    name: 'feature_release_status',
    description: 'Report whether every ticket in this conversation is finished and return its integration head plus merge-request material.',
    parameters: params({
      create_mr: {
        type: 'boolean',
        description: 'When the configured MR command is set, run it once the board is ready.',
      },
      epic_id: { type: 'string', description: 'Optional epic id filter.' },
    }),
    schema: TICKET_RESULT_SCHEMA,
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => api.release(args.create_mr === true, exec.agent.id, args.epic_id),
  })

  register({
    name: 'feature_epic_create',
    description: 'Create a three-document work package (epic) and write its requirement document. It starts in '
      + 'requirement_draft: show the requirement to the user, get their confirmation with ask_user, then record '
      + 'feature_requirement_confirm. No task is dispatched before the design is confirmed.',
    parameters: params({
      title: { type: 'string', required: true, description: 'Short title of the work package.' },
      requirement: { type: 'string', required: true, description: 'Requirement document in Markdown. Put item ids like "## R1 ..." in level-2 headings.' },
    }),
    schema: TICKET_SCHEMA,
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => api.createEpic({
      title: args.title,
      requirement: args.requirement,
      sessionId: rootSessionId(exec),
      actor: actorOf(exec.agent),
    }),
  })

  register({
    name: 'feature_epic_get',
    description: 'Read one work package: status, revision, document paths/versions/hashes, tasks, and each task ticket phase. '
      + 'Set include_docs=true to also read the three document bodies.',
    parameters: params({
      epic_id: { type: 'string', required: true, description: 'Epic id.' },
      include_docs: { type: 'boolean', description: 'Include requirement, design, and test document bodies.' },
    }),
    schema: TICKET_SCHEMA,
    run: (args, exec, api) => api.getEpic({ epicId: args.epic_id, includeDocs: args.include_docs === true }),
  })

  register({
    name: 'feature_epic_list',
    description: 'List this conversation’s work packages with status, task count, and open task tickets.',
    parameters: params({
      status: { type: 'string', description: 'Optional exact epic status filter.' },
    }),
    schema: TICKET_LIST_SCHEMA,
    run: (args, exec, api) => api.listEpics({ sessionId: rootSessionId(exec), status: args.status }),
  })

  register({
    name: 'feature_requirement_update',
    description: 'Rewrite the requirement document after the user asked for changes. Clears any confirmation and '
      + 'returns the epic to requirement_draft. Refused once the design is confirmed.',
    parameters: params({
      epic_id: { type: 'string', required: true, description: 'Epic id.' },
      expected_revision: { type: 'integer', required: true, description: 'Revision read from feature_epic_get.' },
      requirement: { type: 'string', required: true, description: 'The full revised requirement document in Markdown.' },
    }),
    schema: TICKET_SCHEMA,
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => api.updateRequirement({
      epicId: args.epic_id,
      expectedRevision: args.expected_revision,
      requirement: args.requirement,
      actor: actorOf(exec.agent),
    }),
  })

  register({
    name: 'feature_requirement_confirm',
    description: 'Record the user’s verdict on the requirement document. Call this only after ask_user (or the user’s '
      + 'own message) gave the verdict; answer must quote the user’s words. verdict=confirm moves the epic to '
      + 'requirement_confirmed; verdict=changes keeps requirement_draft so you can update and ask again.',
    parameters: params({
      epic_id: { type: 'string', required: true, description: 'Epic id.' },
      expected_revision: { type: 'integer', required: true, description: 'Revision read from feature_epic_get.' },
      verdict: { type: 'string', required: true, enum: ['confirm', 'changes'], description: 'The user’s verdict.' },
      answer: { type: 'string', required: true, description: 'What the user said, in their own words.' },
    }),
    schema: TICKET_SCHEMA,
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => api.confirmRequirement({
      epicId: args.epic_id,
      expectedRevision: args.expected_revision,
      verdict: args.verdict,
      answer: args.answer,
      actor: actorOf(exec.agent),
    }),
  })

  register({
    name: 'feature_epic_design',
    description: 'Write the design and test documents and split the design into parallel tasks. Allowed after the '
      + 'requirement is confirmed, or again while in design_draft to revise. It validates every task ref against the '
      + 'three documents and RETURNS the design package for the user to confirm; it does NOT create tickets. Call '
      + 'feature_design_confirm afterwards.',
    parameters: params({
      epic_id: { type: 'string', required: true, description: 'Epic id.' },
      expected_revision: { type: 'integer', required: true, description: 'Revision read from feature_epic_get.' },
      design: { type: 'string', required: true, description: 'Design document in Markdown. Put item ids like "## D1 ..." in headings.' },
      test: { type: 'string', required: true, description: 'Test document in Markdown. Put item ids like "## T1 ..." in headings.' },
      tasks: {
        type: 'array', required: true,
        description: 'Task split of the design. Each task becomes one ticket after design confirmation.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Kebab-case task id, unique in the epic.' },
            title: { type: 'string' },
            depends_on: { type: 'array', items: { type: 'string' }, description: 'Task ids that must merge before this one starts.' },
            files: { type: 'array', items: { type: 'string' }, description: 'Suggested write scope.' },
            acceptance: { type: 'array', items: { type: 'string' }, description: 'Acceptance criteria for this task.' },
            requirement_refs: { type: 'array', items: { type: 'string' }, description: 'Requirement ids (R*) this task covers.' },
            design_refs: { type: 'array', items: { type: 'string' }, description: 'Design ids (D*) this task covers.' },
            test_refs: { type: 'array', items: { type: 'string' }, description: 'Test ids (T*) this task must report on.' },
          },
          required: ['id', 'title', 'acceptance', 'requirement_refs', 'design_refs', 'test_refs'],
          additionalProperties: false,
        },
      },
    }),
    schema: TICKET_SCHEMA,
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => api.designEpic({
      epicId: args.epic_id,
      expectedRevision: args.expected_revision,
      design: args.design,
      test: args.test,
      tasks: (args.tasks ?? []).map((task) => ({
        id: task.id,
        title: task.title,
        dependsOn: task.depends_on ?? [],
        files: task.files ?? [],
        acceptance: task.acceptance ?? [],
        requirementRefs: task.requirement_refs ?? [],
        designRefs: task.design_refs ?? [],
        testRefs: task.test_refs ?? [],
      })),
      actor: actorOf(exec.agent),
    }),
  })

  register({
    name: 'feature_design_confirm',
    description: 'Record the user’s verdict on the design package (design, test, task split). Call this only after '
      + 'ask_user (or the user’s own message) gave the verdict; answer must quote the user’s words. verdict=confirm '
      + 'creates one ticket per task and locks the documents (status design_ready); verdict=changes leaves design_draft '
      + 'so you can revise with feature_epic_design and ask again.',
    parameters: params({
      epic_id: { type: 'string', required: true, description: 'Epic id.' },
      expected_revision: { type: 'integer', required: true, description: 'Revision read from feature_epic_get.' },
      verdict: { type: 'string', required: true, enum: ['confirm', 'changes'], description: 'The user’s verdict.' },
      answer: { type: 'string', required: true, description: 'What the user said, in their own words.' },
    }),
    schema: TICKET_SCHEMA,
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => api.confirmDesign({
      epicId: args.epic_id,
      expectedRevision: args.expected_revision,
      verdict: args.verdict,
      answer: args.answer,
      actor: actorOf(exec.agent),
    }),
  })

  register({
    name: 'feature_epic_abort',
    description: 'End a work package for good, with the reason, aborting every open task ticket. Documents and branch '
      + 'worktrees stay on disk. Write the reason in the language the user is currently using.',
    parameters: params({
      epic_id: { type: 'string', required: true, description: 'Epic id.' },
      expected_revision: { type: 'integer', required: true, description: 'Revision read from feature_epic_get.' },
      reason: { type: 'string', required: true, description: 'Why the work package is abandoned, in the user’s language.' },
    }),
    schema: TICKET_SCHEMA,
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => api.abortEpic({
      epicId: args.epic_id,
      expectedRevision: args.expected_revision,
      reason: args.reason,
      actor: actorOf(exec.agent),
    }),
  })

  register({
    name: 'feature_config',
    description: 'Read this conversation’s pinned team configuration. The repository and worktree root follow the session’s working directory; with arguments, edit the team template for future conversations only.',
    parameters: params({
      role: { type: 'string', enum: ['developer', 'reviewer', 'general', 'search'], description: 'Role to change: developer and reviewer run tickets, general and search are helpers you delegate to.' },
      provider: { type: 'string', description: 'Provider route for the role; empty inherits the lead.' },
      model: { type: 'string', description: 'Model id for the role; empty inherits the lead.' },
      reasoning_effort: { type: 'string', description: 'Reasoning effort id for the role.' },
      prompt: { type: 'string', description: 'Role prompt prefixed to every task the role receives.' },
      base_branch: { type: 'string', description: 'Branch the merge request targets.' },
      integration_branch: { type: 'string', description: 'Branch tickets branch from and merge into.' },
      mr_command: { type: 'string', description: 'Shell command that opens the merge request once the board is ready.' },
    }),
    schema: TICKET_RESULT_SCHEMA,
    when: ({ agent }) => isLead(agent),
    run: (args, exec, api) => api.configure(args, exec.agent.id),
  })

  ctx.systemPrompt.section({
    name: 'omniagent:policy',
    order: 400,
    interpolate: false,
    text: POLICY,
  })
}
