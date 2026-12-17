# 用户模块（user）实施计划

> **供 agentic worker 使用：** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development 或 superpowers:executing-plans，按任务逐项执行本计划。步骤使用 `- [ ]` 复选框跟踪。
>
> **文档性质：** 本计划书只描述设计、接口契约、数据库模型与实施步骤，不包含可执行源码；实际编码在后续实施阶段按本计划执行。

**Goal:** 给用户模块 8 个接口补齐接口级权限校验；让 `GET /api/v1/users/me` 返回当前用户的权限集合与超管标志；对高危权限码 `user:assign_role` 的授予写操作日志。

**Architecture:** 在 `src/modules/user/api.py` 各路由的依赖注入中加入 `Depends(require(Perm.XXX))`；`GET /users/me` 保持仅登录；新增独立 `UserMeRead` schema 返回 `permissions` 与 `is_superuser`，不污染 `UserRead`；`PUT /users/{id}/roles` 涉及分配 admin 角色时记录日志。

**Tech Stack:** FastAPI、SQLAlchemy 2.0 async、Pydantic v2、pytest + pytest-asyncio、loguru。

**Spec:** `docs/prd/PROJECT_SPEC_V2.md`（重点：4.2、4.4、5 章 user、6.2、8.1）

**依赖计划：** `core-authz-plan.md`、`role-plan.md`（admin 角色判定）、`scripts-plan.md`（种子角色）
**被依赖计划：** `frontend-plan.md`（消费 `UserMeRead`）

---

## Global Constraints（全局约束）

- 前后端分离；API 前缀 `/api/v1`，路径保持 `/users`。
- 权限码只引用 `Perm` 常量，禁止裸字符串。
- `GET /users/me` 仅需登录，不挂权限码。
- `UserCreate` 入参不含 `is_superuser`、`roles`；新用户默认无角色。
- `UserRead` 不得新增 `permissions`、`is_superuser` 字段；`UserMeRead` 仅用于 `/users/me`。
- 越权返回 HTTP 200 + `code=40301`；无角色用户权限集合为空。
- 用户列表接口不逐行查询角色/权限。
- 不新增表、不改表结构。
- 本计划不编写可执行源码。

## Review Focus

1. **`UserRead` 被列表/详情/搜索复用**：若把 `permissions` 加进 `UserRead`，列表每一行都会加载角色→权限，并把 `is_superuser` 泄露给非超管；必须使用独立 `UserMeRead`。
2. **新用户默认无角色**：`POST /users` 成功后该用户调用任何业务接口应返回 40301，而非 200 或 500。
3. **用户角色分配是否越权提权**：持 `user:assign_role` 的账号把 `admin` 角色分给自己/他人；操作必须成功但记日志，且该权限码仅 admin 角色持有。
4. **列表接口 N+1**：`GET /users`、`GET /users/search` 返回 `UserRead`，确认不触发逐行权限查询。
5. **停用用户**：`is_active=False` 的用户即使有角色，登录态访问 `/users/me` 也应由 `get_current_user` 拒绝 401。
6. **删除不存在的用户**：`DELETE /users/{id}` 当前行为可能静默成功；权限补全后仍需返回可预期结果，不应变 500。
7. **`GET /users/me` 超管返回**：超管返回 46 条权限码与 `is_superuser=true`；普通用户返回其角色并集，无重复。
8. **用户 ID 与角色 ID 混淆**：`PUT /users/{id}/roles` 整体替换用户角色；传入不存在角色 ID 应返回业务错误，不应产生半更新。
9. **管理员给自己降权**：超管可通过 `PUT /users/{id}/roles` 移除自己的 admin 角色，但 `is_superuser` 仍保留；行为需测试确认（不因角色移除而失去超管短路）。
10. **权限码拼写**：测试断言每个受保护路由带正确 `__permission__`，并与覆盖测试映射表一致。

---

## 一、模块现状与接口清单

### 1.1 现有接口（8 个）

| # | 方法与路径 | 当前处理 | 目标权限码 |
|---|-----------|----------|-----------|
| 1 | `POST /api/v1/users` | 无认证 | `user:create` |
| 2 | `GET /api/v1/users` | 无认证 | `user:read` |
| 3 | `GET /api/v1/users/search` | 无认证 | `user:read` |
| 4 | `GET /api/v1/users/{id}` | 无认证 | `user:read` |
| 5 | `GET /api/v1/users/{id}/roles` | 无认证 | `user:read` |
| 6 | `GET /api/v1/users/me` | 仅 `get_current_user` | 仅登录（保持） |
| 7 | `PUT /api/v1/users/{id}/roles` | 无认证 | `user:assign_role` |
| 8 | `DELETE /api/v1/users/{id}` | 无认证 | `user:delete` |

> `user:update` 本模块暂无接口，按 spec 保留权限码；未启用展示由前端权限管理页依据常量集合静态标注。

### 1.2 现有 schema

- `UserCreate`：`username`、`email`、`password`。
- `UserRead`：`id`、`username`、`email`、`is_active`。
- `UserWithRolesRead`：`id`、`username`、`email`、`is_active`、`roles: list[RoleRead]`。
- `UserAssignRoles`：`role_ids: list[int]`。

### 1.3 设计决策

| 决策 | 内容 |
|------|------|
| 当前用户返回体 | 新增 `UserMeRead`，由 `GET /users/me` 使用 |
| `UserMeRead` 字段 | `id`、`username`、`email`、`is_active`、`is_superuser: bool`、`roles: list[str]`（角色 code 列表）、`permissions: list[str]` |
| 超管权限集合 | 超管返回全部 46 条权限码（按常量定义顺序） |
| 角色分配日志 | `PUT /users/{id}/roles` 后，若目标用户角色集合含 `admin` 或本次操作新增/移除 `admin`，写 loguru 操作日志（操作者、目标用户、角色变化） |
| 新用户默认角色 | 不分配任何角色（spec 8.1#6） |
| 创建用户响应 | `UserRead` 不含 `is_superuser` |
| 删除用户 | 保持现有删除语义；权限补全后需有 404/业务提示的测试 |

---

## 二、数据库设计

本模块不新增表，不修改 `users` 表结构。涉及表：`users`、`user_roles`、`roles`、`role_permissions`、`permissions`。

### 2.1 概念模型（类图）

```mermaid
classDiagram
    class User {
      +int id
      +string username
      +string email
      +string hashed_password
      +bool is_active
      +bool is_superuser
      +datetime last_login
    }
    class Role {
      +int id
      +string code
      +string name
      +string description
    }
    class UserRole {
      +int user_id
      +int role_id
    }
    User "1" --> "*" UserRole
    Role "1" --> "*" UserRole
```

### 2.2 物理模型（ER 模型）

```mermaid
erDiagram
    users ||--o{ user_roles : "user_id"
    roles ||--o{ user_roles : "role_id"

    users {
        bigint id PK
        varchar(50) username UK
        varchar(100) email UK
        varchar(255) hashed_password
        boolean is_active
        boolean is_superuser
        datetime last_login
        datetime created_at
        datetime updated_at
    }
    roles {
        bigint id PK
        varchar(100) code UK
        varchar(100) name
        varchar(200) description
        datetime created_at
        datetime updated_at
    }
    user_roles {
        bigint user_id PK,FK
        bigint role_id PK,FK
    }
```

**本模块数据规则：**
- `users.username`、`users.email` 唯一；创建时重复分别报「用户名已存在」「邮箱已存在」。
- `UserCreate` 只写入 `username`、`email`、`hashed_password`；`is_active` 默认 True，`is_superuser` 默认 False。
- `user_roles` 复合主键；角色分配为整体替换，不产生重复。
- 删除用户级联清理 `user_roles`（`ON DELETE CASCADE`）。
- 超管标志仅 `scripts/grant_superuser.py` 与 `scripts/sync_permissions.py` 不涉及的 `init_data.py` 初始 admin 可产生；普通 API 无入口。

---

## 三、接口契约

### 3.1 `GET /api/v1/users/me`

- 认证：仅 `get_current_user`。
- 响应 `data` 为 `UserMeRead`：
  - `id: int`
  - `username: str`
  - `email: str`
  - `is_active: bool`
  - `is_superuser: bool`
  - `roles: list[str]`：当前用户角色 code 列表
  - `permissions: list[str]`：超管为 46 条全部权限码；普通用户为角色权限码并集、去重、按常量顺序
- 实现：调用 `user_permission_codes(current_user)`；`roles` 从已加载的 `current_user.roles` 取 code。
- 响应示例（viewer）：

```json
{
  "code": 200,
  "message": "success",
  "data": {
    "id": 2,
    "username": "viewer1",
    "email": "viewer1@example.com",
    "is_active": true,
    "is_superuser": false,
    "roles": ["viewer"],
    "permissions": [
      "user:read", "role:read", "permission:read",
      "agent:read", "prompt:read", "model:read",
      "provider:read", "knowledge:read", "tool:read"
    ]
  }
}
```

### 3.2 受保护接口

| 接口 | 依赖 | 说明 |
|------|------|------|
| `POST /api/v1/users` | `Depends(require(Perm.USER_CREATE))` | 从依赖拿当前操作者可用于日志 |
| `GET /api/v1/users/search` | `Depends(require(Perm.USER_READ))` | 分页 `PageResult[UserRead]` |
| `GET /api/v1/users` | `Depends(require(Perm.USER_READ))` | 列表 `list[UserRead]` |
| `GET /api/v1/users/{user_id}` | `Depends(require(Perm.USER_READ))` | `UserWithRolesRead` |
| `GET /api/v1/users/{user_id}/roles` | `Depends(require(Perm.USER_READ))` | `list[RoleRead]` |
| `PUT /api/v1/users/{user_id}/roles` | `Depends(require(Perm.USER_ASSIGN_ROLE))` | 操作者作为依赖参数用于日志 |
| `DELETE /api/v1/users/{user_id}` | `Depends(require(Perm.USER_DELETE))` | |

- 路由声明顺序保持不变：`/search`、`/me` 必须在 `/{user_id}` 之前注册（当前已如此）。

### 3.3 权限分配日志

- 在 `PUT /users/{user_id}/roles` 成功后，由 `UserService.assign_roles` 或 API 层记录：
  - 操作者 `operator.id` / `operator.username`
  - 目标用户 `user_id` / `user.username`
  - 角色 code 变更前后集合（新增/移除）
  - 是否包含 `admin` 角色
- 当变更涉及 `admin` 角色时日志级别为 warning；否则 info。
- 不记录密码、token。

---

## 四、UI 页面设计

对应前端页面：`app/src/pages/system/Users.tsx`（真实后端分支 `USE_MOCK=false`）。

### 4.1 页面字段与接口映射

| 页面元素 | 数据源 | 权限显隐条件 |
|----------|--------|--------------|
| 用户列表（用户名、邮箱、状态） | `GET /users/search` | 菜单入口需 `user:read` |
| 添加用户按钮/弹窗 | `POST /users`（username、email、password） | 需 `user:create`，否则隐藏 |
| 分配角色按钮/弹窗 | `GET /roles`、`GET /users/{id}`、`PUT /users/{id}/roles` | 需 `user:assign_role`，否则隐藏；列表加载仍需 `role:read` |
| 删除按钮/确认框 | `DELETE /users/{id}` | 需 `user:delete`，否则隐藏 |
| 行数据 | `id`、`username`、`email`、`is_active` | 无 |

### 4.2 交互约定

- 新创建用户无角色，页面分配角色后重新拉取列表。
- 分配角色弹窗中若当前用户不具备 `role:read`，无法获取角色列表——按前端计划：此时分配按钮也按 `user:assign_role` + `role:read` 同时具备才显示；仅持 `user:assign_role` 时后端仍会校验该码。
- 后端返回 40301：弹「无权限执行此操作」，留在当前页，不刷新数据。
- 用户本人菜单显隐来自 `/users/me` 的 `permissions`，不由本页决定。
- 静态原型 `/system/users` 在 `docs/ui/v9_system.html` 已存在时只需校对文案与权限标注，不新增移动端版本。

---

## 五、实施任务

### Task 1: 用户接口权限补全

**Files:**
- Modify: `src/modules/user/api.py`
- Test: `test/test_user_authz.py`

**Interfaces:**
- Consumes: `src.core.authz.require`、`src.core.permissions.Perm`
- Produces: 8 个接口正确鉴权（7 个 `require` + `/me` 仅登录）

- [ ] **Step 1: 写接口权限测试**
  - 测试覆盖：
    1. 无 token 调 `GET /users` → HTTP 401 无 `code`；
    2. viewer 调 `POST /users`、`PUT /users/{id}/roles`、`DELETE /users/{id}` → `code=40301`；
    3. 持 `user:read` 的用户可调列表、搜索、详情、`/users/{id}/roles`；
    4. 持 `user:assign_role` 的用户可调 `PUT /users/{id}/roles`；
    5. 新用户创建后无角色，调用 `GET /users/me` 返回 `permissions=[]` 且 `roles=[]`（随后调业务接口 40301）；
    6. 每个受保护路由的 `__permission__` 与预期映射一致；
    7. 列表接口 SQL 条数不随用户数量增加。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_user_authz.py -v`
  - Expected: FAIL，无 token 或 viewer 请求当前会被放行。

- [ ] **Step 3: 给 7 个路由加 `require()`**
  - 按 3.2 表格逐路由添加依赖；`assign_roles` 增加操作者参数用于日志。
  - `/search`、`/me` 路由声明顺序保持在 `/{user_id}` 之前。
  - 不修改 `UserRead`、`UserCreate`。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_user_authz.py -v`
  - Expected: PASS。

- [ ] **Step 5: 更新覆盖测试映射表**
  - 在 `test/test_permission_coverage.py` 映射表中补齐 8 个用户接口（`/me` 在豁免名单）。

- [ ] **Step 6: 提交**
  - `git add src/modules/user/api.py test/test_user_authz.py test/test_permission_coverage.py`
  - `git commit -m "用户模块：补齐接口级权限校验"`

---

### Task 2: `UserMeRead` 与 `/users/me`

**Files:**
- Modify: `src/modules/user/schema.py`
- Modify: `src/modules/user/api.py`
- Test: `test/test_user_me.py`

**Interfaces:**
- Consumes: `user_permission_codes`、`get_current_user`
- Produces: `UserMeRead`（字段见 3.1）

- [ ] **Step 1: 写 `/users/me` 测试**
  - 场景：
    1. 普通用户挂 `viewer` → 返回 9 条 read 权限、`roles=["viewer"]`、`is_superuser=false`；
    2. 普通用户挂 `developer` → 返回 34 条；
    3. 超管 → 返回 46 条、`is_superuser=true`；
    4. 无角色用户 → `permissions=[]`、`roles=[]`；
    5. 停用用户 → `code=401`；
    6. 响应体不包含 `hashed_password`；列表接口 `UserRead` 不包含 `permissions`/`is_superuser`。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_user_me.py -v`
  - Expected: FAIL（`UserMeRead` 不存在，返回体缺字段）。

- [ ] **Step 3: 实现 `UserMeRead` 与路由响应**
  - 在 `schema.py` 新增 `UserMeRead`，字段严格按 3.1。
  - `/users/me` 使用 `response_model=ResponseSchema[UserMeRead]`，返回体从 `current_user` 与 `user_permission_codes` 构建。
  - 不修改 `UserRead`。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_user_me.py -v`
  - Expected: PASS。

- [ ] **Step 5: 提交**
  - `git add src/modules/user/schema.py src/modules/user/api.py test/test_user_me.py`
  - `git commit -m "用户模块：/users/me返回权限与超管标志"`

---

### Task 3: 角色分配操作日志与越权提权记录

**Files:**
- Modify: `src/modules/user/service.py`
- Modify: `src/modules/user/api.py`
- Test: `test/test_user_assign_role_log.py`

**Interfaces:**
- Consumes: `RoleRepository`、loguru
- Produces: `UserService.assign_roles(user_id, role_ids, operator: User | None)` 返回更新后的 `User`；写日志

- [ ] **Step 1: 写日志测试**
  - 场景：
    1. 给用户分配 `admin` 角色 → 日志包含操作者 ID/用户名、目标 ID、`admin`、新增/移除角色；
    2. 只分配非 admin 角色 → 日志存在但不含高危标记或 level=info；
    3. 移除 admin 角色 → 记录角色变更前后；
    4. 传不存在角色 ID → 抛业务异常，无成功日志；
    5. 日志不含 token/密码。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_user_assign_role_log.py -v`
  - Expected: FAIL（无日志输出）。

- [ ] **Step 3: 实现日志**
  - 在 `assign_roles` 中读取目标用户现有角色 code 集合与新角色 code 集合，计算 added/removed。
  - 涉及 `admin` 时写 warning 日志，否则 info。
  - API 层通过依赖注入的参数把 `operator` 传入 service。
  - 保持整体替换语义；无效角色 ID 仍抛现有业务异常。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_user_assign_role_log.py -v`
  - Expected: PASS。

- [ ] **Step 5: 提交**
  - `git add src/modules/user/service.py src/modules/user/api.py test/test_user_assign_role_log.py`
  - `git commit -m "用户模块：记录角色分配与管理员角色变更日志"`

---

## 六、验收检查

| 验收项 | 方法 | 预期 |
|--------|------|------|
| 8 个接口权限 | 覆盖测试映射表 | 7 个带码 + 1 个仅登录 |
| viewer 写操作 | viewer 调 `POST /users` | `code=40301` |
| 新用户无角色 | 创建后用新账号登录调 `/users/me` | `roles=[]`、`permissions=[]` |
| 新用户访问业务接口 | 新账号调 `GET /agents` | `code=40301` |
| `/users/me` 字段 | 三种身份调用 | 字段齐全、计数为 9/34/46 |
| 列表无泄露 | 查 `GET /users` 响应 | 无 `permissions`、`is_superuser` |
| 分配 admin 日志 | 分配后查日志 | 有操作者/目标/角色变更 |
| 无 N+1 | SQL 计数测试 | 条数不随用户数变化 |
| 路由顺序 | `/search`、`/me` 可访问 | 不被 `/{user_id}` 吞掉 |
