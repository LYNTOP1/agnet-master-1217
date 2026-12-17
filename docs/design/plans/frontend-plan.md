# 前端联动与静态 UI 设计实施计划

> **供 agentic worker 使用：** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development 或 superpowers:executing-plans，按任务逐项执行本计划。步骤使用 `- [ ]` 复选框跟踪。
>
> **文档性质：** 本计划书只描述设计、接口契约、数据库模型与实施步骤，不包含可执行源码；实际编码在后续实施阶段按本计划执行。

**Goal:** 前端按 `/users/me` 返回的权限集合实现菜单/按钮显隐；`client.ts` 同时按 HTTP 状态码与业务码处理两条 401 通路与 40301；校对静态 UI 原型的权限相关状态。

**Architecture:** React 19 + TypeScript + Vite（PC 端，无移动端/小程序）。新增权限上下文（从 `GET /api/v1/users/me` 加载 `is_superuser`、`permissions`、`roles`），提供 `hasPermission(code)` 判断；`DashboardLayout` 菜单项声明所需权限码并按上下文过滤；页面按钮按同一工具函数显隐；`client.ts` 统一处理 HTTP 401、业务码 401、40301、40302/40303/40304；静态原型 `docs/ui/*.html` 保持设计系统一致。

**Tech Stack:** React 19、TypeScript 严格模式、Vite、React Router、shadcn/Radix UI、lucide-react、原生 fetch、静态 HTML/CSS/JS。

**Spec:** `docs/prd/PROJECT_SPEC_V2.md`（重点：4.4、6.1–6.4、8.1#5、9 章第 9 步）

**依赖计划：** `core-authz-plan.md`（错误码与 46 条权限码）、`user-plan.md`（`UserMeRead`）、各业务模块计划
**被依赖计划：** 无

---

## Global Constraints（全局约束）

- 前端是 React PC 端；不做鸿蒙/Android/iOS/微信小程序。
- 前端显隐只是体验优化，不是安全边界；所有校验以后端为准。
- 权限码与后端 46 条一致，覆盖 9 个模块前缀（`user`、`role`、`permission`、`agent`、`prompt`、`model`、`provider`、`knowledge`、`tool`；此处仅表示模块名，不是通配符权限码）。
- 权限码集中在前端常量/类型中，与后端一一对应；禁止散落裸字符串（页面引用常量）。
- `UserRead` 不包含权限；只有 `/users/me` 返回 `UserMeRead`（`is_superuser`、`roles`、`permissions`）。
- 401 处理双通路：HTTP 401（未带 token，body 无 `code`）和 HTTP 200 + `code=401`（token 过期/无效）都要清 token 并跳 `/login`。
- `code=40301`：提示「无权限执行此操作」，留在当前页，不刷新数据，不跳登录页。
- `code=40302/40303/40304`：展示后端 `message`，留在当前页。
- 不改变现有布局视觉体系：设计系统见 `docs/design/ui/ChenguangAgentDesign.md`，静态原型位于 `docs/ui/`。
- 不新增移动端原型；不引入测试运行器（前端暂无 Vitest/Jest，保持现状）。
- 本计划不编写可执行源码。

## Review Focus

1. **HTTP 401 与业务码 401 双通路**：当前 `client.ts` 的 `res.status === 401` 分支对「token 过期」不命中（那时 HTTP 200 + `code=401`），只处理业务码分支会漏掉未带 token 的情况；两分支都要测试/验证。
2. **40301 跳登录**：40301 时若走通用错误抛出，页面可能因未捕获错误崩溃或清空数据；必须捕获并留在当前页，不触发全局登出。
3. **权限加载时序**：页面在 `/users/me` 未返回前渲染按钮，会在加载完成后闪烁或误显；需要在父级等待或加载态处理。
4. **`/users/me` 请求失败**：返回 401 应跳登录；返回 500/网络错误应展示可重试错误，而不是一直空白。
5. **超管判定**：`is_superuser=true` 时不应依赖 `permissions` 字段是否齐全；`hasPermission` 对超管恒为 true。
6. **菜单写死**：`DashboardLayout.tsx` 的 `menuItems`/`systemMenuItems` 目前静态渲染；需逐项声明权限码并过滤，不出现「菜单藏了但路由仍可访问后空白报错」。
7. **直达路由**：无权限用户直接访问 `/system/roles` 等 URL，应显示无权限提示（可保留 `AuthGuard` 登录校验，另加页面级无权限兜底）。
8. **mock 模式不影响真实逻辑**：`VITE_USE_MOCK=true` 时权限上下文可能缺失；在真实后端模式必须工作；不把 mock 的通配符风格带到真实类型。
9. **多角色权限并集**：后端已合并返回；前端只按集合判断，不重复合并角色。
10. **40301 后数据不刷新**：按钮触发写操作返回 40301 后，列表已加载数据保持不变；不要 trigger re-fetch。
11. **权限页模块标签与只读**：`Permissions.tsx` 的模块标签至少补全 user/role/permission/provider，并最终覆盖全部 9 个模块；内置权限码禁用删除。
12. **原型一致性**：`docs/ui/*.html` 的静态页与权限显隐规则不一致时，以本计划规则为准更新原型说明；不引入全新视觉风格。

---

## 一、现状盘点

### 1.1 `client.ts`（`app/src/services/api/client.ts`）

- `handleResponse` 当前：
  - `res.status === 401` → 清 token → `window.location.href = '/login'` → 抛错；
  - `!res.ok` → 抛 `API Error: status`；
  - `json.code !== undefined && json.code !== 200 && json.code !== 0` → 抛 `Error(json.message)`。
- 缺口：HTTP 200 + `code=401` 走的是通用 `json.code` 分支，只抛错不跳登录；`code=40301` 也只抛通用错误，页面无法区分「无权限」与「请求失败」。

### 1.2 `/users/me` 与类型

- `app/src/services/api/auth.ts` 只处理 login/captcha/logout；无 `/users/me` 调用封装。
- 后端 `UserMeRead` 由 `user-plan.md` 新增。
- `app/src/services/types/system.ts` 的 mock 类型（`Role`、`Permission` 模块/动作）与后端真实类型不一致，真实模式用 `api/system.ts` 的 `BackendUser`/`BackendRole`/`BackendPermission`。

### 1.3 菜单与布局

- `app/src/layouts/DashboardLayout.tsx` 第 47 行左右静态数组：
  - `menuItems`：工作台、Agent管理、模型管理、Prompt管理、知识库、工具管理、对话日志、数据统计；
  - `systemMenuItems`：用户管理、角色管理、权限管理、API密钥、审计日志、告警规则、系统配置。
- 路由 `app/src/App.tsx`：`/system/users|roles|permissions|api-keys|audit|alerts|settings`、各业务页。

### 1.4 静态原型

- `docs/ui/v1_dashboard.html` ~ `docs/ui/v9_system.html` 及 `docs/design/ui/ChenguangAgentDesign.md`、`docs/ui/ChenguangAgentPrototype.json`。

---

## 二、数据库设计说明

前端不直接操作数据库；展示的权限/角色数据来自后端 `permissions`、`roles`、`user_roles`、`role_permissions` 表（完整模型见 `database-plan.md`）。

### 2.1 前端消费的数据模型（概念）

```mermaid
classDiagram
    class UserMeRead {
      +int id
      +string username
      +string email
      +bool is_active
      +bool is_superuser
      +list~string~ roles
      +list~string~ permissions
    }
    class PermissionRead {
      +int id
      +string code
      +string name
      +string description
    }
    class RoleRead {
      +int id
      +string code
      +string name
      +string description
      +list~PermissionRead~ permissions
    }
    UserMeRead ..> RoleRead : roles仅含code
    RoleRead --> PermissionRead : 包含
```

### 2.2 物理数据来源（ER 模型）

```mermaid
erDiagram
    users ||--o{ user_roles : "user_id"
    roles ||--o{ user_roles : "role_id"
    roles ||--o{ role_permissions : "role_id"
    permissions ||--o{ role_permissions : "permission_id"

    users {
        bigint id PK
        varchar(50) username UK
        bool is_superuser
    }
    roles {
        bigint id PK
        varchar(100) code UK
    }
    permissions {
        bigint id PK
        varchar(100) code UK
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

- `/users/me` 返回 `permissions` 为后端已合并的顺序列表；前端不重复计算并集。
- 角色/权限管理页数据直接来自 `/roles`、`/permissions` 接口，不读用户表。

---

## 三、接口与前端契约

### 3.1 权限常量（前端）

- 新增前端权限码常量模块（如 `app/src/lib/permissions.ts`），导出与后端 46 条一致的常量对象，例如：
  - `USER_READ`、`USER_CREATE`、`USER_UPDATE`、`USER_DELETE`、`USER_ASSIGN_ROLE`
  - `ROLE_READ/CREATE/UPDATE/DELETE/ASSIGN_PERMISSION`
  - `PERMISSION_READ/CREATE/UPDATE/DELETE`
  - `AGENT_READ/CREATE/UPDATE/DELETE/CONTROL/PUBLISH`
  - `PROMPT_READ/CREATE/UPDATE/DELETE/PUBLISH`
  - `MODEL_READ/CREATE/UPDATE/DELETE`
  - `PROVIDER_READ/CREATE/UPDATE/DELETE/TEST`
  - `KNOWLEDGE_READ/CREATE/UPDATE/DELETE/UPLOAD/SEGMENT`
  - `TOOL_READ/CREATE/UPDATE/DELETE/TOGGLE/TEST`
- 类型 `PermissionCode` 为这些字符串的联合类型；禁止页面直接写裸字符串。
- 页面按钮/菜单引用常量，不写 `'agent:read'` 之类字面量（测试/检查可通过 ESLint 或人工审查，不强制引入新工具）。

### 3.2 权限上下文

- 新增加载：登录成功或进入受保护布局后调用 `GET /api/v1/users/me`。
- 上下文保存：`user`、`isSuperuser`、`roles`、`permissions`、`loading`、`error`。
- 判断函数：`hasPermission(code: PermissionCode): boolean`，超管恒 true；否则 `permissions.includes(code)`。
- 组件/页面通过 hook 获取 `hasPermission`；菜单与按钮共用。
- `/users/me` 返回 401（任一通路）由 `client.ts` 处理跳登录；其他错误在布局展示错误状态并提供重试，不无限重试。
- 权限数据在登录后加载一次；角色/权限管理页修改后需要重新加载上下文（变更成功后调用刷新上下文，不需要重新登录）。
- `localStorage` 不缓存权限集合作为权威；每次进入应用从后端获取。

### 3.3 `client.ts` 分支契约

| 响应形态 | 处理 |
|----------|------|
| HTTP 401（未带 token，body `{"detail": ...}` 无 `code`） | 清 token/用户信息 → 跳 `/login` → 抛统一未登录错误 |
| HTTP 200 且 `json.code === 401` | 同 HTTP 401：清 token → 跳 `/login` |
| HTTP 200 且 `json.code === 40301` | 抛可识别的「无权限」错误（带 code=40301），由调用页显示提示；不跳登录、不刷新数据 |
| HTTP 200 且 `json.code === 40302/40303/40304` | 抛带 code 与后端 message 的业务错误；页面展示 message |
| HTTP 200 且 `json.code` 为其他非 200/0 | 维持现有通用错误抛出 |
| HTTP 非 2xx（非 401） | 维持现有 `API Error: status` 抛出 |

- 错误对象需携带 `code` 字段（或使用 `ApiError` 类），便于页面区分 40301 与网络/服务器错误。
- 全局提示方式：可用现有页面内错误提示/轻量 toast；不新增依赖。
- 不在 `client.ts` 中对 40301 做 `window.location.href` 跳转。

### 3.4 路由与菜单权限映射

| 菜单/入口 | 路径 | 所需权限码 |
|-----------|------|-----------|
| 工作台 | `/` | 任意登录用户（无权限码） |
| Agent管理 | `/agents` | `agent:read` |
| 模型管理 | `/models` | `model:read` |
| ↳ 供应商 | `/models/providers` | `provider:read` |
| Prompt管理 | `/prompts` | `prompt:read` |
| 知识库 | `/knowledge` | `knowledge:read` |
| 工具管理 | `/tools` | `tool:read` |
| 对话日志 | `/conversations` | 无后端模块：本期按登录可见，或隐藏（见 3.5 决策） |
| 数据统计 | `/analytics` | 无后端模块：本期按登录可见，或隐藏 |
| 用户管理 | `/system/users` | `user:read` |
| 角色管理 | `/system/roles` | `role:read` |
| 权限管理 | `/system/permissions` | `permission:read` |
| API密钥 | `/system/api-keys` | 无后端模块：本期不隐藏或隐藏（见 3.5） |
| 审计日志 | `/system/audit` | 无后端模块：同上 |
| 告警规则 | `/system/alerts` | 无后端模块：同上 |
| 系统配置 | `/system/settings` | 无后端模块：同上 |

- 「系统设置」分组：如果组内所有子项都不渲染，则隐藏整个分组标题。
- 页面按钮矩阵按各业务模块计划（agent/prompt/model/provider/knowledge/tool/user/role/permission）。
- 无权限页面直达处理：路由进入后若页面所需主权限码不满足，渲染统一的「无权限访问」提示页（不请求业务接口）；登录校验仍由 `AuthGuard` 负责。

### 3.5 未实现模块菜单决策（已登记，按此执行）

| 菜单 | 本期处理 | 理由 |
|------|----------|------|
| 对话日志、数据统计 | 保留入口，不挂权限码（登录可见），点击进入现有 mock/占位页 | 后端无对应模块；V2 不新增权限码 |
| API密钥、审计日志、告警规则、系统配置 | 保留入口（登录可见）或保持现状，不挂权限码 | 同上，未实现模块不虚构权限码 |
| 前端 mock 数据（`mock/data/system.ts` 中 `*`、`conversation:read`、`agent:use`） | 本期不改 | 仅 `VITE_USE_MOCK=true` 时生效，真实模式不读 |

> 不显示/不隐藏哪一类，需在前端实现时记录到本计划「实现记录」；推荐保持这些未实现入口对登录用户可见，避免误以为功能消失。

### 3.6 各页面权限矩阵汇总

| 模块 | read | create | update | delete | 特殊动作 |
|------|------|--------|--------|--------|----------|
| 用户 | `user:read` | `user:create` | （无接口，页面不出现） | `user:delete` | `user:assign_role` 分配角色 |
| 角色 | `role:read` | `role:create` | `role:update` | `role:delete` | `role:assign_permission` 权限分配 |
| 权限 | `permission:read` | `permission:create` | `permission:update` | `permission:delete` | — |
| Agent | `agent:read` | `agent:create` | `agent:update` | `agent:delete` | `agent:control` 启停；`agent:publish` 发布/回滚 |
| Prompt | `prompt:read` | `prompt:create` | `prompt:update` | `prompt:delete` | `prompt:publish` 发布/回滚 |
| 模型 | `model:read` | `model:create` | `model:update` | `model:delete` | — |
| 供应商 | `provider:read` | `provider:create` | `provider:update` | `provider:delete` | `provider:test` 测试连接 |
| 知识库 | `knowledge:read` | `knowledge:create` | `knowledge:update` | `knowledge:delete` | `knowledge:upload` 上传/删除/重试文档；`knowledge:segment` 编辑/删除分段；检索测试复用 read |
| 工具 | `tool:read` | `tool:create` | `tool:update` | `tool:delete` | `tool:toggle` 启停；`tool:test` 测试 |

---

## 四、UI 页面设计（静态原型）

### 4.1 原型文件与页面映射

| 文件 | 覆盖模块 | 状态 |
|------|----------|------|
| `docs/ui/v1_dashboard.html` | 工作台 | 已有 |
| `docs/ui/v2_agents.html` | Agent 列表 | 已有 |
| `docs/ui/v3_models.html` | 模型（含供应商区块） | 已有 |
| `docs/ui/v4_prompts.html` | Prompt | 已有 |
| `docs/ui/v5_kb.html` | 知识库 | 已有 |
| `docs/ui/v6_tools.html` | 工具 | 已有 |
| `docs/ui/v7_conversations.html` | 对话日志（未实现模块） | 已有 |
| `docs/ui/v8_analytics.html` | 数据统计（未实现模块） | 已有 |
| `docs/ui/v9_system.html` | 系统管理（用户/角色/权限/API Key/审计/告警/设置） | 已有 |

> 原型由静态 HTML + CSS + JavaScript 构成，是设计交付物；真实前端实现为 React 页面。本轮不要求重做原型，仅校对与本计划相关的权限视角。

### 4.2 视觉规范（沿用）

- 色彩：主色 `#2C3E50`，强调 `#EFA47F`，辅助 `#1ABC9C`，中性 `#F5F5F5`，警示 `#D7393B`。
- 字体：正文 Inter，标题/强调 Playfair Display；16px 基础字号，行高 1.5。
- 侧边栏 240px；主区自适应；桌面 12 栅格。
- 组件：卡片圆角 4px、16px 内边距、有阴影；表格固定表头、交替行底色 `#F9F9F9`；删除按钮红色文本无底色；危险操作确认弹窗。
- 可访问性：对比度 ≥ 4.5:1；`prefers-reduced-motion` 减少动效；语义化标签。

### 4.3 新增/校对的原型状态

| 原型 | 需校对内容 |
|------|-----------|
| `v9_system.html` | 角色管理：admin 行「受保护」标识、编辑/删除禁用；权限管理：46 条按 9 模块分组、内置码禁用删除；无权限提示条 |
| `v2_agents.html` | 按钮区按权限显隐的说明标注（operator 仅启停） |
| `v3_models.html` | 供应商区块按钮权限标注；operator 无模型入口说明 |
| `v4_prompts.html` | 发布/回滚按钮显隐标注 |
| `v5_kb.html` | 上传/分段编辑按钮显隐标注 |
| `v6_tools.html` | 启停/测试按钮显隐标注 |
| `v1_dashboard.html` | 侧栏菜单无权限时的隐藏说明（可选注释） |

- 原型更新只通过注释/标注与静态交互演示权限状态，不改变既有视觉体系；不新增移动端 breakpoint 以外的新布局（现有响应式规则保持）。
- 原型中的权限说明文字需与 3.6 矩阵一致。

### 4.4 交互细节

- 搜索框 500ms 防抖或回车触发（现有设计约定）。
- 删除操作确认弹窗；确认后若 40301 显示提示且不关闭数据。
- 页面加载权限上下文期间显示加载骨架或占位，不先渲染无权限错误。
- 无权限页面提示页文案：「无权限访问此页面，请联系管理员分配权限」+ 返回工作台按钮。
- 40301 提示文案：「无权限执行此操作」。
- 40302 文案：「受保护角色不可修改」；40303：「高危权限码仅允许授予 admin 角色」；40304：「内置权限码不可删除」（均可直接使用后端 message）。

---

## 五、实施任务

### Task 1: 权限码常量与类型

**Files:**
- Create: `app/src/lib/permissions.ts`
- Modify: `docs/design/plans/frontend-plan.md`（实现记录）
- Test: 无前端测试运行器；通过 `npm run lint`、`npm run build` 验证

**Interfaces:**
- Consumes: 后端 46 条权限码清单
- Produces: `PERM`/`PermissionCode` 常量与类型

- [ ] **Step 1: 创建常量文件**
  - 导出与后端同名的 46 个常量和 `PermissionCode` 类型；按模块分组注释。
  - 导出 `HIGH_RISK_PERMISSION_CODES`（4 条）和 `ALL_PERMISSION_CODES`。
  - 不引入新依赖。

- [ ] **Step 2: 确认常量与后端一致**
  - 对照 `docs/prd/PROJECT_SPEC_V2.md` 第 3.3 节逐条核对数量=46、名称=「模块:动作」。
  - 记录核对结果到本计划实现记录。

- [ ] **Step 3: 运行前端检查**
  - Run: `cd app && npm run lint`
  - Expected: 无新增错误（注意 `npm.ps1` 执行策略问题用 `npm.cmd`）。
  - Run: `cd app && npm run build`
  - Expected: 构建通过。

- [ ] **Step 4: 提交**
  - `git add app/src/lib/permissions.ts docs/design/plans/frontend-plan.md`
  - `git commit -m "前端：新增与后端一致的权限码常量"`

---

### Task 2: `client.ts` 双通路与业务码分支

**Files:**
- Modify: `app/src/services/api/client.ts`
- Test: 无前端测试运行器；通过 lint/build 与真机联调验证（记录手动验证步骤与结果）

**Interfaces:**
- Consumes: 后端错误响应格式（4.4）
- Produces: `ApiError`（`code`、`message`、`status`）、401/40301/40302-40304 分支

- [ ] **Step 1: 改造响应处理**
  - 新增 `ApiError` 错误类型（在 `client.ts` 导出），含 `code: number`、`status: number`、`message`。
  - 处理顺序：
    1. `res.status === 401` → 清 token → 跳 `/login` → 抛 `ApiError(401, ...)`；
    2. 解析 body 失败时保持非 JSON 错误处理；
    3. `json.code === 401` → 清 token → 跳 `/login` → 抛 `ApiError(401, json.message)`；
    4. `json.code === 40301` → 抛 `ApiError(40301, "无权限执行此操作")`，不跳转；
    5. `json.code` 为 40302/40303/40304 → 抛 `ApiError(json.code, json.message)`；
    6. 其他非 200/0 业务码 → 抛 `ApiError(json.code ?? -1, json.message || '请求失败')`；
    7. 非 2xx 且非 401 → 抛 `ApiError(res.status, \`API Error: ${res.status}\`)`。
  - `get/post/put/delete` 的返回值解包逻辑保持（`json.data !== undefined ? json.data : json`）。
  - 不在 40301 时清 token 或跳转。

- [ ] **Step 2: 手动验证**
  - 启动后端 `uvicorn src.main:app --port 8080 --reload` 与前端 `npm.cmd run dev`。
  - 验证：
    1. 无 token 调受保护接口 → 清 token 跳 `/login`；
    2. 用过期 token 调接口 → 清 token 跳 `/login`；
    3. viewer 调写接口 → 40301 被页面捕获并提示，不跳登录。
  - 记录验证方式与结果（不写真实密码）。若无法手动验证，在实现记录中明确标注「未在浏览器验证」。

- [ ] **Step 3: 运行检查**
  - Run: `cd app && npm run lint` 与 `npm run build`
  - Expected: 通过。

- [ ] **Step 4: 提交**
  - `git add app/src/services/api/client.ts docs/design/plans/frontend-plan.md`
  - `git commit -m "前端：处理未登录与无权限双通路响应"`

---

### Task 3: `/users/me` 权限上下文与菜单显隐

**Files:**
- Create: `app/src/contexts/AuthContext.tsx`（或 hooks 目录下的权限 hook，按现有组织）
- Create: `app/src/services/api/user.ts`（或扩展已有 api 层）提供 `getMe(): Promise<UserMeRead>`
- Modify: `app/src/layouts/DashboardLayout.tsx`
- Modify: `app/src/App.tsx`（路由包裹权限上下文）
- Modify: `app/src/components/AuthGuard.tsx`（如需与上下文衔接）
- Test: 手动联调验证

**Interfaces:**
- Consumes: `GET /api/v1/users/me` 返回 `UserMeRead`
- Produces: `useAuth()`（`user`、`isSuperuser`、`roles`、`permissions`、`loading`、`hasPermission(code)`、`refresh`）

- [ ] **Step 1: 实现 `getMe` 与 `UserMeRead` 类型**
  - 类型字段：`id`、`username`、`email`、`is_active`、`is_superuser`、`roles: string[]`、`permissions: string[]`。
  - 使用 `apiClient.get<UserMeRead>('/users/me')`。

- [ ] **Step 2: 实现权限上下文**
  - 进入布局后请求 `/users/me`；loading 时渲染加载态，不渲染菜单错误状态。
  - `hasPermission(code)`：`isSuperuser === true || permissions.includes(code)`。
  - 提供 `refresh()` 供角色/权限变更后刷新。
  - `AuthGuard` 现有登录校验保留；401 由 client 统一处理跳登录。

- [ ] **Step 3: 菜单声明权限码并过滤**
  - 按 3.4 表给菜单项增加 `permission?: PermissionCode`。
  - 过滤不可见项；系统分组全空时隐藏分组。
  - 未实现模块菜单（对话日志/数据统计/API密钥/审计/告警/系统配置）按 3.5 决策处理（建议保留无权限码，登录可见）。

- [ ] **Step 4: 路由级无权限兜底**
  - 对业务路由在进入页面时检查主权限码；无权限时渲染统一无权限提示（不调用业务接口）。
  - 未实现模块路由保持现状。

- [ ] **Step 5: 验证三种身份**
  - admin：全部菜单可见；
  - viewer：业务菜单 read 可见、系统用户/角色/权限可见（read）；写按钮后续任务隐藏；
  - operator：模型管理菜单不可见，知识库、工具、Agent、Prompt 可见；系统管理菜单（用户/角色/权限）不可见，因为无 read 码。
  - 记录验证结果。

- [ ] **Step 6: 运行检查并提交**
  - Run: `cd app && npm run lint` 与 `npm run build`
  - Expected: 通过。
  - `git add app/src/contexts app/src/services/api/user.ts app/src/layouts/DashboardLayout.tsx app/src/App.tsx app/src/components/AuthGuard.tsx`
  - `git commit -m "前端：实现权限上下文与菜单按权限显隐"`

---

### Task 4: 页面按钮级权限控制

**Files:**
- Modify: `app/src/pages/agent/*.tsx`、`prompt/*.tsx`、`model/*.tsx`、`knowledge/*.tsx`、`tool/*.tsx`、`system/Users.tsx`、`system/Roles.tsx`、`system/Permissions.tsx`
- Modify: 相关页面使用的弹窗/表单子组件
- Test: 手动联调

**Interfaces:**
- Consumes: Task 3 的 `hasPermission`
- Produces: 各页面按钮按 3.6 矩阵显隐

- [ ] **Step 1: 逐模块改造**
  - Agent：新建/编辑/删除/启停/发布/回滚按钮按 `agent:create/update/delete/control/publish`。
  - Prompt：新建/编辑/删除/发布/回滚按 `prompt:create/update/delete/publish`。
  - 模型：新建/编辑/删除按 `model:create/update/delete`；供应商入口按 `provider:read`。
  - 供应商：新建 `provider:create`、编辑 `provider:update`、删除 `provider:delete`、测试 `provider:test`。
  - 知识库：新建/编辑/保存配置/删除/上传/删除文档/重试/编辑分段/删除分段按 3.6。
  - 工具：新建 `tool:create`、编辑 `tool:update`、删除 `tool:delete`、启停 `tool:toggle`、测试 `tool:test`。
  - 用户管理：添加用户 `user:create`、分配角色 `user:assign_role`、删除用户 `user:delete`（分配弹窗还需要 `role:read` 才能加载角色列表）。
  - 角色管理：新建 `role:create`、编辑 `role:update`、删除 `role:delete`、权限分配 `role:assign_permission`；admin 行按 `row.code === 'admin'` 禁用编辑/删除并显示保护标识。
  - 权限管理：新建 `permission:create`、编辑 `permission:update`、删除 `permission:delete`；内置码行禁用删除（与后端 46 条一致的前端常量集判断）。

- [ ] **Step 2: 错误处理**
  - 写操作捕获 `ApiError`：
    - `code === 40301`：提示「无权限执行此操作」，不刷新当前列表数据；
    - `code === 40302/40303/40304`：展示 `err.message`；
    - `code === 401`/HTTP 401：由 client 处理跳登录。
  - 读取类接口 40301（直达无权限页面）交给页面级兜底。

- [ ] **Step 3: 手动联调**
  - 用 admin、operator、viewer 三个账号分别验证矩阵；验证 operator 看不到 Agent 删除按钮且直接调接口返回 40301。
  - 记录验证结论与未覆盖项。

- [ ] **Step 4: 运行检查并提交**
  - Run: `cd app && npm run lint` 与 `npm run build`
  - Expected: 通过。
  - `git add app/src/pages ...`
  - `git commit -m "前端：按权限控制各模块操作按钮"`

---

### Task 5: 权限/角色页展示补全与静态原型校对

**Files:**
- Modify: `app/src/pages/system/Permissions.tsx`（模块标签补全、内置码禁用删除）
- Modify: `docs/ui/v9_system.html`（如需补注/交互演示）
- Modify: `docs/ui/v2_agents.html`、`v3_models.html`、`v4_prompts.html`、`v5_kb.html`、`v6_tools.html`（权限显隐说明标注）
- Modify: `docs/design/ui/ChenguangAgentDesign.md`（如补充权限交互约定）

**Interfaces:**
- Consumes: 3.6 权限矩阵、设计系统 4.2
- Produces: 前端展示与静态原型一致

- [ ] **Step 1: 补全模块标签映射**
  - `getModuleTag`/`MODULE_COLORS` 至少增加 `user`（用户）、`role`（角色）、`permission`（权限）、`provider`（供应商），并覆盖全部 9 个模块的中文标签/颜色。
  - 分组依据仍 `code.split(':')[0]`，对 46 条新码有效。

- [ ] **Step 2: 内置权限码行处理**
  - 根据前端常量 `ALL_PERMISSION_CODES` 判断是否为内置码；内置码禁用删除按钮并加「内置」标记。
  - 新建权限弹窗提示格式「模块:动作」，禁止 `*`（前端输入校验 + 依赖后端 400）。

- [ ] **Step 3: 静态原型校对**
  - `v9_system.html`：角色页 admin 保护标识与禁用按钮、权限页 9 模块分组与 46 条、无权限提示条。
  - 各业务原型页补充按钮权限说明文字（注释或可见标签），与 3.6 一致。
  - 更新 `ChenguangAgentDesign.md` 交互细节中与权限显隐/40301/受保护角色相关条目。
  - 不新增移动端原型文件。

- [ ] **Step 4: 打开原型检查**
  - 在浏览器打开修改后的 HTML，确认无布局破损、样式与设计系统一致（可由人工浏览器验证；记录截图或验证步骤）。
  - 记录无法自动验证的项。

- [ ] **Step 5: 提交**
  - `git add app/src/pages/system/Permissions.tsx docs/ui docs/design/ui/ChenguangAgentDesign.md`
  - `git commit -m "前端：补全权限页模块展示并校对静态原型"`

---

### Task 6: 验收级端到端检查

**Files:**
- Modify: `docs/design/plans/frontend-plan.md`（实现记录与验证结果）

**Interfaces:**
- Consumes: 后端已完成授权层与种子同步
- Produces: 验收记录

- [ ] **Step 1: 准备账号**
  - admin（超管）、developer、operator、viewer 账号（通过种子 + 管理接口分配角色创建）。不记录真实密码。

- [ ] **Step 2: 验收场景**
  - `viewer` 登录：看不到写操作入口；直接 `POST /roles` 返回 40301；点任何可见只读页正常。
  - `operator` 登录：能看到 Agent 列表并启停；无删除按钮；直接 `DELETE /agents/{id}` 返回 40301；看不到模型管理菜单。
  - `admin` 登录：全部菜单；角色页 admin 角色保护；可分配角色；分配后被分配用户刷新页面生效。
  - 无 token/过期 token：跳转 `/login`。
  - 新建无角色用户：登录后菜单只剩工作台，业务接口 40301。

- [ ] **Step 3: 记录并提交**
  - 将实际验证结果写入本计划「实现记录」；未验证项明确列出。
  - `git add docs/design/plans/frontend-plan.md`
  - `git commit -m "前端：记录授权联动验收结果"`

---

## 六、验收检查

| 验收项 | 方法 | 预期 |
|--------|------|------|
| 权限码常量 | 对照 spec 3.3 | 46 条与后端一致 |
| 无 token 跳登录 | 真机/接口 | HTTP 401 → 清 token 跳 `/login` |
| 过期 token 跳登录 | 真机/接口 | HTTP 200 + code 401 → 跳 `/login` |
| 40301 不跳登录 | viewer 写操作 | 页面提示，留当前页 |
| 菜单显隐 | 三个角色登录 | 符合 3.4 |
| 按钮显隐 | 三个角色遍历业务页 | 符合 3.6 |
| operator 直接调删除 | `DELETE /agents/{id}` | 40301（前端隐藏 + 后端拒绝） |
| admin 角色保护 | 角色页 | admin 行禁用编辑/删除 |
| 内置码保护 | 权限页 | 内置码禁删，后端 40304 |
| 权限变更生效 | 分配角色后刷新 | 菜单/按钮变化 |
| 权限加载失败 | 断网/500 场景 | 显示错误与重试，不空白崩溃 |
| 原型一致 | 浏览器打开原型 | 无破损，标注与矩阵一致 |
| 构建检查 | `npm run lint`、`npm run build` | 通过 |

## 七、风险与应对

| 风险 | 应对 |
|------|------|
| 前端无测试运行器，回归靠人工 | 每个任务要求 lint/build；联调记录写入实现记录；不引入测试框架超出本期范围 |
| 菜单隐藏后路由可直达 | 页面级无权限兜底 + 后端 40301 双保险 |
| 权限上下文过期（角色被改） | 变更后调用 `refresh()`；重新登录时重新拉取 |
| 40301 触发列表清空 | 错误处理不 re-fetch；仅提示 |
| 页面按钮矩阵遗漏 | Task 4 按 3.6 表逐模块勾选核对；实现记录列出核对结果 |
| mock 类型与新真实类型混杂 | 真实后端分支使用 `services/api/*` 类型；mock 不改 |
| 原型维护成本 | 只标注权限状态与已有页面字段，不重做视觉 |
