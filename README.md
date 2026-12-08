# OmniAgent 功能看板（DSH agent preset / bundle）

**这是一个智能体模式（agent preset），不是挂在所有会话上的插件。** 装好后在新建对话的模式列表里选 **OmniAgent**，这个会话才拥有功能看板的能力：主代理拆工单，开发/验收子代理各自在独立 worktree 工作，被打回自动唤醒原开发者，需要人决策的工单**只冻结自己**，合并后给出可直接发起 MR 的分支。standard 等其它模式下这些工具根本不存在。

## 目录

```
OmniAgent/
├── package.json          # bundle 清单（dsh.bundle.patch + dsh.client）
├── cordis.patch.yml      # 插入 preset-omni 声明：工具集 + omniagent 插件行
├── index.js              # 包根：Host 看板（re-export ./service），客户端模块只认包根行
├── service.js            # 看板实现：存储、通知、worktree、合并队列、面板 API
├── tools.js              # 模式工具：14 个 feature_* + 编排策略（preset 挂载）
├── client.js             # 面板：右侧栏 tab（浏览器模块）
├── lib/board.js          # 纯逻辑：状态机、CAS、角色校验、通知 outbox
├── lib/git.js            # worktree / 提交 / 单写者合并 / 冲突回滚
├── test/                 # 23 项回归测试（node --test）
├── locale/{zh,en}.json   # 插件标题/描述
├── docs/DETAIL.md        # 插件详情页
├── docs/ARCHITECTURE.md  # 架构与实现说明（与官方 Team 模式的关系、数据流）
└── icon.svg
```

## 安装与使用

```bash
plugin_manager install_bundle target=/Volumes/DevDisk/project/OmniAgent
```

或 **Plugins → Add plugin** 选这个目录。装完：

1. **新建对话**，在模式/模型菜单里选 **OmniAgent**（和 standard、minimal 并列）。
2. 这个会话开始就有 14 个 `feature_*` 工具和编排策略；standard 会话里没有。
3. 右侧栏 → 起始页 → **OmniAgent board** 打开面板（面板后端常驻 Host，不依赖有没有 OmniAgent 会话）。

预设里带完整工具集（bash/pwsh、文件读写、搜索、子代理、提问、todo、压缩），所以开发和验收子代理继承父会话的模式后能真正干活。

## 配置

`cordis.patch.yml` 的 `config`（也可用 `feature_config` 运行时改）：

| 键 | 含义 |
|---|---|
| `repo` | 工单从这里拉分支和 worktree |
| `baseBranch` | MR 的目标分支（默认 develop） |
| `integrationBranch` | 工单分支的基线、合并目标（默认 develop） |
| `worktreeRoot` | worktree 存放目录 |
| `boardFile` | 工单 JSON 落盘位置（默认 `~/.omniagent/board.json`） |
| `mrCommand` | 全部合并后用来开 MR 的 shell 命令 |
| `notifyRetryMs` | 通知投递失败的重试间隔 |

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
| `feature_dispatch` | 主代理 | 建分支 + worktree，**插件自己启动开发子代理**（带角色模型/提示词），工单转 developing |
| `feature_submit` | 开发代理 | 插件先提交 worktree 里未提交的改动，再记 summary/自测，然后**主动唤醒验收方** |
| `feature_dispatch role=reviewer` | 主代理 | 启动验收子代理（已绑定则直接唤醒） |
| `feature_accept` / `feature_reject` | 验收代理 | 通过 → 通知主代理；打回 → **主动唤醒原开发者**（同一 worktree、同一分支） |
| `feature_escalate` | 任一代理 | 工单进 `awaiting_human`，只冻结这一张 |
| `feature_human_list` / `feature_human_answer` | 主代理 | 读人工队列 / 回填用户决定 |
| `feature_merge` | 主代理 | 一次一单，`--no-ff`，冲突 `merge --abort` 回滚并进人工队列 |
| `feature_release_status` | 主代理 | `ready` + develop HEAD + MR 标题/正文/命令；可选执行 `mrCommand` |

工单行里的开发者、验收者名称可点击，直接跳到对应子智能体对话（走官方 `sessions.subagentAddress` + `uiWorkspace.openSession`）。

## 保证（有测试）

- **状态机**：9 个阶段 + 显式迁移表，非法跳转拒绝。
- **CAS**：每次修改带 `expected_revision`，过期拒绝。
- **归属**：只有 owner 能 submit/escalate；owner 不能验收自己的工单；打回只能报工单里已有的标准 id。
- **通知**：迁移成功后由插件 `ctx.subagents.sendMessage` 投递 —— running 下一步收到，idle 起新 turn，已销毁的**冷恢复**；投递失败进 outbox 重试，并把工单转人工队列（不静默丢）。
- **合并**：进程内单写者串行；冲突回滚后 HEAD 与工作区都不变（有 git 实测）。
- **提交即入库**：`feature_submit` 会提交 worktree 里未提交的改动；`feature_merge` 拒绝没有新提交的分支（避免"空合并"）。

## 面板

**一个对话一个看板**：右侧栏 → 开始页 → **打开 OmniAgent 看板**，只显示当前对话的工单。
**总览**：左侧栏点「看板总览」图标，列出所有有工单的对话及数量，点一行跳到该对话。
工单行显示创建/更新时间，并提供**继续**按钮：DSH 因报错或中断停下、任务没做完时点它，等于给该动的角色发一条「接着做」的消息（活着的唤醒、没了的重启）。
面板右上角有**辅助对话**：把当前对话 fork 成一个可继续追问的子代理，显示在右侧栏（不进左侧会话列表），并压缩这个副本用于问答排查；主对话历史不动，看板的 `feature_*` 工具在辅助对话里同样可用。开过的辅助对话会列在面板里，可随时打开。
有看板的会话，在左侧会话行前会显示一个小圆点。面板与“开始”页入口文案会跟随 DSH 界面语言（中文/英文）；系统生成的通知异常会解释为中文或英文；工单标题、验收内容、证据、代理名称、Git 分支名和路径保留原文，避免翻译导致误认。按阶段分组，顶部是“待你处理”队列（可点选项或自由回答），3 秒轮询 `/omniagent/api/board`。决策走 `/omniagent/api/decide`，只接受 loopback 来源。

## 文档

- [架构与实现说明](docs/ARCHITECTURE.md)：用了哪些官方能力、为什么没有用 Team 任务板、状态机/通知/worktree 的实现细节、跳转时序、边界。

## 架构：为什么分两行

| 行 | 位置 | 职责 |
|---|---|---|
| `omniagent-board`（包根） | Host | 工单持久化、通知投递、worktree、合并队列、`/omniagent/api` 面板接口 |

| `preset-omniagent`（preset） | 模式 | 14 个 `feature_*` 工具 + 编排策略 + 完整工具集；只有选了这个模式的会话才有 |

两半在同一进程内通过 `lib/runtime.js` 交接。客户端模块只能挂在**包根行**上（DSH 的 client-modules 明确跳过 `…/gateway` 这类子路径行），所以看板必须在包根、工具放在 `./tools` 子路径由 preset 挂载。

## 验证状态

- `npm test`：23 项通过，覆盖状态机、角色校验、通知、旧工单恢复、Git 合并与冲突回滚、面板接口和客户端注册。
- 面板中插件自有按钮、状态、表头、错误和“开始”页入口支持中文与英文，并跟随 DSH 当前界面语言；工单名、验收内容、证据、代理名和 Git 路径保留原文。
- 演练时让验收子代理在发现具体问题后调用 `feature_reject`。开发子代理重新提交后，验收子代理复核，再由主代理将通过的工单合入集成分支。
- 看板入口与 `feature_*` 工具分别由 Web 客户端和会话预设加载。若当前 Web 实例的 `/omniagent/api/board` 返回 404，检查同一实例里 `omniagent-board` 的加载状态。插件管理器报告 `restart-required` 时，先重启原 Web 进程，再刷新页面。

## 已知边界

见 `docs/DETAIL.md` 末尾：worktree 是建议写域不是沙箱；冷恢复可能被容量拒绝；面板 API 未鉴权（仅 loopback）；一个 board 文件只应被一个 Host 使用。
