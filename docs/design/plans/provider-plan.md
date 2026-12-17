# 供应商模块（provider）实施计划

> **供 agentic worker 使用：** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development 或 superpowers:executing-plans，按任务逐项执行本计划。步骤使用 `- [ ]` 复选框跟踪。
>
> **文档性质：** 本计划书只描述设计、接口契约、数据库模型与实施步骤，不包含可执行源码；实际编码在后续实施阶段按本计划执行。

**Goal:** 给供应商模块 6 个接口补齐接口级权限校验；连接测试使用 `provider:test` 特殊权限码；前端供应商页按权限显隐。

**Architecture:** `src/modules/provider/api.py` 逐路由加 `Depends(require(Perm.XXX))`：CRUD 为 `provider:read/create/update/delete`，`POST /providers/{id}/test` 为 `provider:test`。测试接口保持现有 mock/占位实现语义，V2 不新增真实连通性逻辑。

**Tech Stack:** FastAPI、SQLAlchemy 2.0 async、Pydantic v2、pytest + pytest-asyncio。

**Spec:** `docs/prd/PROJECT_SPEC_V2.md`（重点：3.3 provider、5 章 provider、6.2）

**依赖计划：** `core-authz-plan.md`、`model-plan.md`（级联关系）
**被依赖计划：** `frontend-plan.md`

---

## Global Constraints（全局约束）

- 前后端分离；API 前缀 `/api/v1`，路径保持 `/providers`。
- 权限码只引用 `Perm` 常量。
- 连接测试独立权限 `provider:test`；持 `provider:update` 不代表能测试。
- 不新增表、不改表结构；沿用 `model_providers`、`models`。
- `api_key` 字段现状是明文/占位文本，V2 不将其改造为加密存储（超出本期范围）；接口响应不要新增暴露 api_key 的字段。
- 本期不做行级权限；持 `provider:read` 可看全部供应商。
- 本计划不编写可执行源码。

## Review Focus

1. **测试权限与更新权限混用**：`provider:test` 独立；仅持 `provider:update` 调 test 必须 40301，operator 无 provider 权限全部 40301。
2. **连接测试不发真实外部请求**：`POST /providers/{id}/test` 保持现有实现语义（当前为简单返回），权限补全不应引入网络超时或 500。
3. **删除供应商级联删模型**：`models.provider_id` 为 `ON DELETE CASCADE`；删除供应商后其模型消失，相关 Agent `model_id` 通过模型删除路径置空。测试验证最终状态。
4. **api_key 不泄露**：`ProviderRead` 是否包含 `api_key` 按现有 schema；权限改造不得新增 api_key 返回字段；列表/详情响应检查敏感字段。
5. **重复创建**：`model_providers.name` 无唯一约束；现状允许同名。V2 不改约束，测试记录现状即可，不强制加唯一。
6. **不存在供应商**：GET/PUT/DELETE/test 无效 id 返回业务错误非 500。
7. **status 字段**：创建默认 `disconnected`；test 后是否更新状态按现有 service；测试以现状为基线。
8. **列表 N+1**：供应商列表无关联加载；确认没有因权限改造逐行查询。
9. **endpoint 校验**：创建时 endpoint 为空/非法由现有 schema 决定；不在本期新增校验。
10. **删除被 Agent 间接引用**：Agent 不直接引用 provider；验证删除 provider → 删除 models → agents.model_id 置空这一链路不报错。

---

## 一、模块现状与接口清单

### 1.1 现有接口（6 个）

| # | 方法与路径 | 当前处理 | 目标权限码 |
|---|-----------|----------|-----------|
| 1 | `POST /api/v1/providers` | 无认证 | `provider:create` |
| 2 | `GET /api/v1/providers` | 无认证 | `provider:read` |
| 3 | `GET /api/v1/providers/{provider_id}` | 无认证 | `provider:read` |
| 4 | `PUT /api/v1/providers/{provider_id}` | 无认证 | `provider:update` |
| 5 | `DELETE /api/v1/providers/{provider_id}` | 无认证 | `provider:delete` |
| 6 | `POST /api/v1/providers/{provider_id}/test` | 无认证 | `provider:test` |

### 1.2 角色权限矩阵

| 角色 | read | create | update | delete | test |
|------|------|--------|--------|--------|------|
| admin | ✅ | ✅ | ✅ | ✅ | ✅ |
| developer | ✅ | ✅ | ✅ | ✅ | ✅ |
| operator | — | — | — | — | — |
| viewer | ✅ | — | — | — | — |

### 1.3 现有模型字段

- `ModelProvider`：`name`、`type`、`status(connected/disconnected/error)`、`endpoint`、`api_key`、`description`。

---

## 二、数据库设计

本模块不新增表，不修改表结构。涉及 `model_providers`、`models`。

### 2.1 概念模型（类图）

```mermaid
classDiagram
    class ModelProvider {
      +int id
      +string name
      +string type
      +string status
      +string endpoint
      +text api_key
      +string description
    }
    class LLMModel {
      +int id
      +string name
      +string model_id
      +int provider_id
    }
    ModelProvider "1" --> "*" LLMModel : 提供
```

### 2.2 物理模型（ER 模型）

```mermaid
erDiagram
    model_providers ||--o{ models : "provider_id"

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
        datetime created_at
        datetime updated_at
    }
```

**规则：**
- `model_providers` 无唯一约束（name 可重名，按现状）。
- `models.provider_id` 外键 `ON DELETE CASCADE`。
- 删除供应商级联模型，进而 Agent.model_id 置空（如已绑定）。

---

## 三、接口契约

### 3.1 受保护接口与依赖

| 接口 | 依赖 |
|------|------|
| `POST /api/v1/providers` | `require(Perm.PROVIDER_CREATE)` |
| `GET /api/v1/providers` | `require(Perm.PROVIDER_READ)` |
| `GET /api/v1/providers/{provider_id}` | `require(Perm.PROVIDER_READ)` |
| `PUT /api/v1/providers/{provider_id}` | `require(Perm.PROVIDER_UPDATE)` |
| `DELETE /api/v1/providers/{provider_id}` | `require(Perm.PROVIDER_DELETE)` |
| `POST /api/v1/providers/{provider_id}/test` | `require(Perm.PROVIDER_TEST)` |

### 3.2 行为与日志

- 越权统一 40301。
- 创建/更新/删除成功写 info 日志（操作者、provider_id、动作）；连接测试写 info（操作者、provider_id、结果状态）。
- 日志不记录 `api_key`。
- 测试接口返回结构保持现有 `dict` 约定。

---

## 四、UI 页面设计

### 4.1 页面

| 路由 | 页面 | 说明 |
|------|------|------|
| `/models/providers` | `app/src/pages/model/Providers.tsx` | 供应商列表与管理（入口在模型模块下） |

### 4.2 权限显隐

| 页面元素 | 所需权限码 | 无权限行为 |
|----------|-----------|-----------|
| 供应商页入口 | `provider:read` | 不渲染入口或页内无权限提示 |
| 新建供应商按钮/提交 | `provider:create` | 隐藏 |
| 编辑按钮/提交 | `provider:update` | 隐藏 |
| 删除按钮 | `provider:delete` | 隐藏 |
| 测试连接按钮 | `provider:test` | 隐藏 |

- 进入页面需要 `provider:read`；若无 read 直接访问，显示无权限提示，不请求数据。
- 测试连接结果展示成功/失败状态；40301 时提示无权限，不刷新列表。
- 静态原型：`docs/ui/v3_models.html` 中若含供应商区块，校对按钮权限说明；无独立供应商原型时记录在 `frontend-plan.md`。

---

## 五、实施任务

### Task 1: 供应商接口权限补全

**Files:**
- Modify: `src/modules/provider/api.py`
- Test: `test/test_provider_authz.py`

**Interfaces:**
- Consumes: `require`、`Perm`
- Produces: 6 个路由带 `__permission__`

- [ ] **Step 1: 写权限矩阵测试**
  - 覆盖 6 路由 × 身份：
    - admin/developer 放行；
    - operator 全部 40301；
    - viewer 仅 GET 放行，写及 test 40301；
    - 无认证 HTTP 401。
  - 断言响应不含 api_key 或按现状字段检查。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_provider_authz.py -v`
  - Expected: FAIL。

- [ ] **Step 3: 添加依赖**
  - 按 3.1 表添加 `require(Perm.XXX)`。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_provider_authz.py -v`
  - Expected: PASS。

- [ ] **Step 5: 更新覆盖测试映射表**
  - 增加 6 条映射。

- [ ] **Step 6: 提交**
  - `git add src/modules/provider/api.py test/test_provider_authz.py test/test_permission_coverage.py`
  - `git commit -m "供应商模块：补齐接口级权限校验"`

---

### Task 2: 连接测试权限与级联回归

**Files:**
- Modify: `src/modules/provider/service.py`
- Modify: `src/modules/provider/api.py`
- Test: `test/test_provider_relations.py`

**Interfaces:**
- Consumes: 现有 provider service、`LLMModel` 关系
- Produces: 测试连接日志、删除级联回归

- [ ] **Step 1: 写回归测试**
  - 场景：
    1. 持 `provider:update` 无 `provider:test` 调 test → 40301；
    2. 持 `provider:test` 调 test → 成功返回，日志含操作者与 provider_id；
    3. 测试不存在 provider → 业务错误；
    4. 删除供应商 → 其模型级联删除；原本绑定这些模型的 Agent.model_id 变为 NULL；
    5. 创建/更新/删除成功日志字段完整；
    6. 无效 provider_id 的 GET/PUT/DELETE → 业务错误非 500；
    7. 日志不包含 api_key 字符串。

- [ ] **Step 2: 运行测试确认失败或基线**
  - Run: `pytest test/test_provider_relations.py -v`
  - Expected: 权限/日志断言失败；业务回归记录基线。

- [ ] **Step 3: 添加日志与操作者传参**
  - 完成后运行测试至 PASS。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_provider_relations.py -v`
  - Expected: PASS。

- [ ] **Step 5: 提交**
  - `git add src/modules/provider/service.py src/modules/provider/api.py test/test_provider_relations.py`
  - `git commit -m "供应商模块：补充连接测试日志与级联回归"`

---

### Task 3: 前端供应商页权限说明

**Files:**
- Modify: `docs/design/plans/frontend-plan.md`
- Read: `app/src/pages/model/Providers.tsx`

**Interfaces:**
- Consumes: 4.2 矩阵
- Produces: 供应商页按钮显隐任务

- [ ] **Step 1: 盘点按钮**
  - 创建/编辑/删除/测试连接入口与提交点，逐项标注权限码。

- [ ] **Step 2: 写入前端计划**
  - 更新 `frontend-plan.md` 供应商页任务；核对原型中供应商区块。

- [ ] **Step 3: 提交**
  - `git add docs/design/plans/frontend-plan.md`
  - `git commit -m "供应商模块：补充前端权限显隐清单"`

---

## 六、验收检查

| 验收项 | 方法 | 预期 |
|--------|------|------|
| 6 个接口带码 | 覆盖测试映射表 | 全部匹配 |
| operator 无权限 | operator 调任意供应商接口 | 40301 |
| viewer 只读 | viewer 调 create/update/delete/test | 40301 |
| test 独立权限 | 仅持 provider:update 调 test | 40301 |
| 测试接口稳定 | provider:test 调用 | 正常返回，无外网依赖 |
| 删除级联 | 删除供应商 | 模型消失、Agent.model_id 置空 |
| 无效 id | 各接口 | 业务错误 |
| 日志脱敏 | 查询日志 | 无 api_key |
