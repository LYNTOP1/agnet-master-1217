# Prompt 模块（prompt）实施计划

> **供 agentic worker 使用：** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development 或 superpowers:executing-plans，按任务逐项执行本计划。步骤使用 `- [ ]` 复选框跟踪。
>
> **文档性质：** 本计划书只描述设计、接口契约、数据库模型与实施步骤，不包含可执行源码；实际编码在后续实施阶段按本计划执行。

**Goal:** 给 Prompt 模块 8 个接口补齐接口级权限校验；发布/回滚使用 `prompt:publish` 特殊权限码；前端 Prompt 页面按权限显隐操作。

**Architecture:** `src/modules/prompt/api.py` 逐路由注入 `Depends(require(Perm.XXX))`：CRUD 分别 `prompt:read/create/update/delete`，版本列表归 `prompt:read`，发布与回滚归 `prompt:publish`。

**Tech Stack:** FastAPI、SQLAlchemy 2.0 async、Pydantic v2、pytest + pytest-asyncio。

**Spec:** `docs/prd/PROJECT_SPEC_V2.md`（重点：3.3 prompt、5 章 prompt、6.2）

**依赖计划：** `core-authz-plan.md`、`scripts-plan.md`
**被依赖计划：** `frontend-plan.md`

---

## Global Constraints（全局约束）

- 前后端分离；API 前缀 `/api/v1`，路径保持 `/prompts`。
- 权限码只引用 `Perm` 常量。
- 发布/回滚独立使用 `prompt:publish`；版本列表使用 `prompt:read`。
- 不新增表、不改表结构；沿用 `prompts`、`prompt_versions`。
- 本期不做行级权限：持 `prompt:read` 可看全部 Prompt。
- 不改变现有发布/回滚业务规则；只加权限与日志。
- 本计划不编写可执行源码。

## Review Focus

1. **发布权限被普通更新替代**：持 `prompt:update` 不能调用 publish/rollback；反之持 `prompt:publish` 不自动有 update/read。
2. **版本列表权限错配**：`GET /prompts/{id}/versions` 必须用 `prompt:read`，不是 publish。
3. **发布结果一致性**：`POST /prompts/{id}/publish` 会生成新版本、更新当前版本；失败不能留下半状态；回滚不能出现多个 `is_current=True`。
4. **回滚不存在的版本**：无效 `version_id` 返回业务错误，不改 `prompts` 当前版本。
5. **状态字段语义**：publish 后 `prompts.status` 为 `published`；rollback 是否改 status 按现有服务实现，测试记录实际行为，不擅自改业务。
6. **列表 N+1**：`GET /prompts` 返回分页列表，`Prompt.versions` 为 selectin 关系；确认不因每行版本增长而变慢（或列表 schema 不触发 versions 加载）。
7. **路由顺序**：`/{prompt_id}` 与 `/{prompt_id}/versions`、`/publish`、`/rollback` 共存；不要重排导致路径冲突。
8. **不存在 Prompt**：GET/PUT/DELETE/publish/rollback/versions 对无效 id 返回业务错误而非 500。
9. **日志与脱敏**：发布/回滚日志记录操作者、prompt_id、版本；不记录完整 prompt 正文或敏感变量。
10. **变量与标签 JSON**：权限补全不修改 `variables`、`tags` JSON 的存储形态。

---

## 一、模块现状与接口清单

### 1.1 现有接口（8 个）

| # | 方法与路径 | 当前处理 | 目标权限码 |
|---|-----------|----------|-----------|
| 1 | `POST /api/v1/prompts` | 无认证 | `prompt:create` |
| 2 | `GET /api/v1/prompts` | 无认证 | `prompt:read` |
| 3 | `GET /api/v1/prompts/{prompt_id}` | 无认证 | `prompt:read` |
| 4 | `GET /api/v1/prompts/{prompt_id}/versions` | 无认证 | `prompt:read` |
| 5 | `PUT /api/v1/prompts/{prompt_id}` | 无认证 | `prompt:update` |
| 6 | `DELETE /api/v1/prompts/{prompt_id}` | 无认证 | `prompt:delete` |
| 7 | `POST /api/v1/prompts/{prompt_id}/publish` | 无认证 | `prompt:publish` |
| 8 | `POST /api/v1/prompts/{prompt_id}/rollback` | 无认证 | `prompt:publish` |

### 1.2 角色权限矩阵（本模块）

| 角色 | read | create | update | delete | publish |
|------|------|--------|--------|--------|---------|
| admin | ✅ | ✅ | ✅ | ✅ | ✅ |
| developer | ✅ | ✅ | ✅ | ✅ | ✅ |
| operator | ✅ | — | — | — | — |
| viewer | ✅ | — | — | — | — |

> operator 仅有 `prompt:read`，不能创建/编辑/发布/删除。

### 1.3 现有模型字段

- `Prompt`：`name`、`description`、`category`、`tags(JSON)`、`content`、`variables(JSON)`、`version`、`status(draft/published)`、`created_by`、`versions` 关系（`selectin`）。
- `PromptVersion`：`prompt_id`、`version`、`content`、`changelog`、`is_current`、`published_by`、`published_at`。

---

## 二、数据库设计

本模块不新增表，不修改表结构。涉及 `prompts`、`prompt_versions`。

### 2.1 概念模型（类图）

```mermaid
classDiagram
    class Prompt {
      +int id
      +string name
      +string description
      +string category
      +json tags
      +text content
      +json variables
      +string version
      +string status
      +string created_by
    }
    class PromptVersion {
      +int id
      +int prompt_id
      +string version
      +text content
      +string changelog
      +bool is_current
      +string published_by
      +datetime published_at
    }
    Prompt "1" --> "*" PromptVersion : 版本
```

### 2.2 物理模型（ER 模型）

```mermaid
erDiagram
    prompts ||--o{ prompt_versions : "prompt_id"

    prompts {
        bigint id PK
        varchar(200) name
        varchar(500) description
        varchar(50) category
        json tags
        text content
        json variables
        varchar(50) version
        varchar(50) status
        varchar(100) created_by
        datetime created_at
        datetime updated_at
    }
    prompt_versions {
        bigint id PK
        bigint prompt_id FK
        varchar(50) version
        text content
        varchar(500) changelog
        boolean is_current
        varchar(100) published_by
        datetime published_at
        datetime created_at
        datetime updated_at
    }
```

**规则：**
- `prompt_versions.prompt_id` 外键 `ON DELETE CASCADE`；删除 Prompt 级联删除版本。
- 同一 Prompt 仅一个 `is_current=True`，由 service 维护。
- `prompts.version` 与 `prompt_versions.version` 为语义化版本字符串。
- 不新增归属字段（`created_by` 仍为字符串，仅作展示）。

---

## 三、接口契约

### 3.1 受保护接口与依赖

| 接口 | 依赖 |
|------|------|
| `POST /api/v1/prompts` | `require(Perm.PROMPT_CREATE)` |
| `GET /api/v1/prompts` | `require(Perm.PROMPT_READ)` |
| `GET /api/v1/prompts/{prompt_id}` | `require(Perm.PROMPT_READ)` |
| `GET /api/v1/prompts/{prompt_id}/versions` | `require(Perm.PROMPT_READ)` |
| `PUT /api/v1/prompts/{prompt_id}` | `require(Perm.PROMPT_UPDATE)` |
| `DELETE /api/v1/prompts/{prompt_id}` | `require(Perm.PROMPT_DELETE)` |
| `POST /api/v1/prompts/{prompt_id}/publish` | `require(Perm.PROMPT_PUBLISH)` |
| `POST /api/v1/prompts/{prompt_id}/rollback` | `require(Perm.PROMPT_PUBLISH)` |

### 3.2 行为与日志

- 发布/回滚成功写 info 日志（操作者、prompt_id、旧版本、新版本）。
- 越权由 `require()` 统一记录。
- 发布/回滚的业务结果由现有 service 决定；测试以当前实现为基线验证，不在本期改业务规则。

---

## 四、UI 页面设计

### 4.1 页面清单

| 路由 | 页面 |
|------|------|
| `/prompts` | `app/src/pages/prompt/List.tsx` |
| `/prompts/create`、`/prompts/:id/edit` | `Create.tsx` |
| `/prompts/:id/versions` | `Versions.tsx` |

### 4.2 权限显隐

| 页面元素 | 所需权限码 | 无权限行为 |
|----------|-----------|-----------|
| 侧栏「Prompt管理」 | `prompt:read` | 不渲染 |
| 新建按钮/提交 | `prompt:create` | 隐藏；直接访问创建页提示无权限 |
| 编辑按钮/提交 | `prompt:update` | 隐藏 |
| 删除按钮 | `prompt:delete` | 隐藏 |
| 发布按钮/弹窗 | `prompt:publish` | 隐藏 |
| 回滚按钮 | `prompt:publish` | 隐藏 |
| 版本列表 | `prompt:read` | 随菜单可见 |

- operator 视角：只读（列表、详情、版本）。
- 40301 响应：提示「无权限执行此操作」，留在当前页。
- 静态原型：`docs/ui/v4_prompts.html`；校对发布/回滚按钮与版本页。

---

## 五、实施任务

### Task 1: Prompt 接口权限补全

**Files:**
- Modify: `src/modules/prompt/api.py`
- Test: `test/test_prompt_authz.py`

**Interfaces:**
- Consumes: `require`、`Perm`
- Produces: 8 个路由带 `__permission__`

- [ ] **Step 1: 写权限矩阵测试**
  - 参数化覆盖 8 路由 × 身份：
    - admin/developer 全放行；
    - operator/viewer 仅 read 放行，写/发布/回滚 40301；
    - 无授权用户可 `GET /prompts`（有 `prompt:read`）但 `POST /prompts` 40301。
  - 断言不存在的 prompt_id 返回业务错误而非 500（权限通过后进入业务）。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_prompt_authz.py -v`
  - Expected: FAIL。

- [ ] **Step 3: 添加依赖**
  - 按 3.1 表逐路由添加 `require(Perm.XXX)`。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_prompt_authz.py -v`
  - Expected: PASS。

- [ ] **Step 5: 更新覆盖测试映射表**
  - 增加 8 条映射。

- [ ] **Step 6: 提交**
  - `git add src/modules/prompt/api.py test/test_prompt_authz.py test/test_permission_coverage.py`
  - `git commit -m "Prompt模块：补齐接口级权限校验"`

---

### Task 2: 发布/回滚日志与版本一致性回归

**Files:**
- Modify: `src/modules/prompt/service.py`
- Modify: `src/modules/prompt/api.py`
- Test: `test/test_prompt_versions.py`

**Interfaces:**
- Consumes: 依赖返回的当前用户、loguru；现有发布/回滚 service
- Produces: 发布/回滚日志；版本唯一 current 的回归断言

- [ ] **Step 1: 写版本一致性测试**
  - 场景：
    1. developer 创建 Prompt 后 publish → 新增版本记录、`is_current=True`、`prompts.version` 更新、`status` 按现有实现更新；
    2. 再次 publish → 新版本为 current，旧版本 current=False，同一 Prompt 仍只有一个 current；
    3. rollback 到旧版本 → 该版本 current=True，其余 False，`prompts.version` 同步；
    4. rollback 不存在 version_id → 业务错误，不改变 current；
    5. 新版本发布/回滚成功写日志（操作者、prompt_id、版本）；
    6. 删除 Prompt → 版本被级联清理；
    7. 列表接口不因 versions 关系产生逐行查询（SQL 计数）。

- [ ] **Step 2: 运行测试确认失败或基线**
  - Run: `pytest test/test_prompt_versions.py -v`
  - Expected: 日志断言失败；业务断言记录基线。

- [ ] **Step 3: 增加日志**
  - 在 publish/rollback 成功后记录 info 日志；操作者从路由依赖注入传入 service。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_prompt_versions.py -v`
  - Expected: PASS。

- [ ] **Step 5: 提交**
  - `git add src/modules/prompt/service.py src/modules/prompt/api.py test/test_prompt_versions.py`
  - `git commit -m "Prompt模块：补充发布回滚日志与版本回归测试"`

---

### Task 3: 前端 Prompt 页权限显隐说明

**Files:**
- Modify: `docs/design/plans/frontend-plan.md`
- Read: `app/src/pages/prompt/*.tsx`

**Interfaces:**
- Consumes: 权限码矩阵
- Produces: Prompt 页面按钮显隐清单

- [ ] **Step 1: 盘点操作按钮**
  - List/Create/Versions 页面中所有操作入口与提交点，按 4.2 标注权限码。

- [ ] **Step 2: 写入前端计划**
  - 补充 Prompt 页任务清单；确认 `docs/ui/v4_prompts.html` 已体现版本发布/回滚操作与只读视角说明。

- [ ] **Step 3: 提交**
  - `git add docs/design/plans/frontend-plan.md`
  - `git commit -m "Prompt模块：补充前端权限显隐清单"`

---

## 六、验收检查

| 验收项 | 方法 | 预期 |
|--------|------|------|
| 8 个接口带码 | 覆盖测试映射表 | 全部匹配 |
| operator 只读 | operator 调写/发布 | 40301 |
| 发布权限独立 | `prompt:update` 调 publish | 40301 |
| 版本列表 | 无 publish 有 read | 可访问 |
| 版本唯一 current | 多次发布/回滚 | 恒一个 current |
| 无效版本回滚 | 回滚不存在 version_id | 业务错误 |
| 删除级联 | 删除 Prompt | 版本清理 |
| 列表性能 | SQL 计数 | 不随 page_size 增长 |
| 日志 | 发布/回滚后查 | 操作者、prompt_id、版本 |
