# 核心授权层实施计划

> **供 agentic worker 使用：** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development 或 superpowers:executing-plans，按任务逐项执行本计划。步骤使用 `- [ ]` 复选框跟踪。
>
> **文档性质：** 本计划书只描述设计、接口契约、数据库模型与实施步骤，不包含可执行源码；实际编码在后续实施阶段按本计划执行。

**Goal:** 建立接口级 RBAC 授权核心：46 条权限码常量、`require()` 依赖、超管短路、统一越权响应、越权日志与防遗漏覆盖测试。

**Architecture:** 前后端分离。后端在 FastAPI 依赖注入层实现授权判定：`get_current_user` 解析 JWT 并加载用户→角色→权限；`require(code)` 作为路由依赖，先短路超级管理员，再判断权限码集合；`scripts/sync_permissions.py` 负责把常量定义同步进数据库；覆盖测试遍历 `app.routes` 的依赖树，确保 72 个需要权限码的接口无一遗漏。前端仅消费 `/users/me` 返回的权限集合做显隐。

**Tech Stack:** Python 3.13、FastAPI、SQLAlchemy 2.0 async、Pydantic v2、pytest + pytest-asyncio、loguru、GitHub Actions。

**Spec:** `docs/prd/PROJECT_SPEC_V2.md`（重点：第 1.3、3、4、8、9 章）

**依赖计划：** 无（本计划是其余模块计划的前置）
**被依赖计划：** `scripts-plan.md`、`role-plan.md`、`permission-plan.md`、9 个业务模块计划、`frontend-plan.md`

---

## Global Constraints（全局约束）

- 前后端分离；前端仅为 React PC 端，无移动端/小程序。
- 认证链路（`src/modules/auth/`、`src/modules/captcha/`）本期不改。
- 46 条权限码统一为「模块:动作」，取消通配符；禁止在路由或服务中写裸字符串权限码。
- 权限判定只针对当前登录用户，不得随列表行数增长 SQL 条数。
- 越权返回 HTTP 200 + `{code: 40301, message: "无权限执行此操作", data: null}`。
- 未带 token 返回 HTTP 401 + `{"detail": "Not authenticated"}`；token 无效/过期返回 HTTP 200 + `{code: 401}`。
- `is_superuser=True` 跳过权限码校验；该字段不出现在用户创建/编辑入参。
- 不做数据行级权限、权限继承、deny、条件权限。
- 所有产物仅为文档；本计划不要求在本轮编写业务代码。

## Review Focus

1. **未声明 `require()` 的路由仍是开放接口**：FastAPI 没有默认拒绝；覆盖测试必须能发现少挂依赖的路由，而不是只检查已挂依赖的路由。
2. **嵌套依赖遗漏**：`require()` 内部还依赖 `get_current_user`，覆盖测试若只看 `route.dependant.dependencies` 第一层会漏判；必须递归依赖树。
3. **FastAPI 自带路由误报**：`/openapi.json`、`/docs`、`/docs/oauth2-redirect`、`/redoc` 没有权限依赖，测试必须先过滤，否则首次运行即红。
4. **超管被停用后仍放行**：`is_superuser=True` 但 `is_active=False` 的账号必须仍由 `get_current_user` 拒绝（401），不能短路。
5. **两条 401 通路形状不同**：未带 token 是 HTTP 401 无 `code`；过期 token 是 HTTP 200 有 `code=401`。后端测试与前端分支都要覆盖。
6. **无角色/空权限账号**：合法登录但未分配角色时 `permissions=[]`，访问任何受保护接口必须 40301，不能报 500。
7. **`Role.permissions` 懒加载触发 N+1/异步异常**：授权判定路径必须显式 eager load，且列表接口 SQL 条数与 `page_size` 无关。
8. **常量拼写错误静默拒绝**：所有路由必须引用 `Perm.*` 常量，测试断言权限码均来自常量集合且无 `*`。
9. **覆盖测试漏掉路由方法与尾斜杠**：路由匹配按 `(method, path)` 并统一尾斜杠，避免 `/roles` 与 `/roles/` 被重复或漏计。
10. **越权日志缺失**：40301 发生时需要记录可排查日志（用户、方法、路径、所需权限码），但不落审计表。

---

## 一、模块现状与设计决策

### 1.1 现状

- `src/core/deps.py` 的 `get_current_user()` 已解析 JWT 并检查 `is_active`，但未加载角色/权限集合。
- `src/core/exceptions.py` 的 `BizException` 统一返回 HTTP 200 业务码；尚无 40301 等常量。
- 全库不存在 `require` / `has_permission` / `check_permission` / `require_role`。
- `src/core/permissions.py` 不存在。
- 仓库无 CI 配置（无 `.github/workflows/`）。
- 现有 `User.roles`、`Role.permissions` 已声明 `lazy="selectin"`，但授权路径仍需实测 SQL 条数。

### 1.2 设计决策

| 决策 | 内容 |
|------|------|
| 权限码风格 | 「模块:动作」具体动作，共 46 条；不出现通配符 |
| 权限码定义位置 | `src/core/permissions.py`，作为常量、种子数据、前端类型、覆盖测试的单一事实来源 |
| 判定入口 | `require(code: str)` 返回 FastAPI 依赖函数；内部依赖 `get_current_user` |
| 超管处理 | `user.is_superuser` 为真时短路放行（在 `is_active` 检查之后） |
| 权限集合计算 | 汇总当前用户所有角色的权限码，去重；超管返回全部 46 条 |
| 错误码 | 40301 越权；40302 admin 角色锁定；40303 高危权限码守卫；40304 内置权限码保护 |
| 越权日志 | loguru 记录用户 ID、用户名、HTTP 方法、路径、所需权限码；不建审计表 |
| 默认拒绝澄清 | FastAPI 无默认拒绝；唯一兜底为覆盖测试 + CI |
| 覆盖测试豁免 | 仅按精确 `(method, path)` 白名单，不做路径前缀豁免 |

### 1.3 判定流程

1. `Authorization: Bearer <token>` 经 `oauth2_scheme` 提取；缺失由 FastAPI 抛 HTTP 401。
2. `verify_jwt` 解析 `sub`（用户 ID）→ 查询 `User`（显式 `selectinload(User.roles).selectinload(Role.permissions)`）。
3. 用户不存在或 `is_active=False` → `BizException(401)`。
4. `is_superuser=True` → 放行。
5. 汇总各角色权限码为集合。
6. 所需权限码 ∈ 集合 → 放行；否则记录越权日志并抛 `BizException(40301)`。

---

## 二、数据库设计

本模块不新增表。授权核心依赖以下 RBAC 表（完整全库模型见 `database-plan.md`）。

### 2.1 概念模型（类图）

```mermaid
classDiagram
    class User {
      +int id
      +string username
      +string email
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
    class Permission {
      +int id
      +string code
      +string name
      +string description
    }
    class UserRole {
      +int user_id
      +int role_id
    }
    class RolePermission {
      +int role_id
      +int permission_id
    }
    User "1" --> "*" UserRole : 属于
    Role "1" --> "*" UserRole : 关联
    Role "1" --> "*" RolePermission : 授予
    Permission "1" --> "*" RolePermission : 被授予
```

**概念说明：**
- `User` 与 `Role` 多对多，关联表 `user_roles`。
- `Role` 与 `Permission` 多对多，关联表 `role_permissions`。
- `is_superuser` 是 `User` 的属性，不是角色属性；`admin` 角色与 `is_superuser` 相互独立。
- 权限判定结果 = 超级管理员短路 或 `∪(用户所属角色的 permissions)`。

### 2.2 物理模型（ER 模型）

```mermaid
erDiagram
    users ||--o{ user_roles : "user_id"
    roles ||--o{ user_roles : "role_id"
    roles ||--o{ role_permissions : "role_id"
    permissions ||--o{ role_permissions : "permission_id"

    users {
        bigint id PK
        varchar username UK
        varchar email UK
        varchar hashed_password
        boolean is_active
        boolean is_superuser
        datetime last_login
        datetime created_at
        datetime updated_at
    }
    roles {
        bigint id PK
        varchar code UK
        varchar name
        varchar description
        datetime created_at
        datetime updated_at
    }
    permissions {
        bigint id PK
        varchar code UK
        varchar name
        varchar description
        datetime created_at
        datetime updated_at
    }
    user_roles {
        bigint user_id PK,FK
        bigint role_id PK,FK
    }
    role_permissions {
        bigint role_id PK,FK
        bigint permission_id PK,FK
    }
```

**约束：**
- `users.id`、`roles.id`、`permissions.id`：BigInteger（SQLite 变体 Integer）自增主键。
- `username`、`email`、`role.code`、`permission.code` 唯一索引。
- `user_roles` 复合主键 `(user_id, role_id)`；两侧外键 `ON DELETE CASCADE`。
- `role_permissions` 复合主键 `(role_id, permission_id)`；两侧外键 `ON DELETE CASCADE`。
- 实体表 `users`、`roles`、`permissions` 带 `created_at`、`updated_at`，由 `TimestampMixin` 维护；关联表 `user_roles`、`role_permissions` 为复合主键，无时间列。
- 本期不改表结构；仅权限码数据由同步脚本替换。

---

## 三、权限码常量与元数据设计

### 3.1 文件与责任

| 文件 | 责任 |
|------|------|
| `src/core/permissions.py` | 权限码常量 `Perm`、权限元数据 `PERMISSION_DEFINITIONS`、角色定义 `ROLE_DEFINITIONS`、高危码集合、权限集合计算辅助 |
| `src/core/deps.py` | `get_current_user()` 显式加载角色与权限 |
| `src/core/exceptions.py` | 新增业务错误码常量 |
| `src/core/authz.py`（可选拆分） | `require()` 依赖与越权日志；若不拆则放在 `permissions.py` |
| `test/test_permissions.py` | 常量、元数据、权限集合计算单元测试 |
| `test/test_authz.py` | `require()`、超管、401/40301、日志测试 |
| `test/test_permission_coverage.py` | 路由覆盖测试 |
| `test/test_authz_sql_count.py` | SQL 条数/无 N+1 测试 |
| `.github/workflows/backend-test.yml` | CI 执行测试 |

### 3.2 `Perm` 常量清单（46 条）

| 模块 | 常量名 | 权限码 |
|------|--------|--------|
| user | `Perm.USER_READ` | `user:read` |
| user | `Perm.USER_CREATE` | `user:create` |
| user | `Perm.USER_UPDATE` | `user:update` |
| user | `Perm.USER_DELETE` | `user:delete` |
| user | `Perm.USER_ASSIGN_ROLE` | `user:assign_role` |
| role | `Perm.ROLE_READ` | `role:read` |
| role | `Perm.ROLE_CREATE` | `role:create` |
| role | `Perm.ROLE_UPDATE` | `role:update` |
| role | `Perm.ROLE_DELETE` | `role:delete` |
| role | `Perm.ROLE_ASSIGN_PERMISSION` | `role:assign_permission` |
| permission | `Perm.PERMISSION_READ` | `permission:read` |
| permission | `Perm.PERMISSION_CREATE` | `permission:create` |
| permission | `Perm.PERMISSION_UPDATE` | `permission:update` |
| permission | `Perm.PERMISSION_DELETE` | `permission:delete` |
| agent | `Perm.AGENT_READ` | `agent:read` |
| agent | `Perm.AGENT_CREATE` | `agent:create` |
| agent | `Perm.AGENT_UPDATE` | `agent:update` |
| agent | `Perm.AGENT_DELETE` | `agent:delete` |
| agent | `Perm.AGENT_PUBLISH` | `agent:publish` |
| agent | `Perm.AGENT_CONTROL` | `agent:control` |
| prompt | `Perm.PROMPT_READ` | `prompt:read` |
| prompt | `Perm.PROMPT_CREATE` | `prompt:create` |
| prompt | `Perm.PROMPT_UPDATE` | `prompt:update` |
| prompt | `Perm.PROMPT_DELETE` | `prompt:delete` |
| prompt | `Perm.PROMPT_PUBLISH` | `prompt:publish` |
| model | `Perm.MODEL_READ` | `model:read` |
| model | `Perm.MODEL_CREATE` | `model:create` |
| model | `Perm.MODEL_UPDATE` | `model:update` |
| model | `Perm.MODEL_DELETE` | `model:delete` |
| provider | `Perm.PROVIDER_READ` | `provider:read` |
| provider | `Perm.PROVIDER_CREATE` | `provider:create` |
| provider | `Perm.PROVIDER_UPDATE` | `provider:update` |
| provider | `Perm.PROVIDER_DELETE` | `provider:delete` |
| provider | `Perm.PROVIDER_TEST` | `provider:test` |
| knowledge | `Perm.KNOWLEDGE_READ` | `knowledge:read` |
| knowledge | `Perm.KNOWLEDGE_CREATE` | `knowledge:create` |
| knowledge | `Perm.KNOWLEDGE_UPDATE` | `knowledge:update` |
| knowledge | `Perm.KNOWLEDGE_DELETE` | `knowledge:delete` |
| knowledge | `Perm.KNOWLEDGE_UPLOAD` | `knowledge:upload` |
| knowledge | `Perm.KNOWLEDGE_SEGMENT` | `knowledge:segment` |
| tool | `Perm.TOOL_READ` | `tool:read` |
| tool | `Perm.TOOL_CREATE` | `tool:create` |
| tool | `Perm.TOOL_UPDATE` | `tool:update` |
| tool | `Perm.TOOL_DELETE` | `tool:delete` |
| tool | `Perm.TOOL_TOGGLE` | `tool:toggle` |
| tool | `Perm.TOOL_TEST` | `tool:test` |

### 3.3 权限元数据

`PERMISSION_DEFINITIONS` 是有序定义列表，每条包含：`code`、`name`、`description`、`module`、`action`、`high_risk`。用途：

- `scripts/sync_permissions.py` upsert 权限表（`permissions` 只存 code/name/description，module/action/high_risk 留在代码常量中）。
- 超管 `/users/me` 返回全部 46 条时按该定义顺序输出。
- 覆盖测试断言路由权限码均属于该集合。

`ROLE_DEFINITIONS` 定义 4 个种子角色及权限码集合：

| 角色 code | 名称 | 权限码集合 |
|-----------|------|-----------|
| `admin` | 管理员 | 全部 46 条 |
| `developer` | 开发者 | `user:read`、`role:read`、agent 全部 6、prompt 全部 5、model 全部 4、provider 全部 5、tool 全部 6、knowledge 全部 6（共 34 条） |
| `operator` | 运营人员 | `agent:read`、`agent:control`、`knowledge:read`、`knowledge:upload`、`tool:read`、`tool:toggle`、`prompt:read`（共 7 条） |
| `viewer` | 访客 | 9 个模块的 `read` 码（共 9 条） |

`HIGH_RISK_PERMISSION_CODES` 固定为：`user:assign_role`、`role:assign_permission`、`role:create`、`permission:create`。

### 3.4 新增错误码常量

| 常量 | 值 | 消息 | 使用场景 |
|------|----|------|----------|
| `ERR_FORBIDDEN` | 40301 | 无权限执行此操作 | `require()` 判定失败 |
| `ERR_ADMIN_ROLE_LOCKED` | 40302 | 受保护角色不可修改 | 修改/删除 `admin` 角色 |
| `ERR_HIGH_RISK_PERMISSION` | 40303 | 高危权限码仅允许授予 admin 角色 | 向非 admin 角色分配高危码 |
| `ERR_BUILTIN_PERMISSION` | 40304 | 内置权限码不可删除 | 删除 46 条内置权限之一 |

> 错误码全部通过 `BizException` 返回 HTTP 200 + `{code, message, data: null}`。

---

## 四、接口与依赖契约

### 4.1 `require(code: str)` 契约

- 返回值：一个异步依赖函数，供 `Depends(require(Perm.XXX))` 使用。
- 依赖函数内部依赖 `get_current_user`（`Depends`），先完成认证，再执行授权。
- 成功时返回当前 `User` 对象；路由可按 `user: User = Depends(require(...))` 获取。
- 失败时：`is_superuser` 为真直接返回；否则所需权限码不在当前用户权限集合时，先写越权日志，再抛 `BizException(40301, "无权限执行此操作")`。
- 依赖函数对象必须挂载属性 `__permission__ = code`，供覆盖测试识别；不要在测试中比较函数对象本身。
- `code` 必须来自 `Perm` 常量；实现不校验字符串格式，由测试保证。

### 4.2 `get_current_user` 契约

- 签名保持 `async def get_current_user(token: str = Depends(oauth2_scheme), db: AsyncSession = Depends(get_db)) -> User`。
- 内部由 `db.get` 改为显式 `select(User).options(selectinload(User.roles).selectinload(Role.permissions)).where(User.id == user_id)`，确保授权路径不会触发懒加载。
- 错误分支保持现状：token 异常/用户不存在/账号禁用均抛 `BizException(401, ...)`。
- 保持 `is_active` 检查在 `is_superuser` 短路之前生效。

### 4.3 权限集合计算契约

- `user_permission_codes(user: User) -> list[str]`：纯函数，输入对象须已加载 `roles` 与 `roles[].permissions`。
- 超管：返回 46 条全部权限码（按 `PERMISSION_DEFINITIONS` 顺序）。
- 非超管：合并所有角色的权限码，去重，按定义顺序输出；无角色返回空列表。
- 不得在函数内发起数据库查询。

### 4.4 越权日志契约

- 通过 `loguru.logger.warning` 输出一条结构化消息，至少包含：`user_id`、`username`、`method`、`path`、`permission`。
- 日志不写入数据库；不记录 token、密码等敏感信息。
- 测试可用日志捕获断言字段存在。

### 4.5 覆盖测试契约

- 测试文件：`test/test_permission_coverage.py`。
- 遍历 `create_app().routes`，过滤 FastAPI 自带路径：`/openapi.json`、`/docs`、`/docs/oauth2-redirect`、`/redoc`。
- 豁免名单（精确 `(method, path)`，不做前缀匹配）：

| Method | Path | 理由 |
|--------|------|------|
| POST | `/api/v1/auth/login` | 登录前必须可用 |
| GET | `/api/v1/captcha` | 登录前必须可用 |
| POST | `/api/v1/captcha` | 登录前必须可用 |
| GET | `/api/v1/users/me` | 仅需登录，无权限码语义 |
| GET | `/health` | 健康检查 |

- 对每条非豁免业务路由，递归遍历 `route.dependant.dependencies` 及其子依赖，收集 `call.__permission__`。
- 断言：
  1. 恰好存在 1 个 `__permission__` 标记；
  2. 该标记值属于 46 条权限码集合；
  3. 不含 `*`，格式为 `模块:动作`；
  4. 标记路由总数 = 72（73 个业务接口减去 `GET /users/me`）；豁免路由不计入；
  5. 路由 `(method, path)` 与预期映射快照一致（可在测试文件维护完整映射表，防多挂/错挂）。
- 路径规范化：除根路径外去掉尾斜杠再比较；动态路径参数按路由模板（`{id}`）比较。
- 不把 `/auth` 等前缀整体豁免。

---

## 五、UI 页面设计（本模块不直接产页面）

- 核心授权层不新增页面；为其余模块页面提供统一交互基础。
- 前端显示约定：
  - 无权限按钮/菜单不渲染。
  - 后端返回 `code=40301` 时弹「无权限执行此操作」，留在当前页。
  - 后端返回 `code=40302/40303/40304` 时展示后端 `message`，留在当前页。
- 原型阶段无需新增 HTML 文件；在 `docs/ui/v9_system.html` 校对「无权限提示」与角色差异展示，具体任务见 `frontend-plan.md`。

---

## 六、实施任务

### Task 1: 权限码常量与元数据

**Files:**
- Create: `src/core/permissions.py`
- Test: `test/test_permissions.py`

**Interfaces:**
- Consumes: 无
- Produces:
  - `class Perm`：46 个字符串类属性，值为「模块:动作」
  - `PermissionDefinition`：`code: str`、`name: str`、`description: str`、`module: str`、`action: str`、`high_risk: bool`
  - `PERMISSION_DEFINITIONS: tuple[PermissionDefinition, ...]`（长度 46，顺序固定）
  - `ROLE_DEFINITIONS: dict[str, tuple[str, str, str, tuple[str, ...]]]`（code、name、description、权限码集合）
  - `HIGH_RISK_PERMISSION_CODES: frozenset[str]`（4 条）
  - `user_permission_codes(user: User) -> list[str]`

- [ ] **Step 1: 写常量与元数据测试**
  - `test/test_permissions.py` 覆盖：
    1. `Perm` 字符串属性数量为 46，全部唯一；
    2. 每条权限码匹配 `^[a-z_]+:[a-z_]+$`，不含 `*`；
    3. 模块集合恰好为 `user/role/permission/agent/prompt/model/provider/knowledge/tool`；
    4. `PERMISSION_DEFINITIONS` 数量 46，code 与 `Perm` 属性值一一对应，无重复；
    5. `HIGH_RISK_PERMISSION_CODES` 为指定 4 条；
    6. `ROLE_DEFINITIONS` 含 admin/developer/operator/viewer；数量分别为 46/34/7/9；developer/operator/viewer 不包含任何高危码。
  - 断言使用集合比较与精确计数，不使用模糊匹配。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_permissions.py -v`
  - Expected: FAIL（模块 `src.core.permissions` 不存在）。

- [ ] **Step 3: 实现 `src/core/permissions.py`**
  - 定义 `Perm`、`PermissionDefinition`、`PERMISSION_DEFINITIONS`、`ROLE_DEFINITIONS`、`HIGH_RISK_PERMISSION_CODES`。
  - 实现 `user_permission_codes(user)`：
    - 超管返回全部 46 条，顺序按 `PERMISSION_DEFINITIONS`；
    - 非超管合并 `user.roles` 中每个 `role.permissions` 的 `code`，去重后按定义顺序返回；
    - 不执行任何数据库访问。
  - 角色定义常量引用 `Perm` 常量，不写裸字符串。
  - 模块不导入 `fastapi`，避免依赖环。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_permissions.py -v`
  - Expected: PASS。

- [ ] **Step 5: 提交**
  - `git add src/core/permissions.py test/test_permissions.py`
  - `git commit -m "授权层：定义46条权限码常量与角色权限映射"`

---

### Task 2: 越权错误码与授权依赖

**Files:**
- Modify: `src/core/exceptions.py`
- Modify: `src/core/deps.py`
- Create: `src/core/authz.py`（或放在 `src/core/permissions.py`，择一后全项目统一）
- Test: `test/test_authz.py`

**Interfaces:**
- Consumes: Task 1 的 `Perm`、`user_permission_codes`
- Produces:
  - `src.core.exceptions` 常量：`ERR_FORBIDDEN=40301`、`ERR_ADMIN_ROLE_LOCKED=40302`、`ERR_HIGH_RISK_PERMISSION=40303`、`ERR_BUILTIN_PERMISSION=40304`
  - `src.core.authz.require(code: str) -> Callable`；返回的依赖函数挂载 `__permission__ = code`
  - `get_current_user` 显式加载 `User.roles → Role.permissions`

- [ ] **Step 1: 写授权依赖测试**
  - `test/test_authz.py` 覆盖：
    1. 无 token 调用受保护测试路由 → HTTP 401，响应体 `detail` 存在且无 `code`；
    2. 过期/无效 token → HTTP 200，`code=401`；
    3. 普通用户持有需求权限码 → 200；
    4. 普通用户缺少权限码 → HTTP 200，`code=40301`，`message="无权限执行此操作"`；
    5. 普通用户无任何角色 → `code=40301`；
    6. 超管无角色 → 放行；
    7. 超管但 `is_active=False` → `code=401`；
    8. 越权时记录 warning 日志，包含用户 ID、路径、权限码；
    9. `require(Perm.USER_READ).__permission__ == "user:read"`。
  - 测试用最小临时路由挂载 `require`，不依赖具体业务模块。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_authz.py -v`
  - Expected: FAIL（`src.core.authz` 与错误码未定义）。

- [ ] **Step 3: 实现错误码、加载与 `require()`**
  - `exceptions.py` 增加 4 个常量。
  - `deps.py` 的 `get_current_user` 改为显式 select + `selectinload`，保持签名和 401 行为不变。
  - `require(code)`：
    - 内部 checker 依赖 `get_current_user`；
    - 超管直接返回 `user`；
    - 计算 `user_permission_codes(user)`；不包含 `code` 时用 loguru 记录字段并抛 `BizException(ERR_FORBIDDEN, "无权限执行此操作")`；
    - 设置 `checker.__permission__ = code`；
    - 返回 `user`。
  - 避免 `src/core/deps.py` 反向导入 `src/core/authz.py` 造成环：由 `authz` 导入 `deps.get_current_user`。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_authz.py -v`
  - Expected: PASS。

- [ ] **Step 5: 提交**
  - `git add src/core/exceptions.py src/core/deps.py src/core/authz.py test/test_authz.py`
  - `git commit -m "授权层：实现require依赖与超管短路"`

---

### Task 3: 覆盖测试与 CI 接入

**Files:**
- Create: `test/test_permission_coverage.py`
- Create: `.github/workflows/backend-test.yml`
- Modify: `test/conftest.py`（如尚无，需新建，提供 app 与测试数据库 fixture）

**Interfaces:**
- Consumes: Task 2 的 `__permission__` 标记、`Perm` 常量、`create_app()`
- Produces: 覆盖测试报告；CI 在 push/PR 时运行 `pytest`（至少包含覆盖测试）

- [ ] **Step 1: 写覆盖测试**
  - 测试从 `src.main.create_app()` 获取应用，过滤自带路由。
  - 按「4.5 覆盖测试契约」实现递归依赖树遍历与豁免断言。
  - 维护预期映射表：与方法、路径、权限码逐条对应；未挂/挂错/多挂均失败。
  - 初始阶段可先建骨架断言（只检查非豁免路由均带标记）；所有 9 个模块补完后启用完整映射表与 72 条计数断言。
  - 断言：豁免路由不出现在带标记集合；业务路由数量为 73。

- [ ] **Step 2: 运行测试确认当前失败**
  - Run: `pytest test/test_permission_coverage.py -v`
  - Expected: FAIL，指出未挂 `require()` 的业务路由清单（这是实施期的进度驱动，不是测试缺陷）。

- [ ] **Step 3: 接入 CI**
  - 新建 `.github/workflows/backend-test.yml`：
    - 触发：`push`、`pull_request`；
    - Python 3.13；
    - 安装 `requirements.txt`；
    - 执行 `pytest test/test_permission_coverage.py -v` 与 `pytest -q`。
  - 若 CI 环境缺少必要环境变量，使用 `.env.example` 的测试默认值，不提交真实密钥。
  - 在计划验收中记录 CI 工作流名称与最近一次通过结果。

- [ ] **Step 4: 验证 CI 配置有效性**
  - 本地运行 `pytest test/test_permission_coverage.py -v`，确认失败信息为预期的未覆盖路由清单，而不是导入/收集错误。
  - Run: `pytest -q`
  - Expected: 其余已有测试通过；覆盖测试按进度失败（最终阶段必须通过）。

- [ ] **Step 5: 提交**
  - `git add test/test_permission_coverage.py test/conftest.py .github/workflows/backend-test.yml`
  - `git commit -m "授权层：新增权限覆盖测试并接入CI"`

---

### Task 4: SQL 条数与无 N+1 验证

**Files:**
- Create: `test/test_authz_sql_count.py`

**Interfaces:**
- Consumes: Task 2 的授权路径、业务模块的列表接口
- Produces: SQL 条数基线与回归测试

- [ ] **Step 1: 写 SQL 计数测试**
  - 使用 SQLAlchemy `event.listen("before_cursor_execute", ...)` 统计查询条数。
  - 场景：普通用户带 `agent:read` 调用 `GET /api/v1/agents?page=1&page_size=20`。
  - 断言：
    1. 单次请求 SQL 条数 ≤ 4（用户、角色、权限、业务列表/计数等按实际基线确认后写死，不随角色数变化）；
    2. `page_size=5` 与 `page_size=20` 的 SQL 条数相同；
    3. 若用户挂载 2 个角色，SQL 条数不增加（selectin 批量加载，不按角色逐条查询）。
  - 将实测条数记录在测试注释与本计划验收记录中。

- [ ] **Step 2: 运行测试确认基线**
  - Run: `pytest test/test_authz_sql_count.py -v`
  - Expected: 在业务模块补完权限后 PASS；若超标则 FAIL 并输出实际 SQL 列表。

- [ ] **Step 3: 根据结果调整加载策略**
  - 若出现逐行查询，检查 `get_current_user` 是否显式 selectinload、列表查询是否误访问了每行的关联权限。
  - 调整后重新运行至 PASS。

- [ ] **Step 4: 提交**
  - `git add test/test_authz_sql_count.py`
  - `git commit -m "授权层：补充权限判定SQL条数回归测试"`

---

## 七、验收检查

| 验收项 | 方法 | 预期 |
|--------|------|------|
| 46 条权限码齐全且唯一 | `pytest test/test_permissions.py -v` | PASS |
| 未登录（无 token） | 调受保护接口不带 Authorization | HTTP 401 + `detail`，无 `code` |
| token 过期/无效 | 使用过期 token 调受保护接口 | HTTP 200 + `code=401` |
| 无权限用户 | viewer 调写接口 | HTTP 200 + `code=40301` |
| 超管短路 | 超管调任意受保护接口 | 放行 |
| 停用超管 | `is_superuser=True` 且 `is_active=False` | `code=401` |
| 越权日志 | 触发 40301 后查应用日志 | 含 user_id/username/method/path/permission |
| 覆盖测试 | `pytest test/test_permission_coverage.py -v` | 全部通过，72 个带码路由 + 完整映射 |
| CI | push/PR 触发 | `backend-test.yml` 通过 |
| 无 N+1 | `pytest test/test_authz_sql_count.py -v` | SQL 条数恒定且 ≤ 基线 |

## 八、风险与应对

| 风险 | 应对 |
|------|------|
| 给路由加依赖时遗漏或加错 | 覆盖测试维护完整映射表并在 CI 强制运行 |
| 业务模块导入 `require` 方式不统一 | 统一从 `src.core.authz`（或 `src.core.permissions`）导入，见各模块计划 |
| 多角色权限计算误用懒加载 | `get_current_user` 显式 selectinload；SQL 计数测试 |
| 前端只按 HTTP 状态码处理 | 见 `frontend-plan.md` 的双通路 401/403 分支 |
| 403xx 错误码被前端当成 500 | 前端按 `json.code` 分支并展示 `message` |
