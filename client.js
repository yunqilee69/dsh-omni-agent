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
      'progress.label': '进度',
      'action.dispatch': '派发开发', 'action.continue': '让开发者继续', 'action.rework': '让开发者返工',
      'action.review': '唤醒验收', 'action.merge': '合并', 'action.busy': '处理中…', 'action.failed': '操作失败',
      'action.manual': '你不必等主代理，直接点这里就能推进这张单',
      'decision.decision': '需要人工决定', 'decision.review': '需要人工验收',
      'decision.incident': '处理通知异常', 'decision.other': '待人工处理',
      'human.why.decision': '开发/验收代理需要你拍板才能继续。',
      'human.why.review': '验收代理把这张单的决定权交给了你。',
      'human.why.incident': '系统通知没有送达，需要你处理这一张单。',
      'human.effect': '你的答复会回传给 {owner}，工单回到「{phase}」；只影响这一张单。',
      'human.effectNoOwner': '你的答复会回传给原负责人，工单回到「{phase}」；只影响这一张单。',
      'human.optionHint': '以下选项由代理提出，点选即作为你的答复。',
      'human.details': '详情',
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
      'overview.unassigned': '未分配',
      'ticket.createdAt': '创建',
      'ticket.updatedAt': '更新',
      'ticket.continue': '继续',
      'ticket.continueHint': '让下一步该动的角色继续（活着唤醒，没了重启）',
      'panel.auxiliary': '辅助对话',
      'rail.collapse': '收起看板栏', 'rail.expand': 'OmniAgent 看板',
      'panel.auxiliaryHint': '把当前会话的完整上下文复制一份用于问答和排查；不会自动发消息，你提问时才动。',
      'aux.title': '辅助对话（副本）',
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
      'progress.label': 'Progress',
      'action.dispatch': 'Dispatch the developer', 'action.continue': 'Wake the developer', 'action.rework': 'Send back to the developer',
      'action.review': 'Wake the reviewer', 'action.merge': 'Merge', 'action.busy': 'Working…', 'action.failed': 'Action failed',
      'action.manual': 'You can drive this ticket here without waiting for the lead agent',
      'decision.decision': 'Needs a human decision', 'decision.review': 'Needs human review',
      'decision.incident': 'Delivery incident', 'decision.other': 'Needs human attention',
      'human.why.decision': 'A developer or reviewer agent needs your decision before it continues.',
      'human.why.review': 'The reviewer handed this ticket’s decision to you.',
      'human.why.incident': 'A system notice could not be delivered; this ticket needs you.',
      'human.effect': 'Your answer goes back to {owner}; the ticket returns to “{phase}”. Only this ticket is affected.',
      'human.effectNoOwner': 'Your answer goes back to the ticket owner; the ticket returns to “{phase}”. Only this ticket is affected.',
      'human.optionHint': 'These options come from the agent; picking one sends it as your answer.',
      'human.details': 'Details',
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
      'overview.unassigned': 'unassigned',
      'ticket.createdAt': 'Created',
      'ticket.updatedAt': 'Updated',
      'ticket.continue': 'Continue',
      'ticket.continueHint': 'Let the agent that should act next continue: wake it, or start it again',
      'panel.auxiliary': 'Auxiliary chat',
      'rail.collapse': 'Collapse the board rail', 'rail.expand': 'OmniAgent board',
      'panel.auxiliaryHint': 'Copy this conversation’s full context for questions and investigation; nothing is sent until you write.',
      'aux.title': 'Auxiliary copies',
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
      awaiting_human: 'var(--dsw-alias-state-warn-primary, #d97706)',
      review_pending: 'var(--dsw-alias-brand-primary, #2563eb)',
      developing: 'var(--dsw-alias-link, #0d9488)',
      changes_requested: 'var(--dsw-alias-state-error-primary, #b91c1c)',
      accepted: 'var(--dsw-alias-state-success-primary, #15803d)',
      specified: 'var(--dsw-alias-state-idle-primary, #6b7280)',
      merging: 'var(--dsw-alias-brand-primary, #2563eb)',
      merged: 'var(--dsw-alias-state-success-primary, #15803d)',
      aborted: 'var(--dsw-alias-state-idle-primary, #6b7280)',
    }

    // Panel visual language: the right Sidebar is narrow, so every block is one
    // card — a header row (tone dot, title, count pill) over a compact body.
    // Colours come from the theme aliases, so light and dark both read right.
    const css = {
      text: 'var(--dsw-alias-label-primary, inherit)',
      subtle: 'var(--dsw-alias-label-secondary, rgba(127,127,127,0.92))',
      border: 'var(--dsw-alias-border-l1, rgba(127,127,127,0.26))',
      borderStrong: 'var(--dsw-alias-border-l2, rgba(127,127,127,0.42))',
      layer1: 'var(--dsw-alias-bg-layer-1, rgba(127,127,127,0.06))',
      layer2: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.12))',
      link: 'var(--dsw-alias-link, #2563eb)',
    }
    const tint = (tone, percent) => `color-mix(in srgb, ${tone} ${percent}%, transparent)`

    const muted = { color: css.subtle }
    const card = {
      flex: 'none',
      border: `1px solid ${css.border}`,
      borderRadius: 10,
      background: css.layer1,
      marginBottom: 8,
      overflow: 'hidden',
    }
    const cardHead = { display: 'flex', alignItems: 'center', gap: 6, padding: '7px 9px 6px' }
    const cardBody = { display: 'flex', flexDirection: 'column', gap: 6, padding: '0 8px 8px' }
    const headline = { fontSize: 11.5, fontWeight: 600, letterSpacing: 0.2, color: css.text }
    const button = {
      fontSize: 11,
      padding: '3px 8px',
      borderRadius: 6,
      border: `1px solid ${css.borderStrong}`,
      background: 'transparent',
      color: 'inherit',
      cursor: 'pointer',
    }
    const ghost = { ...button, border: '1px solid transparent', color: css.subtle, padding: '2px 6px' }
    const primary = { ...button, borderColor: css.link, color: css.link, fontWeight: 600 }
    const field = {
      flex: 1,
      minWidth: 0,
      fontSize: 11,
      padding: '4px 7px',
      borderRadius: 6,
      border: `1px solid ${css.borderStrong}`,
      background: 'transparent',
      color: 'inherit',
    }
    const badge = (tone) => ({
      display: 'inline-flex',
      alignItems: 'center',
      fontSize: 10,
      fontWeight: 600,
      lineHeight: '15px',
      letterSpacing: 0.2,
      padding: '0 6px',
      borderRadius: 999,
      color: tone,
      background: tint(tone, 14),
      border: `1px solid ${tint(tone, 34)}`,
      whiteSpace: 'nowrap',
    })
    const mono = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', overflowWrap: 'anywhere' }

    function Dot({ tone, size = 6 }) {
      return h('span', {
        style: { display: 'inline-block', width: size, height: size, borderRadius: 999, background: tone, flex: 'none' },
      })
    }

    function CountPill({ count, tone }) {
      return h('span', {
        style: {
          flex: 'none', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums',
          fontSize: 10, fontWeight: 600, lineHeight: '15px', padding: '0 6px',
          borderRadius: 999, color: tone, background: tint(tone, 14), border: `1px solid ${tint(tone, 32)}`,
        },
      }, String(count))
    }

    /** One card with a fixed header row and a body that always renders. */
    function Section({ title, count, tone = '#6b7280', children }) {
      return h('section', { style: card },
        h('div', { style: cardHead },
          h(Dot, { tone }),
          h('span', { style: { ...headline, flex: 1 } }, title),
          count === undefined ? null : h(CountPill, { count, tone })),
        h('div', { style: cardBody }, children))
    }

    /**
     * A phase card: finished phases start collapsed so the panel opens on the
     * work that still moves. The rows are handed in as children, so the caller
     * keeps them addressable whether or not the body currently renders.
     */
    function PhaseCard({ label, tone, count, defaultOpen = true, children }) {
      const [open, setOpen] = React.useState(defaultOpen)
      return h('section', { style: card },
        h('button', {
          type: 'button',
          'data-phase-toggle': label,
          'aria-expanded': open,
          onClick: () => setOpen((value) => !value),
          style: {
            ...cardHead, width: '100%', border: 0, background: 'transparent',
            cursor: 'pointer', textAlign: 'left', font: 'inherit', color: 'inherit',
          },
        },
          h(Dot, { tone }),
          h('span', { style: { ...headline, flex: 1 } }, label),
          h(CountPill, { count, tone }),
          h('span', { 'aria-hidden': true, style: { ...muted, fontSize: 9, width: 8, textAlign: 'center' } }, open ? '▾' : '▸')),
        open ? h('div', { style: cardBody }, children) : null)
    }

    function Meter({ value, total, tone }) {
      const ratio = total > 0 ? Math.max(0, Math.min(1, value / total)) : 0
      return h('div', {
        'data-meter': '',
        style: { height: 5, borderRadius: 999, background: css.layer2, overflow: 'hidden' },
      }, h('div', {
        style: {
          width: `${Math.round(ratio * 100)}%`, height: '100%', borderRadius: 999,
          background: tone, transition: 'width 240ms ease',
        },
      }))
    }

    /**
     * One proportional strip of the phase mix. It is decoration: every phase it
     * paints is named and counted by a PhaseCard header right below, so the
     * strip carries no information of its own for a screen reader or a
     * colour-blind reader.
     */
    function Distribution({ slices }) {
      const total = slices.reduce((sum, slice) => sum + slice.count, 0)
      if (total === 0) return null
      return h('div', {
        'data-distribution': '',
        'aria-hidden': true,
        style: { display: 'flex', gap: 2, height: 6, borderRadius: 999, overflow: 'hidden', background: css.layer2 },
      }, ...slices.map((slice) => h('span', {
        key: slice.phase,
        title: `${slice.label} ${slice.count}`,
        style: { flexGrow: slice.count, minWidth: 3, background: slice.tone },
      })))
    }

    /** The compact counter row under the meter, like a stat line. */
    function Stats({ items }) {
      return h('div', {
        'data-stats': '',
        style: { display: 'flex', flexWrap: 'wrap', gap: '3px 10px', fontSize: 10.5, color: css.subtle },
      }, ...items
        .filter((item) => item.always === true || item.count > 0)
        .map((item) => h('span', {
          key: item.key,
          style: { display: 'inline-flex', alignItems: 'center', gap: 4 },
        }, h(Dot, { tone: item.tone, size: 5 }), `${item.label} ${item.count}`)))
    }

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

    const post = async (path, body) => {
      const response = await fetch(`${API}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const payload = await response.json().catch(() => ({}))
      if (response.ok !== true) {
        throw new Error(payload.message ?? payload.error ?? `HTTP ${response.status}`)
      }
      return payload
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
      const resumeTo = t(PHASE_LABEL[item.resumeTo] ?? item.resumeTo ?? 'developing')
      const hasOwner = item.owner !== null && item.owner !== undefined
      const note = { ...muted, fontSize: 10.5, lineHeight: 1.35 }
      return h('div', {
        'data-human-card': item.id,
        style: {
          display: 'flex', flexDirection: 'column', gap: 5,
          border: `1px solid ${tint(TONE.awaiting_human, 40)}`,
          borderLeft: `3px solid ${TONE.awaiting_human}`,
          borderRadius: 8,
          background: tint(TONE.awaiting_human, 8),
          padding: '8px 9px',
          fontSize: 11.5,
          lineHeight: 1.45,
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
          h('span', { style: badge(TONE.awaiting_human) }, t(DECISION_LABEL[item.kind] ?? 'decision.other')),
          h('strong', { style: { fontSize: 11.5 } }, item.id)),
        h('div', { style: { fontSize: 12, fontWeight: 600, overflowWrap: 'anywhere' } }, item.title),
        h('div', { style: { fontSize: 12, overflowWrap: 'anywhere' } },
          item.kind === 'incident' ? localizeIncident(item.question, t) : item.question),
        h('div', { style: note }, t(`human.why.${item.kind === 'incident' ? 'incident' : item.kind === 'review' ? 'review' : 'decision'}`)),
        item.options.length > 0
          ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
            ...item.options.map((option, index) => h('button', {
              key: option,
              style: primary,
              onClick: () => decide({ action: 'answer', answer: option }),
            }, `${index + 1}. ${option}`)))
          : null,
        h('div', { style: { display: 'flex', gap: 6, marginTop: 1 } },
          h('input', {
            value: answer,
            placeholder: t('human.answerPlaceholder'),
            'aria-label': t('human.answerPlaceholder'),
            onChange: (event) => setAnswer(event.target.value),
            style: field,
          }),
          h('button', {
            style: primary,
            onClick: () => decide({ action: 'answer', answer }),
          }, t('human.answer'))),
        // Abort is irreversible, so it never sits beside the submit.
        h('button', {
          type: 'button',
          'data-abort-ticket-id': item.id,
          style: {
            alignSelf: 'flex-start', border: 0, background: 'transparent', padding: '1px 0',
            cursor: 'pointer', fontSize: 10.5, color: TONE.changes_requested, textDecoration: 'underline',
          },
          onClick: () => decide({ action: 'abort' }),
        }, t('human.abort')),
        h('details', null,
          h('summary', { style: { ...note, cursor: 'pointer' } }, t('human.details')),
          h('div', { style: { ...note, display: 'flex', flexDirection: 'column', gap: 2, paddingTop: 2 } },
            h('div', null, hasOwner
              ? t('human.effect', { owner: item.owner, phase: resumeTo })
              : t('human.effectNoOwner', { phase: resumeTo })),
            item.kind === 'incident'
              ? h('div', null, item.resumeTo === 'review_pending'
                ? t('incident.resume.review')
                : item.resumeTo === 'developing' || item.resumeTo === 'changes_requested'
                  ? t('incident.resume.developing')
                  : '')
              : null,
            item.options.length > 0 ? h('div', null, t('human.optionHint')) : null)),
        error === null ? null : h('div', { style: { color: TONE.changes_requested } },
          h('div', { role: 'status' }, t('human.error')),
          error
            ? h('details', { 'data-human-error': '' },
              h('summary', null, t('human.errorDetails')),
              h('div', { style: { overflowWrap: 'anywhere' } }, error))
            : null))
    }

    /** The order a ticket travels; the panel paints it as one strip per ticket. */
    const PIPELINE = ['specified', 'developing', 'review_pending', 'accepted', 'merging', 'merged']

    /**
     * The one manual action that moves a ticket forward, so the user never has to
     * wait for the lead agent to call a tool: `continue` wakes (or restarts) the
     * role that must act next, `merge` lands an accepted ticket.
     */
    const TICKET_ACTION = {
      specified: { key: 'action.dispatch', endpoint: 'continue' },
      developing: { key: 'action.continue', endpoint: 'continue' },
      changes_requested: { key: 'action.rework', endpoint: 'continue' },
      review_pending: { key: 'action.review', endpoint: 'continue' },
      accepted: { key: 'action.merge', endpoint: 'merge' },
    }

    /**
     * One ticket's place in the pipeline: green where it has been, brand colour
     * where it stands, red where it failed, grey where it has not been.
     */
    function TicketProgress({ ticket, t }) {
      const failed = ticket.phase === 'changes_requested' || ticket.phase === 'aborted'
      const index = ticket.phase === 'aborted'
        ? -1
        : PIPELINE.indexOf(ticket.phase === 'changes_requested' ? 'developing' : ticket.phase)
      return h('div', {
        'data-ticket-progress': ticket.phase,
        role: 'img',
        'aria-label': `${t('progress.label')} · ${t(PHASE_LABEL[ticket.phase] ?? ticket.phase)}`,
        style: { display: 'flex', gap: 2, alignItems: 'center' },
      }, ...PIPELINE.map((phase, position) => {
        const state = ticket.phase === 'aborted'
          ? 'failed'
          : position < index ? 'done'
            : position === index ? (failed ? 'failed' : ticket.phase === 'merged' ? 'done' : 'current')
              : 'pending'
        const colour = state === 'done' ? TONE.merged
          : state === 'current' ? TONE.review_pending
            : state === 'failed' ? TONE.changes_requested
              : css.layer2
        return h('span', {
          key: phase,
          title: t(PHASE_LABEL[phase] ?? phase),
          'aria-hidden': true,
          style: { flex: 1, height: 4, minWidth: 6, borderRadius: 999, background: colour },
        })
      }))
    }

    function TicketRow({ ticket, t, openAgent, onContinue, onMerge }) {
      const tone = TONE[ticket.phase] ?? '#6b7280'
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)
      const action = TICKET_ACTION[ticket.phase]
      const handler = action === undefined
        ? undefined
        : action.endpoint === 'merge' ? onMerge : onContinue
      const runAction = () => {
        if (handler === undefined) return
        setBusy(true)
        setError(null)
        let pending
        try {
          pending = handler(ticket.id)
        } catch (problem) {
          setBusy(false)
          setError(String(problem?.message ?? problem))
          return
        }
        Promise.resolve(pending)
          .catch((problem) => setError(String(problem?.message ?? problem)))
          .finally(() => setBusy(false))
      }
      const agentLink = (sessionId, name, label) => sessionId === null || sessionId === undefined
        ? h('span', null, `${label} ${name ?? '—'}`)
        : h('button', {
          type: 'button',
          'data-agent-session-id': sessionId,
          style: {
            ...ghost, padding: 0, border: 0, fontSize: 'inherit',
            textDecoration: 'underline', color: css.link,
          },
          onClick: () => openAgent(sessionId),
          title: t('ticket.openAgent'),
          'aria-label': `${t('ticket.openAgent')}: ${name ?? ''}`,
        }, `${label} ${name ?? '—'}`)
      return h('div', {
        'data-ticket-id': ticket.id,
        style: {
          display: 'flex', flexDirection: 'column', gap: 4,
          border: `1px solid ${css.border}`,
          borderLeft: `2px solid ${tone}`,
          borderRadius: 8,
          padding: '7px 8px',
          fontSize: 11.5,
          lineHeight: 1.4,
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
          h('strong', { style: { fontSize: 11.5, letterSpacing: 0.3, overflowWrap: 'anywhere', minWidth: 0 } }, ticket.id),
          h('span', { style: { ...muted, fontSize: 10 } }, `${t('ticket.revision')} ${ticket.revision}`),
          h('span', { style: { flex: 1 } }),
          handler === undefined
            ? null
            : h('button', {
              type: 'button',
              'data-ticket-action': action.key,
              'data-continue-ticket-id': action.endpoint === 'continue' ? ticket.id : undefined,
              'data-merge-ticket-id': action.endpoint === 'merge' ? ticket.id : undefined,
              disabled: busy,
              title: t('action.manual'),
              style: action.endpoint === 'merge'
                ? { ...primary, fontSize: 10, padding: '1px 8px', borderRadius: 999, opacity: busy ? 0.6 : 1 }
                : {
                  ...ghost, border: `1px solid ${css.border}`, borderRadius: 999, padding: '1px 7px', fontSize: 10,
                  opacity: busy ? 0.6 : 1,
                },
              onClick: runAction,
            }, busy ? t('action.busy') : t(action.key))),
        h('div', { style: { color: css.text, overflowWrap: 'anywhere' } }, ticket.title),
        h(TicketProgress, { ticket, t }),
        h('div', { style: { ...muted, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
          agentLink(ticket.ownerSessionId, ticket.owner, t('ticket.owner')),
          h('span', { style: { opacity: 0.5 } }, '·'),
          agentLink(ticket.reviewerSessionId, ticket.reviewer, t('ticket.reviewer'))),
        h('div', { style: { ...muted, display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 10 } },
          h('span', null, `${t('ticket.createdAt')} ${formatTime(ticket.createdAt)}`),
          h('span', null, `${t('ticket.updatedAt')} ${formatTime(ticket.updatedAt)}`)),
        ticket.branch === null ? null : h('div', { style: { ...muted, ...mono, fontSize: 10 } },
          `${ticket.branch}${ticket.worktree === null || ticket.worktree === undefined ? '' : ` · ${ticket.worktree}`}`),
        ticket.mergeCommit === null ? null : h('div', { style: { ...muted, fontSize: 10 } },
          `${t('ticket.merged')} ${String(ticket.mergeCommit).slice(0, 10)}`),
        ticket.lastRejection === null ? null : h('div', { style: { color: TONE.changes_requested, fontSize: 10.5 } },
          `${t('ticket.failedCriteria')}: ${ticket.lastRejection.failed.join(', ')}`),
        error === null ? null : h('div', {
          role: 'status',
          style: { color: TONE.changes_requested, fontSize: 10.5, overflowWrap: 'anywhere' },
        }, `${t('action.failed')}: ${error}`))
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

    function Board({ t, sessionId, openAgent = () => {}, continueTicket = async () => {}, mergeTicket = async () => {}, openAuxiliary = async () => {}, openAuxiliaryRow = () => {}, onCollapse = null }) {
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
      const merged = release.merged ?? 0
      const total = release.total ?? 0
      const canPrepareMr = release.ready && merged > 0
      const abortedCount = release.ready ? total - merged : 0
      // A ticket parked in the human queue already renders as a HumanCard with
      // the decision controls; its read-only row would be a second card under
      // the same heading, offering 继续 for a ticket that waits on the user.
      const queued = new Set(human.map((item) => item.id))
      const ready = Array.isArray(state.tickets)
      const groups = PHASE_ORDER
        .map((phase) => ({ phase, rows: tickets.filter((ticket) => ticket.phase === phase && !queued.has(ticket.id)) }))
        .filter((group) => group.rows.length > 0)
      const openCount = tickets.filter((ticket) => ticket.phase !== 'merged' && ticket.phase !== 'aborted').length
      const slices = groups.map((group) => ({
        phase: group.phase,
        label: t(PHASE_LABEL[group.phase] ?? group.phase),
        count: group.rows.length,
        tone: TONE[group.phase] ?? '#6b7280',
      }))

      return h('div', {
        style: {
          display: 'flex', flexDirection: 'column', height: '100%', overflow: 'auto',
          padding: '10px 10px 18px', fontSize: 12, lineHeight: 1.45, color: css.text,
        },
      },
      h('section', { style: card, 'data-board-summary': '' },
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 7, padding: '9px 10px' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
            h('strong', { style: { fontSize: 12.5, letterSpacing: 0.2 } }, t('panel.title')),
            h('span', { style: { flex: 1 } }),
            onCollapse === null ? null : h('button', {
              type: 'button', 'data-rail-collapse': '', title: t('rail.collapse'), 'aria-label': t('rail.collapse'),
              style: { ...ghost, padding: '1px 5px', fontSize: 12 },
              onClick: onCollapse,
            }, '▸'),
            h('button', {
              type: 'button', 'data-open-auxiliary': '', title: t('panel.auxiliaryHint'),
              style: { ...ghost, border: `1px solid ${css.border}`, borderRadius: 999, padding: '1px 8px', fontSize: 10 },
              onClick: () => openAuxiliary(),
            }, t('panel.auxiliary')),
            h('button', {
              type: 'button', 'data-refresh': '', title: t('panel.refresh'), 'aria-label': t('panel.refresh'),
              style: { ...ghost, padding: '1px 5px', fontSize: 12 },
              onClick: load,
            }, '⟳')),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 10.5, color: css.subtle } },
            h('span', null, `${t('panel.mergedCount')} ${ready ? `${merged}/${total}` : '—'}`),
            canPrepareMr ? h('span', { style: badge(TONE.merged) }, t('panel.readyForMr')) : null),
          ready ? h(Meter, { value: merged, total, tone: TONE.merged }) : null,
          ready && slices.length > 0 ? h(Distribution, { slices }) : null,
          ready ? h(Stats, { items: [
            { key: 'total', label: t('overview.total'), count: tickets.length, tone: css.subtle, always: true },
            { key: 'open', label: t('overview.open'), count: openCount, tone: TONE.developing },
            { key: 'attention', label: t('overview.attention'), count: human.length, tone: TONE.awaiting_human },
            { key: 'merged', label: t('overview.merged'), count: merged, tone: TONE.merged },
          ] }) : null)),
      error === null ? null : h('div', {
        role: 'status',
        style: { fontSize: 11, color: TONE.changes_requested, marginBottom: 8 },
      }, t(error.key, error.params)),
      state.loading === true
        ? h('div', { style: { ...muted, fontSize: 11, marginBottom: 8 } }, t('panel.loading'))
        : null,
      human.length === 0 ? null : h(Section, { title: t('human.title'), count: human.length, tone: TONE.awaiting_human },
        ...human.map((item) => h(HumanCard, { key: item.id, item, onDone: load, t, sessionId }))),
      groups.length === 0 && state.loading !== true && error === null
        ? h('div', { style: { ...muted, fontSize: 11, marginBottom: 8 } }, t('panel.empty'))
        : null,
      ...groups.map((group) => h(PhaseCard, {
        key: group.phase,
        label: t(PHASE_LABEL[group.phase] ?? group.phase),
        tone: TONE[group.phase] ?? '#6b7280',
        count: group.rows.length,
        defaultOpen: group.phase !== 'merged' && group.phase !== 'aborted',
      }, ...group.rows.map((ticket) => h(TicketRow, {
        key: ticket.id,
        ticket,
        t,
        openAgent,
        onContinue: async (ticketId) => { await continueTicket(ticketId); await load() },
        onMerge: async (ticketId) => { await mergeTicket(ticketId); await load() },
      })))),
      (state.auxiliary ?? []).length === 0 ? null : h(Section, { title: t('aux.title'), count: state.auxiliary.length, tone: TONE.specified },
        ...state.auxiliary.map((entry) => h('div', {
          key: entry.id,
          style: { display: 'flex', gap: 8, alignItems: 'center', fontSize: 11 },
        },
          h('span', { style: { ...muted, flex: 1 } }, formatTime(entry.createdAt)),
          h('button', { type: 'button', style: ghost, onClick: () => openAuxiliaryRow(entry.id) }, t('aux.open'))))),
      release.ready === true
        ? h('div', { style: { marginTop: 2, fontSize: 11, color: abortedCount > 0 ? css.subtle : TONE.merged } }, abortedCount > 0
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
        const title = board.sessionId === null ? t('overview.unassigned') : sessionTitle(board.sessionId)
        const open = () => { if (board.sessionId !== null) openSession(board.sessionId) }
        return h('div', {
          key: board.sessionId ?? 'unassigned',
          role: 'button',
          tabIndex: 0,
          'data-board-session-id': board.sessionId ?? 'unassigned',
          style: {
            ...card, marginBottom: 0, padding: '8px 10px', textAlign: 'left', cursor: 'pointer',
            background: css.layer1, color: 'inherit', font: 'inherit', width: '100%',
            display: 'flex', flexDirection: 'column', gap: 5,
          },
          onClick: open,
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              open()
            }
          },
        },
        h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8 } },
          h('strong', {
            style: {
              flex: 1, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            },
          }, title),
          board.awaitingHuman > 0
            ? h('span', { style: badge(TONE.awaiting_human) }, `${t('overview.attention')} ${board.awaitingHuman}`)
            : null),
        h('div', { style: { ...muted, fontSize: 10.5 } },
          `${t('overview.total')} ${board.total} · ${t('overview.merged')} ${board.merged} · ${t('overview.open')} ${board.open}`),
        h(Meter, { value: board.merged, total: board.total, tone: TONE.merged }))
      })

      return h('div', {
        style: {
          display: 'flex', flexDirection: 'column', gap: 8, overflow: 'auto',
          padding: '20px 28px', fontSize: 12, color: css.text,
        },
      },
      h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 10 } },
        h('strong', { style: { fontSize: 15, letterSpacing: 0.2 } }, t('overview.title')),
        h('span', { style: { ...muted, flex: 1, fontSize: 11 } }, t('overview.hint')),
        h('button', { type: 'button', style: button, onClick: load }, t('panel.refresh'))),
      error === null ? null : h('div', { role: 'status', style: { fontSize: 11, color: TONE.changes_requested } }, t(error.key)),
      state.loading === true ? h('div', { style: muted }, t('overview.loading')) : null,
      boards.length === 0 && state.loading !== true && error === null
        ? h('div', { style: muted }, t('overview.empty'))
        : null,
      ...rows)
    }


    // ---------- in-conversation rail ----------
    // `conversation.hero.frame` is an HOC layer around the whole conversation
    // content (views + composer). Wrapping it in a flex row splits the middle
    // column itself: the conversation keeps `flex: 1`, the board gets a fixed
    // track. No overlay, no fixed positioning, no padding hacks — the column
    // simply gets narrower, which is exactly what the user asked for.
    const RAIL_WIDTH = 300
    const RAIL_COLLAPSED = 30
    const RAIL_MIN_HOST = 720
    const RAIL_KEY = 'omniagent.rail.collapsed'

    const readRailCollapsed = () => {
      try {
        return window.localStorage.getItem(RAIL_KEY) === 'collapsed'
      } catch {
        return false
      }
    }
    const writeRailCollapsed = (collapsed) => {
      try {
        window.localStorage.setItem(RAIL_KEY, collapsed ? 'collapsed' : 'open')
      } catch { /* private mode keeps the in-memory state only */ }
    }

    /**
     * The board rail beside a conversation: a flex sibling of the conversation
     * content inside the middle column. It stays off in the blank home, without
     * a Session, and in containers too narrow to hold both.
     */
    function RailFrame({ hero, children, t, readSession, subscribeSession, actions }) {
      const [sessionId, setSessionId] = React.useState(readSession)
      const [host, setHost] = React.useState(null)
      const [wide, setWide] = React.useState(true)
      const [collapsed, setCollapsed] = React.useState(readRailCollapsed)

      React.useEffect(() => subscribeSession(() => setSessionId(readSession())), [readSession, subscribeSession])

      React.useEffect(() => {
        if (host === null || typeof ResizeObserver !== 'function') return undefined
        const measure = () => setWide(host.getBoundingClientRect().width >= RAIL_MIN_HOST)
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(host)
        return () => observer.disconnect()
      }, [host])

      const show = hero !== true && sessionId !== undefined && sessionId !== null && wide
      const railStyle = {
        flex: 'none',
        width: collapsed ? RAIL_COLLAPSED : RAIL_WIDTH,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        borderLeft: `1px solid ${css.border}`,
        background: 'var(--dsw-alias-bg-base, #ffffff)',
        overflow: 'hidden',
      }

      return h('div', {
        ref: setHost,
        style: { display: 'flex', flex: 1, minWidth: 0, minHeight: 0 },
      },
      h('div', {
        style: { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0 },
      }, children),
      show === false ? null : h('div', { 'data-omniagent-rail': collapsed ? 'collapsed' : 'open', style: railStyle },
        collapsed
          ? h('button', {
            type: 'button',
            'data-rail-expand': '',
            title: t('rail.expand'),
            'aria-label': t('rail.expand'),
            onClick: () => { setCollapsed(false); writeRailCollapsed(false) },
            style: {
              flex: 1, border: 0, cursor: 'pointer', background: 'transparent', color: css.subtle,
              fontSize: 10.5, letterSpacing: 0.5, writingMode: 'vertical-rl',
            },
          }, `${t('rail.expand')} ◂`)
          : h('div', { style: { flex: 1, minHeight: 0 } },
            h(Board, {
              t,
              sessionId,
              openAgent: actions.openAgent,
              continueTicket: (ticketId) => actions.continueTicket(ticketId, sessionId),
              mergeTicket: (ticketId) => actions.mergeTicket(ticketId, sessionId),
              openAuxiliary: () => actions.openAuxiliary(sessionId),
              openAuxiliaryRow: actions.openAuxiliaryRow,
              onCollapse: () => { setCollapsed(true); writeRailCollapsed(true) },
            }))))
    }

    const openAuxiliaryChat = async (client, childId) => {
      // The auxiliary chat is an ordinary copied Session, not a subagent child:
      // it owns full context, no inbox, and answers only when the user writes.
      // Opening it as a session keeps prompts on the normal route, so it must
      // not be dressed up in a subagent address.
      await client.sessions.refresh()
      client.uiWorkspace.openSession(childId)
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
        const copyAuxiliary = async (sessionId) => {
          if (typeof sessionId !== 'string') return
          // The Host copies the live conversation into a plain session and sends
          // nothing: the copy keeps the full context and stays idle until the
          // user writes. No compaction, because that would trim the context the
          // copy exists to carry.
          const response = await fetch(`${API}/aux`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId }),
          })
          if (!response.ok) return
          const { childId } = await response.json()
          await openAuxiliaryChat(ctx, childId)
        }
        // Both manual actions report a failed status instead of swallowing it, so
        // the ticket row can show the reason where the user clicked.
        const ticketAction = async (path, ticketId, sessionId) => {
          const response = await fetch(`${API}${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ticketId, sessionId }),
          })
          if (response.ok === true) return
          const payload = await response.json().catch(() => ({}))
          throw new Error(payload.message ?? payload.error ?? `HTTP ${response.status}`)
        }
        const continueTicket = (ticketId, sessionId) => ticketAction('/continue', ticketId, sessionId)
        const mergeTicket = (ticketId, sessionId) => ticketAction('/merge', ticketId, sessionId)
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
            openAuxiliary: () => copyAuxiliary(tabSessionId),
            openAuxiliaryRow: (childId) => openAuxiliaryChat(ctx, childId),
            continueTicket: (ticketId) => continueTicket(ticketId, tabSessionId),
            mergeTicket: (ticketId) => mergeTicket(ticketId, tabSessionId),
          }),
        }, Board))
        // The rail is the everyday surface: it wraps the conversation content and
        // sits beside it inside the middle column. That layer is root-scoped and
        // receives no Session prop, so it asks the right Sidebar which Session is
        // on screen.
        const railProps = {
          readSession: () => ctx.sidebarRight.mounted.getSnapshot(),
          subscribeSession: (listener) => ctx.sidebarRight.mounted.subscribe(listener),
          actions: {
            openAgent,
            continueTicket,
            mergeTicket,
            openAuxiliary: copyAuxiliary,
            openAuxiliaryRow: (childId) => openAuxiliaryChat(ctx, childId),
          },
        }
        const RailLayer = (layerProps) => h(RailFrame, { ...layerProps, t, ...railProps })
        ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
          name: 'conversation.hero.frame',
          id: `${TAB_ID}/rail`,
          order: 50,
        }, RailLayer))
      },
    }
  },
})
