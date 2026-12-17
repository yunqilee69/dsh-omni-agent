/**
 * OmniAgent board, agent teams, and per-session team controls.
 */
window.__ModuleLoader__.load({
  id: '@omniagent/omni-agent',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const zh = {
      'panel.title': 'OmniAgent 看板',
      'team.open': '查看当前智能体团队详情：{name}',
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
      'epic.title': '需求 / 设计 / 测试工作包',
      'epic.open': '查看文档',
      'epic.close': '收起文档',
      'epic.loadingDoc': '正在读取文档…',
      'epic.docError': '无法读取文档',
      'epic.stale': '文档内容与已确认版本不一致（外部修改）；请让主代理重新设计或恢复原文。',
      'epic.requirement': '需求', 'epic.design': '设计', 'epic.test': '测试',
      'epic.noDoc': '尚未生成',
      'epic.tasks': '任务',
      'epic.dependsOn': '依赖',
      'epic.blockedBy': '等待',
      'epic.noDepends': '无',
      'epic.warnings': '提示',
      'epic.confirmHint': '文档确认在对话中由主代理完成；确认前不会创建任务工单。',
      'epic.status.requirement_draft': '需求草稿',
      'epic.status.requirement_confirmed': '需求已确认',
      'epic.status.design_draft': '设计待确认',
      'epic.status.design_ready': '设计已确认',
      'epic.status.done': '已完成',
      'epic.status.aborted': '已终止',
      'epic.warning.uncovered-requirement': '需求项未被任务覆盖：{ref}',
      'epic.warning.uncovered-design': '设计项未被任务覆盖：{ref}',
      'epic.warning.uncovered-test': '测试项未被任务覆盖：{ref}',
      'epic.warning.overlapping-scope': '并行任务文件范围重叠：{tasks}',
      'panel.auxiliaryHint': '给当前对话 fork 一个子代理（继承完整上下文），开在右栏边上；可以边聊边问，它默认不改工单状态。',
      'aux.title': '辅助对话（子代理）',
      'aux.open': '打开',
      'mark.title': '这个会话有看板',
      'projects.title': 'OmniAgent 智能体团队',
      'projects.templates': '可用智能体团队',
      'projects.templateImpact': '配置团队名称，以及开发、验收、通用和搜索子智能体的模型与提示词；分支决定工单从哪里拉出、合并回哪里。仓库路径和工作树根目录跟随每个会话的工作区，不在这里配置。保存只影响之后绑定该团队的会话，已有会话继续使用已保存的快照。',
      'projects.new': '新建团队',
      'projects.empty': '还没有智能体团队。',
      'projects.loading': '正在读取智能体团队…',
      'projects.loadError': '无法读取智能体团队。',
      'projects.edit': '编辑团队 · {name}',
      'projects.save': '保存团队',
      'projects.saving': '正在保存…',
      'projects.saved': '已保存团队 {name} · v{version}',
      'projects.closeEditor': '关闭编辑',
      'projects.reloadEditor': '放弃草稿并载入最新版本',
      'projects.latestVersion': '团队已更新至 v{version}。',
      'projects.saveError': '保存团队失败。',
      'projects.versionConflict': '已有更新的团队版本，当前草稿已保留。',
      'projects.idHint': '使用 1–40 位字母、数字或连字符，以字母或数字开头。',
      'projects.default': '默认',
      'projects.snapshot': '所选会话智能体团队',
      'projects.teamPicker': '查看会话',
      'projects.backToConversation': '返回对话',
      'projects.loadingSessions': '会话列表尚未就绪。',
      'projects.retrySessions': '重试读取会话',
      'projects.retryingSessions': '正在读取会话…',
      'projects.sessionsLoadError': '会话列表刷新失败，请重试。',
      'projects.pickSession': '选择要查看的会话',
      'projects.unavailableSession': '不可用会话：{sessionId}',
      'projects.noSessions': '没有可查看的 OmniAgent 会话。',
      'projects.noBinding': '此会话暂无团队配置。',
      'projects.readOnly': '只读',
      'projects.locked': '已锁定',
      'projects.draft': '发送前可更换',
      'projects.outdated': '团队现为 v{version}，此会话使用 v{current}。',
      'projects.heroLabel': '智能体团队',
      'projects.apply': '应用',
      'projects.applying': '正在应用…',
      'projects.applyHint': '下拉选择仅作为待应用项，不会自动切换。发送前请点击「应用」；首条消息只会锁定已应用的团队。',
      'projects.pendingProject': '待应用：{name}。点击「应用」后，此会话将使用该团队。未应用时首条消息仍会锁定当前团队。',
      'projects.lockedStatus': '已锁定：本会话使用 {name} · v{version}。团队更新不会改变此会话。',
      'projects.retry': '重试',
      'projects.applied': '当前团队 {name} · v{version}',
      'projects.applyError': '应用团队失败。',
      'projects.lockConflict': '会话已锁定，无法更换团队。',
      'projects.unknownProject': '该团队已不可用。',
      'projects.unknownSession': '此会话当前无法设置团队。',
      'projects.unset': '未设置',
      'projects.repoWarning': '此会话的工作区不是 git 仓库，无法推导仓库路径；请在 git 仓库内打开对话。',
      'project.id': '团队 ID',
      'project.name': '团队名称',
      'project.repo': '仓库路径（跟随会话工作区）',
      'project.baseBranch': '基准分支',
      'project.integrationBranch': '集成分支',
      'project.worktreeRoot': '工作树根目录（仓库内 .omniagent）',
      'project.developer': '开发子智能体',
      'project.reviewer': '验收子智能体',
      'project.general': '通用子智能体',
      'project.search': '搜索子智能体',
      'project.provider': '模型提供方',
      'project.model': '模型',
      'project.reasoningEffort': '推理强度',
      'project.prompt': '提示词',
    }
    const en = {
      'panel.title': 'OmniAgent board',
      'team.open': 'View current agent team details: {name}',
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
      'epic.title': 'Requirement / design / test packages',
      'epic.open': 'View documents',
      'epic.close': 'Hide documents',
      'epic.loadingDoc': 'Reading document…',
      'epic.docError': 'Could not read the document',
      'epic.stale': 'The document on disk no longer matches the confirmed version; ask the lead to redesign or restore it.',
      'epic.requirement': 'Requirement', 'epic.design': 'Design', 'epic.test': 'Test',
      'epic.noDoc': 'Not written yet',
      'epic.tasks': 'Tasks',
      'epic.dependsOn': 'Depends on',
      'epic.blockedBy': 'Waiting for',
      'epic.noDepends': 'none',
      'epic.warnings': 'Warnings',
      'epic.confirmHint': 'Document confirmation happens in chat with the lead; no task ticket exists before confirmation.',
      'epic.status.requirement_draft': 'Requirement draft',
      'epic.status.requirement_confirmed': 'Requirement confirmed',
      'epic.status.design_draft': 'Design draft',
      'epic.status.design_ready': 'Design confirmed',
      'epic.status.done': 'Done',
      'epic.status.aborted': 'Aborted',
      'epic.warning.uncovered-requirement': 'Requirement item not covered by a task: {ref}',
      'epic.warning.uncovered-design': 'Design item not covered by a task: {ref}',
      'epic.warning.uncovered-test': 'Test item not covered by a task: {ref}',
      'epic.warning.overlapping-scope': 'Parallel tasks overlap in files: {tasks}',
      'panel.auxiliaryHint': 'Fork a helper subagent of this conversation beside the chat; it inherits the full context and leaves the board alone.',
      'aux.title': 'Auxiliary chats',
      'aux.open': 'Open',
      'mark.title': 'This conversation has a board',
      'projects.title': 'OmniAgent agent teams',
      'projects.templates': 'Available agent teams',
      'projects.templateImpact': 'Configure the team name and models and prompts for developer, reviewer, general, and search subagents; branches decide where tickets branch from and merge back. The repository and worktree root follow each session’s working directory and are not configured here. Saves affect future sessions bound to this team; existing sessions keep their snapshots.',
      'projects.new': 'New team',
      'projects.empty': 'No agent teams yet.',
      'projects.loading': 'Loading agent teams…',
      'projects.loadError': 'Could not load agent teams.',
      'projects.edit': 'Edit team · {name}',
      'projects.save': 'Save team',
      'projects.saving': 'Saving…',
      'projects.saved': 'Saved team {name} · v{version}',
      'projects.closeEditor': 'Close editor',
      'projects.reloadEditor': 'Discard draft and load latest version',
      'projects.latestVersion': 'The team has been updated to v{version}.',
      'projects.saveError': 'Could not save the team.',
      'projects.versionConflict': 'A newer version exists. Your draft is still here.',
      'projects.idHint': 'Use 1–40 letters, digits, or hyphens. Start with a letter or digit.',
      'projects.default': 'Default',
      'projects.snapshot': 'Selected session agent team',
      'projects.teamPicker': 'Session',
      'projects.backToConversation': 'Return to conversation',
      'projects.loadingSessions': 'Session list is not ready.',
      'projects.retrySessions': 'Retry loading sessions',
      'projects.retryingSessions': 'Loading sessions…',
      'projects.sessionsLoadError': 'Could not refresh the session list. Please retry.',
      'projects.pickSession': 'Choose a session to inspect',
      'projects.unavailableSession': 'Unavailable session: {sessionId}',
      'projects.noSessions': 'There are no OmniAgent sessions to inspect.',
      'projects.noBinding': 'This session has no team configuration yet.',
      'projects.readOnly': 'Read only',
      'projects.locked': 'Locked',
      'projects.draft': 'Changeable before sending',
      'projects.outdated': 'The team is now v{version}. This session uses v{current}.',
      'projects.heroLabel': 'Agent team',
      'projects.apply': 'Apply',
      'projects.applying': 'Applying…',
      'projects.applyHint': 'The dropdown only stages a team; it does not switch the binding. Select Apply before sending. The first message locks the applied team.',
      'projects.pendingProject': '{name} is pending. Select Apply to use it in this session. Without applying, the first message still locks the current team.',
      'projects.lockedStatus': 'Locked: this session uses {name} · v{version}. Team edits do not change this session.',
      'projects.retry': 'Retry',
      'projects.applied': 'Current team {name} · v{version}',
      'projects.applyError': 'Could not apply the team.',
      'projects.lockConflict': 'The session is locked. Its team is fixed.',
      'projects.unknownProject': 'This team is no longer available.',
      'projects.unknownSession': 'Team selection is currently unavailable for this session.',
      'projects.unset': 'Unset',
      'projects.repoWarning': 'This session’s working directory is not a git repository, so the repository path cannot be derived. Open the conversation inside a git repository.',
      'project.id': 'Team ID',
      'project.name': 'Team name',
      'project.repo': 'Repository path (from session workspace)',
      'project.baseBranch': 'Base branch',
      'project.integrationBranch': 'Integration branch',
      'project.worktreeRoot': 'Worktree root (.omniagent in the repository)',
      'project.developer': 'Developer subagent',
      'project.reviewer': 'Reviewer subagent',
      'project.general': 'General-purpose subagent',
      'project.search': 'Search subagent',
      'project.provider': 'Model provider',
      'project.model': 'Model',
      'project.reasoningEffort': 'Reasoning effort',
      'project.prompt': 'Prompt',
    }

    /** @typedef {keyof typeof zh} BoardLocaleKey */
    const TAB_ID = '@omniagent/omni-agent/board'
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

    const EPIC_TONE = {
      requirement_draft: '#d97706',
      requirement_confirmed: '#2563eb',
      design_draft: '#d97706',
      design_ready: '#7c3aed',
      done: '#059669',
      aborted: '#6b7280',
    }
    const EPIC_DOCS = ['requirement', 'design', 'test']
    const epicDocUrl = (epicId, doc) => `${API}/epic-doc?epicId=${encodeURIComponent(epicId)}&doc=${encodeURIComponent(doc)}`

    /** One three-document work package: status, document viewer, and task dependency table. */
    function EpicCard({ epic, t }) {
      const [openDoc, setOpenDoc] = React.useState(null)
      const [docState, setDocState] = React.useState({ loading: false })
      const available = { requirement: epic.requirement, design: epic.design, test: epic.test }
      const showDoc = async (kind) => {
        if (openDoc === kind) {
          setOpenDoc(null)
          setDocState({ loading: false })
          return
        }
        setOpenDoc(kind)
        setDocState({ loading: true })
        try {
          const response = await fetch(epicDocUrl(epic.id, kind))
          const payload = await response.json()
          if (!response.ok) throw new Error(payload.message ?? payload.error ?? 'error')
          setDocState({ loading: false, content: payload.content, stale: payload.stale, version: payload.version })
        } catch (error) {
          setDocState({ loading: false, error: String(error?.message ?? error) })
        }
      }
      const warningText = (warning) => {
        if (warning.code === 'overlapping-scope') {
          return t('epic.warning.overlapping-scope', { tasks: (warning.tasks ?? []).join(', ') })
        }
        return t(`epic.warning.${warning.code}`, { ref: warning.ref ?? '' })
      }
      const tasks = epic.tasks ?? []
      const tone = EPIC_TONE[epic.status] ?? '#6b7280'
      return h('section', { style: card, 'data-epic': epic.id },
        h('div', { style: cardHead },
          h(Dot, { tone }),
          h('span', { style: { ...headline, flex: 1, overflowWrap: 'anywhere' } }, epic.title),
          h('span', { style: { ...badge(tone), fontVariantNumeric: 'tabular-nums' } }, t(`epic.status.${epic.status}`)),
          h('span', { style: { ...muted, fontSize: 10 } }, `v${epic.revision}`)),
        h('div', { style: cardBody },
          epic.status === 'requirement_draft' || epic.status === 'design_draft'
            ? h('div', { style: { ...muted, fontSize: 10, lineHeight: 1.4 } }, t('epic.confirmHint'))
            : null,
          h('div', { style: { display: 'flex', gap: 4, flexWrap: 'wrap' } },
            ...EPIC_DOCS.map((kind) => {
              const ref = available[kind]
              return h('button', {
                key: kind,
                type: 'button',
                'data-epic-doc': `${epic.id}:${kind}`,
                disabled: ref === null || ref === undefined,
                style: { ...ghost, border: `1px solid ${css.border}`, padding: '1px 7px', fontSize: 10, opacity: ref ? 1 : 0.55 },
                onClick: () => { if (ref) showDoc(kind) },
              }, `${t(`epic.${kind}`)}${ref ? ` · v${ref.version}` : ` · ${t('epic.noDoc')}`}`)
            })),
          openDoc === null ? null : h('div', {
            'data-epic-doc-body': `${epic.id}:${openDoc}`,
            style: { border: `1px solid ${css.border}`, borderRadius: 8, padding: '6px 8px', background: css.layer2 },
          },
            docState.loading ? h('div', { style: { ...muted, fontSize: 10 } }, t('epic.loadingDoc')) : null,
            docState.error ? h('div', { style: { color: TONE.changes_requested, fontSize: 10 } }, `${t('epic.docError')}: ${docState.error}`) : null,
            docState.stale ? h('div', { style: { color: TONE.awaiting_human, fontSize: 10, marginBottom: 4 } }, t('epic.stale')) : null,
            docState.content !== undefined
              ? h('pre', { style: { ...mono, margin: 0, whiteSpace: 'pre-wrap', fontSize: 10, maxHeight: 220, overflow: 'auto' } }, docState.content)
              : null),
          tasks.length === 0 ? null : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 3 } },
            h('div', { style: { ...muted, fontSize: 10 } }, `${t('epic.tasks')} (${tasks.length})`),
            ...tasks.map((task) => h('div', {
              key: task.id,
              'data-epic-task': task.id,
              style: { display: 'flex', flexDirection: 'column', gap: 1, fontSize: 10.5, paddingLeft: 4, borderLeft: `2px solid ${css.border}` },
            },
              h('div', { style: { display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' } },
                h('strong', { style: { ...mono, fontSize: 10.5 } }, task.id),
                h('span', { style: { ...muted, fontSize: 10 } }, task.ticketId),
                task.ticketPhase ? h('span', { style: badge(TONE[task.ticketPhase] ?? '#6b7280') }, t(`phase.${task.ticketPhase}`)) : null),
              h('div', { style: { overflowWrap: 'anywhere' } }, task.title),
              h('div', { style: { ...muted, fontSize: 9.5 } },
                `${t('epic.dependsOn')}: ${(task.dependsOn ?? []).join(', ') || t('epic.noDepends')}`
                + ((task.blockedBy ?? []).length > 0
                  ? ` · ${t('epic.blockedBy')}: ${task.blockedBy.map((b) => `${b.taskId}${b.phase ? ` (${b.phase})` : ''}`).join(', ')}`
                  : '')))),
          (epic.warnings ?? []).length === 0 ? null : h('div', { style: { ...muted, fontSize: 10 } },
            h('div', null, t('epic.warnings')),
            ...epic.warnings.map((warning, index) => h('div', { key: index }, `· ${warningText(warning)}`)))),
          h('div', { style: { ...muted, fontSize: 9.5 } }, formatTime(epic.updatedAt)))
      )
    }

    function Board({ t, sessionId, openAgent = () => {}, openTeam = () => {}, continueTicket = async () => {}, mergeTicket = async () => {}, openAuxiliary = async () => {}, openAuxiliaryRow = () => {} }) {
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
      const epics = state.epics ?? []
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
          display: 'flex', flexDirection: 'column',
          padding: '2px 0 6px', fontSize: 12, lineHeight: 1.45, color: css.text,
        },
      },
      h('section', { style: card, 'data-board-summary': '' },
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 7, padding: '9px 10px' } },
          h('div', {
            role: 'toolbar', 'aria-label': t('panel.title'),
            style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 10.5, color: css.subtle },
          },
            h('span', null, `${t('panel.mergedCount')} ${ready ? `${merged}/${total}` : '—'}`),
            canPrepareMr ? h('span', { style: badge(TONE.merged) }, t('panel.readyForMr')) : null,
            h('span', { style: { flex: 1 } }),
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
          state.team?.name ? h('button', {
            type: 'button', 'data-open-team': state.team.id,
            title: t('team.open', { name: state.team.name }),
            'aria-label': t('team.open', { name: state.team.name }),
            onClick: () => openTeam(state.sessionId ?? sessionId),
            style: {
              ...button, alignSelf: 'flex-start', maxWidth: '100%', display: 'inline-flex', alignItems: 'center', gap: 6,
              color: css.link, background: css.layer1, overflowWrap: 'anywhere', textAlign: 'left',
            },
          }, h('span', { style: { ...muted, fontSize: 10 } }, t('projects.heroLabel')),
          h('strong', { style: { minWidth: 0, overflowWrap: 'anywhere' } }, state.team.name),
          h('span', { 'aria-hidden': true }, '↗')) : null,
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
      epics.length === 0 ? null : h(Section, { title: t('epic.title'), count: epics.length, tone: '#7c3aed' },
        ...epics.map((epic) => h(EpicCard, { key: epic.id, epic, t }))),
      groups.length === 0 && epics.length === 0 && state.loading !== true && error === null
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

    // Keep the original panel id so existing sidebar pins remain valid.
    const PROJECT_PANEL_ID = '@omniagent/omni-agent/projects'
    const PROJECT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/i
    // A team template carries policy only. The repository and its worktree root
    // are derived from the Session that binds the team; the snapshot shows the
    // values that session actually received.
    const PROJECT_FIELDS = [
      ['name', 'project.name'],
      ['baseBranch', 'project.baseBranch'],
      ['integrationBranch', 'project.integrationBranch'],
    ]
    const SNAPSHOT_FIELDS = [
      ['id', 'project.id'],
      ['repo', 'project.repo'],
      ['baseBranch', 'project.baseBranch'],
      ['integrationBranch', 'project.integrationBranch'],
      ['worktreeRoot', 'project.worktreeRoot'],
    ]
    const TEAM_ROLES = ['developer', 'reviewer', 'general', 'search']
    const ROLE_FIELDS = [
      ['provider', 'project.provider'],
      ['model', 'project.model'],
      ['reasoningEffort', 'project.reasoningEffort'],
      ['prompt', 'project.prompt'],
    ]
    const fieldStyle = {
      boxSizing: 'border-box', width: '100%', minWidth: 0, padding: '6px 8px',
      border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.35))',
      borderRadius: 6, background: 'var(--dsw-alias-bg-base, transparent)', color: 'inherit',
      font: 'inherit', fontSize: 12,
    }
    const panelStyle = {
      display: 'flex', flexDirection: 'column', gap: 12, height: '100%', minHeight: 0,
      overflow: 'auto', padding: '0 24px 32px', fontSize: 13, color: 'inherit',
    }
    const cardStyle = {
      border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.25))',
      borderRadius: 10, padding: 12, background: 'var(--dsw-alias-bg-module-platform, transparent)',
    }
    const errorText = (problem, t, fallbackKey) => {
      const code = problem?.code
      if (code === 'project-version-conflict') return t('projects.versionConflict')
      if (code === 'session-config-locked') return t('projects.lockConflict')
      if (code === 'unknown-project') return t('projects.unknownProject')
      if (code === 'unknown-session') return t('projects.unknownSession')
      return problem?.message || t(fallbackKey)
    }
    async function projectRequest(path, options) {
      const response = await fetch(`${API}${path}`, options)
      const payload = await response.json()
      if (!response.ok) {
        const problem = new Error(payload.message ?? payload.error ?? `HTTP ${response.status}`)
        problem.code = payload.error
        problem.payload = payload
        problem.status = response.status
        throw problem
      }
      return payload
    }
    function projectsUrl(sessionId) {
      return `/projects${sessionId === undefined ? '' : `?session=${encodeURIComponent(sessionId)}`}`
    }
    function useProjectCatalog(sessionId, refreshKey) {
      const [catalog, setCatalog] = React.useState({ loading: true, projects: [], binding: null, error: null })
      const [reload, setReload] = React.useState(0)
      React.useEffect(() => {
        const controller = new AbortController()
        setCatalog((previous) => ({ ...previous, loading: true, error: null }))
        projectRequest(projectsUrl(sessionId), { signal: controller.signal })
          .then((value) => {
            if (!controller.signal.aborted) setCatalog({ ...value, loading: false, error: null })
          })
          .catch((problem) => {
            if (!controller.signal.aborted) setCatalog((previous) => ({ ...previous, loading: false, error: problem }))
          })
        return () => controller.abort()
      }, [sessionId, reload, refreshKey])
      return [catalog, () => setReload((value) => value + 1), setCatalog]
    }
    function emptyProjectDraft() {
      return {
        id: '', name: '', baseBranch: 'develop', integrationBranch: 'develop', version: 0,
        roles: {
          developer: { provider: '', model: '', reasoningEffort: '', prompt: 'You are the implementation agent for one ticket. Work only inside your assigned worktree. Implement exactly the acceptance criteria of the ticket, run the tests you can run, then call feature_submit with a short summary and the self-test you executed. Do not touch files outside the ticket scope.' },
          reviewer: { provider: '', model: '', reasoningEffort: '', prompt: 'You are the acceptance agent for one ticket. Read the ticket with feature_get, inspect the branch diff in the worktree, and judge every acceptance criterion. Pass only when all of them hold; otherwise call feature_reject with the failed criterion ids and concrete evidence. You never edit code and never accept your own work.' },
          general: { provider: '', model: '', reasoningEffort: '', prompt: 'You are a general-purpose helper for the lead agent. Take exactly the task you were given: read the code you need, make the change or answer the question, then reply with a short result — what you found or changed, the file paths and commands that prove it, and what the lead should do next. Do not open or move tickets unless the task says so.' },
          search: { provider: '', model: '', reasoningEffort: '', prompt: 'You are the research agent for the lead. Search the web and the repository, then reply with a compact report: the answer first, then the evidence (URLs, file paths, commands and the lines that matter). Quote only what is needed; never paste whole pages or files, because the lead pays for every token.' },
        },
      }
    }
    const copyProjectDraft = (project) => ({
      id: project.id,
      name: project.name ?? '',
      baseBranch: project.baseBranch ?? '',
      integrationBranch: project.integrationBranch ?? '',
      version: Number.isSafeInteger(project.version) ? project.version : 0,
      roles: Object.fromEntries(TEAM_ROLES.map((role) => [role, {
        provider: project.roles?.[role]?.provider ?? '',
        model: project.roles?.[role]?.model ?? '',
        reasoningEffort: project.roles?.[role]?.reasoningEffort ?? '',
        prompt: project.roles?.[role]?.prompt ?? '',
      }])),
    })

    function ProjectEditor({ project, t, onClose, onSaved, onConflict }) {
      const [draft, setDraft] = React.useState(() => project === null ? emptyProjectDraft() : copyProjectDraft(project))
      const [saving, setSaving] = React.useState(false)
      const [error, setError] = React.useState(null)
      const isNew = draft.version === 0
      const newerVersion = project !== null && project.version > draft.version
      const updateField = (key, value) => setDraft((current) => ({ ...current, [key]: value }))
      const updateRole = (role, key, value) => setDraft((current) => ({
        ...current, roles: { ...current.roles, [role]: { ...current.roles[role], [key]: value } },
      }))
      const save = async (event) => {
        event?.preventDefault?.()
        if (!PROJECT_ID_PATTERN.test(draft.id) || !draft.name.trim()) {
          setError(new Error(!PROJECT_ID_PATTERN.test(draft.id) ? t('projects.idHint') : t('project.name')))
          return
        }
        setSaving(true)
        setError(null)
        try {
          const { project: result } = await projectRequest('/projects', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...draft, id: draft.id.trim(), name: draft.name.trim(), version: isNew ? 0 : draft.version }),
          })
          setDraft(copyProjectDraft(result))
          onSaved(result)
        } catch (problem) {
          setError(problem)
          if (problem.code === 'project-version-conflict') onConflict()
        } finally {
          setSaving(false)
        }
      }
      const textControl = (key, label, multiline = false, disabled = false) => h('label', {
        key, style: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, flex: '1 1 220px' },
      },
      h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary, inherit)' } }, label),
      multiline
        ? h('textarea', {
          value: draft[key], rows: 4, disabled,
          onChange: (event) => updateField(key, event.target.value),
          style: { ...fieldStyle, resize: 'vertical', minHeight: 72 },
        })
        : h('input', {
          value: draft[key], disabled,
          onChange: (event) => updateField(key, event.target.value),
          style: { ...fieldStyle, opacity: disabled ? 0.7 : 1 },
        }))
      const roleControl = (role, key, label, multiline = false) => h('label', {
        key: `${role}-${key}`, style: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, flex: '1 1 220px' },
      },
      h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary, inherit)' } }, label),
      multiline
        ? h('textarea', {
          value: draft.roles[role][key], rows: 4,
          onChange: (event) => updateRole(role, key, event.target.value),
          style: { ...fieldStyle, resize: 'vertical', minHeight: 72 },
        })
        : h('input', {
          value: draft.roles[role][key],
          onChange: (event) => updateRole(role, key, event.target.value),
          style: fieldStyle,
        }))
      return h('form', {
        onSubmit: save,
        style: { ...cardStyle, display: 'flex', flexDirection: 'column', gap: 10 },
      },
      h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
        h('strong', { style: { flex: 1 } }, t(isNew ? 'projects.new' : 'projects.edit', { name: project?.name ?? '' })),
        !isNew && h('span', { style: badge('var(--dsw-alias-label-tertiary, #64748b)') }, `v${draft.version}`),
        newerVersion && h('button', {
          type: 'button', style: button, onClick: () => { setDraft(copyProjectDraft(project)); setError(null) },
        }, t('projects.reloadEditor')),
        h('button', { type: 'button', style: button, onClick: onClose, 'aria-label': t('projects.closeEditor') }, '×')),
      h('label', { style: { display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 440 } },
        h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary, inherit)' } }, t('project.id')),
        h('input', {
          value: draft.id, disabled: !isNew, autoComplete: 'off', spellCheck: false,
          onChange: (event) => updateField('id', event.target.value),
          'aria-describedby': `${PROJECT_PANEL_ID}-id-hint`, style: { ...fieldStyle, opacity: isNew ? 1 : 0.7 },
        })),
      h('div', { id: `${PROJECT_PANEL_ID}-id-hint`, style: { ...muted, fontSize: 11, marginTop: -6 } }, t('projects.idHint')),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
        ...PROJECT_FIELDS.map(([key, label]) => textControl(key, t(label)))),
      ...TEAM_ROLES.map((role) => h('fieldset', {
        key: role, style: { ...cardStyle, margin: 0, minWidth: 0 },
      },
      h('legend', { style: { padding: '0 4px', fontSize: 12, fontWeight: 600 } }, t(`project.${role}`)),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
        ...ROLE_FIELDS.map(([key, label]) => roleControl(role, key, t(label), key === 'prompt'))))),
      error === null ? null : h('div', { role: 'alert', style: { color: 'var(--dsw-alias-state-error-primary, #b91c1c)' } },
        error.code === 'project-version-conflict' ? t('projects.versionConflict') : error.message || t('projects.saveError')),
      h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
        h('button', { type: 'button', style: button, onClick: onClose }, t('projects.closeEditor')),
        h('button', {
          type: 'submit', disabled: saving,
          style: { ...primary, opacity: saving ? 0.65 : 1, cursor: saving ? 'wait' : 'pointer' },
        }, t(saving ? 'projects.saving' : 'projects.save'))))
    }

    function ProjectPanel({ t, useSessions, teamSelection, onBack, onRetrySessions }) {
      const selection = React.useSyncExternalStore(teamSelection.subscribe, teamSelection.getSnapshot, teamSelection.getSnapshot)
      const sessionState = useSessions((state) => state)
      const [sessionRetry, setSessionRetry] = React.useState('idle')
      const retrySessions = async () => {
        setSessionRetry('retrying')
        let ready = false
        try {
          ready = await onRetrySessions()
        } catch {
          // A failed refresh remains retryable.
        }
        setSessionRetry(ready ? 'idle' : 'failed')
      }
      const eligibleSessions = (sessionState.ids ?? []).map((id) => sessionState.byId[id]).filter((session) =>
        session?.projectionValues?.agentPreset === 'omniagent')
      // An explicit selection wins; otherwise inspect the conversation the user
      // last had open, then fall back to the first OmniAgent Session in the list.
      const activeSession = eligibleSessions.find((session) => session.id === selection?.activeSessionId)
      const selectedSessionId = selection?.explicit === true
        ? selection.sessionId
        : (activeSession?.id ?? eligibleSessions[0]?.id)
      const requestedSessionId = selection?.explicit === true ? selection.sessionId : undefined
      const selectedSession = eligibleSessions.find((session) => session.id === selectedSessionId)
      const [catalog, refresh, setCatalog] = useProjectCatalog()
      const [editorProject, setEditorProject] = React.useState(undefined)
      const [notice, setNotice] = React.useState(null)
      const projects = catalog.projects ?? []
      const selectedProject = projects.find((project) => project.id === editorProject)
      const onSaved = (project) => {
        setCatalog((previous) => ({
          ...previous,
          projects: previous.projects.some(({ id }) => id === project.id)
            ? previous.projects.map((entry) => entry.id === project.id ? project : entry)
            : [...previous.projects, project],
        }))
        setNotice(t('projects.saved', project))
        setEditorProject(project.id)
        refresh()
      }
      return h('div', { style: panelStyle, 'data-omniagent-team-panel': '' },
        h('header', { style: {
          position: 'sticky', top: 0, zIndex: 2, display: 'flex', flexDirection: 'column',
          alignItems: 'stretch', gap: 10, margin: '0 -24px', padding: '12px 24px',
          background: 'var(--dsw-alias-bg-base, #ffffff)',
          borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.25))',
        } },
          h('button', {
            type: 'button', 'data-return-conversation': '', style: { ...button, alignSelf: 'flex-start' },
            onClick: onBack,
          }, `← ${t('projects.backToConversation')}`),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 } },
            h('div', { style: { minWidth: 180, flex: 1 } },
              h('strong', { style: { display: 'block', fontSize: 17 } }, t('projects.title')),
              h('span', { style: { ...muted, display: 'block' } }, t('projects.templates')),
              h('span', { style: { ...muted, display: 'block', maxWidth: 560 } }, t('projects.templateImpact'))),
            sessionState.phase !== 'ready' && eligibleSessions.length === 0 &&
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                h('span', { role: sessionRetry === 'failed' ? 'alert' : 'status', style: muted },
                  t(sessionRetry === 'failed' ? 'projects.sessionsLoadError' : 'projects.loadingSessions')),
                h('button', { type: 'button', style: button, disabled: sessionRetry === 'retrying', onClick: retrySessions },
                  t(sessionRetry === 'retrying' ? 'projects.retryingSessions' : 'projects.retrySessions'))),
            eligibleSessions.length === 0 && requestedSessionId === undefined
              ? sessionState.phase === 'ready' && h('span', { style: muted }, t('projects.noSessions'))
              : h('label', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                h('span', { style: muted }, t('projects.teamPicker')),
                h('select', {
                  value: selectedSessionId ?? '', onChange: (event) => { teamSelection.select(event.target.value); setNotice(null) },
                  style: { ...fieldStyle, width: 'auto', minWidth: 'min(180px, 100%)', maxWidth: 'min(340px, 100%)' },
                  'aria-label': t('projects.pickSession'),
                },
                requestedSessionId !== undefined && selectedSession === undefined
                  ? h('option', { value: requestedSessionId }, t('projects.unavailableSession', { sessionId: requestedSessionId }))
                  : null,
                ...eligibleSessions.map((session) => h('option', { key: session.id, value: session.id }, session.displayTitle || session.title || session.id)))),
            h('button', {
              type: 'button', style: primary, onClick: () => { setEditorProject(null); setNotice(null) },
            }, t('projects.new'))),
        ),
        notice === null ? null : h('div', { role: 'status', style: { color: 'var(--dsw-alias-state-success-primary, #15803d)' } }, notice),
        catalog.loading ? h('div', { role: 'status', style: muted }, t('projects.loading')) : null,
        catalog.error === null ? null : h('div', { role: 'alert', style: { color: 'var(--dsw-alias-state-error-primary, #b91c1c)', display: 'flex', alignItems: 'center', gap: 8 } },
          errorText(catalog.error, t, 'projects.loadError'),
          h('button', { type: 'button', style: button, onClick: refresh }, t('projects.retry'))),
        projects.length === 0 && !catalog.loading && catalog.error === null
          ? h('div', { style: { ...muted, ...cardStyle } }, t('projects.empty'))
          : null,
        selectedSessionId === undefined ? null : h(ProjectSnapshot, {
          key: selectedSessionId, sessionId: selectedSessionId, blank: selectedSession?.blank, templates: projects, t,
        }),
        projects.length === 0 ? null : h('section', { 'aria-label': t('projects.templates'), style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 8 } },
          ...projects.map((project) => h('div', {
            key: project.id, style: { ...cardStyle, display: 'flex', flexDirection: 'column', gap: 5 },
          },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
            h('strong', { style: { flex: 1, overflowWrap: 'anywhere' } }, project.name),
            h('span', { style: badge('var(--dsw-alias-label-tertiary, #64748b)'), 'aria-label': `v${project.version}` }, `v${project.version}`),
            project.id === catalog.defaultProjectId ? h('span', { style: badge('var(--dsw-alias-state-business-primary, #2563eb)') }, t('projects.default')) : null),
          h('code', { style: { ...muted, fontSize: 11 } }, project.id),
          h('div', { style: { ...muted, overflowWrap: 'anywhere' } },
            `${project.baseBranch || t('projects.unset')} → ${project.integrationBranch || t('projects.unset')}`),
          h('button', {
            type: 'button', style: { ...button, alignSelf: 'flex-start' },
            onClick: () => { setEditorProject(project.id); setNotice(null) },
          }, t('projects.edit', { name: project.name }))))),
        editorProject === undefined ? null : h(ProjectEditor, {
          key: editorProject ?? 'new', project: selectedProject ?? null, t,
          onClose: () => setEditorProject(undefined), onSaved, onConflict: refresh,
        }),
      )
    }

    function ProjectSnapshot({ sessionId, blank, templates, t }) {
      const [catalog, refresh] = useProjectCatalog(sessionId, blank)
      const binding = catalog.binding
      const project = binding?.project
      const templateVersion = templates.find(({ id }) => id === binding?.projectId)?.version ?? binding?.templateVersion
      const rows = (fields, values) => h('dl', { style: { margin: 0, display: 'grid', gridTemplateColumns: 'minmax(90px, 1fr) 3fr', gap: '4px 12px' } },
        ...fields.map(([key, label]) => h(React.Fragment, { key },
          h('dt', { style: muted }, t(label)),
          h('dd', { style: { margin: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' } }, values?.[key] || t('projects.unset')))))
      return h('section', { style: { ...cardStyle, display: 'flex', flexDirection: 'column', gap: 8 }, 'aria-labelledby': `${PROJECT_PANEL_ID}-snapshot-title` },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h('strong', { id: `${PROJECT_PANEL_ID}-snapshot-title`, style: { flex: 1 } }, t('projects.snapshot')),
            h('span', { style: badge('var(--dsw-alias-label-tertiary, #64748b)') }, t('projects.readOnly')),
            catalog.binding?.locked ? h('span', { style: badge('var(--dsw-alias-state-business-primary, #2563eb)') }, t('projects.locked')) : null),
          sessionId === undefined && h('div', { style: muted }, t('projects.noBinding')),
          sessionId !== undefined && catalog.loading && !project && h('div', { role: 'status', style: muted }, t('projects.loading')),
          sessionId !== undefined && catalog.error && h('div', { role: 'alert' },
            errorText(catalog.error, t, 'projects.loadError'), ' ',
            h('button', { type: 'button', style: button, onClick: refresh }, t('panel.refresh'))),
          sessionId !== undefined && !catalog.loading && !catalog.error && !project && h('div', { style: muted }, t('projects.noBinding')),
          project && h(React.Fragment, null,
            h('strong', null, `${project.name} · v${project.version}`),
            templateVersion > project.version && h('div', { role: 'status', style: muted },
              t('projects.outdated', { version: templateVersion, current: project.version })),
            rows(SNAPSHOT_FIELDS, project),
            !project.repo && h('div', { role: 'note', style: { color: 'var(--dsw-alias-state-warning-primary, #b45309)' } }, t('projects.repoWarning')),
            ...TEAM_ROLES.map((role) => h('details', { key: role },
              h('summary', null, t(`project.${role}`)),
              rows(ROLE_FIELDS, project.roles?.[role])))),
      )
    }

    function ProjectIcon({ size = 18 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': true },
        h('rect', { x: 9, y: 3, width: 6, height: 5, rx: 1 }),
        h('path', { d: 'M12 8v4m-6 4v-4h12v4' }),
        h('rect', { x: 3, y: 16, width: 6, height: 5, rx: 1 }),
        h('rect', { x: 15, y: 16, width: 6, height: 5, rx: 1 }))
    }

    function OmniProjectSelector(props) {
      const { sessionId, useSessions } = props
      const preset = useSessions((state) => state.byId[sessionId]?.projectionValues?.agentPreset)
      return preset === 'omniagent' && sessionId !== undefined ? h(HeroProjectSelector, { ...props, key: sessionId }) : null
    }

    function OmniProjectBadge(props) {
      const { sessionId, useSessions } = props
      const preset = useSessions((state) => state.byId[sessionId]?.projectionValues?.agentPreset)
      return preset === 'omniagent' && sessionId !== undefined ? h(SessionProjectBadge, { ...props, key: sessionId }) : null
    }

    function HeroProjectSelector({ t, sessionId, useSessions }) {
      const blank = useSessions((state) => state.byId[sessionId]?.blank)
      const [catalog, refresh, setCatalog] = useProjectCatalog(sessionId, blank)
      const [selectedProjectId, setSelectedProjectId] = React.useState('')
      const [saving, setSaving] = React.useState(false)
      const [error, setError] = React.useState(null)
      React.useEffect(() => {
        const next = catalog.binding?.projectId ?? catalog.defaultProjectId ?? catalog.projects?.[0]?.id ?? ''
        setSelectedProjectId(next)
      }, [sessionId, catalog.binding?.projectId, catalog.defaultProjectId])
      const binding = catalog.binding
      const locked = binding?.locked === true || error?.code === 'session-config-locked'
      const selected = (catalog.projects ?? []).find((project) => project.id === selectedProjectId)
      const canApply = Boolean(selected && selected.id !== binding?.projectId && !locked && !saving && !catalog.loading)
      const apply = async () => {
        if (!canApply) return
        setSaving(true)
        setError(null)
        try {
          const result = await projectRequest('/session-project', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, projectId: selectedProjectId }),
          })
          setCatalog((previous) => ({ ...previous, binding: result.binding }))
          refresh()
        } catch (problem) {
          setError(problem)
          if (problem.code === 'session-config-locked') refresh()
        } finally {
          setSaving(false)
        }
      }
      const currentProject = binding?.project
      const pendingChange = selected && selected.id !== binding?.projectId
      return h('div', {
        'data-omniagent-project-selector': '',
        style: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 170, maxWidth: 300, fontSize: 11 },
      },
      h('label', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
        h('span', { style: muted }, t('projects.heroLabel')),
        h('select', {
          value: selectedProjectId,
          disabled: locked || catalog.loading || (catalog.projects ?? []).length === 0,
          'aria-label': t('projects.heroLabel'),
          onChange: (event) => { setSelectedProjectId(event.target.value); setError(null) },
          style: { ...fieldStyle, flex: 1, padding: '4px 6px', fontSize: 11, opacity: locked ? 0.7 : 1 },
        }, ...(catalog.projects ?? []).map((project) => {
          const displayed = binding?.projectId === project.id ? currentProject ?? project : project
          return h('option', { key: project.id, value: project.id }, `${displayed.name} · v${displayed.version}`)
        }), (catalog.projects ?? []).length === 0 ? h('option', { value: '' }, t('projects.unset')) : null),
        !locked && h('button', {
          type: 'button', style: { ...primary, padding: '3px 6px', opacity: canApply ? 1 : 0.55 }, onClick: apply, disabled: !canApply,
        }, t(saving ? 'projects.applying' : 'projects.apply'))),
      currentProject && h('span', { style: muted, role: 'status' }, t('projects.applied', currentProject)),
      locked && currentProject && h('span', { style: muted, role: 'status' }, t('projects.lockedStatus', currentProject)),
      pendingChange && h('span', { style: muted, role: 'status' }, t('projects.pendingProject', selected)),
      !locked && h('span', { style: muted }, t('projects.applyHint')),
      binding?.templateUpdated && currentProject && h('span', { style: muted },
        t('projects.outdated', { version: binding.templateVersion, current: currentProject.version })),
      catalog.error === null ? null : h('span', { role: 'alert', style: { color: 'var(--dsw-alias-state-error-primary, #b91c1c)', display: 'inline-flex', alignItems: 'center', gap: 5 } },
        errorText(catalog.error, t, 'projects.loadError'),
        h('button', { type: 'button', style: button, onClick: refresh }, t('projects.retry'))),
      error === null ? null : h('span', { role: 'alert', style: { color: 'var(--dsw-alias-state-error-primary, #b91c1c)' } }, errorText(error, t, 'projects.applyError')),
      )
    }

    function SessionProjectBadge({ t, sessionId, useSessions }) {
      const blank = useSessions((state) => state.byId[sessionId]?.blank)
      const [catalog] = useProjectCatalog(sessionId, blank)
      const binding = catalog.binding
      if (!binding?.project) return null
      const locked = binding.locked === true
      const title = binding.project.name ?? t('projects.unset')
      return h('span', {
        'data-omniagent-project-snapshot': '',
        role: 'status',
        'aria-label': locked
          ? t('projects.lockedStatus', binding.project)
          : `${t('projects.applied', binding.project)}${binding.templateUpdated ? ` ${t('projects.latestVersion', { version: binding.templateVersion })}` : ''}`,
        title: `${title}${binding?.project?.version ? ` · v${binding.project.version}` : ''}`,
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 5, maxWidth: 190, minHeight: 22,
          padding: '2px 7px', border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.3))',
          borderRadius: 999, color: 'var(--dsw-alias-label-secondary, inherit)', fontSize: 10,
        },
      },
      h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, title),
      binding?.project?.version ? h('span', null, `v${binding.project.version}`) : null,
      locked ? h('span', { 'aria-label': t('projects.locked') }, '🔒') : null,
      binding?.templateUpdated === true ? h('span', { title: t('projects.latestVersion', { version: binding.templateVersion }) }, '↑') : null)
    }


    /**
     * Open an auxiliary conversation: a fork child of the live conversation, so
     * it is addressed as a subagent chat and opens beside the chat in a pane.
     */
    const openAuxiliaryChat = async (client, childId) => {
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

    /**
     * Sessions that own a board get a small board glyph after the row's time
     * label, the same seat the change-request badge uses: non-interactive, so
     * the row keeps its own click target.
     */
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
        'aria-label': 'OmniAgent',
        style: {
          display: 'inline-flex', alignItems: 'center', flex: 'none',
          color: 'inherit', opacity: 0.55,
        },
      }, h('svg', {
        width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true,
      },
      h('rect', { x: 1.5, y: 3, width: 3.4, height: 10, rx: 1, stroke: 'currentColor', strokeWidth: 1.3 }),
      h('rect', { x: 6.3, y: 3, width: 3.4, height: 6.4, rx: 1, stroke: 'currentColor', strokeWidth: 1.3 }),
      h('rect', { x: 11.1, y: 3, width: 3.4, height: 8.2, rx: 1, stroke: 'currentColor', strokeWidth: 1.3 })))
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
      inject: ['locale', 'remote', 'sessions', 'uiWorkspace', 'slots', 'sidebarRight', 'layout'],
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
        let selection = { explicit: false, sessionId: undefined, activeSessionId: undefined }
        const teamListeners = new Set()
        const teamSelection = {
          getSnapshot: () => selection,
          subscribe: (listener) => {
            teamListeners.add(listener)
            return () => teamListeners.delete(listener)
          },
          select: (sessionId) => {
            if (selection.explicit === true && selection.sessionId === sessionId) return
            selection = { ...selection, explicit: true, sessionId }
            for (const listener of teamListeners) listener()
          },
          clear: () => {
            if (selection.explicit !== true && selection.sessionId === undefined) return
            selection = { ...selection, explicit: false, sessionId: undefined }
            for (const listener of teamListeners) listener()
          },
          setActive: (sessionId) => {
            // The main-panel slot clears sidebarRight.mounted while a panel is
            // open. Keep the last conversation instead of losing the default.
            if (sessionId === undefined) return
            const session = ctx.sessions.list.getSnapshot().byId[sessionId]
            const nextSessionId = session?.projectionValues?.agentPreset === 'omniagent' ? sessionId : undefined
            if (selection.activeSessionId === nextSessionId) return
            selection = { ...selection, activeSessionId: nextSessionId }
            for (const listener of teamListeners) listener()
          },
        }
        ctx.effect(() => {
          const sync = () => teamSelection.setActive(ctx.sidebarRight.mounted.getSnapshot())
          sync()
          const unsubscribeMount = ctx.sidebarRight.mounted.subscribe(sync)
          const unsubscribeSessions = ctx.sessions.list.subscribe(sync)
          return () => { unsubscribeMount(); unsubscribeSessions() }
        }, 'omniagent: selected team session')
        const panelInfo = ctx.layout?.panelInfo
        if (panelInfo !== undefined) {
          ctx.effect(() => {
            let inTeamPanel = panelInfo.getSnapshot().activePanelId === PROJECT_PANEL_ID
            return panelInfo.subscribe(() => {
              const next = panelInfo.getSnapshot().activePanelId === PROJECT_PANEL_ID
              if (inTeamPanel && !next) teamSelection.clear()
              inTeamPanel = next
            })
          }, 'omniagent: team selection follows panel navigation')
        }
        const openTeam = (sessionId) => {
          teamSelection.select(sessionId)
          ctx.layout.selectPanel(PROJECT_PANEL_ID)
        }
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
        const overviewInjected = () => ({
          openSession: (sessionId) => ctx.uiWorkspace.openSession(sessionId),
          sessionTitle: (sessionId) => ctx.sessions.list.getSnapshot().byId[sessionId]?.title ?? sessionId,
        })
        ctx.slots.inject('sidebar.session.row.trailing', () => ctx.slots.register({
          name: 'sidebar.session.row.trailing',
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
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PROJECT_PANEL_ID,
          locale: NS,
          inject: () => ({
            teamSelection,
            onBack: () => { teamSelection.clear(); ctx.layout.selectPanel(null) },
            onRetrySessions: async () => {
              await ctx.sessions.refresh()
              // A best-effort refresh can resolve while the list is still pending.
              return ctx.sessions.list.getSnapshot().phase === 'ready'
            },
          }),
        }, ProjectPanel))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PROJECT_PANEL_ID,
          order: 41,
          label: () => t('projects.title'),
          locale: NS,
        }, ProjectIcon))
        ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
          name: 'conversation.hero.options', id: PROJECT_PANEL_ID, order: 40, locale: NS,
        }, OmniProjectSelector))
        ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions', id: PROJECT_PANEL_ID, order: 40, locale: NS,
        }, OmniProjectBadge))
        // Official Session panel section: the panel owns the docked/overlay seat,
        // the section title, the collapse control and section ordering. Only
        // OmniAgent sessions get content; other presets return null so the panel
        // hides the section without mounting the polling board.
        const BoardSection = ({ sessionId, useSessions }) => {
          const preset = useSessions((state) => state.byId[sessionId]?.projectionValues?.agentPreset)
          if (sessionId === undefined || preset !== 'omniagent') return null
          return h(Board, {
            key: sessionId,
            t,
            sessionId,
            openAgent,
            openTeam,
            continueTicket: (ticketId) => continueTicket(ticketId, sessionId),
            mergeTicket: (ticketId) => mergeTicket(ticketId, sessionId),
            openAuxiliary: () => copyAuxiliary(sessionId),
            openAuxiliaryRow: (childId) => openAuxiliaryChat(ctx, childId),
          })
        }
        ctx.slots.inject('conversation.session.panel.section', () => ctx.slots.register({
          name: 'conversation.session.panel.section',
          id: TAB_ID,
          order: 50,
          label: () => t('panel.title'),
          locale: NS,
        }, BoardSection))
      },
    }
  },
})
