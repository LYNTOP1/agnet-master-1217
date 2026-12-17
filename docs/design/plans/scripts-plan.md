# 种子同步与引导脚本实施计划

> **供 agentic worker 使用：** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development 或 superpowers:executing-plans，按任务逐项执行本计划。步骤使用 `- [ ]` 复选框跟踪。
>
> **文档性质：** 本计划书只描述设计、接口契约、数据库模型与实施步骤，不包含可执行源码；实际编码在后续实施阶段按本计划执行。

**Goal:** 提供可重复执行的权限种子同步脚本与超管引导脚本，解决存量库 `seed_auth()` 守卫导致新权限码无法写入、以及无可用超管时无法恢复的问题。

**Architecture:** 新增 `scripts/` 包。`sync_permissions.py` 直连数据库，按 `src/core/permissions.py` 的单一事实来源：清理 9 条废弃旧权限及其映射（旧 12 条中 3 条与新码重叠，保留并由 upsert 更新）→ upsert 4 个种子角色 → upsert 46 条权限 → 重建 4 个种子角色的 `role_permissions`（含 admin，脚本是唯一允许写 admin 映射的入口）。`grant_superuser.py` 通过命令行把指定用户置为超管，不依赖现有管理 API。两者均为独立进程，不启动 FastAPI 应用。

**Tech Stack:** Python 3.13、SQLAlchemy 2.0 async、`src.infra.database` 引擎与会话工厂、loguru。

**Spec:** `docs/prd/PROJECT_SPEC_V2.md`（重点：3.4、3.5、3.6、4.3、9）

**依赖计划：** `core-authz-plan.md`（`Perm`、`PERMISSION_DEFINITIONS`、`ROLE_DEFINITIONS`、`HIGH_RISK_PERMISSION_CODES`）
**被依赖计划：** `role-plan.md`、`permission-plan.md`、`database-plan.md`、`user-plan.md`

---

## Global Constraints（全局约束）

- 前后端分离；脚本为后端运维入口，不暴露 HTTP 接口。
- 权限码单一事实来源必须是 `src/core/permissions.py`，脚本不得维护第二份权限清单。
- 不新增数据库表/列；脚本只做数据侧清理与重建。
- 脚本必须幂等：重复执行不产生重复行、不报错、不改变最终状态。
- 删除旧权限前先删除 `role_permissions` 中指向旧权限的关联行。
- `admin` 角色映射只能由 `sync_permissions.py` 重建；普通接口不可写 admin。
- 4 个种子角色：admin（46）、developer（34）、operator（7）、viewer（9）。
- 旧 12 条权限码必须显式处理（见 2.3）：与 46 条新码重叠的 `user:create`、`user:update`、`user:delete` 保留为合法新码，按新元数据更新且保留自定义角色的有效映射；其余 9 条废弃旧码（`user:list`、`role:list`、`role:assign`、`permission:list`、`agent:*`、`model:*`、`prompt:*`、`knowledge:*`、`tool:*`）删除权限及其关联行。
- 超管授予操作必须记录应用日志（loguru）；`is_superuser` 不进入普通用户接口入参。
- 不编写业务接口代码；本计划只产出脚本相关实现任务与文档。

## Review Focus

1. **重复执行产生重复行或报错**：连续执行两次 `sync_permissions`，权限 46 行、角色 4 行、映射 46/34/7/9，且第二次退出码为 0。
2. **旧权限外键悬空/残留**：只删 `permissions` 不删 `role_permissions` 会失败或残留；必须先删 9 条废弃旧码的关联行再删权限行，并验证无废弃码映射。重叠的 `user:create`、`user:update`、`user:delete` 不得被误删。
3. **误删自定义角色**：脚本只重建 4 个种子角色的映射，不得删除其他自建角色或其有效映射（仅清理 9 条废弃旧码的关联；重叠 3 条新码映射保留）。
4. **admin 角色映射被脚本之外的地方改写**：脚本是唯一写入口；重复运行后 admin 仍严格持有全部 46 条且仅持有 46 条。
5. **非 admin 角色意外获得高危码**：developer/operator/viewer 的结果集合不得包含 4 个高危码。
6. **存量库已有用户导致 seed 跳过**：只改 `init_data.py` 不写同步脚本无法更新存量库；验收必须在已有 admin 用户的库上执行同步脚本。
7. **超管引导目标不存在/重名**：用户名不存在应非零退出且不修改任何数据；已为超管时应幂等成功并记录日志。
8. **事务半途失败留下脏数据**：任一阶段异常应整事务回滚，不出现部分角色已重建、部分权限已删除的中间态。
9. **开发环境 SQLite 与 MySQL 兼容**：删除/插入语句不依赖特定方言；BigInteger/Integer 主键由现有模型处理。
10. **明文敏感信息进日志**：脚本日志不得输出密码、JWT、数据库 URL 中的凭据。

---

## 一、模块现状

- 项目根目录不存在 `scripts/` 包，也不存在 `sync_permissions.py`、`grant_superuser.py`。
- `init_data.py` 的 `seed_auth()` 开头有守卫：`if await _count(db, User): return`，只要库里有用户就整体跳过，因此存量库无法通过重跑 `init_data.py` 更新权限码。
- `init_data.py` 当前只有 2 个角色（admin、operator）与 12 条混用风格权限码。
- `src/infra/database.py` 提供异步引擎与会话工厂，可直接被脚本复用，不依赖应用启动。
- 当前无 `scripts/__init__.py`。

---

## 二、数据库设计

本模块不新增表。脚本操作对象为 RBAC 四表。完整模型见 `database-plan.md`、`core-authz-plan.md`。

### 2.1 概念模型（类图）

```mermaid
classDiagram
    class User {
      +int id
      +string username
      +bool is_superuser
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
    User "1" --> "*" UserRole
    Role "1" --> "*" UserRole
    Role "1" --> "*" RolePermission
    Permission "1" --> "*" RolePermission
```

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
        boolean is_superuser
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

### 2.3 数据变更口径

| 对象 | 同步前 | 同步后 |
|------|--------|--------|
| `permissions` | 旧 12 条混合风格（其中 `user:create`、`user:update`、`user:delete` 与新码重叠） | 新 46 条「模块:动作」 |
| `roles` | admin、operator（可能缺 developer/viewer） | admin、developer、operator、viewer |
| `role_permissions` | 指向旧码的关联行 | 4 个种子角色按 `ROLE_DEFINITIONS` 重建；其他自定义角色仅清理 9 条废弃旧码关联，重叠 3 条有效映射保留 |
| `users.is_superuser` | 原值 | 不变（仅 `grant_superuser.py` 可改） |
| 表结构 | — | 无变化，无需 Alembic 迁移 |

**旧码处理顺序（必须严格按此）：**

1. 显式声明 `LEGACY_PERMISSION_CODES`（12 条完整旧码）并计算实际删除集合 `OBSOLETE_LEGACY_CODES = LEGACY_PERMISSION_CODES - {46 条新权限码}`，结果为 9 条（`user:list`、`role:list`、`role:assign`、`permission:list`、`agent:*`、`model:*`、`prompt:*`、`knowledge:*`、`tool:*`）；
2. 查出 `permissions.code IN OBSOLETE_LEGACY_CODES` 的权限 ID 集合；
3. 删除 `role_permissions` 中 `permission_id IN (这些 ID)` 的行；
4. 删除 `permissions` 中这些废弃旧码行；
5. upsert 4 个角色；
6. upsert 46 条新权限（重叠的 `user:create`、`user:update`、`user:delete` 按 code 命中已有行，更新 name/description，不删除行、不清除自定义角色映射）；
7. 对 4 个种子角色：先删其现有 `role_permissions` 全部映射，再按 `ROLE_DEFINITIONS` 插入；
8. 提交事务并输出统计日志。

> **为何不能按 12 条旧码直接删除**：旧码中的 `user:create`、`user:update`、`user:delete` 与新 46 条中的码完全同名。若每次执行都按 `code IN LEGACY_PERMISSION_CODES` 删除，第一次运行后新插入的这 3 条码会在第二次运行时被再次删除并连带删除映射，破坏幂等与自定义角色有效授权。因此删除集合只取「废弃旧码」，重叠码统一走 upsert。

---

## 三、脚本契约

### 3.1 命令入口

| 命令 | 作用 | 退出码 |
|------|------|--------|
| `python -m scripts.sync_permissions` | 同步角色、权限与种子角色映射 | 成功 0；异常 1 |
| `python -m scripts.grant_superuser <username>` | 把指定用户名置为超管 | 成功/幂等 0；用户不存在或参数错误 1 |

**包结构：**

- `scripts/__init__.py`
- `scripts/sync_permissions.py`（含 `main()` 与 `if __name__ == "__main__"`）
- `scripts/grant_superuser.py`（同上）
- 可选：`scripts/__main__.py` 做子命令分发；若实现，必须同时保留上述两个 `-m scripts.<name>` 直接入口。

### 3.2 `sync_permissions.py` 行为契约

- 从 `src.infra.database` 获取引擎与会话工厂；使用 `AsyncSessionLocal` 开启单一事务。
- 旧码集合在脚本中显式声明：`LEGACY_PERMISSION_CODES`（12 条完整记录，不得从数据库模糊匹配推断）与 `OBSOLETE_LEGACY_CODES`（9 条实际删除集合，值 = `LEGACY_PERMISSION_CODES` 减去 46 条新码）；重叠的 3 条由权限 upsert 更新。
- 角色 upsert 按 `role.code`：不存在则创建；存在则更新 `name`、`description`。
- 权限 upsert 按 `permission.code`：不存在则创建；存在则更新 `name`、`description`。`name`/`description` 来自 `PERMISSION_DEFINITIONS`。
- 重建 4 个种子角色映射时：
  - `admin`：全部 46 条；
  - `developer`：34 条（user:read、role:read + agent/prompt/model/provider/tool/knowledge 全部权限）；
  - `operator`：7 条（agent:read、agent:control、knowledge:read、knowledge:upload、tool:read、tool:toggle、prompt:read）；
  - `viewer`：9 条（9 个模块的 read）。
- 不删除自定义角色；不触碰 `users` 表。
- `users.is_superuser`：仅空库初始化时由 `init_data.py` 给 admin 写入；存量库若需恢复超管，使用 `scripts/grant_superuser.py`，同步脚本不改该字段。
- 日志输出：删除旧码数量、角色新增/更新数量、权限新增/更新数量、各角色映射数量；不得输出数据库凭据。
- 事务失败整体回滚；异常向上抛并由入口打印错误、返回退出码 1。

### 3.3 `grant_superuser.py` 行为契约

- 参数：位置参数 `username`，且仅接受 1 个；参数个数不对打印用法并退出 1。
- 查询 `User` by `username`：
  - 不存在：打印明确错误（不泄露其他用户信息），退出 1，不修改数据；
  - 已存在且 `is_superuser=True`：幂等成功，记录日志，退出 0；
  - 已存在且 `is_superuser=False`：置为 `True`，提交事务，记录「授予超管」日志（含目标用户名、操作来源=CLI、时间），退出 0。
- 不创建用户、不改密码、不改角色映射。
- 可重复执行；不会把其他用户置为超管。

### 3.4 与 `init_data.py` 的关系

- `init_data.py` 的 `ROLE_DEFS`、`PERM_DEFS` 改为引用 `src/core/permissions.py` 的 `ROLE_DEFINITIONS`、`PERMISSION_DEFINITIONS`，删除旧 12 条硬编码（旧码清单见 2.3：其中 9 条废弃码不再出现，3 条重叠码由新定义取代）。
- `seed_auth()` 的守卫保留（空库初始化语义不变），但初始化内容改为 4 角色 + 46 权限 + 对应映射 + admin 用户（`is_superuser=True` 且绑定 admin 角色）。
- 存量库不依赖 `init_data.py`：部署后执行 `python -m scripts.sync_permissions`。
- 不在应用 lifespan 中自动执行同步，避免启动隐式改数据。

---

## 四、UI 页面设计

本模块不涉及前端页面。

- 运维操作通过命令行完成；前端「角色/权限管理」页面只展示同步后的数据。
- 前端不应提供「一键重置权限种子」「授予超管」按钮——避免把提权入口暴露为普通接口。
- 静态原型 `docs/ui/v9_system.html` 中角色管理页需体现：admin 角色带有「系统保护」标识且编辑/删除按钮不可用；该视觉说明由 role 计划与前端计划落地。

---

## 五、实施任务

### Task 1: 同步脚本（清理 + upsert + 映射重建）

**Files:**
- Create: `scripts/__init__.py`
- Create: `scripts/sync_permissions.py`
- Test: `test/test_sync_permissions.py`

**Interfaces:**
- Consumes: `src.core.permissions` 的 `PERMISSION_DEFINITIONS`、`ROLE_DEFINITIONS`、`HIGH_RISK_PERMISSION_CODES`
- Produces:
  - 可执行入口 `python -m scripts.sync_permissions`
  - 测试可调用的异步函数 `sync_permissions(session: AsyncSession) -> SyncSummary`（便于测试注入临时会话）
  - `SyncSummary`：`deleted_legacy: int`、`roles_created: int`、`roles_updated: int`、`permissions_created: int`、`permissions_updated: int`、`role_permission_counts: dict[str, int]`

- [ ] **Step 1: 写同步脚本测试**
  - `test/test_sync_permissions.py` 使用临时 SQLite 库（独立文件或内存库 + 建表）：
    1. **存量库场景**：预置旧 12 条权限、旧映射、admin/operator 角色与一条用户；运行 `sync_permissions(session)` 后：
       - 9 条废弃旧码（`user:list`、`role:list`、`role:assign`、`permission:list`、`agent:*`、`model:*`、`prompt:*`、`knowledge:*`、`tool:*`）不存在，且 `role_permissions` 中无指向这些旧 ID 的行（数量为 0）；
       - 与 46 条新码重叠的 `user:create`、`user:update`、`user:delete` 存在且元数据按新 `PERMISSION_DEFINITIONS` 更新；自定义角色对这三条的映射保留；
       - 权限表恰好 46 条且 code 等于常量集合；
       - 角色表含 4 个种子角色；
       - 映射数量为 admin=46、developer=34、operator=7、viewer=9；
       - 非 admin 角色不含任何 `HIGH_RISK_PERMISSION_CODES`；
    2. **幂等场景**：连续执行两次，第二次后所有计数不变、无重复行、`deleted_legacy=0`、退出正常，且 `user:create`、`user:update`、`user:delete` 仍存在；
    3. **自定义角色场景**：预置自定义角色及其对一条新权限码（含重叠码之一）的映射；同步后该角色仍存在且有效映射保留（仅 9 条废弃旧码关联被清理）；
    4. **事务失败场景**：模拟中途异常，断言事务回滚，角色/权限表回到执行前状态；
    5. **管理员用户不被改动**：预置用户的 `is_superuser`/密码/角色不变；
    6. `main()` 参数/入口测试：`python -m scripts.sync_permissions` 可导入执行，异常时退出码非 0。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_sync_permissions.py -v`
  - Expected: FAIL（`scripts` 包不存在）。

- [ ] **Step 3: 实现脚本**
  - 按「2.3 数据变更口径」和「3.2 行为契约」实现；使用 `src/core/permissions.py` 常量，不复制权限定义。
  - 单事务执行；日志使用 loguru；入口捕获异常返回退出码 1。
  - 显式声明 `LEGACY_PERMISSION_CODES`（12 条完整旧码）与 `OBSOLETE_LEGACY_CODES`（9 条实际删除集合），并加注释说明来源；删除逻辑只使用 `OBSOLETE_LEGACY_CODES`，重叠的 3 条交给权限 upsert。
  - 不依赖 `init_data.py`。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_sync_permissions.py -v`
  - Expected: PASS。

- [ ] **Step 5: 提交**
  - `git add scripts/__init__.py scripts/sync_permissions.py test/test_sync_permissions.py`
  - `git commit -m "授权层：新增权限种子同步脚本"`

---

### Task 2: 对齐 `init_data.py`

**Files:**
- Modify: `init_data.py`
- Test: `test/test_init_data.py`（新增）

**Interfaces:**
- Consumes: `ROLE_DEFINITIONS`、`PERMISSION_DEFINITIONS`
- Produces: 空库初始化时生成 4 角色、46 权限、正确映射、admin 用户

- [ ] **Step 1: 写新鲜数据库初始化测试**
  - 空库执行 `init_data` 的认证种子步骤（或 `seed_auth`）后断言：
    1. 角色为 admin/developer/operator/viewer；
    2. 权限 46 条且无通配符；
    3. 映射数量 46/34/7/9；
    4. admin 用户名 `admin`，`is_superuser=True`，绑定 `admin` 角色；
    5. 再次执行种子步骤不产生重复（守卫仍有效）。
  - 断言不依赖具体自增 ID。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_init_data.py -v`
  - Expected: FAIL（当前只有 2 角色、12 旧权限）。

- [ ] **Step 3: 修改 `init_data.py`**
  - 删除硬编码的 `ROLE_DEFS`、`PERM_DEFS`；改为从 `src/core/permissions.py` 构建。旧 12 条清单以 2.3 节为准：9 条废弃旧码不再出现，`user:create`/`user:update`/`user:delete` 由新定义取代。
  - `seed_auth()` 按 4 角色 + 46 权限 + 角色映射初始化。
  - 保留 `if await _count(db, User): return` 守卫；存量库仍走 `sync_permissions.py`。
  - 其他业务演示数据种子保持不变。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_init_data.py -v`
  - Expected: PASS。

- [ ] **Step 5: 提交**
  - `git add init_data.py test/test_init_data.py`
  - `git commit -m "授权层：更新初始化数据的角色与权限定义"`

---

### Task 3: 超管引导脚本

**Files:**
- Create: `scripts/grant_superuser.py`
- Test: `test/test_grant_superuser.py`

**Interfaces:**
- Consumes: `User` 模型、会话工厂、loguru
- Produces:
  - 可执行入口 `python -m scripts.grant_superuser <username>`
  - 测试可调用异步函数 `grant_superuser(session: AsyncSession, username: str) -> GrantResult`（枚举：`GRANTED`、`ALREADY_SUPERUSER`、`USER_NOT_FOUND`）

- [ ] **Step 1: 写引导脚本测试**
  - 测试场景：
    1. 普通用户 → `is_superuser` 变 `True`，返回 `GRANTED`，记录日志；
    2. 已是超管 → 返回 `ALREADY_SUPERUSER`，数据不变，幂等；
    3. 用户不存在 → 返回 `USER_NOT_FOUND`，数据不变，CLI 退出码 1；
    4. 参数缺失/多余 → CLI 打印用法并退出 1；
    5. 不新增用户、不改其他用户、不改角色映射；
    6. 日志包含目标用户名与操作来源，不含密码/哈希。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_grant_superuser.py -v`
  - Expected: FAIL（脚本不存在）。

- [ ] **Step 3: 实现脚本**
  - 按「3.3 行为契约」实现；日志经 loguru。
  - CLI 入口 `asyncio.run(main())`；异常打印可读错误并返回 1。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_grant_superuser.py -v`
  - Expected: PASS。

- [ ] **Step 5: 提交**
  - `git add scripts/grant_superuser.py test/test_grant_superuser.py`
  - `git commit -m "授权层：新增超管引导脚本"`

---

### Task 4: 运维文档与端到端验证

**Files:**
- Modify: `docs/prd/PROJECT_SPEC_V2.md`（仅如需补充命令说明；不改决策）
- Modify: `docs/design/plans/README.md`（校对「运维命令」索引一节）
- Test: 手工/脚本验收

- [ ] **Step 1: 本地存量库验证**
  - 备份 `chenguang.db`（或测试库副本）后执行 `python -m scripts.sync_permissions`。
  - 断言：权限 46、角色 4、映射 46/34/7/9、9 条废弃旧码为 0、3 条重叠新码存在；重复执行一次结果一致。
  - 若失败，按事务回滚结果恢复备份。

- [ ] **Step 2: 超管恢复验证**
  - 在测试库把 admin 用户 `is_superuser` 置为 `False`（或使用测试账号），执行 `python -m scripts.grant_superuser <username>`。
  - 断言：用户标志恢复为 True；日志可查；再次执行退出码 0 且无副作用。

- [ ] **Step 3: 记录结果**
  - 在验收记录中写明执行日期、数据库类型（SQLite）、命令、结果计数；不记录真实账号密码。

- [ ] **Step 4: 提交**
  - `git add docs/design/plans/README.md`
  - `git commit -m "授权层：补充权限同步与超管恢复操作说明"`

---

## 六、验收检查

| 验收项 | 方法 | 预期 |
|--------|------|------|
| 存量库同步 | 对含 admin 用户的库执行同步脚本 | 角色 4、权限 46、9 条废弃旧码为 0、3 条重叠新码存在、映射 46/34/7/9 |
| 幂等 | 连续执行两次 | 第二次成功、无重复行、计数不变、重叠码未被再次删除 |
| 旧外键清理 | 查 `role_permissions` | 无 9 条废弃旧权限 ID 关联 |
| admin 锁定映射 | 查 admin 角色权限 | 恰好 46 条 |
| 非 admin 无高危码 | 查 developer/operator/viewer | 与高危码交集为空 |
| 自定义角色保留 | 预置自定义角色后同步 | 角色存在，旧码关联被清理，新码映射保留 |
| 超管恢复 | 停用标志后执行 CLI | 标志恢复 True，日志可查 |
| 超管幂等/不存在 | 重复执行/传入不存在用户名 | 幂等成功 / 非零退出且数据不变 |
| 空库初始化 | 新库执行 init_data | 4 角色、46 权限、admin 超管 |
| 事务回滚 | 模拟异常 | 无半完成数据 |
