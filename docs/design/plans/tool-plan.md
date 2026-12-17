# 工具模块（tool）实施计划

> **供 agentic worker 使用：** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development 或 superpowers:executing-plans，按任务逐项执行本计划。步骤使用 `- [ ]` 复选框跟踪。
>
> **文档性质：** 本计划书只描述设计、接口契约、数据库模型与实施步骤，不包含可执行源码；实际编码在后续实施阶段按本计划执行。

**Goal:** 给工具模块 8 个接口补齐接口级权限校验；启停使用 `tool:toggle`、调用测试使用 `tool:test`；前端工具页面按权限显隐。

**Architecture:** `src/modules/tool/api.py` 逐路由加 `Depends(require(Perm.XXX))`：CRUD 为 `tool:read/create/update/delete`，启用/禁用为 `tool:toggle`，测试为 `tool:test`。

**Tech Stack:** FastAPI、SQLAlchemy 2.0 async、Pydantic v2、pytest + pytest-asyncio。

**Spec:** `docs/prd/PROJECT_SPEC_V2.md`（重点：3.3 tool、5 章 tool、6.2）

**依赖计划：** `core-authz-plan.md`、`scripts-plan.md`
**被依赖计划：** `frontend-plan.md`

---

## Global Constraints（全局约束）

- 前后端分离；API 前缀 `/api/v1`，路径保持 `/tools`。
- 权限码只引用 `Perm` 常量。
- `tool:toggle` 覆盖 enable/disable 两个路由；`tool:test` 独立。
- 不新增表、不改表结构；沿用 `tools`。
- 本期不做行级权限；持 `tool:read` 可看全部工具。
- 不新增工具测试外部调用逻辑；测试接口保持现有返回结构。
- 本计划不编写可执行源码。

## Review Focus

1. **工具名重复**：`tools.name` 唯一；创建重复名返回业务错误，非 500。
2. **启用/禁用与 update 权限混淆**：持 `tool:update` 无 `tool:toggle` 调 enable/disable 必须 40301；operator 有 `tool:read`+`tool:toggle`，可启停但不能改配置。
3. **测试权限独立**：`tool:test` 仅 admin/developer；operator/viewer 调 test 40301。
4. **状态语义**：启用后 status=`enabled`，禁用后 `disabled`；对已是目标状态重复操作是否幂等按现状，测试记录基线。
5. **删除后状态**：删除工具后不再出现在列表；`tool_id` 无效返回业务错误。
6. **JSON 字段**：`config`、`function_definition` 存储 JSON，权限改造不改变其形态；不新增敏感信息暴露。
7. **列表 N+1**：工具无关联关系；确认列表 SQL 条数与 page_size 无关。
8. **工具测试调用**：保持现有 `ToolTestResponse` 结构；不得因权限改造引入外网依赖导致测试不稳定（mock 现有 service 行为）。
9. **计数/统计字段**：`call_count_7d`、`success_rate`、`avg_latency` 仅展示；V2 不实现真实统计。
10. **operator 启停日志**：记录操作者与 tool_id，便于追踪运营操作。
11. **启用/禁用路由顺序**：`/{tool_id}/enable`、`/{tool_id}/disable`、`/{tool_id}/test` 与 `/{tool_id}` 共存，不乱序。
12. **失败回滚**：测试调用失败不影响工具状态与配置。

---

## 一、模块现状与接口清单

### 1.1 现有接口（8 个）

| # | 方法与路径 | 当前处理 | 目标权限码 |
|---|-----------|----------|-----------|
| 1 | `POST /api/v1/tools` | 无认证 | `tool:create` |
| 2 | `GET /api/v1/tools` | 无认证 | `tool:read` |
| 3 | `GET /api/v1/tools/{tool_id}` | 无认证 | `tool:read` |
| 4 | `PUT /api/v1/tools/{tool_id}` | 无认证 | `tool:update` |
| 5 | `DELETE /api/v1/tools/{tool_id}` | 无认证 | `tool:delete` |
| 6 | `POST /api/v1/tools/{tool_id}/enable` | 无认证 | `tool:toggle` |
| 7 | `POST /api/v1/tools/{tool_id}/disable` | 无认证 | `tool:toggle` |
| 8 | `POST /api/v1/tools/{tool_id}/test` | 无认证 | `tool:test` |

### 1.2 角色权限矩阵

| 角色 | read | create | update | delete | toggle | test |
|------|------|--------|--------|--------|--------|------|
| admin | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| developer | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| operator | ✅ | — | — | — | ✅ | — |
| viewer | ✅ | — | — | — | — | — |

### 1.3 现有模型字段

- `Tool`：`name(unique)`、`description`、`type(builtin/http_api/custom_function)`、`status(enabled/disabled/error)`、`config(JSON)`、`function_definition(JSON)`、`call_count_7d`、`success_rate`、`avg_latency`、`created_by`。

---

## 二、数据库设计

本模块不新增表，不修改表结构。涉及 `tools`。

### 2.1 概念模型（类图）

```mermaid
classDiagram
    class Tool {
      +int id
      +string name
      +string description
      +string type
      +string status
      +json config
      +json function_definition
      +int call_count_7d
      +decimal success_rate
      +int avg_latency
      +string created_by
    }
```

### 2.2 物理模型（ER 模型）

```mermaid
erDiagram
    tools {
        bigint id PK
        varchar(200) name UK
        text description
        varchar(50) type
        varchar(50) status
        json config
        json function_definition
        int call_count_7d
        decimal(5,2) success_rate
        int avg_latency
        varchar(100) created_by
        datetime created_at
        datetime updated_at
    }
```

**规则：**
- `tools.name` 唯一。
- 无外键关系；Agent 的 `config.tools.toolIds` 为 JSON 逻辑引用，V2 不建外键。
- `status` 默认 `disabled`。
- `config`/`function_definition` 为 JSON 可空。

---

## 三、接口契约

### 3.1 受保护接口与依赖

| 接口 | 依赖 |
|------|------|
| `POST /api/v1/tools` | `require(Perm.TOOL_CREATE)` |
| `GET /api/v1/tools` | `require(Perm.TOOL_READ)` |
| `GET /api/v1/tools/{tool_id}` | `require(Perm.TOOL_READ)` |
| `PUT /api/v1/tools/{tool_id}` | `require(Perm.TOOL_UPDATE)` |
| `DELETE /api/v1/tools/{tool_id}` | `require(Perm.TOOL_DELETE)` |
| `POST /api/v1/tools/{tool_id}/enable` | `require(Perm.TOOL_TOGGLE)` |
| `POST /api/v1/tools/{tool_id}/disable` | `require(Perm.TOOL_TOGGLE)` |
| `POST /api/v1/tools/{tool_id}/test` | `require(Perm.TOOL_TEST)` |

### 3.2 行为与日志

- 越权统一 40301。
- 创建/更新/删除/启停/测试成功写 info 日志（操作者、tool_id、动作、结果状态）；不记录 config 内容或密钥。
- 测试失败记录 warning，不影响工具状态。

---

## 四、UI 页面设计

### 4.1 页面清单

| 路由 | 页面 |
|------|------|
| `/tools` | `app/src/pages/tool/List.tsx` |
| `/tools/create` | `Create.tsx` |
| `/tools/:id` | `Detail.tsx` |

### 4.2 权限显隐

| 页面元素 | 所需权限码 | 无权限行为 |
|----------|-----------|-----------|
| 侧栏「工具管理」入口 | `tool:read` | 不渲染 |
| 新建工具按钮/提交 | `tool:create` | 隐藏 |
| 编辑按钮/提交 | `tool:update` | 隐藏 |
| 删除按钮 | `tool:delete` | 隐藏 |
| 启用/禁用开关或按钮 | `tool:toggle` | 隐藏或禁用 |
| 调用测试按钮 | `tool:test` | 隐藏 |

- operator 视角：可看列表/详情、可启停；不能新建/编辑/删除/测试。
- 40301 提示「无权限执行此操作」，留在当前页。
- 静态原型：`docs/ui/v6_tools.html`；校对 operator 视角说明。

---

## 五、实施任务

### Task 1: 工具接口权限补全

**Files:**
- Modify: `src/modules/tool/api.py`
- Test: `test/test_tool_authz.py`

**Interfaces:**
- Consumes: `require`、`Perm`
- Produces: 8 个路由带 `__permission__`

- [ ] **Step 1: 写权限矩阵测试**
  - 覆盖 8 路由 × 身份：
    - admin/developer 全放行；
    - operator：GET 类、enable/disable 放行；create/update/delete/test 为 40301；
    - viewer：仅 GET 放行；其余 40301；
    - 无认证 HTTP 401。
  - 断言列表 SQL 条数与 page_size 无关；无效 id 业务错误。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_tool_authz.py -v`
  - Expected: FAIL。

- [ ] **Step 3: 添加依赖**
  - 按 3.1 表逐路由添加 `require(Perm.XXX)`。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_tool_authz.py -v`
  - Expected: PASS。

- [ ] **Step 5: 更新覆盖测试映射表**
  - 增加 8 条映射。

- [ ] **Step 6: 提交**
  - `git add src/modules/tool/api.py test/test_tool_authz.py test/test_permission_coverage.py`
  - `git commit -m "工具模块：补齐接口级权限校验"`

---

### Task 2: 启停与测试行为回归

**Files:**
- Modify: `src/modules/tool/service.py`
- Modify: `src/modules/tool/api.py`
- Test: `test/test_tool_operations.py`

**Interfaces:**
- Consumes: 现有 tool service
- Produces: 启停/测试日志、行为回归

- [ ] **Step 1: 写操作回归测试**
  - 场景：
    1. operator 启用工具 → status=enabled，日志含操作者/tool_id；
    2. operator 禁用 → status=disabled；
    3. 重复启用已启用工具 → 幂等成功或按现状，不报 500；
    4. developer 测试工具 → 返回测试响应结构；日志含操作者/tool_id；
    5. 测试失败场景按现有逻辑返回错误信息，不改变 status；
    6. 仅持 `tool:update` 调 enable/disable → 40301；
    7. operator 调 test → 40301；
    8. 重复工具名创建 → 业务错误；
    9. 不存在 tool_id 的启停/测试 → 业务错误；
    10. 日志不包含 config 字段内容。

- [ ] **Step 2: 运行测试确认失败或基线**
  - Run: `pytest test/test_tool_operations.py -v`
  - Expected: 权限/日志断言失败；业务回归记录基线。

- [ ] **Step 3: 增加日志与操作者传参**
  - 测试接口保持 mock 行为；不改外部调用逻辑。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_tool_operations.py -v`
  - Expected: PASS。

- [ ] **Step 5: 提交**
  - `git add src/modules/tool/service.py src/modules/tool/api.py test/test_tool_operations.py`
  - `git commit -m "工具模块：补充启停与测试操作日志"`

---

### Task 3: 前端工具页权限显隐说明

**Files:**
- Modify: `docs/design/plans/frontend-plan.md`
- Read: `app/src/pages/tool/*.tsx`

**Interfaces:**
- Consumes: 4.2 矩阵
- Produces: 工具页按钮显隐任务

- [ ] **Step 1: 盘点按钮**
  - List/Create/Detail 所有操作入口，按 4.2 标注权限码。

- [ ] **Step 2: 写入前端计划**
  - 更新 `frontend-plan.md` 工具页任务；校对 `docs/ui/v6_tools.html` operator 视角。

- [ ] **Step 3: 提交**
  - `git add docs/design/plans/frontend-plan.md`
  - `git commit -m "工具模块：补充前端权限显隐清单"`

---

## 六、验收检查

| 验收项 | 方法 | 预期 |
|--------|------|------|
| 8 个接口带码 | 覆盖测试映射表 | 全部匹配 |
| operator 启停 | operator 调 enable/disable | 放行，状态变化 |
| operator 测试 | operator 调 test | 40301 |
| operator 编辑 | operator 调 PUT | 40301 |
| viewer 只读 | viewer 调写/启停/测试 | 40301 |
| toggle 独立 | 仅 tool:update 调 enable | 40301 |
| 重复名 | 创建重复 name | 业务错误 |
| 列表性能 | SQL 计数 | 不随 page_size 增长 |
| 日志 | 操作后查 | 含操作者/tool_id，不含 config |
