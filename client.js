/**
 * OmniAgent panel: one right-Sidebar page that reads the Host board and offers
 * the human-only decisions (answer, accept, reject, abort) back to it.
 */
window.__ModuleLoader__.load({
  id: '@omniagent/omni-agent',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const zh = {
      'panel.title': 'OmniAgent 看板',
      'guide.title': '打开 OmniAgent 看板',
      'guide.description': '查看工单、验收状态和待人工处理事项。',
      'panel.refresh': '刷新',
      'panel.loading': '正在读取看板…',
      'panel.loadError': '无法加载看板', 'panel.httpError': '看板服务返回 HTTP {status}，请检查此 DSH 实例中的 OmniAgent 插件。',
      'panel.empty': '还没有工单。可以在对话中让主代理创建工单。',
      'panel.readyForMr': '可准备合并请求',
      'panel.mergedCount': '已合并',
      'panel.everythingMerged': '所有工单都已合并。',
      'panel.allFinished': '所有工单均已处理，其中 {count} 张已终止。',
      'phase.awaiting_human': '待你处理', 'phase.review_pending': '待验收', 'phase.developing': '开发中',
      'phase.changes_requested': '需要修改', 'phase.accepted': '已验收', 'phase.specified': '待派发',
      'phase.merging': '合并中', 'phase.merged': '已合并', 'phase.aborted': '已终止',
      'human.title': '待你处理',
      'human.error': '操作失败', 'human.errorDetails': '查看错误详情',
      'human.answerPlaceholder': '输入你的决定…', 'human.answer': '答复', 'human.abort': '终止工单',
      'ticket.owner': '开发者', 'ticket.reviewer': '验收者', 'ticket.openAgent': '打开子智能体对话', 'ticket.revision': '版本',
      'ticket.failedCriteria': '未通过的验收项', 'ticket.merged': '合并提交',
      'decision.decision': '需要人工决定', 'decision.review': '需要人工验收',
      'decision.incident': '处理通知异常', 'decision.other': '待人工处理',
      'human.why.decision': '开发/验收代理需要你拍板才能继续。',
      'human.why.review': '验收代理把这张单的决定权交给了你。',
      'human.why.incident': '系统通知没有送达，需要你处理这一张单。',
      'human.effect': '你的答复会回传给 {owner}，工单回到「{phase}」；只影响这一张单。',
      'human.effectNoOwner': '你的答复会回传给原负责人，工单回到「{phase}」；只影响这一张单。',
      'human.optionHint': '以下选项由代理提出，点选即作为你的答复。',
      'incident.message': '系统通知未能送达：{role}（{cause}）。', 'incident.role.reviewer': '验收者',
      'incident.role.owner': '开发者', 'incident.role.lead': '主代理',
      'incident.role.integration branch': '集成分支', 'incident.cause.unauthorized': '无权限发送通知',
      'incident.cause.not-resumable': '该子代理会话无法恢复', 'incident.cause.subagent/not-resumable': '该子代理会话无法恢复',
      'incident.cause.subagent/delivery-unavailable': '该子代理当前无法接收通知',
      'incident.cause.subagent/unauthorized': '无权限联系该子代理', 'incident.cause.no agent is bound to that role': '尚未绑定对应角色的智能体',
      'incident.resume.review': '处理后请重新派发验收智能体。',
      'incident.resume.developing': '处理后请让原开发智能体继续工作。',
      'overview.title': '看板总览',
      'overview.empty': '还没有对话创建过看板。',
      'overview.loading': '正在读取所有看板…',
      'overview.loadError': '无法读取看板总览。',
      'overview.total': '工单',
      'overview.merged': '已合并',
      'overview.open': '进行中',
      'overview.attention': '待你处理',
      'overview.open': '进行中',
      'overview.hint': '点击一行打开该对话的看板。',
      'ticket.createdAt': '创建',
      'ticket.updatedAt': '更新',
      'ticket.continue': '继续',
      'ticket.continueHint': '让下一步该动的角色继续（活着唤醒，没了重启）',
      'panel.auxiliary': '辅助对话',
      'panel.auxiliaryHint': '基于当前会话开一个带压缩的子会话，用于问答和排查，不影响主对话。',
      'aux.title': '辅助对话',
      'aux.open': '打开',
      'mark.title': '这个会话有看板',

    }
    const en = {
      'panel.title': 'OmniAgent board',
      'guide.title': 'Open OmniAgent board',
      'guide.description': 'View tickets, reviews, and items needing human attention.',
      'panel.refresh': 'Refresh',
      'panel.loading': 'Reading the board…',
      'panel.loadError': 'Could not load the board',
      'panel.httpError': 'The board service returned HTTP {status}. Check the OmniAgent plugin in this DSH instance.',
      'panel.empty': 'No tickets yet. Ask the lead to call feature_specify.',
      'panel.readyForMr': 'Ready for MR', 'panel.mergedCount': 'Merged',
      'panel.everythingMerged': 'Every ticket is merged. Ask the lead for feature_release_status.',
      'panel.allFinished': 'All tickets are closed. Ask the lead to check release status.',
      'phase.awaiting_human': 'Waiting on you', 'phase.review_pending': 'In review', 'phase.developing': 'In progress',
      'phase.changes_requested': 'Changes requested', 'phase.accepted': 'Accepted', 'phase.specified': 'Ready to dispatch',
      'phase.merging': 'Merging', 'phase.merged': 'Merged', 'phase.aborted': 'Aborted',
      'human.title': 'Waiting on you', 'human.error': 'Action failed', 'human.errorDetails': 'View error details',
      'human.answerPlaceholder': 'Your decision…', 'human.answer': 'Answer', 'human.abort': 'Abort ticket',
      'ticket.owner': 'Developer', 'ticket.reviewer': 'Reviewer', 'ticket.openAgent': 'Open subagent conversation', 'ticket.revision': 'Revision',
      'ticket.failedCriteria': 'Failed criteria', 'ticket.merged': 'Merge commit',
      'decision.decision': 'Needs a human decision', 'decision.review': 'Needs human review',
      'decision.incident': 'Delivery incident', 'decision.other': 'Needs human attention',
      'human.why.decision': 'A developer or reviewer agent needs your decision before it continues.',
      'human.why.review': 'The reviewer handed this ticket’s decision to you.',
      'human.why.incident': 'A system notice could not be delivered; this ticket needs you.',
      'human.effect': 'Your answer goes back to {owner}; the ticket returns to “{phase}”. Only this ticket is affected.',
      'human.effectNoOwner': 'Your answer goes back to the ticket owner; the ticket returns to “{phase}”. Only this ticket is affected.',
      'human.optionHint': 'These options come from the agent; picking one sends it as your answer.',
      'incident.message': 'A system notice could not be delivered to the {role}: {cause}.', 'incident.role.reviewer': 'reviewer',
      'incident.role.owner': 'developer', 'incident.role.lead': 'lead agent',
      'incident.role.integration branch': 'integration branch', 'incident.cause.unauthorized': 'the sender is not allowed to send this notice',
      'incident.cause.not-resumable': 'the subagent session cannot be resumed', 'incident.cause.subagent/not-resumable': 'the subagent session cannot be resumed',
      'incident.cause.subagent/delivery-unavailable': 'the subagent cannot receive a notice right now',
      'incident.cause.subagent/unauthorized': 'the subagent cannot be contacted', 'incident.cause.no agent is bound to that role': 'no agent is bound to that role',
      'incident.resume.review': 'After handling this, dispatch a reviewer again.',
      'incident.resume.developing': 'After handling this, have the original developer continue.',
      'overview.title': 'Boards',
      'overview.empty': 'No conversation has a board yet.',
      'overview.loading': 'Reading every board…',
      'overview.loadError': 'Could not read the board overview.',
      'overview.total': 'tickets',
      'overview.merged': 'merged',
      'overview.open': 'open',
      'overview.attention': 'waiting on you',
      'overview.hint': 'Pick a row to open that conversation’s board.',
      'ticket.createdAt': 'Created',
      'ticket.updatedAt': 'Updated',
      'ticket.continue': 'Continue',
      'ticket.continueHint': 'Let the agent that should act next continue: wake it, or start it again',
      'panel.auxiliary': 'Auxiliary chat',
      'panel.auxiliaryHint': 'Open a compacted child of this conversation for questions and investigation; the main conversation is untouched.',
      'aux.title': 'Auxiliary chats',
      'aux.open': 'Open',
      'mark.title': 'This conversation has a board',

    }

    /** @typedef {keyof typeof zh} BoardLocaleKey */
    const TAB_ID = '@omniagent/omni-agent/board'
    const TAB_KIND = 'omniAgentBoard'
    const API = '/omniagent/api'
    const NS = 'omniagent.board'

    const PHASE_ORDER = [
      'awaiting_human',
      'review_pending',
      'developing',
      'changes_requested',
      'accepted',
      'specified',
      'merging',
      'merged',
      'aborted',
    ]
    const PHASE_LABEL = {
      awaiting_human: 'phase.awaiting_human',
      review_pending: 'phase.review_pending',
      developing: 'phase.developing',
      changes_requested: 'phase.changes_requested',
      accepted: 'phase.accepted',
      specified: 'phase.specified',
      merging: 'phase.merging',
      merged: 'phase.merged',
      aborted: 'phase.aborted',
    }
    const DECISION_LABEL = {
      decision: 'decision.decision',
      review: 'decision.review',
      incident: 'decision.incident',
    }
    const TONE = {
      awaiting_human: '#d97706',
      review_pending: '#2563eb',
      developing: '#0f766e',
      changes_requested: '#b91c1c',
      accepted: '#15803d',
      specified: '#6b7280',
      merging: '#2563eb',
      merged: '#15803d',
      aborted: '#6b7280',
    }

    const muted = { color: 'inherit', opacity: 0.62 }
    const row = {
      border: '1px solid rgba(127,127,127,0.28)',
      borderRadius: 8,
      padding: '8px 10px',
      marginBottom: 8,
      display: 'flex',
      flexDirection: 'column',
      gap: 4,
      fontSize: 12,
      lineHeight: 1.45,
    }
    const chip = (tone) => ({
      display: 'inline-block',
      fontSize: 10,
      letterSpacing: 0.3,
      textTransform: 'uppercase',
      color: tone,
      border: `1px solid ${tone}`,
      borderRadius: 999,
      padding: '1px 6px',
      marginRight: 6,
    })
    const button = {
      fontSize: 11,
      padding: '3px 8px',
      borderRadius: 6,
      border: '1px solid rgba(127,127,127,0.45)',
      background: 'transparent',
      color: 'inherit',
      cursor: 'pointer',
    }
    const primary = { ...button, borderColor: '#2563eb', color: '#2563eb', fontWeight: 600 }

    function localizeIncident(text, t) {
      const match = /^A (.+?) notice could not be delivered: ([\s\S]+)$/.exec(text)
      if (match === null) return text
      const [, role, detail] = match
      const cause = detail.replace(/\. It waits in the human queue\.$/, '').trim()
      const roleKey = `incident.role.${role}`
      const causeKey = `incident.cause.${cause.replace(/\.$/, '').toLowerCase().replace(/_/g, '-')}`
      const roleLabel = t(roleKey)
      const causeLabel = t(causeKey)
      return t('incident.message', {
        role: roleLabel === roleKey ? role : roleLabel,
        cause: causeLabel === causeKey ? cause : causeLabel,
      })
    }

    const post = (path, body) => fetch(`${API}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((response) => response.json())

    function Section({ title, count, children }) {
      return h('div', { style: { marginBottom: 14 } },
        h('div', {
          style: {
            fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6, opacity: 0.55, margin: '0 0 6px',
          },
        }, `${title}${count === undefined ? '' : ` · ${count}`}`),
        children)
    }

    function HumanCard({ item, onDone, t, sessionId }) {
      const [answer, setAnswer] = React.useState('')
      const [error, setError] = React.useState(null)
      const decide = (payload) => post('/decide', { ticketId: item.id, sessionId, ...payload })
        .then((result) => {
          if (result.ok === true) {
            setError(null)
            onDone()
          } else {
            setError(result.message ?? result.error ?? '')
          }
        })
        .catch((problem) => setError(String(problem)))
      return h('div', { style: { ...row, borderColor: TONE.awaiting_human } },
        h('div', null,
          h('span', { style: chip(TONE.awaiting_human) }, t(DECISION_LABEL[item.kind] ?? 'decision.other')),
          h('strong', null, item.id),
          h('span', { style: { ...muted, marginLeft: 6 } }, item.title)),
        h('div', { style: muted }, t(`human.why.${item.kind === 'incident' ? 'incident' : item.kind === 'review' ? 'review' : 'decision'}`)),
        h('div', { style: { margin: '2px 0 4px' } },
          item.kind === 'incident' ? localizeIncident(item.question, t) : item.question),
        h('div', { style: muted }, item.owner === null || item.owner === undefined
          ? t('human.effectNoOwner', { phase: t(PHASE_LABEL[item.resumeTo] ?? item.resumeTo ?? 'developing') })
          : t('human.effect', { owner: item.owner, phase: t(PHASE_LABEL[item.resumeTo] ?? item.resumeTo ?? 'developing') })),
        item.options.length > 0
          ? h('div', { style: { ...muted, marginTop: 2 } }, t('human.optionHint'))
          : null,
        item.kind === 'incident'
          ? h('div', { style: muted }, item.resumeTo === 'review_pending'
            ? t('incident.resume.review')
            : item.resumeTo === 'developing' || item.resumeTo === 'changes_requested'
              ? t('incident.resume.developing')
              : '')
          : null,
        item.options.length > 0
          ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
            ...item.options.map((option, index) => h('button', {
              key: option,
              style: primary,
              onClick: () => decide({ action: 'answer', answer: option }),
            }, `${index + 1}. ${option}`)))
          : null,
        h('div', { style: { display: 'flex', gap: 6, marginTop: 2 } },
          h('input', {
            value: answer,
            placeholder: t('human.answerPlaceholder'),
            onChange: (event) => setAnswer(event.target.value),
            style: {
              flex: 1, fontSize: 11, padding: '3px 6px', borderRadius: 6,
              border: '1px solid rgba(127,127,127,0.45)', background: 'transparent', color: 'inherit',
            },
          }),
          h('button', {
            style: primary,
            onClick: () => decide({ action: 'answer', answer }),
          }, t('human.answer')),
          h('button', { style: button, onClick: () => decide({ action: 'abort' }) }, t('human.abort'))),
        error === null ? null : h('div', { style: { color: '#b91c1c' } },
          h('div', { role: 'status' }, t('human.error')),
          error ? h('details', null, h('summary', null, t('human.errorDetails')), h('div', null, error)) : null))
    }

    function TicketRow({ ticket, t, openAgent, onContinue }) {
      const tone = TONE[ticket.phase] ?? '#6b7280'
      const agentLink = (sessionId, name, label) => sessionId === null || sessionId === undefined
        ? h('span', null, `${label} ${name ?? '—'}`)
        : h('button', {
          type: 'button',
          'data-agent-session-id': sessionId,
          style: { ...button, padding: 0, border: 0, textDecoration: 'underline', color: 'var(--dsw-alias-link, inherit)' },
          onClick: () => openAgent(sessionId),
          title: t('ticket.openAgent'),
          'aria-label': `${t('ticket.openAgent')}: ${name ?? ''}`, 
        }, `${label} ${name ?? '—'}`)
      return h('div', { style: row },
        h('div', null,
          h('span', { style: chip(tone) }, t(PHASE_LABEL[ticket.phase] ?? ticket.phase)),
          h('strong', null, ticket.id),
          h('span', { style: { ...muted, marginLeft: 6 } }, `${t('ticket.revision')} ${ticket.revision}`)),
        h('div', { style: muted }, ticket.title),
        h('div', { style: { ...muted, display: 'flex', gap: 8, flexWrap: 'wrap' } },
          agentLink(ticket.ownerSessionId, ticket.owner, t('ticket.owner')),
          agentLink(ticket.reviewerSessionId, ticket.reviewer, t('ticket.reviewer'))),
        h('div', { style: { ...muted, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' } },
          h('span', null, `${t('ticket.createdAt')} ${formatTime(ticket.createdAt)}`),
          h('span', null, `${t('ticket.updatedAt')} ${formatTime(ticket.updatedAt)}`),
          ticket.phase === 'merged' || ticket.phase === 'aborted'
            ? null
            : h('button', {
              type: 'button',
              'data-continue-ticket-id': ticket.id,
              title: t('ticket.continueHint'),
              style: { ...button, padding: '1px 8px' },
              onClick: () => onContinue?.(ticket.id),
            }, t('ticket.continue'))),
        ticket.branch === null ? null : h('div', { style: muted }, `${ticket.branch} · ${ticket.worktree ?? ''}`),
        ticket.mergeCommit === null ? null : h('div', { style: muted }, `${t('ticket.merged')} ${String(ticket.mergeCommit).slice(0, 10)}`),
        ticket.lastRejection === null ? null : h('div', { style: { color: TONE.changes_requested } },
          `${t('ticket.failedCriteria')}: ${ticket.lastRejection.failed.join(', ')}`))
    }

    const pad = (value) => String(value).padStart(2, '0')
    const formatTime = (value) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
      const date = new Date(value)
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    const boardUrl = (sessionId) => sessionId === null || sessionId === undefined
      ? `${API}/board`
      : `${API}/board?session=${encodeURIComponent(sessionId)}`

    function Board({ t, sessionId, openAgent = () => {}, continueTicket = async () => {}, openAuxiliary = async () => {}, openAuxiliaryRow = () => {} }) {
      const [state, setState] = React.useState({ loading: true })
      const [error, setError] = React.useState(null)
      const load = React.useCallback(async () => {
        try {
          const response = await fetch(boardUrl(sessionId))
          if (!response.ok) {
            setState((previous) => ({ ...previous, loading: false }))
            setError({ key: 'panel.httpError', params: { status: response.status } })
            return
          }
          setState(await response.json())
          setError(null)
        } catch {
          setState((previous) => ({ ...previous, loading: false }))
          setError({ key: 'panel.loadError' })
        }
      }, [sessionId])
      React.useEffect(() => {
        load()
        const timer = setInterval(load, 3000)
        return () => clearInterval(timer)
      }, [load])

      const tickets = state.tickets ?? []
      const human = state.human ?? []
      const release = state.release ?? { ready: false, merged: 0, total: 0 }
      const canPrepareMr = release.ready && release.merged > 0
      const abortedCount = release.ready ? release.total - release.merged : 0
      const groups = PHASE_ORDER
        .map((phase) => ({ phase, rows: tickets.filter((ticket) => ticket.phase === phase) }))
        .filter((group) => group.rows.length > 0)

      return h('div', {
        style: {
          display: 'flex', flexDirection: 'column', height: '100%', overflow: 'auto',
          padding: '12px 12px 24px', fontSize: 12, color: 'inherit',
        },
      },
      h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 10 } },
        h('strong', { style: { fontSize: 13 } }, t('panel.title')),
        h('span', { style: muted },
          `${t('panel.mergedCount')} ${release.merged ?? 0}/${release.total ?? 0}${canPrepareMr ? ` · ${t('panel.readyForMr')}` : ''}`),
        h('span', { style: { flex: 1 } }),
        h('button', {
          type: 'button',
          'data-open-auxiliary': '',
          title: t('panel.auxiliaryHint'),
          style: button,
          onClick: () => openAuxiliary(),
        }, t('panel.auxiliary')),
        h('button', { style: button, onClick: load }, t('panel.refresh'))),
      error === null ? null : h('div', { role: 'status', style: { color: '#b91c1c', marginBottom: 8 } }, t(error.key, error.params)),
      state.loading === true
        ? h('div', { style: muted }, t('panel.loading'))
        : null,
      human.length === 0 ? null : h(Section, { title: t('human.title'), count: human.length },
        ...human.map((item) => h(HumanCard, { key: item.id, item, onDone: load, t, sessionId }))),
      groups.length === 0 && state.loading !== true && error === null
        ? h('div', { style: muted }, t('panel.empty'))
        : null,
      ...groups.map((group) => h(Section, {
        key: group.phase,
        title: t(PHASE_LABEL[group.phase] ?? group.phase),
        count: group.rows.length,
      }, ...group.rows.map((ticket) => h(TicketRow, { key: ticket.id, ticket, t, openAgent, onContinue: continueTicket })))), 
      (state.auxiliary ?? []).length === 0 ? null : h(Section, { title: t('aux.title'), count: state.auxiliary.length },
        ...state.auxiliary.map((entry) => h('div', { key: entry.id, style: { ...row, display: 'flex', gap: 8, alignItems: 'center' } },
          h('span', { style: { ...muted, flex: 1 } }, formatTime(entry.createdAt)),
          h('button', { type: 'button', style: button, onClick: () => openAuxiliaryRow(entry.id) }, t('aux.open'))))),
      release.ready === true
        ? h('div', { style: { marginTop: 8, color: TONE.merged } }, abortedCount > 0
          ? t('panel.allFinished', { count: abortedCount })
          : t('panel.everythingMerged'))
        : null)
    }

    function Overview({ t, openSession, sessionTitle }) {
      const [state, setState] = React.useState({ loading: true })
      const [error, setError] = React.useState(null)
      const load = React.useCallback(async () => {
        try {
          const response = await fetch(`${API}/boards`)
          if (!response.ok) {
            setState((previous) => ({ ...previous, loading: false }))
            setError({ key: 'overview.loadError' })
            return
          }
          setState(await response.json())
          setError(null)
        } catch {
          setState((previous) => ({ ...previous, loading: false }))
          setError({ key: 'overview.loadError' })
        }
      }, [])
      React.useEffect(() => {
        load()
        const timer = setInterval(load, 3000)
        return () => clearInterval(timer)
      }, [load])

      const boards = (state.boards ?? []).filter((board) => board.sessionId !== null)
      const rows = boards.map((board) => {
        const counts = `${t('overview.total')} ${board.total} · ${t('overview.merged')} ${board.merged} · ${t('overview.open')} ${board.open}`
          + (board.awaitingHuman > 0 ? ` · ${t('overview.attention')} ${board.awaitingHuman}` : '')
        const title = board.sessionId === null ? t('overview.unassigned') : sessionTitle(board.sessionId)
        return h('button', {
          key: board.sessionId ?? 'unassigned',
          type: 'button',
          'data-board-session-id': board.sessionId ?? 'unassigned',
          style: { ...row, textAlign: 'left', cursor: 'pointer', background: 'transparent', color: 'inherit', width: '100%' },
          onClick: () => { if (board.sessionId !== null) openSession(board.sessionId) },
        },
        h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8 } },
          h('strong', null, title),
          h('span', { style: muted }, counts)))
      })

      return h('div', {
        style: {
          display: 'flex', flexDirection: 'column', gap: 8, overflow: 'auto',
          padding: '24px 32px', fontSize: 13, color: 'inherit',
        },
      },
      h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 10 } },
        h('strong', { style: { fontSize: 16 } }, t('overview.title')),
        h('span', { style: { ...muted, flex: 1 } }, t('overview.hint')),
        h('button', { style: button, onClick: load }, t('panel.refresh'))),
      error === null ? null : h('div', { role: 'status', style: { color: '#b91c1c' } }, t(error.key)),
      state.loading === true ? h('div', { style: muted }, t('overview.loading')) : null,
      boards.length === 0 && state.loading !== true && error === null
        ? h('div', { style: muted }, t('overview.empty'))
        : null,
      ...rows)
    }

    const openAuxiliaryChat = async (client, childId, parentSessionId) => {
      let address = client.sessions.subagentAddress(childId)
      if (address === undefined) {
        await client.sessions.refresh()
        address = client.sessions.subagentAddress(childId)
      }
      if (address === undefined) return
      const query = new URLSearchParams({ parent: address.parentSessionId, mode: address.mode })
      const resource = `dsh-resource://subagentchat/session/${encodeURIComponent(address.childSessionId)}?${query}`
      client.sidebarRight.openResource(resource, { kind: 'subagentchat', preferNewPane: true })
    }

    const boardSessions = { at: 0, ids: new Set() }
    async function refreshBoardSessions() {
      if (Date.now() - boardSessions.at < 15000) return boardSessions.ids
      try {
        const response = await fetch(`${API}/boards`)
        const payload = await response.json()
        boardSessions.ids = new Set((payload.boards ?? []).map((entry) => entry.sessionId).filter((id) => id !== null))
        boardSessions.at = Date.now()
      } catch { /* keep the previous snapshot */ }
      return boardSessions.ids
    }

    function BoardMark({ sessionId }) {
      const [hasBoard, setHasBoard] = React.useState(false)
      React.useEffect(() => {
        let live = true
        refreshBoardSessions().then((ids) => { if (live) setHasBoard(ids.has(sessionId)) })
        return () => { live = false }
      }, [sessionId])
      if (!hasBoard) return null
      return h('span', {
        'data-omniagent-mark': '',
        title: 'OmniAgent',
        style: { display: 'inline-block', width: 6, height: 6, borderRadius: 999, background: 'var(--dsw-alias-link, #2563eb)', marginRight: 4 },
      })
    }

    const OverviewIcon = ({ size }) => h('svg', {
      width: size ?? 18,
      height: size ?? 18,
      viewBox: '0 0 24 24',
      fill: 'none',
      'aria-hidden': true,
    },
    h('rect', { x: 3, y: 4, width: 5, height: 16, rx: 1.5, stroke: 'currentColor', strokeWidth: 1.6 }),
    h('rect', { x: 9.5, y: 4, width: 5, height: 10, rx: 1.5, stroke: 'currentColor', strokeWidth: 1.6 }),
    h('rect', { x: 16, y: 4, width: 5, height: 13, rx: 1.5, stroke: 'currentColor', strokeWidth: 1.6 }))

    return {
      inject: ['locale', 'remote', 'sessions', 'uiWorkspace', 'slots', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        const openAgent = async (sessionId) => {
          let address = ctx.sessions.subagentAddress(sessionId)
          if (address === undefined) {
            await ctx.sessions.refresh()
            address = ctx.sessions.subagentAddress(sessionId)
          }
          if (address !== undefined) ctx.uiWorkspace.openSession(address)
        }
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'omniagent: board dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: TAB_ID,
          kind: TAB_KIND,
          priority: 'extension',
          title: () => 'OmniAgent',
          guide: [{
            id: 'board',
            order: 40,
            title: () => t('guide.title'),
            description: () => t('guide.description'),
          }],
        }), 'omniagent: board tab')
        const overviewInjected = () => ({
          openSession: (sessionId) => ctx.uiWorkspace.openSession(sessionId),
          sessionTitle: (sessionId) => ctx.sessions.list.getSnapshot().byId[sessionId]?.title ?? sessionId,
        })
        ctx.slots.inject('sidebar.session.row.leading', () => ctx.slots.register({
          name: 'sidebar.session.row.leading',
          id: TAB_ID,
          order: 10,
          locale: NS,
        }, BoardMark))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: TAB_ID,
          locale: NS,
          inject: overviewInjected,
        }, Overview))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: TAB_ID,
          order: 40,
          label: () => t('overview.title'),
          locale: NS,
        }, OverviewIcon))
        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: TAB_ID,
          locale: NS,
          inject: (tabSessionId) => ({
            openAgent,
            openAuxiliary: async () => {
              if (typeof tabSessionId !== 'string') return
              // The Host forks the live conversation into a continuable child; the
              // child keeps the context and the preset tools. Compacting the CHILD
              // (not the main conversation) keeps this chat light.
              const response = await fetch(`${API}/aux`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ sessionId: tabSessionId }),
              })
              if (!response.ok) return
              const { childId } = await response.json()
              try {
                await ctx.remote.commands.execute(childId, '/compact', [])
              } catch { /* compaction is best-effort; the chat still opens */ }
              await openAuxiliaryChat(ctx, childId, tabSessionId)
            },
            openAuxiliaryRow: (childId) => openAuxiliaryChat(ctx, childId, tabSessionId),
            continueTicket: async (ticketId) => {
              await fetch(`${API}/continue`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ ticketId, sessionId: tabSessionId }),
              })
            },
          }),
        }, Board))
      },
    }
  },
})
