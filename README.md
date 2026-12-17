# OmniAgent 功能看板（DSH agent preset / bundle）

**这是一个智能体模式（agent preset），不是挂在所有会话上的插件。** 装好后在新建对话的模式列表里选 **OmniAgent**，这个会话才拥有功能看板的能力：主代理拆工单，开发/验收子代理各自在独立 worktree 工作，被打回自动唤醒原开发者，需要人决策的工单**只冻结自己**，合并后给出可直接发起 MR 的分支。standard 等其它模式下这些工具根本不存在，也不会显示或轮询 OmniAgent 对话看板。

## 目录

```
OmniAgent/
├── package.json          # bundle 清单（dsh.bundle.patch + dsh.client）
├── cordis.patch.yml      # 插入 preset-omni 声明：工具集 + omniagent 插件行
├── index.js              # 包根：Host 看板（re-export ./service），客户端模块只认包根行
├── service.js            # 看板实现：存储、通知、worktree、合并队列、面板 API
├── tools.js              # 模式工具：25 个 feature_* + 编排策略（preset 挂载）
├── client.js             # 面板：官方 Session 面板分区 + 总览页（浏览器模块）
├── lib/board.js          # 纯逻辑：状态机、CAS、角色校验、通知 outbox
├── lib/docs.js           # 三文档存储：规格路径、原子写、sha256、条目 id
├── lib/epic.js           # 任务包纯逻辑：需求/设计确认、设计拆任务、依赖门禁
├── lib/git.js            # worktree / 提交 / 单写者合并 / 冲突回滚
├── test/                 # 66 项回归测试（node --test）
├── locale/{zh,en}.json   # 插件标题/描述
├── docs/DETAIL.md        # 插件详情页
├── docs/ARCHITECTURE.md  # 架构与实现说明（与官方 Team 模式的关系、数据流）
└── icon.svg
```

## 安装与使用

```bash
plugin_manager install_bundle target=~/project/cloudomni/dsh-omni-agent
```

或 **Plugins → Add plugin** 选这个目录。装完：

1. **新建对话**，在模式/模型菜单里选 **OmniAgent**（和 standard、minimal 并列）。
2. 这个会话开始就有 25 个 `feature_*` 工具和编排策略；standard 会话里没有。
3. 看板是 **DSH 官方 Session 面板**里的「OmniAgent 看板」分区，只对 OmniAgent 模式的会话显示；standard 等其他模式不显示内容，也不触发看板轮询。左侧面板列表里的「看板总览」是跨对话的整页；「OmniAgent 智能体团队」用于管理团队名称及开发、验收、通用、搜索子智能体的模型和提示词，并展示所选会话的配置快照。后端 Host 常驻，不依赖当前有没有 OmniAgent 对话。

预设里带完整工具集（bash/pwsh、文件读写、搜索、子代理、提问、todo、压缩），所以开发和验收子代理继承父会话的模式后能真正干活。

## 配置

**目录不配置。** 仓库和工作树根目录跟随会话的工作区：

- `repo`：`git -C <会话工作区> rev-parse --show-toplevel`；
- `worktreeRoot`：`<repo>/.omniagent/worktrees`；建 worktree 前插件把 `.omniagent/` 写进该仓库的 `.git/info/exclude`，不产生 `git status` 噪声，也不改你的 `.gitignore`。

板文件默认 `$DSH_HOME/omniagent/board.json`（通常是 `~/.dsh/omniagent/board.json`），一个 Host 一份，工单按 `sessionId` 跨工作区隔离。`cordis.patch.yml` 的 `config`（也可用 `feature_config` 运行时改）只剩：

| 键 | 含义 |
|---|---|
| `baseBranch` | MR 的目标分支 |
| `integrationBranch` | 工单分支的基线、合并目标 |
| `boardFile` | 可选覆盖；默认 `$DSH_HOME/omniagent/board.json` |
| `mrCommand` | 全部合并后用来开 MR 的 shell 命令 |
| `notifyRetryMs` | 通知投递失败的重试间隔 |

`repo` / `worktreeRoot` 仍可作为兼容覆盖写在旧 board 的项目模板里，但面板和 `feature_config` 不再暴露；新会话不需要它们。分支是仓库策略，保留在团队面板里。

角色（模型/提示词）用 `feature_config`：

```
feature_config role=developer provider=omnigate model=deepseek-v4.1-flash reasoning_effort=high prompt="..."
feature_config role=reviewer  model=... prompt="..."
```

留空即继承主代理的路由。这些设置写在 board 文件里，重启后仍在。

## 一轮完整流程

| 步骤 | 谁调 | 发生什么 |
|---|---|---|
| `feature_specify` | 主代理 | 建工单，验收标准拿到稳定 id |
| `feature_dispatch` | 主代理 | 建分支 + worktree，**插件自己启动开发子代理**（带角色模型/提示词），工单转 developing；派完主代理就可以停手 |
| `feature_submit` | 开发代理 | 插件先提交 worktree 里未提交的改动，再记 summary/自测，然后**自己拉起验收子代理**（已绑定则直接唤醒）——主代理不用再 dispatch 一次 |
| `feature_delegate role=general\|search` | 主代理 | 把「读代码/搜仓库/查资料」这类吃上下文的活交给通用或搜索助手，助手只回报一段结论；主代理自己不开工单、也不读一堆文件 |
| `feature_accept` / `feature_reject` | 验收代理 | 通过 → **通知主代理来合并**（主代理平时在等通知，不轮询）；打回 → **主动唤醒原开发者**（同一 worktree、同一分支） |
| `feature_escalate` | 任一代理 | 工单进 `awaiting_human`，只冻结这一张 |
| `feature_human_list` / `feature_human_answer` | 主代理 | 读人工队列 / 回填用户决定 |
| `feature_merge` | 主代理 | 一次一单，**只合进 `integrationBranch`**（默认如 develop），`--no-ff`，冲突 `merge --abort` 回滚并进人工队列；任何失败都退回 `accepted`，不会卡在 `merging`；不会动 `baseBranch`（如 main） |
| `feature_merge_complete` | 主代理 | 收尾被打断的合并：给出落地 commit 或退回 `accepted` 重试 |
| `feature_abort` | 主代理 | 带理由终止一张工单（被取代 / 不该再返工），终止后给开发者发“停手”通知 |
| `feature_release_status` | 主代理 | 全部工单合并后返回 `ready`、集成分支 HEAD 与 PR/MR 标题、正文、命令；`create_mr=true` 且配置了 `mrCommand` 时执行它来创建或获取 PR |

**交付要求（只走 PR，不快进主分支）**：

- `feature_merge` 只把已验收的工单合进 `integrationBranch`（如 develop），`baseBranch`（如 main）不在合并目标里。
- 所有工单都合并进 `integrationBranch` 后，主代理调用 `feature_release_status`，把返回的 PR/MR 标题、正文和 head 交给用户；集成分支到目标分支（如 develop → main）的 PR 由此给出。
- 如果配置了 `mrCommand`，主代理**必须**调用 `feature_release_status(create_mr=true)` 执行它来创建或获取 PR，而不是只手写一段命令。
- 禁止主代理把 `integrationBranch` 直接合并或快进到 `baseBranch`/main，也不默认替用户合并主分支；主分支只通过 PR 合并，不由主代理在本地快进。

工单行里的开发者、验收者名称可点击，直接跳到对应子智能体对话（走官方 `sessions.subagentAddress` + `uiWorkspace.openSession`）。

### 三文档任务流（任务包 / Epic）

需要「需求 → 设计 → 测试 → 并行开发」的项目级交付时，用任务包流程（详见 [三文档任务流设计](docs/THREE-DOC-WORKFLOW.md)）：

| 步骤 | 谁调 | 发生什么 |
|---|---|---|
| `feature_epic_create` | 主代理 | 写需求文档，任务包进入 `requirement_draft` |
| `feature_requirement_confirm` | 主代理 | 先 `ask_user` 让用户确认需求；`confirm` 才进入 `requirement_confirmed` |
| `feature_epic_design` | 主代理 | 写设计/测试文档并拆任务 → `design_draft`，**此时不建工单** |
| `feature_design_confirm` | 主代理 | 先 `ask_user` 让用户确认设计；`confirm` 才建任务工单并进入 `design_ready`，`changes` 留在 `design_draft` 可修订 |
| `feature_dispatch` | 主代理 | 无依赖任务可并行；依赖任务等前置任务工单 `merged` |
| `feature_submit` / `feature_accept` / `feature_reject` | 开发者/验收者 | 任务工单按三份文档 + 验收标准验收；提交必带 `test_report`，验收必带 `evidence`，打回可带 `doc_failures` |
| `feature_merge` | 主代理 | 逐张合并；最后一张合并后任务包自动 `done`，之后照常 `feature_release_status` 开 MR |

确认（需求确认和设计确认）都在对话里由主代理 `ask_user` 完成；面板只读展示任务包状态、三份文档和任务依赖，不提供确认按钮。

## 保证（有测试）

- **状态机**：9 个阶段 + 显式迁移表，非法跳转拒绝。
- **CAS**：每次修改带 `expected_revision`，过期拒绝。
- **归属**：只有 owner 能 submit/escalate；owner 不能验收自己的工单；打回只能报工单里已有的标准 id。
- **通知**：迁移成功后由插件 `ctx.subagents.sendMessage` 投递 —— running 下一步收到，idle 起新 turn，已销毁的**冷恢复**；投递失败进 outbox 重试，并把工单转人工队列（不静默丢）。
- **合并**：进程内单写者串行；冲突回滚后 HEAD 与工作区都不变（有 git 实测）。
- **提交即入库**：`feature_submit` 会提交 worktree 里未提交的改动；`feature_merge` 拒绝没有新提交的分支（避免"空合并"）。
- **文件是唯一真相**：每个入口（工具、面板、通知定时器）先比对 `board.json` 的 `mtime:size:ino`，变了就重载；写前再比一次，别人刚写过就拒绝写入而不是覆盖。手工/脚本改文件立刻生效，也不会被内存副本抹掉。
- **没有关不掉的工单**：`feature_abort` 覆盖全部未完成阶段（含 `merging`）；`merging` 只是 `feature_merge` 内部的一瞬，失败必定退回 `accepted`。

## 面板

**一个 OmniAgent 对话一个看板**：看板作为 DSH 官方 Session 面板的「OmniAgent 看板」分区出现，只显示当前对话的工单；看板摘要卡片中展示会话绑定的团队名称，点击可查看该看板会话实际绑定的版本快照（包括模型和提示词）。打开开发/验收子代理对话时，看板和团队名仍解析到其所属主会话。左侧面板列表的「看板总览」是跨对话的整页。
**总览**：左侧栏点「看板总览」图标，列出所有有工单的对话及数量，点一行跳到该对话。
工单行左侧有一条**流水线进度**：待派发 → 开发中 → 待验收 → 已验收 → 合并中 → 已合并，已走过的是绿色、当前站的是蓝色、失败/被打回是红色、还没到的是灰色。
每张单右上角有**一个人工动作**，你不必等主代理：`待派发` → 派发开发，`开发中`/`需要修改` → 让开发者继续/返工，`待验收` → 唤醒验收，`已验收` → **合并**（走和 `feature_merge` 同一条写入队列）。操作失败会把原因直接显示在那一行里。
进入某个开发者/验收者的对话后，看板仍然显示它所属的那个看板（Host 按工单里的 owner/reviewer 会话反查），不会变成空板。
面板右上角有**辅助对话**：把当前对话连同**完整上下文**复制成一份普通会话，**不会自动发任何消息**——你提问时才动。复制完成后，副本在**右侧边栏**以会话聊天标签打开：用的是无查询串的根会话地址 `dsh-resource://subagentchat/session/<会话 id>`（不带子代理的 `parent`/`mode` 查询串），所以它在右侧栏里按普通会话继续提问，关闭右侧栏标签也不影响主会话。主对话历史不动，看板的 `feature_*` 工具在这份副本里同样可用（模式跟着源会话走）。开过的副本会列在面板的「辅助对话（副本）」里，点「打开」走同一条右侧栏打开路径，不会再次复制。
看板使用 **DSH 官方 Session 面板**：在对话页点会话标题栏的面板按钮展开，面板负责停靠/浮层、宽度、折叠以及分区拖拽排序。OmniAgent 只注册一个 `conversation.session.panel.section` 分区（「OmniAgent 看板」）；其他模式的会话不渲染分区内容，也不触发轮询。
面板是**卡片式**的：顶部概要卡给出合并进度条、阶段分布条和「工单 / 进行中 / 待你处理 / 已合并」计数行；下面一张卡一个阶段，已合并/已终止默认折叠；「待你处理」卡的决策按钮排在最上面，解释性文案收进「详情」，**终止工单**单独一行（不会紧贴「答复」）。
有看板的会话，在左侧会话行的**时间后面显示一个小看板图标**（`sidebar.session.row.trailing`，和 PR/变更请求徽标同一个位置，不抢点击区）。面板与“开始”页入口文案会跟随 DSH 界面语言（中文/英文）；系统生成的通知异常会解释为中文或英文；工单标题、验收内容、证据、代理名称、Git 分支名和路径保留原文，避免翻译导致误认。按阶段分组，顶部是“待你处理”队列（可点选项或自由回答），3 秒轮询 `/omniagent/api/board`。决策走 `/omniagent/api/decide`，只接受 loopback 来源。

## 文档

- [架构与实现说明](docs/ARCHITECTURE.md)：用了哪些官方能力、为什么没有用 Team 任务板、状态机/通知/worktree 的实现细节、跳转时序、边界。
- [三文档任务流设计](docs/THREE-DOC-WORKFLOW.md)：需求/设计/测试三文档、需求确认与设计确认两道门禁、设计拆任务（epic → task → ticket）、依赖并行派发、三文档验收与测试报告。

## 架构：为什么分两行

| 行 | 位置 | 职责 |
|---|---|---|
| `omniagent-board`（包根） | Host | 工单持久化、通知投递、worktree、合并队列、`/omniagent/api` 面板接口 |

| `preset-omniagent`（preset） | 模式 | 25 个 `feature_*` 工具 + 编排策略 + 完整工具集；只有选了这个模式的会话才有 |

两半在同一进程内通过 `lib/runtime.js` 交接。客户端模块只能挂在**包根行**上（DSH 的 client-modules 明确跳过 `…/gateway` 这类子路径行），所以看板必须在包根、工具放在 `./tools` 子路径由 preset 挂载。

## 验证状态

- `npm test`：67 项通过，覆盖状态机、角色校验、通知、旧工单恢复、Git 合并与冲突回滚、团队模板与会话快照、团队入口跳转与四种角色配置、非 OmniAgent 对话不挂载看板、会话列表加载态、看板面板（流水线、人工动作、子会话解析）、面板接口、**辅助对话只复制上下文、不发消息、不压缩、在右侧边栏以无查询串的根会话地址打开**，以及三文档任务包（文档哈希/条目 id、设计确认门禁、任务依赖、测试报告与三文档验收、任务包卡片渲染）。
- 面板中插件自有按钮、状态、表头、错误和“开始”页入口支持中文与英文，并跟随 DSH 当前界面语言；工单名、验收内容、证据、代理名和 Git 路径保留原文。
- 演练时让验收子代理在发现具体问题后调用 `feature_reject`。开发子代理重新提交后，验收子代理复核，再由主代理将通过的工单合入集成分支。
- 看板入口与 `feature_*` 工具分别由 Web 客户端和会话预设加载。若当前 Web 实例的 `/omniagent/api/board` 返回 404，检查同一实例里 `omniagent-board` 的加载状态。插件管理器报告 `restart-required` 时，先重启原 Web 进程，再刷新页面。

## 已知边界

见 `docs/DETAIL.md` 末尾：worktree 是建议写域不是沙箱；worktree 放在仓库内，`git clean -fdx` 会连同它一起删掉；冷恢复可能被容量拒绝；面板 API 未鉴权（仅 loopback）；一个 board 文件只应被一个 Host 使用。
