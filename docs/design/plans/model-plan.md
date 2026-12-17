# 模型模块（model）实施计划

> **供 agentic worker 使用：** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development 或 superpowers:executing-plans，按任务逐项执行本计划。步骤使用 `- [ ]` 复选框跟踪。
>
> **文档性质：** 本计划书只描述设计、接口契约、数据库模型与实施步骤，不包含可执行源码；实际编码在后续实施阶段按本计划执行。

**Goal:** 给模型模块 5 个接口补齐接口级权限校验；前端模型页面按权限显隐入口；明确删除模型对 Agent 的影响不变。

**Architecture:** `src/modules/model/api.py` 逐路由加 `Depends(require(Perm.XXX))`：`model:read/create/update/delete`。模型与供应商为 N:1；删除模型时 `agents.model_id` 通过外键 `ON DELETE SET NULL` 置空。

**Tech Stack:** FastAPI、SQLAlchemy 2.0 async、Pydantic v2、pytest + pytest-asyncio。

**Spec:** `docs/prd/PROJECT_SPEC_V2.md`（重点：3.3 model、5 章 model、6.2）

**依赖计划：** `core-authz-plan.md`、`provider-plan.md`（供应商关联展示）
**被依赖计划：** `frontend-plan.md`

---

## Global Constraints（全局约束）

- 前后端分离；API 前缀 `/api/v1`，路径保持 `/models`。
- 权限码只引用 `Perm` 常量。
- 不新增表、不改表结构；沿用 `models` 与 `model_providers`。
- `is_default` 默认模型语义保持现状；V2 不改业务规则。
- 本期不做行级权限；持 `model:read` 可看全部模型。
- 不把「模型测试」接口新增权限码（模块无 test 接口；`model:test` 不在 46 条清单内）。
- 本计划不编写可执行源码。

## Review Focus

1. **测试路由权限不存在**：前端有 `/models/:id/test` 页面但后端无对应测试接口；不要凭空新增权限码或接口。
2. **删除供应商导致模型级联删除**：这是 provider→model 的级联；模型模块需确认 `model:delete` 只作用于直接删除模型接口，不误伤。
3. **删除模型导致 Agent.model_id 置空**：Agent 仍可读，`model_id=null`；权限测试覆盖「删除模型后原 Agent 详情仍可访问」。
4. **默认模型唯一性**：创建/更新 `is_default=true` 是否取消其他默认模型取决于现有 service；V2 不改，但测试记录现状。
5. **model_id 唯一**：创建重复 `model_id`（模型标识符）应返回业务错误，而非 500。
6. **分页列表 N+1**：`LLMModel.provider` 为 selectin 加载；确认列表 SQL 条数不随分页大小变化。
7. **列表返回供应商信息**：`ModelRead` 是否嵌套供应商按现有 schema；不要因权限改造遗漏字段。
8. **不存在模型**：GET/PUT/DELETE 无效 id 返回业务错误非 500。
9. **价格/浮动字段精度**：`input_price`、`output_price` 为 Numeric(10,6)，权限改造不改变序列行为。
10. **供应商变更**：`model:update` 不允许把 model 改挂到伪造/provider 不存在的 ID 上；无效 provider_id 应业务错误。

---

## 一、模块现状与接口清单

### 1.1 现有接口（5 个）

| # | 方法与路径 | 当前处理 | 目标权限码 |
|---|-----------|----------|-----------|
| 1 | `POST /api/v1/models` | 无认证 | `model:create` |
| 2 | `GET /api/v1/models` | 无认证 | `model:read` |
| 3 | `GET /api/v1/models/{model_id}` | 无认证 | `model:read` |
| 4 | `PUT /api/v1/models/{model_id}` | 无认证 | `model:update` |
| 5 | `DELETE /api/v1/models/{model_id}` | 无认证 | `model:delete` |

### 1.2 角色权限矩阵

| 角色 | read | create | update | delete |
|------|------|--------|--------|--------|
| admin | ✅ | ✅ | ✅ | ✅ |
| developer | ✅ | ✅ | ✅ | ✅ |
| operator | — | — | — | — |
| viewer | ✅ | — | — | — |

> operator 的权限集合不含任何 `model:*`，因此 operator 看不到模型管理菜单，直接调用返回 40301（这是 spec 3.4 的设定）。

### 1.3 现有模型字段

- `LLMModel`：`name`、`model_id(unique)`、`provider_id(FK)`、`capabilities`、`context_length`、`status`、`input_price`、`output_price`、`currency`、`is_default`、`description`、`provider` 关系（selectin）。

---

## 二、数据库设计

本模块不新增表，不修改表结构。涉及 `models`、`model_providers`，以及被引用的 `agents.model_id`。

### 2.1 概念模型（类图）

```mermaid
classDiagram
    class ModelProvider {
      +int id
      +string name
      +string type
      +string status
      +string endpoint
    }
    class LLMModel {
      +int id
      +string name
      +string model_id
      +int provider_id
      +string capabilities
      +int context_length
      +string status
      +decimal input_price
      +decimal output_price
      +string currency
      +bool is_default
    }
    class Agent {
      +int id
      +string name
      +int model_id
    }
    ModelProvider "1" --> "*" LLMModel : 提供
    LLMModel "0..1" <-- "*" Agent : 绑定
```

### 2.2 物理模型（ER 模型）

```mermaid
erDiagram
    model_providers ||--o{ models : "provider_id"
    models ||--o{ agents : "model_id"

    model_providers {
        bigint id PK
        varchar(100) name
        varchar(50) type
        varchar(50) status
        varchar(500) endpoint
        text api_key
        varchar(500) description
        datetime created_at
        datetime updated_at
    }
    models {
        bigint id PK
        varchar(100) name
        varchar(100) model_id UK
        bigint provider_id FK
        varchar(500) capabilities
        int context_length
        varchar(50) status
        decimal(10,6) input_price
        decimal(10,6) output_price
        varchar(10) currency
        boolean is_default
        text description
        datetime created_at
        datetime updated_at
    }
    agents {
        bigint id PK
        bigint model_id FK
    }
```

**规则：**
- `models.model_id` 唯一。
- `models.provider_id` 外键 `ON DELETE CASCADE`（删除供应商级联删模型）。
- `agents.model_id` 外键 `ON DELETE SET NULL`（删除模型不删 Agent）。
- 不新增列。

---

## 三、接口契约

### 3.1 受保护接口与依赖

| 接口 | 依赖 |
|------|------|
| `POST /api/v1/models` | `require(Perm.MODEL_CREATE)` |
| `GET /api/v1/models` | `require(Perm.MODEL_READ)` |
| `GET /api/v1/models/{model_id}` | `require(Perm.MODEL_READ)` |
| `PUT /api/v1/models/{model_id}` | `require(Perm.MODEL_UPDATE)` |
| `DELETE /api/v1/models/{model_id}` | `require(Perm.MODEL_DELETE)` |

### 3.2 行为与日志

- 越权统一 40301。
- 创建/更新/删除成功写 info 日志（操作者、模型 ID 或 model_id 标识符、动作）。
- 删除模型后验证关联 Agent 的 `model_id` 变为 NULL；不阻止删除。
- 不新增模型测试接口。

---

## 四、UI 页面设计

### 4.1 页面清单

| 路由 | 页面 |
|------|------|
| `/models` | `app/src/pages/model/List.tsx` |
| `/models/create`、`/models/:id/edit` | `Create.tsx` |
| `/models/:id/test` | `Test.tsx`（前端测试页，无 V2 后端测试接口） |
| `/models/providers` | `Providers.tsx`（供应商页，接口见 provider 计划） |

### 4.2 权限显隐

| 页面元素 | 所需权限码 | 无权限行为 |
|----------|-----------|-----------|
| 侧栏「模型管理」 | `model:read` | 不渲染（operator 看不到） |
| 新建模型按钮/提交 | `model:create` | 隐藏 |
| 编辑按钮/提交 | `model:update` | 隐藏 |
| 删除按钮 | `model:delete` | 隐藏 |
| 模型测试页入口 | `model:read`（无额外码） | 随菜单 |
| 供应商页入口 | `provider:read` | 不渲染入口或页内提示无权限 |

- 若用户无 `model:read` 直接访问 `/models`，页面显示无权限提示（或跳回工作台），不发起数据请求。
- 40301 提示「无权限执行此操作」，留在当前页。
- 静态原型：`docs/ui/v3_models.html`；校对 operator 视角（菜单不可见）说明。

---

## 五、实施任务

### Task 1: 模型接口权限补全

**Files:**
- Modify: `src/modules/model/api.py`
- Test: `test/test_model_authz.py`

**Interfaces:**
- Consumes: `require`、`Perm`
- Produces: 5 个路由带 `__permission__`

- [ ] **Step 1: 写权限矩阵测试**
  - 参数化覆盖 5 路由 × 身份：
    - admin/developer 全放行；
    - operator 全部接口 40301（含 GET）；
    - viewer 仅 GET 放行，写 40301；
    - 无认证 HTTP 401。
  - 断言列表 SQL 条数与 `page_size` 无关；无效 id GET/PUT/DELETE 返回业务错误。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_model_authz.py -v`
  - Expected: FAIL。

- [ ] **Step 3: 添加依赖**
  - 按 3.1 表加 `require(Perm.XXX)`。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_model_authz.py -v`
  - Expected: PASS。

- [ ] **Step 5: 更新覆盖测试映射表**
  - 增加 5 条映射。

- [ ] **Step 6: 提交**
  - `git add src/modules/model/api.py test/test_model_authz.py test/test_permission_coverage.py`
  - `git commit -m "模型模块：补齐接口级权限校验"`

---

### Task 2: 删除级联回归与操作日志

**Files:**
- Modify: `src/modules/model/service.py`
- Modify: `src/modules/model/api.py`
- Test: `test/test_model_relations.py`

**Interfaces:**
- Consumes: 现有 `LLMModel`、`Agent` 关系
- Produces: 删除/创建/更新日志；级联行为回归测试

- [ ] **Step 1: 写关系回归测试**
  - 场景：
    1. 创建模型绑定供应商 A → 返回 `provider_id` 正确；
    2. 同一 `model_id` 标识符重复创建 → 业务错误；
    3. 创建绑定不存在的 provider_id → 业务错误、不写脏数据；
    4. 删除被 Agent 引用的模型 → 成功，Agent 仍存在且 `model_id` 为 NULL；
    5. 删除供应商 → 其模型级联删除（供应商模块行为；本测试验证数据结果）；
    6. 创建/更新/删除成功写日志（操作者、模型 ID、动作）；
    7. 列表查询 SQL 条数不随分页增长；
    8. 仅一个 `is_default=True` 的现状行为记录（不强制改业务）。

- [ ] **Step 2: 运行测试确认失败或基线**
  - Run: `pytest test/test_model_relations.py -v`
  - Expected: 日志断言失败；业务相关断言记录基线。

- [ ] **Step 3: 添加日志与操作者传参**
  - 按现有 service 结构增加 info 日志；不改业务规则。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_model_relations.py -v`
  - Expected: PASS。

- [ ] **Step 5: 提交**
  - `git add src/modules/model/service.py src/modules/model/api.py test/test_model_relations.py`
  - `git commit -m "模型模块：补充模型变更日志与删除级联回归"`

---

### Task 3: 前端模型页权限说明

**Files:**
- Modify: `docs/design/plans/frontend-plan.md`
- Read: `app/src/pages/model/*.tsx`

**Interfaces:**
- Consumes: 4.2 显隐矩阵
- Produces: 前端任务清单（模型 + 供应商入口）

- [ ] **Step 1: 盘点按钮与路由守卫**
  - 模型列表、创建、测试页，以及供应商页入口所需的权限码。
  - 确认 `DashboardLayout.tsx` 是否把「模型管理」子菜单与供应商入口一并按 `model:read`/`provider:read` 控制。

- [ ] **Step 2: 写入前端计划**
  - 更新 `frontend-plan.md` 模型页任务；校对 `docs/ui/v3_models.html` 的只读/无权限视角说明。

- [ ] **Step 3: 提交**
  - `git add docs/design/plans/frontend-plan.md`
  - `git commit -m "模型模块：补充前端权限显隐清单"`

---

## 六、验收检查

| 验收项 | 方法 | 预期 |
|--------|------|------|
| 5 个接口带码 | 覆盖测试映射表 | 全部匹配 |
| operator 无模型权限 | operator 调 GET /models | 40301 |
| viewer 只读 | viewer 调写 | 40301 |
| 重复 model_id | 创建重复标识符 | 业务错误 |
| 删除模型 | Agent.model_id | 置 NULL，Agent 保留 |
| 删除供应商级联 | 查模型列表 | 供应商模型消失 |
| 列表性能 | SQL 计数 | 不随 page_size 增长 |
| 日志 | 写操作后查 | 含操作者与模型标识 |
