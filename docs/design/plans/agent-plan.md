# Agent 模块（agent）实施计划

> **供 agentic worker 使用：** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development 或 superpowers:executing-plans，按任务逐项执行本计划。步骤使用 `- [ ]` 复选框跟踪。
>
> **文档性质：** 本计划书只描述设计、接口契约、数据库模型与实施步骤，不包含可执行源码；实际编码在后续实施阶段按本计划执行。

**Goal:** 给 Agent 模块 10 个接口补齐接口级权限校验（含控制类与发布类特殊动作）；前端 Agent 页面按权限显隐入口与操作按钮。

**Architecture:** `src/modules/agent/api.py` 每个路由注入 `Depends(require(Perm.XXX))`：
- 常规 CRUD：`agent:read/create/update/delete`
- 启停控制：`agent:control`
- 发布/回滚：`agent:publish`
- 版本列表：`agent:read`

前端菜单入口需 `agent:read`；按钮按各自权限码显隐；后端为唯一安全边界。

**Tech Stack:** FastAPI、SQLAlchemy 2.0 async、Pydantic v2、pytest + pytest-asyncio。

**Spec:** `docs/prd/PROJECT_SPEC_V2.md`（重点：3.3 agent、5 章 agent、6.2、8.1#4）

**依赖计划：** `core-authz-plan.md`、`scripts-plan.md`
**被依赖计划：** `frontend-plan.md`

---

## Global Constraints（全局约束）

- 前后端分离；API 前缀 `/api/v1`，路径保持 `/agents`。
- 权限码只引用 `Perm` 常量。
- 特殊动作独立权限码：`agent:control`（start/stop）、`agent:publish`（publish/rollback）。
- 不新增表、不改表结构；沿用现有 `agents`、`agent_versions` 及 `config` JSON 字段。
- 本期不做数据行级权限：持 `agent:read` 可看全部 Agent，不区分创建者。
- `is_superuser` 不对应 Agent 字段；`created_by` 是现有字符串列，本期不改类型。
- 不新写测试代码以外的业务功能；本计划不编写可执行源码。

## Review Focus

1. **控制与发布混用同一权限**：启停用 `agent:control`，发布/回滚用 `agent:publish`；operator 仅有 `agent:control`，不能发布/回滚；测试要覆盖交叉场景。
2. **operator 看不到删除按钮但能直接调接口**：`DELETE /agents/{id}` 必须 40301，前端隐藏只是体验。
3. **版本列表误用写权限**：`GET /agents/{id}/versions` 需 `agent:read`，不是 `agent:publish` 或 `agent:control`。
4. **路由冲突**：`/{agent_id}` 与 `/{agent_id}/versions`、`/start`、`/stop`、`/publish`、`/rollback` 共存，依赖补全不得改变路由匹配顺序。
5. **发布/回滚的事务一致性**：发布创建 `AgentVersion` 并更新 `Agent.version`；回滚按 `version_id` 切换 `is_current`；失败时不留下半状态。
6. **模型被删除后的 Agent**：`model_id` 为 NULL 仍需能读/更新；权限补全不应引入对模型存在性的新校验。
7. **列表接口 N+1**：`GET /agents` 返回分页列表，不逐行加载 `versions`；SQL 条数与 `page_size` 无关。
8. **不存在的 Agent**：`GET/PUT/DELETE/start/stop/publish/rollback/versions` 对无效 id 应返回业务错误而不是 500。
9. **状态语义**：`agent:control` 的 start/stop 不应被 `agent:update` 替代；`agent:update` 不能直接改 status（若现实现允许，需要记录现状，不在本期改业务规则）。
10. **权限码映射完整**：10 个路由恰好命中 10 条映射，覆盖测试映射表与规格第五章一致。

---

## 一、模块现状与接口清单

### 1.1 现有接口（10 个）

| # | 方法与路径 | 当前处理 | 目标权限码 |
|---|-----------|----------|-----------|
| 1 | `POST /api/v1/agents` | 无认证 | `agent:create` |
| 2 | `GET /api/v1/agents` | 无认证 | `agent:read` |
| 3 | `GET /api/v1/agents/{agent_id}` | 无认证 | `agent:read` |
| 4 | `GET /api/v1/agents/{agent_id}/versions` | 无认证 | `agent:read` |
| 5 | `PUT /api/v1/agents/{agent_id}` | 无认证 | `agent:update` |
| 6 | `DELETE /api/v1/agents/{agent_id}` | 无认证 | `agent:delete` |
| 7 | `POST /api/v1/agents/{agent_id}/start` | 无认证 | `agent:control` |
| 8 | `POST /api/v1/agents/{agent_id}/stop` | 无认证 | `agent:control` |
| 9 | `POST /api/v1/agents/{agent_id}/publish` | 无认证 | `agent:publish` |
| 10 | `POST /api/v1/agents/{agent_id}/rollback` | 无认证 | `agent:publish` |

### 1.2 角色权限矩阵（本模块）

| 角色 | read | create | update | delete | control | publish |
|------|------|--------|--------|--------|---------|---------|
| admin | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| developer | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| operator | ✅ | — | — | — | ✅ | — |
| viewer | ✅ | — | — | — | — | — |

### 1.3 现有 schema

- `AgentCreate`：`name`、`description`、`type`、`model_id`、`config`（`AgentConfigSchema`：model/prompt/rag/tools/advanced）
- `AgentUpdate`：字段均可选
- `AgentRead`：`id`、`name`、`description`、`type`、`status`、`model_id`、`config`、`success_rate`、`call_count_7d`、`version`、`created_by`、`created_at`、`updated_at`
- `AgentVersionRead`：`id`、`agent_id`、`version`、`config`、`changelog`、`is_current`、`published_by`、`published_at`
- `PublishRequest`：`changelog`
- `RollbackRequest`：`version_id`

---

## 二、数据库设计

本模块不新增表，不修改表结构。涉及 `agents`、`agent_versions`，逻辑引用 `models`。

### 2.1 概念模型（类图）

```mermaid
classDiagram
    class Agent {
      +int id
      +string name
      +string description
      +string type
      +string status
      +int model_id
      +json config
      +decimal success_rate
      +int call_count_7d
      +string version
      +string created_by
    }
    class AgentVersion {
      +int id
      +int agent_id
      +string version
      +json config
      +string changelog
      +bool is_current
      +string published_by
      +datetime published_at
    }
    class LLMModel {
      +int id
      +string name
      +string model_id
    }
    Agent "1" --> "*" AgentVersion : 版本快照
    LLMModel "0..1" <-- "*" Agent : 绑定模型
```

**逻辑引用（无物理外键）：** Agent 的 `config.prompt.promptTemplateId`、`config.rag.knowledgeBaseIds`、`config.tools.toolIds` 仅存于 JSON，不建立外键或级联；V2 不改变。

### 2.2 物理模型（ER 模型）

```mermaid
erDiagram
    models ||--o{ agents : "model_id"
    agents ||--o{ agent_versions : "agent_id"

    agents {
        bigint id PK
        varchar(200) name
        text description
        varchar(50) type
        varchar(50) status
        bigint model_id FK
        json config
        decimal(5,2) success_rate
        int call_count_7d
        varchar(50) version
        varchar(100) created_by
        datetime created_at
        datetime updated_at
    }
    agent_versions {
        bigint id PK
        bigint agent_id FK
        varchar(50) version
        json config
        varchar(500) changelog
        boolean is_current
        varchar(100) published_by
        datetime published_at
        datetime created_at
        datetime updated_at
    }
```

**约束与规则：**
- `agents.model_id` 可空，外键 `ON DELETE SET NULL`。
- `agent_versions.agent_id` 外键 `ON DELETE CASCADE`。
- 版本关系 `Agent.versions` 按 `AgentVersion.id desc` 排序、`cascade="all, delete-orphan"`。
- 同一 Agent 的 `agent_versions` 中最多一个 `is_current=True`（由 service 维护，非数据库唯一约束）。
- `agents.version`、`agent_versions.version` 为语义化字符串（如 `v1.0`、`v0.1`）。
- 不新增 `owner_id` 归属字段（V2 不做行级权限）。

---

## 三、接口契约

### 3.1 受保护接口与依赖

| 接口 | 依赖 |
|------|------|
| `POST /api/v1/agents` | `require(Perm.AGENT_CREATE)` |
| `GET /api/v1/agents` | `require(Perm.AGENT_READ)` |
| `GET /api/v1/agents/{agent_id}` | `require(Perm.AGENT_READ)` |
| `GET /api/v1/agents/{agent_id}/versions` | `require(Perm.AGENT_READ)` |
| `PUT /api/v1/agents/{agent_id}` | `require(Perm.AGENT_UPDATE)` |
| `DELETE /api/v1/agents/{agent_id}` | `require(Perm.AGENT_DELETE)` |
| `POST /api/v1/agents/{agent_id}/start` | `require(Perm.AGENT_CONTROL)` |
| `POST /api/v1/agents/{agent_id}/stop` | `require(Perm.AGENT_CONTROL)` |
| `POST /api/v1/agents/{agent_id}/publish` | `require(Perm.AGENT_PUBLISH)` |
| `POST /api/v1/agents/{agent_id}/rollback` | `require(Perm.AGENT_PUBLISH)` |

### 3.2 行为约定

- 所有接口越权统一 HTTP 200 + `code=40301`。
- `GET /agents` 列表返回 `PageResult[AgentRead]`，SQL 条数与分页大小无关。
- `publish` / `rollback` 涉及版本切换时保持现有业务逻辑；权限补全只加依赖，不改业务规则。
- `start` / `stop` 返回更新后的 `AgentRead`；不要求写 `AgentVersion`。
- 不存在 Agent 时返回现有业务错误；测试记录实际 code 并保证稳定。
- 发布/回滚/启停操作建议写 loguru 应用日志（操作者、agent_id、动作），便于排查；不落库。

### 3.3 操作日志（可选但纳入本模块任务）

- `agent:control`（start/stop）与 `agent:publish`（publish/rollback）成功后写 info 日志：操作者 ID/用户名、agent_id、动作、版本号（如有）。
- 越权请求由核心 `require()` 统一记 warning。

---

## 四、UI 页面设计

### 4.1 页面清单

| 路由 | 页面 | 说明 |
|------|------|------|
| `/agents` | `app/src/pages/agent/List.tsx` | 列表、搜索、分页 |
| `/agents/create`、`/agents/:id/edit` | `Create.tsx` | 表单创建/编辑 |
| `/agents/:id` | `Detail.tsx` | 详情、状态与配置 |
| `/agents/:id/versions` | `Versions.tsx` | 版本列表、发布/回滚 |
| `/agents/:id/test` | `Test.tsx` | 对话测试（前端演示，无 V2 后端权限码） |
| `/agents/:id/monitor` | `Monitor.tsx` | 监控（无 V2 后端权限码） |

### 4.2 权限显隐矩阵

| 页面元素 | 所需权限码 | 无权限行为 |
|----------|-----------|-----------|
| 侧栏「Agent管理」入口 | `agent:read` | 不渲染 |
| 新建按钮 / 创建页提交 | `agent:create` | 隐藏按钮；直接访问创建页显示无权限提示 |
| 编辑按钮 / 编辑页提交 | `agent:update` | 隐藏 |
| 删除按钮 | `agent:delete` | 隐藏（operator 场景验收 8.1#4） |
| 启动/停止按钮 | `agent:control` | 隐藏 |
| 发布按钮 / 发布弹窗 | `agent:publish` | 隐藏 |
| 回滚按钮 | `agent:publish` | 隐藏 |
| 版本列表/查看历史 | `agent:read` | 无 read 菜单已不可见 |
| 测试/监控入口 | `agent:read`（沿用模块可见性） | 无额外权限码 |

> operator 登录后：可见 Agent 列表、可启停，不显示新建/编辑/删除/发布/回滚按钮；直接 `DELETE /agents/{id}` 返回 40301。

### 4.3 交互约定

- 列表操作按钮 hover 显示（设计系统约定），但权限过滤先于渲染。
- 危险操作（删除、回滚）弹确认框；确认后若返回 40301，弹「无权限执行此操作」，保留当前列表数据不刷新。
- 启停状态刷新只更新对应行，不整页跳动。
- 静态原型：`docs/ui/v2_agents.html`。校对 operator 视角与 admin 视角的按钮差异说明；不新增移动端。

---

## 五、实施任务

### Task 1: Agent 接口权限补全

**Files:**
- Modify: `src/modules/agent/api.py`
- Test: `test/test_agent_authz.py`

**Interfaces:**
- Consumes: `src.core.authz.require`、`src.core.permissions.Perm`
- Produces: 10 个路由带 `__permission__`

- [ ] **Step 1: 写权限矩阵测试**
  - 用参数化测试覆盖 10 个路由 × 5 类身份（admin、developer、operator、viewer、无角色），断言：
    - 有码放行（业务成功或业务错误，不是 40301）；
    - 无码返回 `code=40301`；
    - 特别断言 operator：`GET /agents`、`POST /agents/{id}/start`、`POST /agents/{id}/stop` 放行；`POST /agents`、`PUT`、`DELETE`、`publish`、`rollback` 为 40301；
    - viewer：仅 `GET /agents`、`GET /agents/{id}`、`GET /agents/{id}/versions` 放行。
  - 断言列表接口 SQL 条数与 `page_size` 无关。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_agent_authz.py -v`
  - Expected: FAIL（无认证被放行）。

- [ ] **Step 3: 补依赖**
  - 按 3.1 表逐路由加 `require(Perm.XXX)`。
  - `publish`/`rollback` 路由参数体保持现有 schema。
  - 不改业务逻辑。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_agent_authz.py -v`
  - Expected: PASS。

- [ ] **Step 5: 更新覆盖测试映射表**
  - 增加 10 条 `(method, path)` 映射。

- [ ] **Step 6: 提交**
  - `git add src/modules/agent/api.py test/test_agent_authz.py test/test_permission_coverage.py`
  - `git commit -m "Agent模块：补齐接口级权限校验"`

---

### Task 2: 控制/发布操作日志与状态回归

**Files:**
- Modify: `src/modules/agent/service.py`
- Modify: `src/modules/agent/api.py`
- Test: `test/test_agent_actions.py`

**Interfaces:**
- Consumes: 依赖注入的当前用户、loguru
- Produces: start/stop/publish/rollback 日志；现有状态变更逻辑回归保护

- [ ] **Step 1: 写行为回归测试**
  - 场景：
    1. operator 启动 Agent → status 变为 `active`（按现有逻辑），日志含操作者与 agent_id；
    2. operator 停止 → status 变为 `inactive`（按现有逻辑）；
    3. developer 发布新版本 → 生成 `agent_versions` 记录，`is_current=True`，`agents.version` 更新，日志含版本号与操作者；
    4. 发布后再发布 → 旧版本 `is_current=False`；
    5. 回滚到指定 `version_id` → 对应版本为 current，`agents.version` 回退；
    6. 回滚不存在的 version_id → 业务错误，数据不变；
    7. 无 `agent:publish` 的 operator 调 publish/rollback → 40301 且不产生版本；
    8. 无 `agent:control` 的 viewer 调 start/stop → 40301 且状态不变。

- [ ] **Step 2: 运行测试确认失败或基线**
  - Run: `pytest test/test_agent_actions.py -v`
  - Expected: 权限相关断言失败；业务行为断言记录现状。

- [ ] **Step 3: 增加日志与操作者传参**
  - 在 start/stop/publish/rollback 成功后写 info 日志（operator id/username、agent_id、action、version）。
  - 不改变版本切换的业务结果；如发现现有 bug，仅记录，不扩大本期范围。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_agent_actions.py -v`
  - Expected: PASS。

- [ ] **Step 5: 提交**
  - `git add src/modules/agent/service.py src/modules/agent/api.py test/test_agent_actions.py`
  - `git commit -m "Agent模块：补充控制与发布操作日志"`

---

### Task 3: 前端 Agent 页权限显隐说明

**Files:**
- Modify: `docs/design/plans/frontend-plan.md`
- Read: `app/src/pages/agent/*.tsx`
- Read: `app/src/layouts/DashboardLayout.tsx`

**Interfaces:**
- Consumes: `/users/me` 的 `permissions`、权限码常量
- Produces: Agent 页面按钮显隐任务清单

- [ ] **Step 1: 盘点页面操作按钮**
  - 在 List、Create、Detail、Versions、Test、Monitor 中列出所有会调用写接口的按钮/表单提交点，逐一标注所需权限码（按 4.2 矩阵）。

- [ ] **Step 2: 写入前端计划**
  - 在 `frontend-plan.md` 的 Agent 页面任务中补充上述清单；标记「测试/监控无后端权限码，不做额外门槛」。
  - 校对 `docs/ui/v2_agents.html` 是否展示了删除/发布/启停操作，补充 operator 视角说明。

- [ ] **Step 3: 提交**
  - `git add docs/design/plans/frontend-plan.md`
  - `git commit -m "Agent模块：补充前端权限显隐清单"`

---

## 六、验收检查

| 验收项 | 方法 | 预期 |
|--------|------|------|
| 10 个接口带码 | 覆盖测试映射表 | 10 条全部匹配 |
| operator 启停 | operator 调 start/stop | 成功 |
| operator 删除 | operator 调 DELETE | 40301，数据不变 |
| operator 发布/回滚 | operator 调 publish/rollback | 40301，无新版本 |
| viewer 只读 | viewer 调 read 接口 | 成功 |
| 发布版本切换 | developer 发布/再发布 | 单一 current，version 正确 |
| 回滚 | 回滚到旧 version_id | current 与 agents.version 同步 |
| 无效 id | 各接口传不存在 id | 业务错误，非 500 |
| 列表性能 | SQL 计数 | 不随 page_size 增长 |
| 日志 | 启停/发布后查日志 | 含操作者、agent_id、版本 |
