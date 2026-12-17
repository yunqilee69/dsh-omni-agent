# OmniAgent 三文档任务流设计（需求 / 设计 / 测试）

> 状态：已实现（v1）
> 适用：`@omniagent/omni-agent` 0.1.x，`board.json` `BOARD_VERSION` 1 → 2
> 关联：[ARCHITECTURE.md](ARCHITECTURE.md)、[README.md](../README.md)

本文把「需求文档 → 用户确认 → 设计/测试文档 + 任务拆分 → 用户确认设计 → 子智能体并行开发/测试 → 验收智能体按三文档验收」落成 OmniAgent 的一个可选流程：**任务包（Epic）**。需求确认和设计确认是两道人工门禁：设计确认前只写文档、不建工单，方便用户要求修改设计。

现有单工单流程（`feature_specify` → `feature_dispatch` → …）完全保留；三文档流程是在其外面加一层「设计任务包」，由任务包生成工单，工单状态机、worktree、通知、合并、面板全部复用。

---

## 1. 目标

1. 需求文档、设计文档、测试文档是**持久化、有版本的一等对象**，不是模型上下文里的临时文字。
2. 需求文档必须经用户确认，**确认前不能写设计**；设计文档、测试文档和任务拆分也必须经用户确认，**确认前不建工单、不能派发开发**。
3. 设计文档直接拆成可执行的**任务（Task）**，每个任务带写域、依赖、需求/设计/测试条目引用；任务由工单承载，**一任务一工单，一工单一分支一 worktree**。
4. 无依赖的任务**并行派发**，有依赖的任务等前置任务合并后派发。
5. 开发提交时按测试文档报告测试结果；验收智能体按**三份文档 + 工单验收标准**逐项验收，打回带具体条目证据。
6. 所有状态迁移仍然有 CAS、角色校验、版本号、历史记录；已有的可靠性保证不退化。

## 2. 非目标（v1）

- 不自动生成需求/设计/测试文档（由主代理写，用户确认需求）。
- 不做面板按钮式的人工确认：**需求确认与设计确认都在对话里由主代理 `ask_user` 拿到用户结论，再调用工具落库**（见第 12 节）。
- 不在 `design_ready` 之后修改设计/测试文档；需要改就终止任务包，重新建。设计确认前的 `design_draft` 阶段可以反复调用 `feature_epic_design` 修订设计、测试和任务拆分。
- 不做跨任务包依赖、跨仓库任务包。
- 不做共享工作区模式（仍然是每任务独立分支 + worktree，见第 10 节）。
- 不自动解决合并冲突；冲突照旧转人工队列。
- 不把「测试文档执行」做成沙箱级证明：测试结果由开发者报告、验收者复核，v1 不做独立测试运行器。
- 不自动做集成测试门禁（全部合并后由主代理/验收者按测试文档执行，见 9.4）。

---

## 3. 术语

| 术语 | 含义 |
|---|---|
| **任务包 Epic** | 一次需求交付的容器：三份文档、任务列表、任务到工单的映射、状态 |
| **任务 Task** | 设计文档拆出的一个可独立验收/合并的切片，对应一张工单 |
| **工单 Ticket** | 现有的执行单位：状态机、owner、reviewer、分支、worktree、submissions |
| **三文档** | 需求文档 `requirement.md`、设计文档 `design.md`、测试文档 `test.md` |
| **条目 id** | 文档里的稳定 id：需求 `R1/R2…`、设计 `D1/D2…`、测试 `T1/T2…` |
| **三文档验收** | 验收智能体同时判断：需求条目是否满足、设计约束是否符合、测试条目是否执行通过 |

---

## 4. 总体流程

```
lead: feature_epic_create          写需求文档 → epic: requirement_draft
lead: ask_user                     把需求文档/摘要给用户确认（选项：确认 / 需要修改）
      feature_requirement_confirm  记录用户结论 → requirement_confirmed
lead: feature_epic_design          写设计文档 + 测试文档 + 任务列表 → design_draft（不建工单）
lead: ask_user                     把三份文档和任务拆分给用户确认（选项：确认 / 需要修改）
      feature_design_confirm       记录用户结论 → confirm: design_ready 并生成 N 张工单；changes: 留在 design_draft 可改
lead: feature_dispatch (可并行)    派发无依赖任务；有依赖的任务等前置 merged
developer: 干活 → feature_submit   报告测试条目结果 → 验收者启动
reviewer:  feature_accept/reject   按验收标准 + 三文档验收；打回唤醒原开发者
lead: feature_merge                逐张合并；最后一张 merged 时 epic → done
lead: feature_release_status       全部合并后集成验证并交出 MR 材料
```

任务包与工单的关系：

```
Epic 1 ── N Task ── N Ticket ── N Branch + N Worktree
```

需求确认、设计确认和设计拆分都在任务包层；工单层原有的 `specified → … → merged` 状态机不变。设计确认前任务包内没有任何工单，`feature_list` 也不会出现任务工单（避免在用户改设计前就派发开发）。

---

## 5. 数据模型

### 5.1 Epic

```ts
interface Epic {
  id: string                 // kebab，唯一，如 checklist-export
  title: string
  sessionId: string          // 创建它的会话（root），与工单同一归属口径
  projectId: string | null
  project: ProjectSnapshot | null   // 建包时冻结的仓库/分支/角色快照
  status: 'requirement_draft' | 'requirement_confirmed' | 'design_draft' | 'design_ready' | 'done' | 'aborted'
  revision: number           // 任务包级 CAS
  requirement: EpicDoc       // 需求文档
  design: EpicDoc | null     // 设计文档
  test: EpicDoc | null       // 测试文档
  tasks: TaskSpec[]          // 设计拆出的任务，顺序即展示顺序
  tickets: string[]          // 任务对应工单 id，顺序与 tasks 一致；design_ready 前为空
  docIds: { requirement: string[]; design: string[]; test: string[] }  // 文档条目 id 缓存
  warnings: EpicWarning[]    // 拆任务时的非阻断提示（第 5.6 节）
  abortReason: string | null
  history: EpicHistory[]     // { at, from, to, actor, action, note? }
  createdAt: number
  updatedAt: number
}

interface EpicDoc {
  path: string               // 绝对路径，见 5.4
  version: number            // 每次内容写入 +1
  sha256: string             // 当前内容的哈希，用于防篡改/漂移
  updatedAt: number
  // requirement 与 design 使用（design 在设计确认时写入）：
  confirmedAt?: number
  confirmedBy?: string       // 记录确认的代理身份（通常是 lead）
  confirmedAnswer?: string   // 用户确认时的原话
}
```

### 5.2 TaskSpec

```ts
interface TaskSpec {
  id: string                 // kebab，任务包内唯一，如 api-model
  title: string
  ticketId: string           // 设计拆分时确定：`${epic.id}-${task.id}`；与已有工单冲突直接报 `ticket-id-conflict`
  dependsOn: string[]        // 任务 id 列表；必须存在、无环、不能指向自己
  files: string[]            // 建议写域（workspace-relative），传给工单的 files
  acceptance: string[]       // 该任务的验收标准文本；建单时变成带稳定 id 的 acceptance
  requirementRefs: string[]  // 需求条目 id（R*），至少 1 个
  designRefs: string[]       // 设计条目 id（D*），至少 1 个
  testRefs: string[]         // 测试条目 id（T*），至少 1 个
}
```

### 5.3 Ticket 增量

现有工单字段不变，新增：

```ts
interface Ticket {
  // ...现有字段
  epicId: string | null
  taskId: string | null
  dependsOn: string[]                 // 任务 id；非任务包工单为 []
  docs: {                             // 建单时冻结的文档快照
    requirement: { path: string; version: number; sha256: string }
    design:      { path: string; version: number; sha256: string }
    test:        { path: string; version: number; sha256: string }
  } | null
  taskRefs: { requirement: string[]; design: string[]; test: string[] } | null
  docIds: { requirement: string[]; design: string[]; test: string[] } | null
  acceptanceEvidence: { evidence: string; by: string; at: number } | null
  submissions: Array<{
    // ...现有 summary / selfTest / commit / at / by
    testReport?: Array<{ id: string; result: 'pass' | 'fail' | 'not-run'; evidence: string }>
  }>
  rejections: Array<{
    // ...现有 failed / evidence / at / by
    docFailures?: Array<{ doc: 'requirement' | 'design' | 'test'; ref: string; evidence: string }>
  }>
}
```

`board.view(ticket)` 增加 `epicId`、`taskId`、`dependsOn`、`docs`、`taskRefs`、`docIds`、`acceptanceEvidence`，`lastSubmission` / `lastRejection` 自然带上新字段。

### 5.4 存储位置

| 数据 | 位置 |
|---|---|
| 任务包元数据、状态、任务列表、工单映射、历史 | `$DSH_HOME/omniagent/board.json` 新增顶层键 `epics: { [id]: Epic }` |
| 三份文档正文 | `<repo>/.omniagent/specs/<epicId>/requirement.md`、`design.md`、`test.md` |
| 文档路径、版本、sha256、确认信息 | `board.json` 的 `Epic.requirement/design/test` |
| 工单数据 | 原位置不变（`board.json` 的 `tickets`） |
| worktree、分支、合并提交 | 原位置不变（`<repo>/.omniagent/worktrees/…`、`feat-<ticketId>`、集成分支） |

约定：

- `board.json` 仍是**状态唯一真相**；文档正文是文件，`board.json` 里的 `sha256` 把它绑定到状态上。
- 文档文件用「写临时文件 + rename」原子写；每次写入计算 sha256、`version + 1`。
- `.omniagent/specs/` 在已有 `.omniagent/` 目录下，已经通过 `.git/info/exclude` 排除，不污染主 checkout。worktree 里的子智能体用 ticket 上的**绝对路径**读文档（不依赖文档被提交进分支）。
- 任何读取文档的入口（`feature_epic_get`、`feature_dispatch`、`feature_submit`、`feature_accept`、`feature_reject`、面板文档接口）先校验当前文件 sha256 是否等于记录值；不等则报 `doc-modified`。确认设计前（`design_draft`）可以用 `feature_epic_design` 重写；`design_ready` 后不允许重写，只能 `feature_epic_abort` 后重建任务包。
- 文档正文**只通过工具写入**（`feature_epic_create` / `feature_requirement_update` / `feature_epic_design`）；直接编辑磁盘文件会导致哈希失配并被拒绝，避免状态与正文脱节。
- `BOARD_VERSION` 升到 2；`loadBoard` 接受 v1 文件，补齐 `epics: {}` 和工单新字段默认值；`saveBoard` 写 v2。旧工单不受影响。

### 5.5 文档格式约定

三份文档都是 Markdown。条目 id 写在二级或三级标题开头，一行一条：

```md
# 需求文档：清单导出

## R1 导出接口
支持按筛选条件导出当前项目清单为 CSV。

## R2 权限
只有项目成员可以导出。

## R3 失败提示
导出失败时给出明确原因。
```

```md
# 设计文档：清单导出

## D1 数据模型
新增 ExportJob 表，字段 …

## D2 接口
POST /api/export 返回 job id，GET /api/export/:id 轮询。

## D3 前端
导出按钮在列表页右上角。
```

```md
# 测试文档：清单导出

## T1 导出成功
按筛选条件导出，CSV 行数与列表一致。

## T2 权限拒绝
非成员调用返回 403。

## T3 失败提示
模拟写入失败，前端显示原因。
```

提取规则（`lib/docs.js` 的 `docIds(content, 'requirement'|'design'|'test')`）：

- 匹配 `^#{2,3}\s+(R\d+|D\d+|T\d+)\b`，取标题开头的 id；
- 同一文档内 id 重复 → 报错 `doc-id-duplicate`；
- id 不要求连续，但一旦被 `TaskSpec` 引用就必须存在。

> 解析只做「id 存在性」校验，不解析正文语义；语义判断留给验收智能体。

### 5.6 设计拆分时的校验

`feature_epic_design` 在写入前一次性校验，失败直接抛 `BoardError`，不产生任何写入（`design_draft` 期间可反复调用以修订设计；该调用**不建工单**）：

| 校验 | 错误码 |
|---|---|
| `tasks` 非空，`id` 唯一且符合 kebab | `task-invalid` |
| `dependsOn` 都指向本次任务，无自依赖、无环（DFS 检测） | `task-dependency-unknown` / `task-cycle` |
| 每个任务 `acceptance` 非空 | `task-acceptance-required` |
| 每个任务的 `requirementRefs` / `designRefs` / `testRefs` 至少各 1 个，且都在对应文档中存在 | `doc-ref-unknown` |
| `testRefs` 中的 id 在测试文档存在 | `doc-ref-unknown` |
| 生成的 `ticketId` 不与已有工单冲突 | `ticket-id-conflict` |

返回里带 `warnings`（不阻断）：

- 需求条目未被任何任务引用 → `uncovered-requirement`；
- 设计条目未被任何任务引用 → `uncovered-design`；
- 测试条目未被任何任务引用 → `uncovered-test`（可能是留给集成测试的条目）；
- 两个**互无依赖**的任务声明的 `files` 有交集 → `overlapping-scope`（建议加依赖或合并任务）。

---

## 6. 状态机与门禁

### 6.1 Epic 状态

```
requirement_draft ── requirement_confirm(confirm) ──▶ requirement_confirmed
      ▲                                                     │
      │ requirement_update（重写并清空确认）                 │ feature_epic_design
      └─────────────────────────────────────────────────────┘
                                                            ▼
                                                       design_draft ◀──┐
                                                       │  │             │ feature_epic_design（修订）
                                       design_confirm  │  │ design_confirm(changes)
                                            (confirm)   │  └─────────────┘
                                                        ▼
                                                   design_ready
                                                        │ 最后一张任务工单 merged
                                                        ▼
                                                      done
```

`requirement_confirm` 的 `verdict=changes` 不改变状态，只记录用户原话，留在 `requirement_draft`。
`design_confirm` 的 `verdict=changes` 也不改变状态，留在 `design_draft`，主代理可再次 `feature_epic_design` 修改文档/任务后重新询问。

| 动作 | 允许来源 | 目标 | 谁 | 说明 |
|---|---|---|---|---|
| `epic_create` | — | `requirement_draft` | lead | 写 `requirement.md` |
| `requirement_update` | `requirement_draft`、`requirement_confirmed`、`design_draft` | `requirement_draft` | lead | 重写需求文档；清空确认信息；`design_ready` 后拒绝 `epic-locked` |
| `requirement_confirm` | `requirement_draft` | `confirm` → `requirement_confirmed`；`changes` → 不变 | lead | 记录用户结论与原文；其他状态调用报 `epic-not-confirmed` |
| `epic_design` | `requirement_confirmed`、`design_draft` | `design_draft` | lead | 写设计/测试文档、保存任务列表与 warnings，**不建工单**；`design_ready` 后拒绝 `epic-locked` |
| `design_confirm` | `design_draft` | `confirm` → `design_ready`（服务层随后按任务建单）；`changes` → 不变 | lead | 记录用户设计确认；用户原话进历史 |
| `epic_abort` | 所有非终态 | `aborted` | lead | 级联终止未完成工单，理由进历史 |
| 自动 | `design_ready` | `done` | 系统 | 任务包所有工单都是 `merged` 时触发 |

所有任务包变更带 `expected_revision`（任务包级 CAS），过期抛 `revision-conflict`；每个动作写 `epic.history`。`design_confirm` 在非 `design_draft` 状态报 `design-not-ready`。

### 6.2 派发门禁

`feature_dispatch` 派发**开发者**、以及 `feature_claim` 让非 lead 领取任务工单时，若 `ticket.epicId != null`，必须同时满足：

1. 任务包状态是 `design_ready`（`aborted` / `done` 不能派发）；
2. 三份文档当前 sha256 与 `ticket.docs` 快照一致，否则 `doc-modified`；
3. `ticket.dependsOn` 中每个任务对应的工单都是 `merged`：
   - 依赖工单已 `aborted` → `dependency-aborted`（主代理决定重做或终止任务包）；
   - 依赖工单未 `merged` → `dependencies-open`，错误里带 `blocking: [{ taskId, ticketId, phase }]`。

`feature_dispatch role=reviewer`（提交后自动派验收）不受依赖门禁影响，只受文档哈希校验约束。

### 6.3 工单状态机

工单的 9 个阶段、迁移表、CAS、角色归属全部不变。任务包只增加：

- 建单时直接落 `specified`，带 `epicId/taskId/dependsOn/docs/taskRefs/docIds`；
- 通过门禁后才能 `developing`；
- 提交/验收增加三文档字段（第 9 节）；
- `merged` 时触发任务包完成检查。

### 6.4 设计确认门禁

设计确认是独立于需求确认的第二道人工门禁，目的是让用户在设计进入开发前审阅并可能要求修改：

1. `feature_epic_design` 只把任务包推进到 `design_draft`：写 `design.md` / `test.md`、保存任务拆分和 warnings；**不创建任何工单**，所以 `feature_dispatch` 无单可派，也不存在绕过确认直接开发的路。
2. 主代理把三份文档（路径/正文/摘要）与任务拆分展示给用户，用 `ask_user` 询问「设计确认？确认 / 需要修改」。
3. `feature_design_confirm { verdict: 'confirm' }`：服务层先校验三份文档哈希，再调用 `epic.confirmDesign` 将状态改为 `design_ready`、写入 `design.confirmedAt/confirmedBy/confirmedAnswer`，随后**此时才**按任务创建工单（id 为 `${epic.id}-${task.id}`，一任务一工单，带文档快照）。
4. `feature_design_confirm { verdict: 'changes' }`：状态仍为 `design_draft`，历史记录用户原话；主代理用 `feature_epic_design` 修订文档/任务后重新确认。修订会提升文档版本并重算哈希。
5. 一旦 `design_ready`，文档冻结：`feature_epic_design`、`requirement_update` 报 `epic-locked`；只能 `feature_epic_abort` 后重建。
6. 所有派发/领取门禁要求任务包处于 `design_ready`，否则报 `epic-not-ready`（见 6.2）；因此 `design_draft` 与 `requirement_*` 状态都不可能开工。

---

## 7. 工具面

现有 17 个 `feature_*` 工具保留，新增 8 个，并修改若干旧工具的参数/返回值。

### 7.1 新增工具

| 工具 | 调用者 | 参数 | 行为 |
|---|---|---|---|
| `feature_epic_create` | lead | `title`、`requirement`（Markdown） | 建任务包 `requirement_draft`，写 `requirement.md`，返回 epic view（含 id、revision、文档路径/hash） |
| `feature_epic_get` | 任意 | `epic_id`、`include_docs?`（默认 false） | 返回任务包、任务列表、任务工单阶段、文档元数据；`include_docs=true` 时带三份正文 |
| `feature_epic_list` | 任意 | `status?` | 列出本对话的任务包摘要（id、title、status、tasks 数、完成数） |
| `feature_requirement_update` | lead | `epic_id`、`expected_revision`、`requirement` | 重写需求文档；清空确认；状态回 `requirement_draft`；`design_ready` 后拒绝 |
| `feature_requirement_confirm` | lead | `epic_id`、`expected_revision`、`verdict: 'confirm' \| 'changes'`、`answer` | 记录用户确认结论；`confirm` → `requirement_confirmed`；`changes` → 留在草稿并记下用户原话 |
| `feature_epic_design` | lead | `epic_id`、`expected_revision`、`design`、`test`、`tasks` | 校验后写 `design.md`/`test.md`、保存任务列表与 warnings，状态 → `design_draft`，**不建工单**；返回任务包/任务视图与 warnings |
| `feature_design_confirm` | lead | `epic_id`、`expected_revision`、`verdict: 'confirm' \| 'changes'`、`answer` | 记录用户的设计结论：`confirm` → 校验文档后进入 `design_ready` 并创建 N 张任务工单；`changes` → 留在 `design_draft`，等待再次 `feature_epic_design` |
| `feature_epic_abort` | lead | `epic_id`、`expected_revision`、`reason` | 终止任务包；级联终止所有未完成工单（同 `feature_abort` 语义），通知开发者停手 |

`feature_requirement_confirm` 与 `feature_design_confirm` 沿用现有 `feature_human_answer` 的信任模型：**主代理必须先通过 `ask_user`（或用户主动消息）拿到用户结论，再写入**；`answer` 必须引用用户原话，工具描述与 POLICY 都写明这一点。设计确认前不建工单。v1 不把两类确认放进面板人工队列（原因见第 17 节）。

核心调用示例：

```jsonc
// feature_epic_design
{
  "epic_id": "checklist-export",
  "expected_revision": 2,
  "design": "# 设计文档：清单导出\n\n## D1 数据模型\n...",
  "test": "# 测试文档：清单导出\n\n## T1 导出成功\n...",
  "tasks": [
    {
      "id": "api-model",
      "title": "导出任务的数据模型与迁移",
      "depends_on": [],
      "files": ["src/export/model.ts", "migrations/"],
      "acceptance": ["ExportJob 持久化字段完整", "迁移可回滚"],
      "requirement_refs": ["R1"],
      "design_refs": ["D1"],
      "test_refs": ["T1"]
    },
    {
      "id": "api-route",
      "title": "导出接口与轮询接口",
      "depends_on": ["api-model"],
      "files": ["src/export/api.ts", "src/routes/export.ts"],
      "acceptance": ["POST /api/export 返回 job id", "非成员返回 403"],
      "requirement_refs": ["R1", "R2"],
      "design_refs": ["D2"],
      "test_refs": ["T1", "T2"]
    }
  ]
}
```

### 7.2 修改的工具

| 工具 | 变化 |
|---|---|
| `feature_get` | 返回任务包摘要：`epic: { id, title, status, taskId, dependsOn, docs, requirementRefs, designRefs, testRefs, blockedBy, designConfirmedAt }`；开发/验收者据此拿到三份文档的绝对路径；`design_draft` 时任务尚未建单，`blockedBy` 为 `[]` |
| `feature_list` | 增加 `epic_id?` 过滤；列表项带 `epicId`、`taskId` |
| `feature_dispatch` | 第 6.2 节门禁；`role=developer` 时检查依赖与文档哈希；返回阻塞信息 |
| `feature_claim` | 非 lead 领取任务工单时同样过第 6.2 节门禁 |
| `feature_submit` | 任务工单必填 `test_report: [{ id, result, evidence }]`；校验覆盖所有 `testRefs`，额外 id 必须存在于测试文档；存入 submission |
| `feature_accept` | 任务工单必填 `evidence`（逐条对应三份文档的验收依据）；校验最新 submission 的 `testReport` 存在且全部 `pass`；记录 `acceptanceEvidence` |
| `feature_reject` | 新增 `doc_failures?: [{ doc, ref, evidence }]`；`failed` 与 `doc_failures` 至少一个非空；任务工单校验 ref 存在于对应文档 |
| `feature_release_status` | 支持 `epic_id?` 过滤；返回 `epics` 摘要（状态、未合并任务） |
| `feature_config` | 不变 |

> 实现位置：`lib/docs.js`（文档存储/哈希/条目 id）、`lib/epic.js`（任务包纯逻辑/拆分校验/门禁/状态）、`lib/board.js`（工单 v2 字段、测试报告与文档失败校验、状态机接入）、`service.js`（Host API、文档校验、建单、通知、`/api/epic-doc`）、`tools.js`（8 个新工具与 POLICY）、`client.js`（任务包卡片与文档查看）。

新增错误码：

| 错误码 | 触发 |
|---|---|
| `epic-not-found` | epic id 不存在 |
| `epic-not-confirmed` | 未确认需求就调用 `feature_epic_design`，或在非 `requirement_draft` 重复确认需求 |
| `epic-not-ready` | 任务包还没到 `design_ready` 就派发/领取任务工单（含 `design_draft`） |
| `design-not-ready` | 不在 `design_draft` 时调用 `feature_design_confirm` |
| `epic-locked` | `design_ready` 之后改文档/改任务 |
| `epic-terminal` | 已 `done`/`aborted` 的任务包再次终止 |
| `task-invalid` | 任务列表为空、任务 id 非法/重复、缺标题等 |
| `task-acceptance-required` | 任务没有验收标准 |
| `doc-ref-unknown` | 任务引用了文档里不存在的条目 id，或缺少某类条目引用 |
| `task-cycle` / `task-dependency-unknown` | 任务依赖非法 |
| `ticket-id-conflict` | 任务生成的工单 id 与已有工单冲突 |
| `doc-missing` / `doc-id-duplicate` / `doc-modified` | 文档缺失 / 条目 id 重复 / 文件 sha256 与记录不一致 |
| `dependencies-open` / `dependency-aborted` | 依赖未合并 / 已终止 |
| `test-report-required` / `test-report-invalid` / `test-report-unknown` / `test-report-incomplete` / `test-not-passed` | 提交或验收时的测试报告问题 |
| `accept-evidence-required` | 任务工单验收没给三文档证据 |
| `doc-failure-unknown` | `doc_failures` 引用了不存在的文档条目 |
| `answer-required` / `verdict-invalid` | 确认没有用户原话 / verdict 不是 `confirm` 或 `changes` |

---

## 8. 关键时序

### 8.1 需求确认（第一道人工门禁）

```
lead   feature_epic_create { title, requirement }
       → epic.status = requirement_draft, revision 1, requirement.path/hash
lead   展示需求文档（正文/路径/摘要）并用 ask_user 提问：
       "需求文档是否确认？" 选项 ["确认，进入详细设计", "需要修改"]
user   "确认"
lead   feature_requirement_confirm { epic_id, expected_revision: 1, verdict: "confirm", answer: "确认" }
       → requirement.confirmedAt/confirmedBy/confirmedAnswer, status = requirement_confirmed, revision 2
```

用户要求修改时：

```
lead   feature_requirement_confirm { ..., verdict: "changes", answer: "R2 还要加管理员" }
       → status 仍是 requirement_draft，历史记下用户原话
lead   feature_requirement_update { epic_id, expected_revision, requirement: 新正文 }
       → version+1, sha256 更新, revision+1, 确认信息清空
       → 注意：requirement_update 会清空需求确认；设计确认前（design_draft）改需求会回到 requirement_draft
lead   重新 ask_user → 再次 confirm
```

### 8.2 设计与设计确认（第二道人工门禁）

```
lead   feature_epic_design { epic_id, expected_revision, design, test, tasks }
       → 校验任务图/条目引用
       → 写 design.md、test.md，保存 tasks 与 warnings
       → epic.status = design_draft（不建任何工单）
       → 返回 { epic, warnings: [...] }
lead   展示三份文档与任务拆分，用 ask_user 询问设计确认（确认 / 需要修改）
user   "需要修改"
lead   feature_design_confirm { epic_id, expected_revision, verdict: "changes", answer: "..." }
       → 留在 design_draft；历史记录用户原话
lead   feature_epic_design { ... 修订后的 design/test/tasks }   // design_draft 可反复修订，文档 version+1
lead   再次 ask_user → feature_design_confirm { verdict: "confirm", answer: "确认设计" }
       → 校验三份文档当前哈希
       → epic.design.confirmedAt/confirmedBy/confirmedAnswer, epic.status = design_ready
       → 此时才为每个 task 建一张 ticket：
           id = `${epic.id}-${task.id}`（确定性；冲突在拆分时已报 ticket-id-conflict）
           phase = specified, revision = 1
           acceptance = task.acceptance（criterionId 生成稳定 id）
           files = task.files, epicId, taskId, dependsOn = task.depends_on
           docs = 三份文档快照 { path, version, sha256 }
           taskRefs / docIds = 任务的三类引用与文档条目集合
       → 返回 { epic, tickets: [...], lead: [...] }
```

### 8.3 并行开发与三文档验收

```
lead   feature_dispatch { ticket_id: "checklist-export-api-model" }   // 无依赖，直接派
lead   feature_dispatch { ticket_id: "checklist-export-api-route" }   // 若依赖未 merged → dependencies-open
developer（api-model）
       读 ticket.docs 指向的三份文档 + feature_get
       在 worktree 实现 → 跑测试 → feature_submit {
         expected_revision, summary, self_test,
         test_report: [{ id: "T1", result: "pass", evidence: "npm test -- export → 12 passed" }]
       }
       → 插件 commit worktree → 自动启动/唤醒 reviewer（现有行为）
reviewer（api-model）
       feature_get → 读三份文档、看 diff、核对 test_report / 必要时复跑测试
       → feature_accept { expected_revision, evidence: "requirement: R1 ...; design: D1 ...; test: T1 pass ..." }
       或 feature_reject { expected_revision, failed: [...], doc_failures: [{ doc: "design", ref: "D1", evidence: "..." }], evidence }
       → 打回唤醒原开发者（同 worktree），或 accepted 通知主代理合并
lead   feature_merge { ticket_id: "checklist-export-api-model", expected_revision }
       → merged；此时 api-route 的依赖满足，可以派发
lead   feature_dispatch { ticket_id: "checklist-export-api-route" }
       → 新 worktree 从当前 integrationBranch 拉出，天然包含前置任务已合并的提交
```

### 8.4 合并与收尾

- 每张任务工单仍走现有 `feature_merge`：进程内单写者串行、`--no-ff`、冲突 `merge --abort` 并转人工、失败回 `accepted`。
- 最后一张工单 `merge_ok` 后，若该任务包所有工单都是 `merged`：`epic.status = done`，在结果的 `lead` 里给主代理一条消息「任务包完成，请按测试文档执行集成验证并调用 `feature_release_status`」。
- `feature_release_status` 返回任务包摘要、所有工单的合并提交、MR 材料。

---

## 9. 验收规则（三文档）

任务工单的验收 = **验收标准** + **三份文档**，缺一不可。

### 9.1 提交（`feature_submit`）

任务工单（`ticket.epicId != null`）必填 `test_report`：

```jsonc
"test_report": [
  { "id": "T1", "result": "pass", "evidence": "命令 + 输出摘要" },
  { "id": "T2", "result": "fail", "evidence": "403 用例返回 200" }
]
```

- 必须覆盖 `task.testRefs` 中每一项，恰好一次；
- 额外 id 允许，但必须在测试文档存在；
- `result` 只能是 `pass | fail | not-run`；`evidence` 非空；
- 存入 `submissions[].testReport`，出现在 `view.lastSubmission` 里。

### 9.2 验收（`feature_accept`）

`feature_accept` 在任务工单上要求：

1. 三份文档当前 sha256 与 `ticket.docs` 一致（`doc-modified` 则拒绝）；
2. 最新 submission 有完整 `testReport`，且每个条目 `result === 'pass'`，否则 `test-not-passed`；
3. 本次验收带非空 `evidence` 字符串，按固定格式逐项说明：

   ```
   requirement: R1 满足（导出行数与列表一致）；R2 满足（非成员 403）
   design: D1 字段与设计一致；D2 路由与幂等语义一致
   test: T1 pass（12 passed）；T2 pass（403）
   ```

4. 所有 `acceptance` 标准 id 通过（验收者自行判断，证据写在 `evidence` 中）。

通过后记录 `acceptanceEvidence = { evidence, by, at }`。

### 9.3 打回（`feature_reject`）

原有 `failed`（验收标准 id）继续保留；新增 `doc_failures`：

```jsonc
"doc_failures": [
  { "doc": "design", "ref": "D2", "evidence": "实现用了 GET 立即返回结果，与设计的分步轮询不符" },
  { "doc": "test",  "ref": "T2", "evidence": "403 用例失败" }
]
```

规则：

- `failed` 与 `doc_failures` 至少一个非空（非任务工单仍只认 `failed`）；
- `doc` 是 `requirement | design | test`；`ref` 必须存在于该文档提取出的 id 集合；`evidence` 非空；
- 打回通知里同时列出验收标准失败项和文档失败项；
- 打回后仍走现有 `changes_requested` → 唤醒原开发者同一 worktree。

### 9.4 集成验收

每个任务的 worktree 只覆盖自己的测试。**全部任务合并后**，主代理（或指定验收者）在集成分支/集成 worktree 上按测试文档执行跨任务用例；这是多 worktree 方案的必要补充。v1 不新增状态机阶段，作为 `feature_release_status` 之前的人工/主代理步骤；测试文档里可以约定集成测试条目（不挂到单个 `testRefs` 上）。

---

## 10. 并发与 worktree 策略

结论：**一个任务 = 一张工单 = 一个分支 + 一个 worktree**，worktree 粒度跟随「可独立验收/合并的交付单元」，而不是智能体数量。

| 场景 | 做法 |
|---|---|
| 任务无依赖 | `feature_dispatch` 并行派发；各自 worktree 从当时的 `integrationBranch` 拉出 |
| 任务有依赖 | 等依赖工单 `merged` 后再派发；新 worktree 从已包含前置提交的集成分支拉出 |
| 只读辅助（`feature_delegate` general/search） | 不给 worktree，跑在会话工作区（现状不变） |
| 两个任务文件高度重叠 / 强耦合 | 设计时合并成一个任务（一张工单一个 worktree），或加依赖串行；`overlapping-scope` 警告提示 |
| 并行数 | 只受依赖图与资源限制；合并仍是单写者串行 |

仍要遵守的边界：

- worktree 只隔离文件，不隔离端口/数据库/构建缓存；并行测试时要给每个 worktree 分配独立资源。
- 并行分支最终串行合并，可能有冲突；冲突仍按现有方式 `merge --abort` 并转人工队列。
- 不提供「共享工作区多智能体同时写」模式：现有 `feature_submit` 的 `git add -A`、owner 归属、reviewer diff 边界都依赖「一个 worktree 只有一个写者」。

---

## 11. 提示词与 POLICY

`tools.js` 的 `POLICY` 增加一段：

- 何时用任务包（三文档 + 拆任务 + 并行）vs 单工单（小改动）；
- 需求必须先 `ask_user` 拿到用户确认，再 `feature_requirement_confirm`；
- 设计/测试文档与任务拆分先经 `feature_epic_design` 写入 `design_draft`，再用 `ask_user` 让用户确认设计，最后 `feature_design_confirm`；**设计确认前绝不 `feature_dispatch`**（此时也还没有工单）；用户要改设计就再调 `feature_epic_design` 修订后重新确认；
- 设计拆任务：任务 = 可独立合并的切片，声明 `depends_on`、写域、三类条目引用；
- 设计确认后一次性派发所有无依赖任务，之后不轮询，等通知；
- 验收/开发必须读 ticket.docs 指向的三份文档；提交带 `test_report`；验收带三文档 `evidence`。

子智能体提示词（`service.js` 的 `developerPrompt` / `reviewerPrompt`）在 `ticket.docs != null` 时追加：

```
Documents (read these before starting):
- requirement: <path> (vN, sha256 ...)
- design: <path>
- test: <path>
Your task refs: requirement R1,R2; design D2; test T1,T2.
```

开发者追加：`Run every test in test_refs and pass test_report in feature_submit.`
验收者追加：`Judge acceptance criteria, requirement refs, design refs and test refs. feature_accept needs evidence covering all three documents; feature_reject may add doc_failures.`
这些追加只在任务包工单（`ticket.docs != null`）上出现；旧单工单流程的提示词保持不变。

---

## 12. 面板与 API

- `panelPayload` 增加 `epics`：本会话任务包的 `{ id, title, status, revision, requirement/design/test 元数据, tasks: [{ id, title, ticketId, ticketPhase, dependsOn, blockedBy, refs }], warnings, abortReason }`；工单额外带 `epicId/taskId/dependsOn/docs/taskRefs/acceptanceEvidence/blockedBy`。
- 看板顶部（工单分组之上）显示任务包卡片：
  - 状态徽标（需求草稿 / 需求已确认 / 设计待确认 / 设计已确认 / 已完成 / 已终止）；
  - 三份文档的版本与路径，点击通过 `/api/epic-doc` 看正文；
  - 任务列表：任务 id、标题、对应工单阶段、依赖与 `blocked by` 列表；
  - 拆任务 warnings 与「确认在对话中完成」提示。
- 新增 `GET /omniagent/api/epic-doc?epicId=&doc=requirement|design|test`：返回 `{ content, version, sha256, path, stale, confirmedAt }`（loopback，与现有面板接口同门禁）。`stale=true` 表示磁盘文件与记录哈希不一致；文档缺失等错误走统一 HTTP 错误响应。
- 任务工单行上显示 `epicId/taskId` 和依赖阻塞信息；打回/验收的文档失败项在行内展开显示。
- v1 需求确认与设计确认都在对话里完成（`ask_user` + 对应工具），面板只读展示状态与文档，**不加确认按钮**，也不为此新增向 root 会话发消息的机制。

---

## 13. 兼容与迁移

- `BOARD_VERSION` 1 → 2。`loadBoard` 读 v1 文件时补 `epics: {}`，为旧工单补 `epicId: null`、`taskId: null`、`dependsOn: []`、`docs: null`；无需手工迁移。
- `feature_specify` 及全部旧工单流程行为不变（`epicId == null` 走旧规则）。
- `view` 新增字段只增不改；客户端对缺失字段做空值兜底。
- `.omniagent/specs/` 在既有排除目录内，不产生 `git status` 噪声。
- 现有测试的断言（票数、阶段、通知、合并）不受影响；新增断言覆盖第 15 节。

---

## 14. 边界与限制

- 一个任务包绑定一个仓库/一个会话；不支持跨仓库、跨会话任务包。
- `design_ready` 之后设计/测试文档不可改；要改就 `feature_epic_abort` 后重建。确认设计前（`design_draft`）可以反复用 `feature_epic_design` 修订；执行中（`design_ready` 之后）的设计变更/任务重规划仍列为后续。
- 测试结果由开发者报告、验收者复核，不是独立测试运行器的证明；测试证据可信度依赖验收者复跑。
- 文档文件被外部手工改动会被哈希校验拒绝；v1 不支持「外部编辑后同步」，需要走工具重写（仅限 `design_ready` 之前的需求/设计/测试文档；`design_ready` 后只能终止任务包）。
- 依赖只在同一任务包内；没有跨任务包依赖和全局调度器。
- 合并冲突、投递失败、人工队列等既有边界不变。
- 任务包的「完成」只表示所有任务工单 `merged`；集成测试是否执行不由状态机强制（9.4 是流程约定）。
- 面板 v1 不含需求/设计确认按钮；两类确认都走对话 `ask_user` + 工具落库。

---

## 15. 测试计划与已实现测试（`npm test`，node --test）

已实现 `test/epic.test.mjs`（文档/任务包单元测试 7 项）、`test/tools.test.mjs` 增加端到端流程与文档接口 3 项；`npm test` 共 66 项通过。

| 类别 | 用例 |
|---|---|
| 文档 | 原子写、sha256、`docIds` 提取 requirement/design/test；重复 id；磁盘被改后 `doc-modified` |
| Epic 纯逻辑（`lib/epic.js`） | 建包/更新需求/确认/设计草稿/设计确认/终止；CAS 冲突；`design_ready` 后锁定；设计确认前可修订；确认信息清空；历史记录 |
| 设计确认门禁 | `feature_epic_design` 前必须确认需求；`design_draft` 不建任何工单；`verdict=changes` 留在 `design_draft` 且无工单；修订后再确认才建单；`design_ready` 后拒绝改文档 |
| 任务图校验 | 重复任务 id；未知依赖；环；缺 refs；缺 acceptance；工单 id 冲突；警告：未覆盖条目、重叠写域 |
| 建单 | 每个 task 生成工单：确定性 id、acceptance 稳定 id、`epicId/taskId/dependsOn/docs/taskRefs/docIds`；任务包/工单映射一致 |
| 门禁 | 依赖未 merged 不能 dispatch；依赖 aborted 报错；文档哈希不符拒绝；`design_ready` 前不能派发 |
| 测试与验收 | `feature_submit` 缺 `test_report` 拒绝；覆盖不全/重复/未知 id 拒绝；`feature_accept` 非全 pass 拒绝；缺 `evidence` 拒绝；`feature_reject` 的 `doc_failures` 校验 |
| 完成 | 最后一张工单 merge 后 epic `done` 并给 lead 消息；`epic_abort` 级联终止未完成工单并通知开发者 |
| 兼容 | v1 board 加载、旧工单流程回归、`feature_specify` 不变 |
| 工具 | 8 个新工具注册与 lead-only 约束；旧工具的新参数；`feature_get` 返回 epic 摘要 |
| 面板 | payload 带 epics；任务包卡片渲染（状态、任务、依赖、warnings、本地化键一致） |

---

## 16. 实现任务拆分

下面是按本次设计文档拆出来的实现任务（也是本设计「设计文档直接分任务」的一个示例）。

| # | 任务 | 产出 | 依赖 | 验收要点 |
|---|---|---|---|---|
| 1 | `docs` 文档存储与解析 | 新增 `lib/docs.js`：规格路径、原子写、sha256、`docIds`、校验 | — | 单测覆盖写/校验/提取/失配 |
| 2 | `epic-core` 任务包纯逻辑 | 新增 `lib/epic.js`：建包、需求更新/确认、`designDraft`/`confirmDesign`（设计确认门禁）、任务图校验、终止、完成判定、view | 1 | 单测覆盖状态、CAS、任务图、警告、设计确认前后行为 |
| 3 | `board-integration` 工单集成 | `lib/board.js`：v2 迁移、工单新字段、依赖门禁、submit/accept/reject 新规则、view/release | 2 | 单测覆盖门禁与验收规则 |
| 4 | `service-api` Host 接口 | `service.js`：epic API 方法、文档校验接入、设计确认时建单、panel payload、`/api/epic-doc`、迁移加载 | 2, 3 | 集成测试覆盖接口、设计门禁与文档哈希 |
| 5 | `tools-policy` 工具与策略 | `tools.js`：8 个新工具（含 `feature_design_confirm`）、修改的参数、POLICY、prompts | 4 | tools 测试：注册、参数、lead-only |
| 6 | `panel` 看板展示 | `client.js`：任务包卡片、依赖展示、文档查看 | 4 | client 测试：渲染与接口 |
| 7 | `regression` 回归与文档 | 测试补齐、README/ARCHITECTURE 更新 | 3–6 | `npm test` 全绿（66 项） |

> 依赖关系：1 → 2 → 3 → 4 → 5/6 → 7。所有任务写域清晰；5 和 6 在 4 完成后可并行。

---

## 17. 后续可选项

- **面板直接确认需求**：需要给任务包加人工队列条目，并解决「面板决定后唤醒 root 会话」——现有 `subagents.sendMessage` 要求 sender ≠ target，面板没有可用 sender；可以复用 ticket 人工队列的唤醒路径，或在 Host 增加主动起 turn 的接口。
- **面板直接确认设计**：把设计确认也做成面板人工队列条目（与需求确认共用唤醒 root 会话的机制），目前设计确认已在对话中通过 `ask_user` + `feature_design_confirm` 实现。
- **集成测试门禁**：全部合并后新增 `feature_epic_verify`，记录集成测试证据，`done` 改为需证据。
- **设计变更 / 任务重规划**：允许在任务执行中更新任务包并保留版本，自动作废/迁移受影响工单。
- **独立测试者角色**：由测试子智能体写测试文档或执行测试报告，而不是开发者自报。
- **工作区成本优化**：共享依赖缓存、按任务复用 worktree 池（同一任务返工复用已存在）。
