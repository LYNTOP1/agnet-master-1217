# 角色模块（role）实施计划

> **供 agentic worker 使用：** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development 或 superpowers:executing-plans，按任务逐项执行本计划。步骤使用 `- [ ]` 复选框跟踪。
>
> **文档性质：** 本计划书只描述设计、接口契约、数据库模型与实施步骤，不包含可执行源码；实际编码在后续实施阶段按本计划执行。

**Goal:** 给角色模块 7 个接口补齐权限校验；实现 `admin` 角色数据层锁定（不可改不可删）；对高危权限码授予写日志；保护种子角色不被误删。

**Architecture:** 在 `src/modules/role/api.py` 逐路由加 `Depends(require(Perm.XXX))`。在 `RoleService` 增加按 `role.code == "admin"` 的锁定判断：`update_role`、`delete_role`、`assign_permissions` 对 admin 拒绝（40302）。`assign_permissions` 校验目标权限集合中不能包含高危码除非角色本身是 admin（admin 已锁不可改），并写日志。角色删除若仍被用户引用则拒绝。

**Tech Stack:** FastAPI、SQLAlchemy 2.0 async、Pydantic v2、pytest + pytest-asyncio、loguru。

**Spec:** `docs/prd/PROJECT_SPEC_V2.md`（重点：3.4、3.5、4.2、5 章 role、10 章决策 9）

**依赖计划：** `core-authz-plan.md`、`scripts-plan.md`（同步脚本为 admin 映射唯一写入口）
**被依赖计划：** `user-plan.md`（admin 角色判定）、`frontend-plan.md`

---

## Global Constraints（全局约束）

- 前后端分离；API 前缀 `/api/v1`，路径保持 `/roles`。
- 权限码只引用 `Perm` 常量。
- `admin` 角色锁定依据 `role.code == "admin"`，不得用 `role.id`（id 因库而异）。
- 锁定接口返回 `BizException(ERR_ADMIN_ROLE_LOCKED, "受保护角色不可修改")`，HTTP 200。
- 高危权限码（`user:assign_role`、`role:assign_permission`、`role:create`、`permission:create`）只能出现在 `admin` 角色；向非 admin 角色分配这些码必须拒绝（40303）并记录日志。
- 只有 `scripts/sync_permissions.py` 可以重建 admin 映射；普通接口一律不可。
- 角色删除被用户引用时拒绝；不靠数据库级联删除用户。
- 不新增表、不改表结构。
- 本计划不编写可执行源码。

## Review Focus

1. **admin 被改名/改描述/删角色**：`PUT /roles/{id}`、`DELETE /roles/{id}` 都必须按 code 拒绝，即使调用者是超管。
2. **admin 权限被替换**：`PUT /roles/{id}/permissions` 对 admin 拒绝，防止持 `role:assign_permission` 的账号清空或改写 admin。
3. **非 admin 角色获得高危码**：分配请求中只要包含任一高危码且目标角色 code != admin，必须整体拒绝，不能部分写入。
4. **角色编码重复**：`POST /roles` 重复 code 应返回业务错误，不能 500。
5. **删除在用角色**：存在 `user_roles` 引用时删除角色应拒绝并提示；不能静默把用户角色清空。
6. **角色权限列表返回**：`GET /roles`、`GET /roles/search`、`GET /roles/{id}` 返回的 `RoleRead` 含 `permissions`；列表不应逐角色逐条查权限（selectin 批量）。
7. **持 `role:create` 但无 `role:assign_permission`**：可创建空权限角色，但不能赋权限；分两步权限码各自校验。
8. **角色搜索路径**：`/search` 必须先于 `/{role_id}` 注册；权限补全不能破坏路由顺序。
9. **日志不泄露敏感数据**：只记录角色 code/id、操作者、变更集合。
10. **删除种子角色**：developer/operator/viewer 默认不锁，但 admin 必须锁；删除种子角色后用户权限变化应在计划中明确不阻止非 admin 删除。

---

## 一、模块现状与接口清单

### 1.1 现有接口（7 个）

| # | 方法与路径 | 当前处理 | 目标权限码 |
|---|-----------|----------|-----------|
| 1 | `GET /api/v1/roles/search` | 无认证 | `role:read` |
| 2 | `GET /api/v1/roles/` | 无认证 | `role:read` |
| 3 | `GET /api/v1/roles/{role_id}` | 无认证 | `role:read` |
| 4 | `POST /api/v1/roles` | 无认证 | `role:create` |
| 5 | `PUT /api/v1/roles/{role_id}` | 无认证 | `role:update` |
| 6 | `DELETE /api/v1/roles/{role_id}` | 无认证 | `role:delete` |
| 7 | `PUT /api/v1/roles/{role_id}/permissions` | 无认证 | `role:assign_permission` |

> 前端 system 服务调用 `GET /roles`（无尾斜杠）；后端路由注册为 `GET /roles/`，FastAPI 默认重定向。实施时应确认前端请求路径，避免 307 与前端 `client.ts` 处理不一致（测试用真实路径验证）。

### 1.2 现有 schema

- `RoleCreate`：`code`、`name`、`description`
- `RoleUpdate`：`name`、`description`
- `RoleRead`：`id`、`code`、`name`、`description`、`permissions: list[PermissionRead]`
- `RoleAssignPermissions`：`permission_ids: list[int]`

### 1.3 设计决策

| 决策 | 内容 |
|------|------|
| admin 锁定判断 | `role.code == "admin"`，禁止 `update_role`、`delete_role`、`assign_permissions`（spec 3.5 明确锁定两个 PUT 接口；本计划额外拒绝 DELETE，属从严保护，错误码同 40302） |
| 锁定错误码 | `ERR_ADMIN_ROLE_LOCKED = 40302` |
| 高危码守卫 | `assign_permissions` 若包含高危码且目标角色非 admin → `ERR_HIGH_RISK_PERMISSION = 40303` |
| 高危码集合来源 | `src/core/permissions.py:HIGH_RISK_PERMISSION_CODES` |
| 权限修改日志 | 分配/移除高危码时 warning；普通权限变更 info |
| 用户引用检查 | 删除角色前查 `user_roles`；有关联则 `BizException(400, "角色仍被用户使用")` |
| 路由尾斜杠 | 保留现有行为；实施时与前端对齐请求路径 |
| 同步脚本豁免 | 锁定只作用于普通接口；`scripts/sync_permissions.py` 直接写库不受接口限制 |

---

## 二、数据库设计

本模块不新增表，不修改表结构。涉及 `roles`、`role_permissions`、`permissions`、`user_roles`。

### 2.1 概念模型（类图）

```mermaid
classDiagram
    class Role {
      +int id
      +string code
      +string name
      +string description
    }
    class Permission {
      +int id
      +string code
      +string name
      +string description
    }
    class User {
      +int id
      +string username
    }
    class RolePermission {
      +int role_id
      +int permission_id
    }
    class UserRole {
      +int user_id
      +int role_id
    }
    Role "1" --> "*" RolePermission
    Permission "1" --> "*" RolePermission
    Role "1" --> "*" UserRole
    User "1" --> "*" UserRole
```

### 2.2 物理模型（ER 模型）

```mermaid
erDiagram
    roles ||--o{ role_permissions : "role_id"
    permissions ||--o{ role_permissions : "permission_id"
    roles ||--o{ user_roles : "role_id"
    users ||--o{ user_roles : "user_id"

    roles {
        bigint id PK
        varchar(100) code UK
        varchar(100) name
        varchar(200) description
        datetime created_at
        datetime updated_at
    }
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
    user_roles {
        bigint user_id PK,FK
        bigint role_id PK,FK
    }
```

**本模块数据规则：**
- `roles.code` 唯一；`admin`、`developer`、`operator`、`viewer` 由同步脚本创建。
- `admin` 角色行不可通过 API 修改/删除；其 `role_permissions` 只由同步脚本重建。
- `role_permissions` 分配为整体替换（`role.permissions = 权限对象列表`），复合主键防重复。
- 删除角色级联清理 `role_permissions`、`user_roles`；但接口层先检查 `user_roles` 引用再决定删除。

---

## 三、接口契约

### 3.1 受保护接口

| 接口 | 依赖 | 附加业务规则 |
|------|------|--------------|
| `GET /api/v1/roles/search` | `require(Perm.ROLE_READ)` | 返回 `PageResult[RoleRead]` |
| `GET /api/v1/roles/` | `require(Perm.ROLE_READ)` | 返回 `list[RoleRead]` |
| `GET /api/v1/roles/{role_id}` | `require(Perm.ROLE_READ)` | 不存在 → 业务错误 |
| `POST /api/v1/roles` | `require(Perm.ROLE_CREATE)` | code 重复 → 业务错误；新角色默认无权限 |
| `PUT /api/v1/roles/{role_id}` | `require(Perm.ROLE_UPDATE)` | admin → 40302 |
| `DELETE /api/v1/roles/{role_id}` | `require(Perm.ROLE_DELETE)` | admin → 40302；被用户引用 → 400 |
| `PUT /api/v1/roles/{role_id}/permissions` | `require(Perm.ROLE_ASSIGN_PERMISSION)` | admin → 40302；含高危码且非 admin → 40303；无效权限 ID → 业务错误 |

### 3.2 错误行为

| 场景 | code | message |
|------|------|---------|
| 修改 admin 名称/描述 | 40302 | 受保护角色不可修改 |
| 为 admin 重分配权限 | 40302 | 受保护角色不可修改 |
| 删除 admin | 40302 | 受保护角色不可修改 |
| 给非 admin 角色分配高危码 | 40303 | 高危权限码仅允许授予 admin 角色 |
| 角色 code 已存在 | 400 | 角色已存在 |
| 权限 ID 含无效项 | 400 | 权限列表中包含无效 ID |
| 删除仍被用户使用的角色 | 400 | 角色仍被用户使用 |

### 3.3 日志契约

- `assign_permissions` 成功时记录：操作者（API 依赖可获得）、role_id/code、新增/移除权限码集合。
- 包含高危码的分配尝试（即使被拒绝）记录 warning。
- admin 修改尝试被拒绝时记录 warning（操作者、路径、role code）。
- `create_role` / `delete_role` 记录 info。

### 3.4 高危码常量

来自 `src/core/permissions.py`：
`HIGH_RISK_PERMISSION_CODES = frozenset({"user:assign_role", "role:assign_permission", "role:create", "permission:create"})`

---

## 四、UI 页面设计

对应前端页面：`app/src/pages/system/Roles.tsx`。

### 4.1 页面字段与接口映射

| 页面元素 | 数据源 | 权限显隐 |
|----------|--------|----------|
| 角色列表（名称、编码、描述、权限数） | `GET /roles/search` | 菜单需 `role:read` |
| 新建角色按钮/弹窗 | `POST /roles` | 需 `role:create` |
| 编辑按钮/弹窗 | `PUT /roles/{id}` | 需 `role:update`；admin 行按钮禁用并显示「系统保护」 |
| 删除按钮 | `DELETE /roles/{id}` | 需 `role:delete`；admin 行禁用 |
| 权限分配入口（若页面提供） | `GET /permissions`、`PUT /roles/{id}/permissions` | 需 `role:assign_permission` 且 `permission:read` |

### 4.2 交互约定

- admin 角色行展示「受保护」徽标；即使按钮未隐藏，点击也由后端 40302 兜底并提示「受保护角色不可修改」，不刷新列表。
- 角色权限展示以 `RoleRead.permissions` 为准；没有权限时显示「无权限」。
- 分配权限弹窗中高危码显示警示标记（4 条），并说明「仅 admin 角色可持有」。
- 静态原型 `docs/ui/v9_system.html` 需保持与设计系统（`docs/design/ui/ChenguangAgentDesign.md`）一致；无移动端版本。

---

## 五、实施任务

### Task 1: 角色接口权限补全

**Files:**
- Modify: `src/modules/role/api.py`
- Test: `test/test_role_authz.py`

**Interfaces:**
- Consumes: `src.core.authz.require`、`src.core.permissions.Perm`
- Produces: 7 个路由均带 `__permission__`

- [ ] **Step 1: 写权限测试**
  - 场景：
    1. 无 token 调 `GET /roles/`、`POST /roles` → HTTP 401；
    2. viewer 调 `POST /roles`、`PUT /roles/{id}`、`DELETE /roles/{id}`、`PUT /roles/{id}/permissions` → 40301；
    3. 持 `role:read` 可调 3 个 GET；
    4. 持 `role:create` 可创建空权限角色；
    5. 仅持 `role:create` 无 `role:assign_permission` 时分配权限 → 40301；
    6. 角色列表 SQL 条数不随角色数增长（selectin 加载权限）。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_role_authz.py -v`
  - Expected: FAIL，无 token 被放行。

- [ ] **Step 3: 给 7 个路由加依赖**
  - 按 3.1 表逐一添加；`/search` 保持在 `/{role_id}` 前。
  - 需要操作者的接口把依赖返回的用户传给 service（用于日志）。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_role_authz.py -v`
  - Expected: PASS。

- [ ] **Step 5: 更新覆盖测试映射表**
  - `test/test_permission_coverage.py` 增加 7 个 `(method, path)` 映射。

- [ ] **Step 6: 提交**
  - `git add src/modules/role/api.py test/test_role_authz.py test/test_permission_coverage.py`
  - `git commit -m "角色模块：补齐接口级权限校验"`

---

### Task 2: admin 角色锁定

**Files:**
- Modify: `src/core/exceptions.py`（若 core 计划未加 40302/40303）
- Modify: `src/modules/role/service.py`
- Test: `test/test_role_admin_lock.py`

**Interfaces:**
- Consumes: `ERR_ADMIN_ROLE_LOCKED`、`Role.code`
- Produces: `RoleService.update_role` / `delete_role` / `assign_permissions` 对 admin 抛 `BizException(40302)`

- [ ] **Step 1: 写锁定测试**
  - 场景：
    1. `PUT /roles/{admin_id}` 无论调用者是超管还是持 `role:update` 管理员 → 40302；
    2. `PUT /roles/{admin_id}/permissions` → 40302，且数据库 admin 的权限映射不变；
    3. `DELETE /roles/{admin_id}` → 40302，admin 角色仍在；
    4. 按 id 不可判断：构造 id 不同但 code=admin 的角色（测试库）仍被锁；
    5. 修改/删除 developer/operator/viewer 不受锁定影响（按引用检查决定）。
    6. 拒绝时写 warning 日志。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_role_admin_lock.py -v`
  - Expected: FAIL，当前可改 admin。

- [ ] **Step 3: 实现锁定**
  - 新增常量 `ADMIN_ROLE_CODE = "admin"`（可置于 role service 或 core permissions）。
  - 在 3 个 service 方法开头加载 role 后判断 `role.code == ADMIN_ROLE_CODE`，成立抛 `BizException(ERR_ADMIN_ROLE_LOCKED, "受保护角色不可修改")` 并记日志。
  - 不修改同步脚本的行为。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_role_admin_lock.py -v`
  - Expected: PASS。

- [ ] **Step 5: 提交**
  - `git add src/core/exceptions.py src/modules/role/service.py test/test_role_admin_lock.py`
  - `git commit -m "角色模块：锁定admin角色不可修改删除"`

---

### Task 3: 高危权限码守卫与角色引用检查

**Files:**
- Modify: `src/modules/role/service.py`
- Modify: `src/modules/role/repository.py`（如需查询 user_roles 引用数）
- Test: `test/test_role_high_risk_guard.py`

**Interfaces:**
- Consumes: `HIGH_RISK_PERMISSION_CODES`、`PermissionRepository`
- Produces: `assign_permissions(role_id, permission_ids, operator=None)`；`delete_role(role_id)` 检查引用

- [ ] **Step 1: 写守卫测试**
  - 场景：
    1. 给 developer 分配 `user:assign_role`（单独或与其他码混合）→ 40303，developer 权限集合不变（无部分写入）；
    2. 给自定义角色分配 `role:assign_permission` → 40303；
    3. 给自定义角色分配普通 4 个高危之外权限 → 成功；
    4. 分配不包含高危码的集合给 developer → 成功；
    5. 对 admin 的分配请求 → 仍返回 40302（锁定优先于高危检查）；
    6. 含不存在权限 ID → 现有 400，不写映射；
    7. 删除仍被用户引用的角色 → 400「角色仍被用户使用」，角色与映射保留；
    8. 删除未被引用角色 → 成功，映射被清理；
    9. 分配成功/高危尝试日志字段完整（操作者、role code、权限码变化）；
    10. 创建重复 code 角色 → 400。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_role_high_risk_guard.py -v`
  - Expected: FAIL。

- [ ] **Step 3: 实现守卫**
  - `assign_permissions`：先做 admin 锁定判断，再校验 ID 有效性，再获取权限对象集合；若 `any(p.code in HIGH_RISK_PERMISSION_CODES)` 且角色非 admin → 写 warning 日志并抛 40303；全部通过后再整体替换。
  - `delete_role`：锁定判断后，查询 `user_roles` 是否有该 role_id；有则抛 400；无则删除。
  - 日志记录权限码集合（不是仅 ID）。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_role_high_risk_guard.py -v`
  - Expected: PASS。

- [ ] **Step 5: 提交**
  - `git add src/modules/role/service.py src/modules/role/repository.py test/test_role_high_risk_guard.py`
  - `git commit -m "角色模块：守卫高危权限码与在用角色删除"`

---

### Task 4: 前端角色页适配说明（只更新前端计划不改代码）

**Files:**
- Modify: `docs/design/plans/frontend-plan.md`（校对条目）
- Read: `app/src/pages/system/Roles.tsx`

**Interfaces:**
- Consumes: 角色接口错误码 40302/40303
- Produces: 前端处理约定（见 frontend-plan）

- [ ] **Step 1: 校对前端角色页字段**
  - 确认页面已按 `RoleRead` 展示 `code`、`name`、`description`、`permissions`。
  - 记录 admin 行需要禁用编辑/删除按钮的现状缺口，交由前端计划任务处理。

- [ ] **Step 2: 校对 40302/40303 提示**
  - 确认 `client.ts` 对业务码非 200 的统一处理会展示 `message`；记录是否需要在角色页单独提示。

- [ ] **Step 3: 提交**
  - `git add docs/design/plans/frontend-plan.md`
  - `git commit -m "角色模块：补充前端角色页权限与锁定适配说明"`

---

## 六、验收检查

| 验收项 | 方法 | 预期 |
|--------|------|------|
| 7 个接口带权限码 | 覆盖测试映射表 | 7 条均匹配 |
| viewer 写操作 | viewer 调写接口 | 40301 |
| admin 锁定 | 超管/管理员调改/删/permissions | 40302，数据不变 |
| 高危码守卫 | 给 developer 分配 `user:assign_role` | 40303，映射不变 |
| 无部分写入 | 混合普通+高危分配 | 整体拒绝 |
| 角色引用检查 | 删除在用角色 | 400，角色保留 |
| 重复 code | 创建重复 code | 400 |
| 日志 | 触发锁定/高危/变更 | 可查操作者与变更集合 |
| 列表性能 | SQL 计数 | 不随角色数增长 |
