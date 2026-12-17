# 权限模块（permission）实施计划

> **供 agentic worker 使用：** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development 或 superpowers:executing-plans，按任务逐项执行本计划。步骤使用 `- [ ]` 复选框跟踪。
>
> **文档性质：** 本计划书只描述设计、接口契约、数据库模型与实施步骤，不包含可执行源码；实际编码在后续实施阶段按本计划执行。

**Goal:** 给权限模块 6 个接口补齐权限校验；保护 46 条内置权限码不被删除/误改编码；校验新建权限码格式；记录 `permission:create` 这类高危操作的日志。

**Architecture:** `src/modules/permission/api.py` 逐路由加 `require(Perm.XXX)`。`PermissionService` 增加：
- 内置权限码集合（来自 `src/core/permissions.py` 的 46 条）：不可删除，改 code 本来就被 schema 禁止；
- 新建权限码格式校验 `模块:动作`，拒绝通配符 `*`；
- 创建/删除/更新记录 loguru 日志（创建属于高危码 `permission:create` 行为，写 warning）。

**Tech Stack:** FastAPI、SQLAlchemy 2.0 async、Pydantic v2、pytest + pytest-asyncio、loguru。

**Spec:** `docs/prd/PROJECT_SPEC_V2.md`（重点：3.1、3.2、3.3、3.5、5 章 permission、10 章决策 8）

**依赖计划：** `core-authz-plan.md`、`scripts-plan.md`
**被依赖计划：** `role-plan.md`（权限对象提供）、`frontend-plan.md`

---

## Global Constraints（全局约束）

- 前后端分离；API 前缀 `/api/v1`，路径保持 `/permissions`。
- 权限码只引用 `Perm` 常量。
- 权限码格式为「模块:动作」（小写下划线），禁止通配符 `*`、`:` 多于一个。
- 46 条内置权限码定义以 `src/core/permissions.py` 为单一事实来源；接口不允许删除内置码。
- `code` 创建后不可修改（现有 `PermissionUpdate` 已不含 code）。
- `permission:create` 属于高危权限码，仅 admin 角色持有；创建操作写应用日志。
- 不新增表、不改表结构。
- 本计划不编写可执行源码。

## Review Focus

1. **删除内置权限码**：46 条之一被 `DELETE /permissions/{id}` 删除会立刻破坏角色映射与授权判定；必须拒绝（40304）。
2. **重复权限码**：`POST /permissions` 使用已存在 code 应返回业务错误，不能 500。
3. **通配符重新混入**：新建 `agent:*` 这类码必须被拒绝（3.2 已取消通配符），防止风格回退。
4. **格式错误静默入库**：`require(Perm.XXX)` 不会因为库里多了一条错码而生效；新建码必须 `^[a-z_]+:[a-z_]+$`，否则拒绝。
5. **修改内置权限的 name/description**：允许影响展示，但不得改 code；需确认权限判定的集合仍是 code，不因改名失效。
6. **权限列表分页/全量**：`GET /permissions` 返回 `list[PermissionRead]`；前端权限管理页按 `code.split(':')[0]` 分组，新建的合法码也能正常分组显示。
7. **删除被角色引用的权限**：`role_permissions` 有级联删除；删除非内置权限应清理映射并让角色权限数变化，不影响用户访问其他接口。
8. **自建权限码的授权效果**：接口判定只认 `Perm` 常量集合中的码；自建码即使分配也无接口生效——属于预期，页面可提示「未启用」。
9. **日志脱敏**：不记录敏感信息。
10. **路由顺序**：`/search` 在 `/{permission_id}` 之前，权限补全不能破坏。

---

## 一、模块现状与接口清单

### 1.1 现有接口（6 个）

| # | 方法与路径 | 当前处理 | 目标权限码 |
|---|-----------|----------|-----------|
| 1 | `GET /api/v1/permissions/search` | 无认证 | `permission:read` |
| 2 | `GET /api/v1/permissions/` | 无认证 | `permission:read` |
| 3 | `GET /api/v1/permissions/{permission_id}` | 无认证 | `permission:read` |
| 4 | `POST /api/v1/permissions` | 无认证 | `permission:create` |
| 5 | `PUT /api/v1/permissions/{permission_id}` | 无认证 | `permission:update` |
| 6 | `DELETE /api/v1/permissions/{permission_id}` | 无认证 | `permission:delete` |

### 1.2 现有 schema

- `PermissionCreate`：`code`、`name`、`description`
- `PermissionUpdate`：`name`、`description`（code 不可改）
- `PermissionRead`：`id`、`code`、`name`、`description`
- 现有 `src/core/exceptions.py` 中 `ERR_PERM_NOT_FOUND = 40003` 仅为既有常量，本次不使用；新增错误码见 core 计划。

### 1.3 设计决策

| 决策 | 内容 |
|------|------|
| 内置码判定 | 权限 `code ∈ {46 条常量}` 即内置；删除抛 `ERR_BUILTIN_PERMISSION=40304` |
| 编码格式校验 | `^[a-z_]+:[a-z_]+$`，`module` 与 `action` 均非空；拒绝 `*` |
| 重复 code | `BizException(400, "权限编码已存在")` |
| 创建日志 | 写 warning 日志（操作者、code、name），因为 `permission:create` 为高危码 |
| 删除非内置码 | 允许；级联清理 `role_permissions`；写 info 日志 |
| 更新内置码的 name/description | 允许；写 info 日志 |
| 「未启用」标注 | 后端不新增字段；由前端权限管理页依据与后端一致的常量集合静态标注（如 `user:update` 暂未启用），后端仅保证内置码不可删 |

---

## 二、数据库设计

本模块不新增表，不修改表结构。涉及 `permissions`、`role_permissions`。

### 2.1 概念模型（类图）

```mermaid
classDiagram
    class Permission {
      +int id
      +string code
      +string name
      +string description
    }
    class Role {
      +int id
      +string code
      +string name
    }
    class RolePermission {
      +int role_id
      +int permission_id
    }
    Permission "1" --> "*" RolePermission
    Role "1" --> "*" RolePermission
```

### 2.2 物理模型（ER 模型）

```mermaid
erDiagram
    permissions ||--o{ role_permissions : "permission_id"
    roles ||--o{ role_permissions : "role_id"

    permissions {
        bigint id PK
        varchar(100) code UK
        varchar(100) name
        varchar(200) description
        datetime created_at
        datetime updated_at
    }
    role_permissions {
        bigint role_id PK,FK
        bigint permission_id PK,FK
    }
```

**本模块数据规则：**
- `permissions.code` 唯一。
- 46 条内置码由同步脚本 upsert，不能由接口删除。
- 删除非内置权限级联删除 `role_permissions` 中指向它的行（数据库外键 `ON DELETE CASCADE`）；接口层正常返回成功。
- 接口不允许修改 `code`；`name`、`description` 可更新。
- 不新增权限表的字段（不存 module/action 拆分列、不存 high_risk 列）；这些元数据留在代码常量中。

---

## 三、接口契约

### 3.1 受保护接口

| 接口 | 依赖 | 附加规则 |
|------|------|----------|
| `GET /api/v1/permissions/search` | `require(Perm.PERMISSION_READ)` | `PageResult[PermissionRead]` |
| `GET /api/v1/permissions/` | `require(Perm.PERMISSION_READ)` | `list[PermissionRead]` |
| `GET /api/v1/permissions/{permission_id}` | `require(Perm.PERMISSION_READ)` | 不存在 → 业务错误 |
| `POST /api/v1/permissions` | `require(Perm.PERMISSION_CREATE)` | 格式校验、重复校验、warning 日志 |
| `PUT /api/v1/permissions/{permission_id}` | `require(Perm.PERMISSION_UPDATE)` | 不存在 → 业务错误 |
| `DELETE /api/v1/permissions/{permission_id}` | `require(Perm.PERMISSION_DELETE)` | 内置码 → 40304；非内置 → 删除并写日志 |

### 3.2 错误行为

| 场景 | code | message |
|------|------|---------|
| 编码格式非法（无冒号、多冒号、含 `*`、空段） | 400 | 权限编码格式应为「模块:动作」，仅限小写字母与下划线 |
| 编码已存在 | 400 | 权限编码已存在 |
| 删除内置权限码 | 40304 | 内置权限码不可删除 |
| 权限不存在 | 404 | 权限不存在 |

### 3.3 日志契约

- `POST /permissions` 成功：warning 级别，字段 `operator_id`、`operator_username`、`code`、`name`。
- `DELETE` 非内置成功：info，字段操作者、`code`。
- `PUT` 成功：info，字段操作者、`id`、变更字段。
- 拒绝删除内置码：warning，字段操作者、`code`。

---

## 四、UI 页面设计

对应前端页面：`app/src/pages/system/Permissions.tsx`。

### 4.1 页面字段与接口映射

| 页面元素 | 数据源 | 权限显隐 |
|----------|--------|----------|
| 权限列表（code、name、description、模块标签） | `GET /permissions/search` / `GET /permissions/` | 菜单需 `permission:read` |
| 新建权限按钮/弹窗 | `POST /permissions` | 需 `permission:create` |
| 编辑按钮/弹窗（仅 name/description） | `PUT /permissions/{id}` | 需 `permission:update` |
| 删除按钮 | `DELETE /permissions/{id}` | 需 `permission:delete`；内置码行禁用并显示「内置」 |

### 4.2 交互约定

- 权限编码输入框 placeholder 保持「如: agent:read（模块:操作）」，提示禁止通配符。
- 模块标签映射补充 `user`、`role`、`permission`、`provider` 的中文标签（当前 `MODULE_COLORS`/`labels` 只覆盖部分模块，由前端计划统一补全）。
- 后端返回 40304 时显示「内置权限码不可删除」，留在当前页，不刷新列表。
- 无权限操作按钮按 `/users/me` 的 `permissions` 显隐。
- 静态原型：`docs/ui/v9_system.html` 校对权限管理区块；不新增移动端原型。

---

## 五、实施任务

### Task 1: 权限接口权限补全

**Files:**
- Modify: `src/modules/permission/api.py`
- Test: `test/test_permission_authz.py`

**Interfaces:**
- Consumes: `src.core.authz.require`、`src.core.permissions.Perm`
- Produces: 6 个路由带 `__permission__`

- [ ] **Step 1: 写权限测试**
  - 场景：
    1. 无 token 调 `GET /permissions/` → HTTP 401；
    2. viewer 调写接口 → 40301；
    3. 持 `permission:read` 可查列表、搜索、详情；
    4. 持 `permission:create` 可创建；
    5. 6 个路由 `__permission__` 映射正确。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_permission_authz.py -v`
  - Expected: FAIL。

- [ ] **Step 3: 给 6 个路由加依赖**
  - 按 3.1 表添加；`/search` 在 `/{permission_id}` 之前。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_permission_authz.py -v`
  - Expected: PASS。

- [ ] **Step 5: 更新覆盖测试映射表**
  - 增加 6 条映射。

- [ ] **Step 6: 提交**
  - `git add src/modules/permission/api.py test/test_permission_authz.py test/test_permission_coverage.py`
  - `git commit -m "权限模块：补齐接口级权限校验"`

---

### Task 2: 内置权限码保护与编码规范

**Files:**
- Modify: `src/modules/permission/service.py`
- Test: `test/test_permission_guard.py`

**Interfaces:**
- Consumes: `PERMISSION_DEFINITIONS`（46 码集合）
- Produces: `create_permission` 格式/重复校验；`delete_permission` 内置码保护

- [ ] **Step 1: 写保护测试**
  - 场景：
    1. 删除任一内置码（如 `agent:read`）→ 40304，记录仍在；
    2. 删除非内置码（先创建一个合法自建码）→ 成功，`role_permissions` 中对应关联行消失；
    3. 新建 `agent:*` → 400；
    4. 新建 `Agent:Read`、`agent`、`a:b:c`、`agent:read:x` → 400；
    5. 新建 `agent:read`（已存在）→ 400；
    6. 新建 `demo:read`（格式合法、不在 46 码中，仅验证格式与入库，不定义新的业务动作语义）→ 成功；
    7. 更新内置码 name/description → 成功，code 不变；
    8. 创建成功写 warning 日志（操作者、code）。
    9. 创建任意合法码（含 `permission:create` 之外的码）均成功并按 warning 记录日志（创建操作本身受高危码 `permission:create` 保护）。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_permission_guard.py -v`
  - Expected: FAIL。

- [ ] **Step 3: 实现保护与校验**
  - 常量集合 `BUILTIN_PERMISSION_CODES = frozenset(d.code for d in PERMISSION_DEFINITIONS)`。
  - `create_permission`：正则校验、唯一校验、写日志。
  - `delete_permission`：先查对象；不存在抛 404；内置则 40304；否则删除并写日志。
  - `update_permission`：不改 code；写 info 日志。
  - 操作者信息由 API 层依赖返回传入 service。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_permission_guard.py -v`
  - Expected: PASS。

- [ ] **Step 5: 更新后端代码中 `create_permission` 调用签名**
  - 同步修改 API 传入操作者参数；运行 `pytest test/test_permission_authz.py -v` 确认不回归。

- [ ] **Step 6: 提交**
  - `git add src/modules/permission/service.py src/modules/permission/api.py test/test_permission_guard.py`
  - `git commit -m "权限模块：保护内置权限码并校验编码格式"`

---

### Task 3: 前端权限页字段与模块标签校对说明

**Files:**
- Modify: `docs/design/plans/frontend-plan.md`
- Read: `app/src/pages/system/Permissions.tsx`

**Interfaces:**
- Consumes: 权限接口错误码/权限码清单
- Produces: 前端模块标签补全与内置码禁用约定

- [ ] **Step 1: 记录前端现状缺口**
  - 当前 `getModuleTag`/`MODULE_COLORS` 缺 `user`、`role`、`permission`、`provider` 标签与颜色。
  - 记录内置码行删除按钮需禁用（前端可依据「code 是否属于后端返回的权限集合中标记」——实际可由 `/permissions` 与常量对比；简单做法：前端维护一份与后端常量一致的只读列表，或在页面仅按 `permission:delete` 且非内置可删）。

- [ ] **Step 2: 写入前端计划任务清单**
  - 更新 `frontend-plan.md`「权限页」任务条目（不改本计划范围）。

- [ ] **Step 3: 提交**
  - `git add docs/design/plans/frontend-plan.md`
  - `git commit -m "权限模块：补充前端权限页图标与内置码禁用说明"`

---

## 六、验收检查

| 验收项 | 方法 | 预期 |
|--------|------|------|
| 6 个接口带权限码 | 覆盖测试映射表 | 全部匹配 |
| viewer 写操作 | viewer 调写接口 | 40301 |
| 内置码保护 | 删除内置码 | 40304，数据仍在 |
| 非法编码 | `agent:*` 等 | 400 |
| 重复编码 | 创建重复 code | 400 |
| 自建码 | 创建合法新码 | 成功并可查询 |
| 自建码删除 | 删除并查映射 | 关联行消失 |
| 日志 | 创建/删除 | warning/info 可查 |
| 列表分组 | 前端标签 | 9 个模块标签正常显示（见前端计划任务） |
