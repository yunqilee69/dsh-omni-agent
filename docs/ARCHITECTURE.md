# OmniAgent 架构与实现说明

本文说明 OmniAgent 插件**要解决什么问题、用了 DSH 的哪些原生能力、哪些没有用、以及代码是怎么组织的**。面向想改它、审它、或者判断该不该用它的人。

- 安装位置：`~/project/cloudomni/dsh-omni-agent`
- 包名：`@omniagent/omni-agent`
- 形态：一个 bundle，含 **1 条 Host 行** + **1 个智能体模式（agent preset）**

---

## 1. 它是什么，不是什么

**是**：一个把"多代理协作开发"固化成状态机的模式。主代理拆工单、派开发/验收子代理、合并、交 MR；插件负责记住谁负责哪张单、在哪个 worktree、哪一步该通知谁、失败怎么退回。

**不是**：

- 不是无人值守流水线（提交后的验收触发、MR 创建、外部测试仍需主代理或人推动）；
- 不是沙箱（worktree 只是建议写域）；
- 不是官方 Team 模式的包装（见第 3 节，两者是不同层次的东西）。

---

## 2. 为什么需要它：可靠性缺口

如果只给主代理一堆普通 `subagent` 工具，让它"自己记得"派单和验收，会稳定地出现四类失败：

| 失败 | 后果 |
|---|---|
| 开发完成了但没人通知验收方 | 工单静默停住 |
| 验收打回后没人通知原开发者 | 返工丢失，或换人重做 |
| 两个人同时改同一张单 | 互相覆盖，且无冲突检测 |
| 一张单卡住等人 | 整个队列停摆 |

这四件事都有一个共同点：**它们的正确性不能在模型脑子里，必须落在数据结构和副作用里**。OmniAgent 的做法是把它们变成：状态机 + 版本号 + 由插件发起的消息投递 + 工单级的人工队列。

---

## 3. 与官方能力的关系（重点）

DSH 里有两个容易和它混淆的现成能力，这里说清楚边界。

### 3.1 用了哪些官方能力

| 官方能力 | 在 OmniAgent 里的用途 | 代码位置 |
|---|---|---|
| `ctx.subagents.startActivation()` | 插件自己派开发/验收子代理（`provider: 'spawn'`），带角色模型和提示词 | `service.js` `spawn()` |
| `ctx.subagents.sendMessage()` | 状态迁移后主动通知下一步该动的代理；`running` 下一步收到、`idle` 起新 turn、已销毁的**冷恢复** | `service.js` `flush()` / `wake()` |
| `ctx.agents.get()` | 判断绑定代理是否还活着 | `service.js` |
| `ctx.sessions.subagentAddress()` | 把工单里的 `ownerSessionId` / `reviewerSessionId` 解析成可直接打开的子会话地址 | `client.js` `openAgent()` |
| `ctx.sessions.refresh()` | 列表里还没有该子会话时刷新一次再解析 | `client.js` `openAgent()` |
| `ctx.uiWorkspace.openSession(address)` | **点击开发者/验收者名字，跳到对应子智能体对话** | `client.js` `openAgent()` |
| 客户端 locale 服务 | 面板与入口文案跟随界面语言（中/英） | `client.js` `ctx.locale.register()` |
| 会话面板分区 | 看板是官方 Session 面板的 section（`conversation.session.panel.section`），面板负责停靠、折叠和排序 | `client.js` |
| bundle / agent preset 机制 | 安装、模式选择、只在该模式下暴露工具 | `cordis.patch.yml` |
| Web 路由 | 面板数据接口 `/omniagent/api/*` | `service.js` `ctx.inject(['webServer'], …)` |

一句话：**派代理、发消息、跳转、本地化都是官方原语，OmniAgent 没有重造这些**。

### 3.2 没有用哪些，为什么

**没有用 `dsh-agent-team` 的共享任务板（`team_task_*`，也就是界面上那个"启用智能体团队协作"开关）。**

官方 Team 提供的是：共享任务板、四态任务（pending / in_progress / completed / deleted）、CAS 归属、依赖、写域提示。它的定位是"让一组代理分工并跟踪共享工作"。

OmniAgent 需要的东西它不提供，而且是官方文档明确写出来的边界：

> Team does not create isolated working directories, coordinate across processes, or automatically release task owners.

具体差在这几项：

| OmniAgent 需要 | Team 任务板 | 结论 |
|---|---|---|
| 每张单独立 worktree / 分支 | 成员共享一个 checkout | 必须自己建 |
| 验收门禁（只有验收方能 accept/reject，owner 不能自审） | 无验收角色概念 | 必须自己写 |
| 打回后唤醒**原开发者、同一 worktree** | 任务是通用状态，没有"打回"语义 | 必须自己做 |
| 合并队列、冲突回滚、合并提交 | 不碰 git | 必须自己做 |
| 人工队列只冻结一张单 | 任务卡住就是卡住，没有"待人工"状态与恢复路径 | 必须自己做 |
| 跨会话的持久看板 | 任务板是会话级日志派生 | 必须自己存 |

所以 OmniAgent 自己定义了一套**工单模型**，但复用了 Team 相同的两个思想：**CAS 版本号**（`expected_revision`）和**显式状态迁移表**。

### 3.3 那官方 Team 什么时候该用

- 只是想让几个代理分工、互相看得见进度、互相发消息 → 直接开 Team 模式，不要装这个插件。
- 需要"隔离目录 + 验收门禁 + 打回返工 + 合并出 MR" → 用 OmniAgent。
- 两者可以同时装：Team 管会话内协作，OmniAgent 管跨会话的交付流。OmniAgent 不依赖 Team 开关，Team 关闭时它照常工作。

---

## 4. 两行架构（最容易困惑的地方）

```
@omniagent/omni-agent
├── omniagent-board      ← Host 行（包根）：工单存储、通知、worktree、合并、面板 API
└── preset-omniagent     ← 智能体模式：只挂 ./tools 的工具 + 系统提示
        └── @omniagent/omni-agent/tools
```

为什么必须拆成两行：

1. **工具必须在模式里**。否则 standard 会话也会看到 25 个 `feature_*` 工具，等于把流程泄漏到所有对话。
2. **面板必须在 Host 里**。看板要跨会话常驻；而且 DSH 的客户端模块扫描**只认包根行**，子路径行（如 `…/service`）不会被当作 client row。所以包根必须是 Host，工具只能放 `./tools` 子路径。

两半在同一进程内用 `lib/runtime.js` 交接（Node 按真实路径缓存 ESM，两行拿到同一个对象）：

```
Host 行 apply()  →  runtime.board = api
preset 行 apply() →  const api = runtime.board
```

---

## 5. 数据模型与状态机

工单存在一个 JSON 文件里（默认 `$DSH_HOME/omniagent/board.json`，通常是 `~/.dsh/omniagent/board.json`；可用 `boardFile` 覆盖），写入是 **写临时文件 + rename** 的原子替换。

```ts
Ticket {
  id, title, acceptance: [{ id, text }], files: []
  phase, revision
  owner:  { sessionId, name } | null      // 开发者
  reviewer: { sessionId, name } | null    // 验收者
  branch, worktree, baseCommit
  submissions: [{ revision, summary, selfTest, commit }]
  rejections:  [{ revision, failed: [criterionId], evidence }]
  human: { kind, question, options, answer, resumeTo } | null
  outbox: [{ id, role, targetSessionId, text, attempts }]
  mergeCommit
  history: [{ from, to, actor, action }]
}
```

九个阶段：

```
specified → developing → review_pending → accepted → merging → merged
                 ↑              ↓
                 └── changes_requested
awaiting_human（旁路，只冻结自己）   aborted（终态）
```

迁移表写死在 `lib/board.js` 的 `ALLOWED_FROM` / `NEXT_PHASE`，非法跳转直接抛错。三条硬约束：

- **CAS**：每次修改必须带 `expected_revision`，过期拒绝；
- **归属**：只有 owner 能 submit / escalate；owner 不能验收自己的单；
- **证据**：打回只能引用工单里已有的验收标准 id。

两个阶段的额外规则，都是踩过坑补的：

- **`merging` 只允许活在一次 `feature_merge` 调用里。** `service.js` 的 `merge()` 把 `merge_start` 之后的一切包在 try/catch 中，任何异常（尤其是建不出 `_integration` worktree）先 `merge_fail` 退回 `accepted` 再把错误抛给主代理。否则工单会停在一个没有任何工具能动的阶段。
- **`aborted` 从任何未完成阶段都可达，包括 `merging`。** 唯一入口是 `feature_abort`（主代理，必须写理由，理由进 history 的 `note`）或面板的 abort 按钮。终止时清空该单 outbox，只保留给开发者的"停手"通知；已被取代、不该再返工的工单必须有出口。

---

## 6. 通知系统（这是核心，也是最容易被误解的部分）

通知**不是**模型自己 `send_message`，而是状态迁移的副作用：

```
transition() 成功
  → 按迁移表生成 notice（收件人 = 下一步该动的角色）
  → 写进 ticket.outbox
  → flush() 立即投递：ctx.subagents.sendMessage(lead, target, [text])
  → 投递成功才从 outbox 删除
```

投递语义（官方 `sendMessage` 行为）：

- `running` 的目标：下一步收到；
- `idle` 的目标：起一个新 turn；
- 已经销毁但可恢复的目标：**冷恢复**后收到。

失败处理：

- 可判定的永久失败（`subagent/not-resumable`、`subagent/delivery-unavailable`、`UNAUTHORIZED`、`NOT_RESUMABLE`）：**丢弃这条 notice**，并把工单转入 `awaiting_human(kind: incident)`，附原因。丢弃是关键——保留它会让人工答复后再次触发同一条失败，形成死循环。
- 其它失败：保留在 outbox，最多重试 3 次，之后同样转人工。
- 后台每 20 秒扫一次未投递的 notice（可配置）。

`raiseDeliveryIncident()` 会把工单置为 `awaiting_human`，`resumeTo` 记住原阶段，人工答复后回到原阶段，并**不再往开发者发"人工答复"**（那是给验收环节的）。

---

## 7. worktree、提交与合并

| 动作 | 实现 | 保证 |
|---|---|---|
| 建分支和目录 | `git worktree add -b feat-<id> <dir> develop` | 每单独立 |
| 提交 | `feature_submit` 先 `git add -A && commit`（工作区脏时），记录 commit | 不会出现"通过了但分支是空的" |
| 合并 | 在专用 `_integration` worktree 上对 `integrationBranch` `merge --no-ff` | 保留合并点；只更新集成分支，不碰 `baseBranch`/main |
| 冲突 | `merge --abort`，返回原因，工单转人工 | develop 和工作区原样不动 |
| 集成分支被占用 | `worktree add` 失败时先 `worktree prune` 重试，仍不行就报出占用者路径与两种解法 | 错误可操作，工单退回 `accepted` 可重试 |
| 并发 | 进程内 promise 链，一次只合一张单 | 不会交错写 git |

工单的仓库与 worktree 根目录**不来自配置**：`repo` 取会话工作区所在仓库的 toplevel，`worktreeRoot` 为 `<repo>/.omniagent/worktrees`。第一次建 worktree 前，插件把 `.omniagent/` 写进 `.git/info/exclude`（linked worktree 通过 `--git-common-dir` 找到公共 git 目录），所以主 checkout 的 `git status` 不会多出这个目录，也不改用户仓库的 `.gitignore`。旧 board 里显式写下的 `repo` / `worktreeRoot` 仍然优先，便于兼容。

`feature_merge` 还会检查分支相对 `baseCommit` 有没有新提交，没有就拒绝——这是对"空合并"的二次防护。

`merging` 中途被打断（进程崩溃、DSH 重启）时，用 `feature_merge_complete` 收尾：`outcome=merged` 并给出落地 commit，或 `outcome=accepted` 退回重试。

### 7.1 交付：只开 PR，不快进主分支

`feature_merge` 的写入目标是 `integrationBranch`（如 develop）；`baseBranch`（如 main）只作为发布 PR 的目标，不参与任何一次工单合并。

全部工单合并进 `integrationBranch` 后，由主代理调用 `feature_release_status`：它在看板 `ready` 时返回集成分支 HEAD、PR/MR 标题、正文和提交列表，交给用户去发起 `integrationBranch → baseBranch`（如 develop → main）的 PR。若配置了 `mrCommand`，主代理必须调用 `feature_release_status(create_mr=true)`，由插件在仓库目录执行该命令来创建或获取 PR，并把命令输出一并交回。

主分支只通过这个 PR 合并：主代理禁止把 `integrationBranch` 直接合并或快进到 `baseBranch`/main，也不默认替用户合并主分支。`cordis.patch.yml` 的 OmniAgent lead persona 写明了同样的交付要求。

---

## 7.5 文件是唯一真相：内存副本会自己重读

看板状态**不以进程内存为准**。`service.js` 在启动时读一次 `boardFile`，但每个入口（工具调用、面板 GET/POST、通知重试定时器、辅助对话）都会先做一次廉价指纹比对（`mtime:size:ino`，`lib/board.js` 的 `fileStamp`）：

- 文件变了 → 重新 `loadBoard` 并用 `adopt()` 原地替换内存内容（保持闭包持有的对象身份），所以工具和面板立刻看到外部改动；
- 没变 → 不付出解析成本；
- 写之前再比一次指纹，如果这中间有人写过文件，就**拒绝写入**并报错，而不是用内存里的旧状态覆盖别人的修改。

这条是"手工/脚本改 board.json 会被覆盖"的直接修复：现在改文件立刻生效，且下一次写入不会把它抹掉。

---

## 7.6 三文档任务包（Epic）

在单工单流程之上，OmniAgent 还有可选的「任务包」层（设计见 [THREE-DOC-WORKFLOW.md](THREE-DOC-WORKFLOW.md)）：

- **三份持久文档**：`<repo>/.omniagent/specs/<epicId>/{requirement,design,test}.md`，由 `lib/docs.js` 原子写并记录 `version` / `sha256`；工单建单时冻结快照，任何入口读取时校验哈希（`doc-modified`）。
- **两道人工门禁**：需求先 `feature_requirement_confirm`；设计/测试文档和任务拆分先进入 `design_draft`，必须 `feature_design_confirm { verdict: 'confirm' }` 才创建任务工单并进入 `design_ready`。`design_draft` 期间可反复 `feature_epic_design` 修订（不建工单）；`design_ready` 后文档冻结（`epic-locked`）。
- **任务 = 工单**：每个 task 生成一张工单，id 为 `${epic.id}-${task.id}`，带 `epicId/taskId/dependsOn/docs/taskRefs/docIds`；依赖未 `merged` 时 dispatch/claim 报 `dependencies-open`。
- **三文档验收**：任务工单提交必带 `test_report`（覆盖 `testRefs`）；验收必带 `evidence` 且最新报告全 `pass`；打回可带 `doc_failures`。
- **任务包状态机**：`requirement_draft → requirement_confirmed → design_draft → design_ready → done`，另有 `aborted`；最后一张任务工单 `merged` 后自动 `done` 并通知 lead。

`lib/epic.js` 是任务包纯逻辑，`service.js` 在确认设计时才调用 `board.specify` 建单；面板对任务包与文档只读，确认在对话里通过 `ask_user` + 工具完成。

---

## 8. 面板：一个对话一个看板 + 一个总览

看板数据按**创建工单的会话**归属：

- `feature_specify` 记录 `sessionId = 调用它的会话（root）`；
- 面板只请求自己会话的工单：`/omniagent/api/board?session=<id>`（请求来自子智能体时，Host 会反查到它所属的看板）；
- 左侧栏多一个「看板总览」入口（`main` 页 + `sidebar.panellist` 图标），列出**所有有工单的会话**及数量，点一行跳到该对话。

看板相关槽位与官方 `dsh-context` 的用法一致：

```js
ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: TAB_ID, locale: NS, inject }, Overview))
ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: TAB_ID, order: 40, label, locale: NS }, Icon))
ctx.slots.inject('conversation.session.panel.section', () => ctx.slots.register({
  name: 'conversation.session.panel.section', id: TAB_ID, order: 50,
  label: () => t('panel.title'), locale: NS,
}, BoardSection))
```

`BoardSection` 从 section 的标准 props 取 `sessionId` 与 `useSessions`，用 selector 读取会话的 `projectionValues.agentPreset`；只有 `omniagent` 会话才渲染 `Board`，其他预设返回 `null`，面板会自动隐藏空 section，也不会挂载轮询。`order: 50` 落在 Environment（0）和官方 Change requests（100）之间。

总览数据来自 `/omniagent/api/boards`，会话标题从 `ctx.sessions.list` 快照解析。

工单行显示**创建时间**和**最后更新时间**，并提供一个**继续**按钮：进程被终止、模型报错、通知没送到时，点一下就让该动的那个角色接着做（见第 9 节），不需要主代理再判断一次。

## 9. 辅助对话与「继续」

**辅助对话**（面板右上角）把当前会话**完整复制成一份普通会话**：拿到全量上下文，**不发任何消息**，用户主动发言之前不动；复制完成后在**右侧边栏**以会话聊天标签打开（根会话地址，无子代理查询串）。

```
POST /omniagent/api/aux { sessionId }
  → Host 取该会话的 live agent（ctx.agents.get）
  → sessions.flush()                                  // 先把未落盘的追加写进持久层
  → 取 snapshotEvents()，截到最后一个 turn/end         // 只复制已完成的回合
  → ctx.agents.create({ sessionId, seed, inheritedEventCount, meta.agentPreset })
        setup = 挂回源会话的预设与模型选择
  → workspace.attachSession(childId)                   // 与源会话同工作区，可重新打开
  → 记录 childId，返回
客户端（面板按钮与「辅助对话（副本）」列表的「打开」走同一个 openAuxiliaryChat）：
  → await ctx.sessions.refresh()                        // 新副本先进入会话列表
  → ctx.sidebarRight.openResource(
      `dsh-resource://subagentchat/session/${encodeURIComponent(childId)}`,
      { kind: 'subagentchat', preferNewPane: true })    // 右侧边栏的会话聊天标签（根会话地址，无查询串）
```

**为什么不用 `ctx.subagents.startActivation`**：DSH 的子代理 API 的 `prompt` 是必填的初始消息，`manager.startLocal` 会把它投进子会话收件箱并 `wake()`，所以每开一次辅助对话都会**自动触发一轮模型调用**。本插件只想复制上下文，故直接建会话（`seed` + `inheritedEventCount` 就是 fork 的语义：`session/end-seed` 标记继承边界，开放的尾部补 `forked` 结束事件）。

**为什么没有 `/compact`**：复制出来的就是完整上下文，压缩会把它削掉，与"辅助对话要有完整上下文"冲突；也因此不再需要客户端在子会话上执行命令。

**为什么在右侧边栏、又为什么用根会话地址**：DSH 的 `subagentchat` 资源就是「会话聊天」标签。带 `?parent=…&mode=…` 查询串的是子代理地址（`subagentChatAddress`）；不带查询串的 `dsh-resource://subagentchat/session/<id>` 是根会话地址（`sessionChatAddress`），DSH 的 `parseSubagentChatAddress` 遇到空查询串直接返回会话 id，客户端据此按普通会话保留引用。副本本身就是普通会话（`meta.parentSession` 只记来源，没有 `origin: 'subagent'`，`sessions.subagentAddress` 不会把它当子代理），所以用根会话地址打开后 prompt 走常规通道，只有用户真正发消息时才产生模型调用；客户端也不会把它挂上 `SubagentAddress` 改走 `remote.subagents.prompt`。关闭这个右侧栏标签只释放会话引用，不影响主会话。打开只调 `ctx.sidebarRight.openResource`，不调用 `ctx.uiWorkspace.openSession`，不会替换主会话区。

面板里的「辅助对话（副本）」区列出开过的副本，点「打开」走同一条右侧栏打开路径（同样先 `sessions.refresh()` 再 `openResource`，不会再次复制）。

**继续**（工单行）：当 DSH 因为报错/中断停下、但任务没完成时，点它等于「给该动的角色发一条消息让它接着做」：



状态机知道每张单下一步该谁动，所以「继续」不需要主代理推理：

```
POST /omniagent/api/continue { ticketId, sessionId }
  → 如果工单因投递失败停在 awaiting_human(incident)：恢复原阶段，清掉 outbox
  → 判断当前阶段该谁：review_pending→验收者，developing/changes_requested/specified→开发者
  → 走和 dispatch 相同的路径：活着的发消息唤醒，没了的重新启动
```

已经合并或已终止的工单不显示「继续」。它的语义不是"重试一个失败操作"，而是"任务还没完成，让该动的角色接着做"。

## 10. 面板细节

「待你处理」卡片现在会写清楚三件事，避免只剩按钮：

1. **为什么需要你**——`decision`（代理要你拍板）、`review`（验收权交给你）、`incident`（通知没送达），直接跟在问题下面；
2. **点完之后发生什么**——「你的答复会回传给 <负责人>，工单回到「<阶段>」；只影响这一张单」，和
3. **选项从哪来**——「以下选项由代理提出，点选即作为你的答复」，一起收进折叠的「详情」，把决策按钮顶到最上面；不可逆的「终止工单」单独一行，用错误色下划线，不挨着「答复」。

`feature_escalate` 的工具描述要求代理用**用户当前使用的语言**写 `question` 和 `options`（中文用户写中文），由测试锁定这条契约。

- 看板是**DSH 官方 Session 面板**里的一个 section（`conversation.session.panel.section`，id `@omniagent/omni-agent/board`，order 50），不再自绘对话内的并排窄栏；官方面板负责停靠/浮层、宽度（300–360px）、标题、折叠和分区拖拽排序。右栏不再提供看板 tab；跨对话看整页用左侧面板列表的「看板总览」。
- section 从标准 props 拿 `sessionId` 和 `useSessions`，用 selector 读取会话的 `projectionValues.agentPreset`；只有 `omniagent` 才渲染看板，其他预设返回 `null`（面板自动隐藏空 section），不挂载轮询。不再注册 `conversation.hero.frame`，也不再使用 `localStorage` 的 `omniagent.rail.collapsed`。
- 看板不再自绘标题和折叠按钮；顶部概要卡内的工具栏保留合并计数、辅助对话和刷新。滚动容器是官方 Session 面板，`Board` 根节点不设 `height: 100%` 或内层 `overflow: auto`。
- 3 秒轮询 `/omniagent/api/board`；决策 `POST /omniagent/api/decide`。
- 只接受 loopback 来源（`127.0.0.1` / `::1`），但不是鉴权的——本机任何进程都能调用。
- 按阶段分组；顶部是「待你处理」区（选项按钮 + 自由输入 + 终止）。
- 视觉是卡片式：顶部概要卡（合并进度条 + 阶段分布条 + 计数行），一张卡一个阶段，已合并/已终止默认折叠。只用主题 token（`--dsw-alias-*`，`color-mix()` 做浅底），深浅色都可读；没有引入任何 Harness 客户端包，全部内联样式。
- **同一张工单只出现一次**：进了人工队列的工单只画成「待你处理」卡，阶段分组里不再重复一行只读行（否则会出现两张同名标题的卡，其中一张还给「继续」按钮）。
- 进度条和阶段分布条是装饰（`aria-hidden`），阶段名与数量由各自卡片表头承担；数据未到时概要卡显示占位而不是「0/0」。
- 文案跟随 DSH 界面语言：阶段、表头、按钮、错误、通知异常解释都有中英两份；工单标题、验收内容、证据、代理名、分支名、路径**保留原文**，避免翻译导致误认。
- 操作失败时只显示本地化的「操作失败」，原始服务端错误放在可展开的「查看错误详情」里。
- **子智能体视角**：`boardSessionOf()` 先用请求的 session 找自己的工单，找不到再按工单里的 `owner.sessionId` / `reviewer.sessionId` 反查它属于哪个看板，所以打开开发者或验收者的对话仍然看到同一块看板（payload 同时给 `sessionId` 与 `requestedSessionId`）。
- **人工动作**：工单行按阶段给出唯一一个动作——`specified`→`/continue`（派发 + 起开发代理）、`developing`/`changes_requested`→`/continue`（唤醒或重启开发者）、`review_pending`→`/continue`（唤醒验收）、`accepted`→`/merge`。`/merge` 是 `POST /omniagent/api/merge`，复用 `api.merge` 的同一条串行写入链，所以人工合并与主代理合并不会交错。失败（409）会把服务端的 message 显示在工单行内。

---

## 11. 会话列表标记

有看板的会话在左侧会话行的**时间后面**有一个小看板图标（`sidebar.session.row.trailing`，与官方变更请求徽标同一个插槽，非交互、不抢点击区）。判断依据是 `/omniagent/api/boards` 的快照，15 秒缓存一次，避免每个会话行各发一次请求。

## 12. 跳转到子智能体对话

工单行里的「开发者 / 验收者」是按钮（有下划线、带 `aria-label`）。点击后的路径全部是官方原语：

```
click
  → ctx.sessions.subagentAddress(sessionId)     // 已在列表里：直接拿到 address
  → 拿不到？await ctx.sessions.refresh()         // 冷启动/未加载：刷新一次列表
  → 再取一次 address
  → ctx.uiWorkspace.openSession(address)         // 主区域打开该子会话
```

`address` 是 `{ parentSessionId, childSessionId, mode }`，因此打开的子会话保留正确的面包屑和只读/可继续语义；one-shot 子代理会显示为只读记录，这是官方组件的行为，不是插件拦的。

为什么不用 URL 拼接：子会话的打开需要 address（parent + mode），手拼资源地址会绕过权限与只读判定。这也正是为什么测试要断言 `uiWorkspace.openSession` 收到的对象，而不是断言某个链接字符串。

---

## 13. 角色配置（模型 / 提示词）

`feature_config` 可以按角色设置：

```
feature_config role=developer provider=omnigate model=deepseek-v4.1-flash reasoning_effort=high prompt="..."
feature_config role=reviewer  prompt="..."
```

留空即继承主代理的路由。这些值写在工单文件的 `settings.roles` 里，重启后仍在，并在 `spawn()` 时作为 `agentOptions` 与 prompt 前缀传给子代理。

`feature_config` 不再接受 `repo` / `worktree_root`：目录由会话工作区推导，面板只读展示推导结果；分支和 `mr_command` 仍可编辑。

---

## 14. 一次完整时序

```
人：给主代理一个目标
主代理  feature_specify       → 工单 specified
        feature_dispatch      → 建 worktree，派开发者，developing
开发者  feature_get → 干活 → feature_submit
                              → 插件提交改动，review_pending，通知验收方
主代理  feature_dispatch role=reviewer → 派验收者（已绑定则唤醒）
验收者  feature_accept / feature_reject
        ├─ accept  → accepted，通知主代理
        └─ reject  → changes_requested，**唤醒原开发者**（同一 worktree）
开发者  再次 feature_claim（复用 worktree）→ 修 → submit
主代理  feature_merge         → 只合进 integrationBranch（develop），merging → merged，记录 mergeCommit
        （全部工单合并后）feature_release_status
                              → ready + 集成分支 HEAD + PR/MR 标题/正文；配置了 mrCommand 时必须 create_mr=true 执行它创建或获取 develop → main 的 PR
        → 把 PR/MR 标题、正文、head 交给用户；主分支只通过 PR 合并，不由主代理本地合并或快进
```

任何时刻需要人拍板：`feature_escalate` → 工单 `awaiting_human`，**其它工单继续跑**。

---

## 15. 为什么不让模型"自己调工具完成"

因为下面这些事模型做不可靠、插件做很便宜：

| 事项 | 模型做 | 插件做 |
|---|---|---|
| 记住谁负责哪张单 | 靠上下文，长了就丢 | 字段 |
| 打回后找到原开发者 | 靠名字猜 | `owner.sessionId` |
| 防止并发覆盖 | 无 | revision CAS |
| 冲突回滚 | 容易留半合并状态 | `merge --abort` |
| 卡一张单时不影响其它 | 容易整轮停住 | 状态隔离 |

---

## 16. 会话上下文与看板的关系

看板按会话隔离后，两种需求要分开看：

| 需求 | 做法 | 结果 |
|---|---|---|
| 同一批工单，但想甩掉冗长历史 | 会话内压缩 `/compact` | session id 不变，看板还是那一份 |
| 完全空上下文问问题（确认设计、问实现） | 新开一个会话 | 不会看到旧工单，也不污染旧看板 |
| 新会话**接着**旧看板干 | 需要「看板移交」 | 当前版本没有 |

第三种是唯一的缺口：因为 `sessionId` 是工单的归属键，新会话天然没有旧看板。两个可选做法：

1. **看板归属从 session 改成 board**（引入 `boardId`，会话加入某个 board）。灵活，但要改数据模型和总览聚合。
2. **加一个显式移交动作**：在总览里对某个看板点「移交到当前会话」，把 tickets 的 `sessionId` 改写。改动小，语义也直白。

建议先用 `/compact` 解决 90% 的「上下文太长」问题；确实需要换会话继续时，再上第 2 种移交。

## 17. 边界与已知限制

- **worktree 不是沙箱**：子代理的 shell 仍可写到目录外。
- **面板接口未鉴权**：只限制 loopback。
- **一个 board 文件只应被一个 Host 使用**：两个进程写同一文件会互相覆盖。
- **失败通知会丢弃并转人工**：这是为了打断死循环，代价是需要人看一眼。
- **不能新造 session 事件类型**：所有跨会话状态都在 JSON 文件里，不在会话日志里。
- **跳转依赖列表已加载**：极端情况下 `refresh()` 也可能拿不到 address，此时按钮无反应（当前实现），后续可加提示。
- **模式内的工具面较宽**：预设挂了 bash/文件/搜索/子代理等，子代理会继承。

---

## 18. 如何验证

```bash
cd ~/project/cloudomni/dsh-omni-agent
npm test        # 67 项
```

覆盖：状态迁移与 CAS、角色校验、打回重开、通知投递与失败降级、Git 合并与冲突回滚、**工单按会话隔离与总览接口**、**继续接口**、**辅助对话：只复制上下文、不发消息、不压缩、面板按钮与副本列表都先 refresh 再以无查询串的根会话地址在右侧边栏打开（不调 `uiWorkspace.openSession`、不用 `subagentAddress`）**、**会话行标记**、时间显示、中英文案、工单行按钮 → `subagentAddress` → `openSession` 的跳转路径、总览行 → 打开对应会话，以及三文档任务包（文档哈希/条目 id、设计确认门禁、任务依赖、测试报告/三文档验收、任务包卡片）。

在线检查：

```bash
curl -s http://127.0.0.1:3080/omniagent/api/board | head -c 200
```

返回 200 且有 JSON，说明 Host 行在跑；返回 404 说明该 Web 实例没加载 Host 行（插件页里看 `omniagent-board` 状态，必要时重启原 Web 进程）。
