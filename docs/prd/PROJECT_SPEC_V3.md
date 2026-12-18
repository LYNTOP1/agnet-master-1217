# 辰光Agent平台 — 项目说明书 V3（全量 PRD）

> 本文档是 `PROJECT_SPEC.md`（V1）与 `PROJECT_SPEC_V2.md`（V2）的全量整合版本，独立自足，可单独阅读，无需对照前版。
>
> - 版本：v3.0（全量整合版）
> - 生成日期：2026-12-18
> - 状态：V1 内容为已实现基线；V2 的授权层为「评审通过、待实施」
> - 关联文档：`docs/PROJECT_SPEC.md`（V1 基线，历史归档）、`docs/prd/PROJECT_SPEC_V2.md`（V2 增量设计，历史归档）、`app/docs/`（前端各模块设计）
>
> **阅读约定**：每章标题下方标注状态——`✅ 已实现` 表示代码库现状可验证；`📋 待实施` 表示设计已评审、尚未落地。状态以代码库为准，不以文档声明为准。
>
> **版本称呼**：文中的「V1」指 `PROJECT_SPEC.md` 初版基线，「V2」指授权层增量设计文档，本文档为 V3 全量整合版；「V2 需…」类表述仅作历史来源说明，实施口径以本文档第六章为准。

---

## 一、项目概述

### 1.1 定位

辰光Agent平台是一个**企业级 AI Agent 管理平台**，提供 Agent 全生命周期管理、知识库（RAG）管理、Prompt 工程、模型管理、工具编排、对话日志分析等能力。

项目采用**前后端分离**架构：

- **后端**：Python 3.13 + FastAPI（异步），位于根目录 `src/`
- **前端**：React 19 + TypeScript + Vite，位于 `app/`
- **数据库**：本地开发用 SQLite（`sqlite+aiosqlite:///./chenguang.db`），生产可切 MySQL（SQLAlchemy 异步 ORM）
- **缓存**：本地用 fakeredis（内存实现，接口与 Redis 一致），生产可切 Redis
- **对象存储**：MinIO（知识库文档）
- **数据库迁移**：Alembic

### 1.2 当前开发状态总览

| 层 | 状态 |
|---|---|
| 后端 — 认证（登录/验证码/JWT） | ✅ 已实现 |
| 后端 — 业务模块 CRUD（Agent/模型/Prompt/知识库/工具/供应商） | ✅ CRUD 已实现，**授权未实现** |
| 后端 — **授权层（RBAC 授权判定）** | 📋 待实施（V2 设计，见第六章） |
| 后端 — 智能助手 | 📋 下一期（本文档仅登记，见第七章） |
| 前端 — 全部页面 UI + Mock/API 双模式 | ✅ 已实现 |
| 前端 — 对接真实后端 API | ✅ 已实现（认证 + 系统管理 + 业务模块；dashboard/conversation/analytics 与部分 system 扩展页仍走 mock，见第八章） |
| 前端 — 权限联动（菜单/按钮显隐 + 40301 处理） | 📋 待实施（随授权层） |

> V1 第 22 行曾把「RBAC 模块」标为 ✅ 已实现。准确说法是：**认证已实现，授权未实现**。本文档即对该标注的修正。

### 1.3 术语

| 术语 | 含义 |
|---|---|
| 认证（Authentication） | 登录，识别「当前是谁」 |
| 授权（Authorization） | 判断「此人能否操作此资源」——本方案主体，见第六章 |
| 权限码 | 「模块:动作」格式的字符串，如 `role:create` |
| 超管 | `users.is_superuser == True` 的账号，绕过所有权限码校验（逃生舱） |
| 引导脚本 | 不依赖现有超管的恢复通道（直连数据库），见 6.6.3 |
| 接口级授权 | 每个路由声明一个权限码，请求进来时判定用户是否持有它（本方案的粒度） |

---

## 二、目录结构

```
chenguang-agent-platform/
├── .env / .env.example          # 后端环境变量
├── alembic.ini                  # Alembic配置
├── alembic/                     # 数据库迁移脚本（env.py 复用 settings.DATABASE_URL）
│   └── versions/                # 迁移版本文件（含 rbac完整模型、knowledge、models、agents 等）
├── requirements.txt             # Python依赖
├── bootstrap_db.py              # 数据库引导：首次建库灌演示数据、迁移升级、异常时备份重建
├── init_data.py                 # 演示数据（幂等，可重复执行）；演示账号 admin / 123456
├── wait_ready.py                # 轮询等待前后端就绪
├── start.bat                    # 一键启动（必须保持 GBK 编码 + CRLF 换行）
├── 启动项目.md                   # 启动说明
├── src/                         # ===== 后端源码 =====
│   ├── main.py                  # FastAPI入口，注册路由/中间件/异常处理
│   ├── core/                    # 核心基础设施
│   │   ├── config.py            # 配置管理（pydantic-settings）
│   │   ├── base_model.py        # ORM基类（id + created_at + updated_at）
│   │   ├── base_repository.py   # 通用Repository（CRUD + 分页搜索）
│   │   ├── base_schema.py       # 通用响应Schema（ResponseSchema + PageResult）
│   │   ├── deps.py              # FastAPI依赖注入（get_current_user, PageParams）
│   │   ├── exceptions.py        # 业务异常 + 全局异常处理器
│   │   └── logger.py            # Loguru日志配置
│   ├── infra/                   # 基础设施
│   │   ├── database.py          # SQLAlchemy异步引擎 + 会话工厂
│   │   ├── redis_cache.py       # 缓存客户端（本地 fakeredis）
│   │   └── minio_client.py      # MinIO 对象存储客户端
│   ├── middlewares/
│   │   └── logging.py           # 请求日志中间件
│   ├── modules/                 # ===== 业务模块（五件套） =====
│   │   ├── auth/                # 认证模块
│   │   ├── captcha/             # 验证码模块
│   │   ├── user/                # 用户模块
│   │   ├── role/                # 角色模块
│   │   ├── permission/          # 权限模块
│   │   ├── provider/            # 模型供应商
│   │   ├── model/               # 模型
│   │   ├── prompt/              # Prompt
│   │   ├── knowledge/           # 知识库
│   │   ├── tool/                # 工具
│   │   └── agent/               # Agent
│   └── utils/
│       ├── jwt_utils.py         # JWT编解码
│       └── password_utils.py    # bcrypt密码加密
├── test/                        # pytest 测试
├── app/                         # ===== 前端源码 =====
│   ├── .env.local               # 前端环境变量（VITE_USE_MOCK / VITE_API_BASE）
│   ├── package.json             # 前端依赖
│   ├── src/
│   │   ├── main.tsx             # 入口
│   │   ├── App.tsx              # 路由定义
│   │   ├── layouts/
│   │   │   └── DashboardLayout.tsx  # 主布局（侧边栏+面包屑+内容区）
│   │   ├── pages/               # 页面组件（按模块分目录）
│   │   ├── components/ui/       # Shadcn UI组件
│   │   ├── services/            # 数据服务层（核心抽象）
│   │   └── hooks/               # 自定义Hooks
│   └── docs/                    # 前端设计文档（各模块详细设计）
└── docs/                        # ===== 项目文档 =====
    ├── PROJECT_SPEC.md          # V1 基线（历史归档）
    ├── prd/PROJECT_SPEC_V2.md   # V2 增量设计（历史归档）
    ├── prd/PROJECT_SPEC_V3.md   # 本文档
    ├── design/                  # 设计资料
    └── ui/                      # UI 原型 HTML
```

---

## 三、后端架构详解

### 3.1 启动入口 (`src/main.py`)　`✅ 已实现`

```bash
uvicorn src.main:app --port 8080 --reload
```

`create_app()` 函数中：

1. 创建 FastAPI 实例
2. 注册 `LoggingMiddleware`（请求耗时日志）
3. 注册 `CORSMiddleware`（允许 `http://localhost:3000`、`http://localhost:5173`）
4. 注册全局异常处理器（`BizException` → 200 + 错误码，`Exception` → 500）
5. 注册路由（11 个模块，统一 `/api/v1` 前缀）

`lifespan` 上下文管理器负责启动/关闭时的资源管理。健康检查 `GET /health` 返回 `{"status": "ok"}`。

### 3.2 已注册的 API 路由

**当前实现**：11 个模块共 76 个路由（`/api/v1` 前缀，`src/main.py:74-85`），另有 1 个健康检查 `GET /health`（`src/main.py:93`），全应用共 77 个路由。各模块前缀与接口数：

| 前缀 | 模块 | 接口数 | 路由文件 |
|------|------|--------|---------|
| `/api/v1/auth` | 认证 | 1 | `auth/api.py` |
| `/api/v1/captcha` | 验证码 | 2 | `captcha/api.py` |
| `/api/v1/users` | 用户 | 8 | `user/api.py` |
| `/api/v1/roles` | 角色 | 7 | `role/api.py` |
| `/api/v1/permissions` | 权限 | 6 | `permission/api.py` |
| `/api/v1/providers` | 供应商 | 6 | `provider/api.py` |
| `/api/v1/models` | 模型 | 5 | `model/api.py` |
| `/api/v1/prompts` | Prompt | 8 | `prompt/api.py` |
| `/api/v1/knowledge-bases` | 知识库 | 15 | `knowledge/api.py` |
| `/api/v1/tools` | 工具 | 8 | `tool/api.py` |
| `/api/v1/agents` | Agent | 10 | `agent/api.py` |
| `/health` | 健康检查 | 1 | `main.py:93` |

### 3.3 分层架构（每个模块统一结构）

```
modules/<module_name>/
├── api.py          # 路由层：接收请求 → 调用Service → 封装ResponseSchema返回
├── service.py      # 业务层：业务逻辑 + 校验 → 调用Repository
├── repository.py   # 数据层：继承BaseRepository，提供特定查询方法
├── model.py        # ORM模型：继承BaseModel（自带id/created_at/updated_at）
└── schema.py       # Pydantic模型：请求体(Create/Update) + 响应体(Read)
```

**依赖注入链**：

```
API层 ← Depends(get_xxx_service)
  └── Service ← __init__(db: AsyncSession)
        └── Repository ← __init__(Model, db)
              └── BaseRepository（通用CRUD + 分页搜索）
```

### 3.4 核心基类

**BaseModel** (`src/core/base_model.py`)：

- 所有 ORM 模型继承此类
- 自带字段：`id`（BigInteger，自增主键）、`created_at`、`updated_at`（数据库自动维护）

**BaseRepository** (`src/core/base_repository.py`)：

- 泛型类 `BaseRepository[T]`，T 必须是 BaseModel 子类
- 提供：`get_by_id`、`get_all`、`create`、`update`、`delete`、`delete_by_id`
- 核心方法 `get_page(offset, limit, keyword, search_fields)` → 通用分页 + 模糊搜索

**ResponseSchema / PageResult** (`src/core/base_schema.py`)：

```python
class ResponseSchema(BaseModel, Generic[T]):
    code: int = 200
    message: str = "success"
    data: Optional[T] = None

class PageResult(BaseModel, Generic[T]):
    items: list[T] = []
    total: int = 0
    page: int = 1
    page_size: int = 20
```

### 3.5 认证机制　`✅ 已实现`

1. **登录流程**：`POST /api/v1/auth/login`
   - 前端提交 `{username, password, captcha_key, captcha_code}`
   - 后端先验证验证码（缓存存储，5 分钟过期）
   - 再校验用户名/密码（bcrypt）
   - 成功返回 JWT token（30 分钟有效期，HS256 算法），含 `sub`（用户 ID）、`username`、`email`，并更新 `last_login`
2. **接口鉴权**：`src/core/deps.py:get_current_user()` 从 `Authorization: Bearer <token>` 提取 token，解码 JWT 获取 `user_id`，查询数据库返回完整 User 对象（含角色信息，`lazy="selectin"` 立即加载），并检查 `is_active`
3. **验证码**：`GET /api/v1/captcha` 生成 4 位随机字符 + UUID key，存入缓存（`captcha:{uuid}` → code，5 分钟过期），返回 base64 图片 + key；`POST /api/v1/captcha` 校验验证码

> **授权现状（关键事实）**：全库 76 个路由中，**只有 2 个**挂了 `Depends(get_current_user)`：`GET /users/me`（`user/api.py:48`）与 `POST /knowledge-bases/{kb_id}/documents`（`knowledge/api.py:85`）。其余 74 个接口当前无任何登录/权限校验。这是授权层要解决的核心问题，详见第六章。

### 3.6 数据库模型关系　`✅ 已实现`

```
Users ──M:N──> Roles ──M:N──> Permissions
       (user_roles)     (role_permissions)
```

- `user_roles`：用户-角色关联表（复合主键 user_id + role_id）
- `role_permissions`：角色-权限关联表（复合主键 role_id + permission_id）
- 关联关系使用 `lazy="selectin"` 立即加载（`role/model.py:23`、`user/model.py:24`）

**认证相关表**：

| 表名 | 模型类 | 关键字段 |
|------|--------|---------|
| `users` | `User` | username, email, hashed_password, is_active, is_superuser, last_login, roles(M:N) |
| `roles` | `Role` | code, name, description, permissions(M:N) |
| `permissions` | `Permission` | code, name, description |
| `user_roles` | 关联表 | user_id, role_id（复合主键） |
| `role_permissions` | 关联表 | role_id, permission_id（复合主键） |

> `is_superuser` 是 `users` 表的列（`src/modules/user/model.py:18`），**不是角色属性**，只能挂用户。当前全库无任何读取点（死字段）；授权层让它作为超管短路生效，见 6.6.3。

### 3.7 配置管理

通过 `.env` 文件 + `pydantic-settings` 管理，`get_settings()` 为 `lru_cache` 单例：

```env
APP_NAME=辰光Agent
APP_ENV=dev
APP_DEBUG=true
LOG_LEVEL=DEBUG
LOG_DIR=logs

# 本地开发默认 SQLite + fakeredis，无需 MySQL / Redis 服务
# 以下 MySQL / Redis 配置当前已注释禁用
# DB_HOST=127.0.0.1
# DB_PORT=3306
# DB_USER=root
# DB_PASSWORD=123456
# DB_NAME=chenguang
# REDIS_HOST=localhost
# REDIS_PORT=6379
# REDIS_PASSWORD=123456
# REDIS_DB=0

# MinIO
MINIO_ENDPOINT=127.0.0.1:9000
MINIO_ACCESS_KEY=minioadmin
MINIO_SECRET_KEY=minioadmin
MINIO_BUCKET=knowledge-docs
MINIO_SECURE=false
```

- `DATABASE_URL` 当前硬编码为 `sqlite+aiosqlite:///./chenguang.db`（`core/config.py`）
- `redis_cache.py` 使用 `fakeredis.aioredis.FakeRedis`，接口与 Redis 一致
- 可选真实服务：`docker compose -f docker/docker-compose.yaml up -d`

### 3.8 数据库迁移（Alembic）

```bash
# 生成迁移脚本
alembic revision --autogenerate -m "描述本次变更"
# 执行迁移
alembic upgrade head
# 回滚
alembic downgrade -1
```

`alembic/env.py` 已配置异步引擎，复用 `settings.DATABASE_URL`，并导入全部模块的 ORM 模型以支持 autogenerate。

### 3.9 引导脚本

| 脚本 | 作用 |
|------|------|
| `start.bat` | 一键启动：创建虚拟环境 → 安装依赖 → 准备数据库 → 启动前后端 → 打开浏览器 |
| `bootstrap_db.py` | 数据库引导：首次建库灌演示数据、迁移升级、异常时备份重建 |
| `init_data.py` | 建表并写入演示数据（幂等，可重复执行） |
| `wait_ready.py` | 轮询等待前后端就绪 |

演示账号：`admin` / `123456`。

> `init_data.py` 的 `seed_auth()` 开头有守卫 `if await _count(db, User): return`（`init_data.py:460`）——**只要库里已有一个用户，整个认证种子直接返回**。这是授权层引入独立同步脚本的原因，见 6.5。

---

## 四、前端架构详解

> 本章保留架构骨架，压缩实现细节。各页面的完整设计见 `app/docs/`。

### 4.1 技术栈

| 类别 | 技术 | 版本 |
|------|------|------|
| 框架 | React + TypeScript | React 19, TS 5.9 |
| 构建 | Vite | 7.x |
| 路由 | React Router | v7 |
| UI组件库 | Shadcn UI (Radix UI) | 最新 |
| 样式 | Tailwind CSS | v4 |
| 图标 | Lucide React | 最新 |
| 状态管理 | React useState（无全局状态库） | - |
| HTTP客户端 | 原生 fetch 封装 | - |

### 4.2 启动方式

```bash
cd app
npm install
npm run dev          # 默认读取 .env / .env.local 配置

# 连接真实后端（当前 .env.local 已配置）
# VITE_USE_MOCK=false
# VITE_API_BASE=http://localhost:8080/api/v1
```

> 本机执行策略禁 `npm.ps1` 时用 `npm.cmd run dev`。

### 4.3 路由结构 (`App.tsx`)

```
/login                          → Login（独立页面，无侧边栏）
/                               → DashboardLayout 包裹
  ├── /                         → Dashboard（工作台）
  ├── /profile                  → Profile（个人信息）
  ├── /settings                 → Settings（个人设置）
  ├── /agents                   → AgentList
  ├── /agents/create            → AgentCreate
  ├── /agents/:id               → AgentDetail
  ├── /agents/:id/edit          → AgentCreate（复用）
  ├── /agents/:id/test          → AgentTest
  ├── /agents/:id/versions      → AgentVersions
  ├── /agents/:id/monitor       → AgentMonitor
  ├── /models                   → ModelList
  ├── /models/providers         → ModelProviders
  ├── /prompts                  → PromptList
  ├── /prompts/create           → PromptCreate
  ├── /prompts/:id              → PromptCreate（复用）
  ├── /prompts/:id/versions     → PromptVersions
  ├── /knowledge                → KnowledgeList
  ├── /knowledge/create         → KnowledgeCreate
  ├── /knowledge/:id            → KnowledgeDetail
  ├── /knowledge/:id/documents  → KnowledgeDocuments
  ├── /knowledge/:id/segments   → KnowledgeSegments
  ├── /knowledge/:id/test       → KnowledgeTest
  ├── /tools                    → ToolList
  ├── /tools/create             → ToolCreate
  ├── /tools/:id                → ToolDetail
  ├── /conversations            → ConversationList
  ├── /conversations/:id        → ConversationDetail
  ├── /analytics                → AnalyticsUsage
  ├── /analytics/costs          → AnalyticsCosts
  ├── /analytics/evaluation     → AnalyticsEvaluation
  ├── /system/users             → SystemUsers
  ├── /system/roles             → SystemRoles
  ├── /system/permissions       → SystemPermissions
  ├── /system/api-keys          → SystemApiKeys
  ├── /system/audit             → SystemAudit
  ├── /system/alerts            → SystemAlerts
  └── /system/settings          → SystemSettings
```

### 4.4 数据服务层（核心设计）

这是前端最重要的架构设计——**Mock/API 无缝切换**。

```
app/src/services/
├── config.ts              # USE_MOCK 开关 + API_BASE
├── agent.ts               # 对外暴露：export const agentService = USE_MOCK ? mock : api
├── model.ts               # 同上模式
├── prompt.ts
├── knowledge.ts
├── tool.ts
├── conversation.ts
├── analytics.ts
├── dashboard.ts
├── system.ts
├── auth.ts                # 认证服务（验证码/登录/登出）
├── types/                 # TypeScript类型定义
├── mock/                  # Mock实现（带模拟延迟，内存数据操作）
│   ├── data/              # Mock静态数据（中文内容）
│   └── auth.ts / agent.ts / ...
└── api/                   # 真实API实现（调用 apiClient）
    ├── client.ts          # fetch封装
    ├── auth.ts / agent.ts / ...
```

**切换原理**：

```typescript
// services/config.ts
export const USE_MOCK = import.meta.env.VITE_USE_MOCK !== 'false'
export const API_BASE = import.meta.env.VITE_API_BASE || '/api/v1'

// services/agent.ts
import { USE_MOCK } from './config'
import { mockAgentService } from './mock/agent'
import { apiAgentService } from './api/agent'
export const agentService = USE_MOCK ? mockAgentService : apiAgentService
```

### 4.5 API 客户端 (`services/api/client.ts`)　`✅ 已实现`

基于原生 `fetch` 封装的 `ApiClient` 类：

- 支持 `get`、`post`、`put`、`delete`
- GET 请求自动拼接 query params；自动解析响应 `data` 字段
- 自动注入 `Authorization: Bearer <token>`（从 `localStorage` 读取）
- `res.status === 401` → 清 token 跳 `/login`
- 业务错误码（`code !== 200 && code !== 0`）抛出 `Error`
- `tokenStorage` 工具：`set / get / remove`

> **已知缺陷（授权层待修复）**：`client.ts:25` 只看 `res.status === 401`，而「token 过期」实际是 HTTP 200 + `code:401`，该分支永远不命中；且 40301 无处理。需改为同时按 HTTP 状态码与业务码分支，见 6.6.4。

### 4.6 认证服务 (`services/auth.ts`)

```typescript
import { authService } from '@/services/auth'

const captcha = await authService.getCaptcha()              // { key, image }
await authService.login({ username, password, captcha_key, captcha_code })
authService.logout()
authService.isLoggedIn()
```

Mock 模式下：验证码前端自生成，登录不校验密码强度，直接生成 mock token。

### 4.7 主布局 (`layouts/DashboardLayout.tsx`)

- 左侧固定侧边栏：导航菜单（工作台/Agent管理/模型管理/...）+ 系统管理子菜单
- 顶部面包屑导航（根据路由自动生成）
- 右上角用户头像下拉菜单（个人信息/设置/退出）
- 内容区通过 `<Outlet />` 渲染子路由

> **当前为静态菜单**（`DashboardLayout.tsx:46-48` 硬编码 `/system/users`、`/system/roles`、`/system/permissions`），所有角色看到同样入口。需按权限码显隐，见 6.8。

### 4.8 页面组件通用模式

1. `useState` 管理本地状态
2. `useEffect` 中调用 service 加载数据
3. 使用 Shadcn UI 组件（Card, Table, Badge, Button 等）
4. 列表页支持搜索、筛选、分页
5. 详情页支持编辑、删除确认对话框

### 4.9 前端类型与字段规范

业务模块页面（agent / prompt / knowledge / tool）统一使用各模块 **API 服务导出的类型**（snake_case 字段），如 `AgentRead`、`PromptVariableSchema`、`ToolRead`，已从旧 `@/services/types/` 迁移。**尚未迁移**：dashboard、conversation、analytics 以及 system 下的部分页面（`Users`、`Roles`、`ApiKeys`、`Audit`、`Alerts`、`Settings`）仍从 `@/services/types/` 导入旧类型。

---

## 五、数据模型速查

### 5.1 后端 ORM 模型（已实现）

**认证与授权**（见 3.6 章列表）。

**业务模块**：

| 表/模型 | 模块 | 关键字段 |
|------|------|---------|
| `Agent` / `AgentVersion` | agent | name, description, type, status, model_id, config, success_rate, call_count_7d, version；版本快照含 changelog, is_current, published_by, published_at |
| `ModelProvider` | provider | name, type, status, endpoint, modelCount |
| `LLMModel` | model | name, model_id, provider_id, capabilities, context_length, input_price, output_price, is_default |
| `Prompt` / `PromptVersion` | prompt | name, description, category, tags, content, variables, version, status, usage_count；版本含 changelog, is_current |
| `KnowledgeBase` | knowledge | name, description, status, embedding_model, 分段策略/检索策略字段；文档 `Document`（含 `minio_path`）与 `Segment`（position, content, word_count, token_count, hit_count） |
| `Tool` | tool | name, description, type, status, call_count_7d, success_rate, avg_latency, config, function_definition |

### 5.2 前端类型定义（对应后端 Schema）

- **Agent** (`agent/schema.py`)：`AgentRead` 含 id, name, description, type, status, model_id, config, success_rate, call_count_7d, version, created_by, created_at, updated_at；`AgentConfigSchema` 含 model/prompt/rag/tools/advanced 五个子配置；`AgentVersionRead` 含版本快照
- **Model**：`ModelRead`；`ProviderRead`
- **Prompt**：`PromptRead`、`PromptVariableSchema`、`PromptVersionRead`
- **KnowledgeBase**：`KnowledgeBaseRead`（含分段/检索策略字段）、`DocumentRead`（含 `minio_path`）、`SegmentRead`、`KnowledgeBaseConfig`（后端 `KnowledgeBaseConfigUpdate`）、`RetrievalTestResult`
- **Tool**：`ToolRead`（后端 `ToolRead`）；前端旧类型 `ToolDetail`、`HttpApiConfig` / `CustomFunctionConfig`、`FunctionDefinition`（后端对应 `FunctionDefinitionSchema`）
- **Conversation**（前端 mock 阶段）：Conversation、ConversationTurn、TurnTrace
- **Analytics**（前端 mock 阶段）：AnalyticsOverview、DailyStats、CostAnalysis、Evaluation
- **System**：User、Role、Permission、ApiKey、AuditLog、AlertRule、SystemSettings

### 5.3 前端 mock 数据与后端不一致（本期不改，登记备查）

| 位置 | 现状 | 问题 |
|------|------|------|
| `mock/data/system.ts:74` | admin 角色权限为 `['*']` | 通配符，6.3.1 已取消该风格 |
| `mock/data/system.ts:95/112/126/142` | 含 `conversation:read` | `conversation` 不在权限模块清单中 |
| `mock/data/system.ts:109/142/168/252` | 含 `agent:use` | `use` 不在动作清单中 |
| `mock/data/system.ts:379` | 定义了 `conversation:read` 权限项 | 后端无对应模块 |

**不处理**：只存在于 `VITE_USE_MOCK=true`，连真实后端时不生效。

**一处需注意**：权限管理页（`pages/system/Permissions.tsx:25` 等）用 `code.split(':')[0]` 推断模块分组。该逻辑对 `agent:read` 和 `agent:*` 都成立，**换码不会让页面显示坏掉**。

---

## 六、授权层设计（RBAC 授权）　`📋 待实施`

> 本章原为 V2 的核心内容——认证已就绪，授权零覆盖。以下为完整设计。

### 6.1 背景与问题

**问题一：绝大多数接口不校验身份。**

全库 76 个路由，只有 **2 个**挂了登录校验：

| 模块 | 接口数 | 挂了登录校验 | 具体是哪个 |
|------|--------|-------------|-----------|
| user | 8 | 1 | `GET /users/me`（`user/api.py:48`） |
| knowledge | 15 | 1 | `POST /{kb_id}/documents`（`knowledge/api.py:85`） |
| role | 7 | 0 | — |
| permission | 6 | 0 | — |
| agent | 10 | 0 | — |
| prompt | 8 | 0 | — |
| model | 5 | 0 | — |
| provider | 6 | 0 | — |
| tool | 8 | 0 | — |
| auth / captcha | 3 | 0（设计如此，登录前须可用） | — |
| **合计** | **76** | **2** | |

> 核对命令：`grep -rn "Depends(get_current_user)" src/ --include=*.py`

**问题二：权限判定完全不存在。** 全库搜索 `require_permission` / `has_permission` / `check_permission` / `require_role`，**零命中**。

**问题三：`is_superuser` 是死字段。** 定义在 `src/modules/user/model.py:18`，全库无任何读取点。

**直接后果**：不带任何 token 即可 `POST /api/v1/roles` 建角色、`DELETE /api/v1/users/{id}` 删用户。

### 6.2 范围

**本期做**：

1. 权限码规范定义（46 条）与种子数据（角色、权限、映射）
2. 授权判定的运行时机制
3. 存量 9 个业务模块共 73 个接口的权限校验补全（其中 72 个挂 `require()`，1 个 `GET /users/me` 仅需登录）
4. 越权失败的统一响应约定
5. 前端联动：菜单/按钮按权限显隐、越权提示
6. 超管身份的授予与恢复通道

**本期不做**：

1. 智能助手——仅登记，见第七章
2. 数据行级权限（如「只能看自己创建的 Agent」）
3. API Key 鉴权、接口限流（`/system/api-keys` 仍是 mock）
4. 权限继承、拒绝规则（deny）、条件权限
5. 审计日志落库（越权尝试记日志即可，不建表）

**反目标（这样算失败）**：

1. 配错权限把人全锁死，包括管理员自己
2. 校验只覆盖部分接口——漏一个就等于没做
3. 前端只是「不显示按钮」，直接调接口仍能成功
4. 权限判定引入 N+1 查询，列表接口明显变慢

**授权粒度（已确认）**：本方案是**接口级（API 级）授权**——每个路由声明一个权限码，请求进来时判断「该用户是否持有此码」。

| 粒度 | 本方案 | 说明 |
|------|--------|------|
| **接口级** | ✅ 在此层 | `POST /roles` 要 `role:create`；`DELETE /users/{id}` 要 `user:delete` |
| 按钮级 | ⚠️ 仅前端显示控制 | 前端按权限码显隐按钮，后端不单独管「按钮」——按钮藏了，接口仍在守（见 6.8） |
| 数据行级 | ❌ 不做 | 「只能看自己创建的 Agent」属范围外 |

**由此产生的已知边界**：接口级授权对**列表接口**不区分子集——持有 `agent:read` 者看到的是**全部** Agent，不区分创建者。这不是缺陷，是「本期不做行级权限」的必然结果。

将来下探到数据行级所需的改动（属独立一期）：相关表增加归属字段（`owner_id`）→ Repository 查询统一带归属过滤 → 明确超管是否可跨归属查看 → 行级拒绝通常返回 404（隐藏资源存在性），而非 40301。

### 6.3 权限码规范（46 条）

#### 6.3.1 现状冲突（必须先解决）

`init_data.py` 现有的 12 条权限种子数据混用了两种风格：

```
user:list / user:create / user:update / user:delete   ← 具体动作
role:list / role:assign / permission:list             ← 具体动作
agent:* / model:* / prompt:* / knowledge:* / tool:*   ← 通配符
```

两种并存会让判定逻辑与前端权限树都变复杂。**统一为「模块:动作」的具体动作风格，取消通配符。**

选型结论：**模块级具体动作**（`user:read`、`user:create`…）——与前端权限页的模块分类展示天然一致；判定简单；数量可控（46 条）。通配符不再作为权限码出现；「拥有全部权限」由超管标志表达（见 6.6.3），不靠 `*` 匹配。更细动作（如 `agent:run`）当前无真实需求驱动，A→B 是纯增量，不返工。

#### 6.3.2 权限码清单（共 46 条）

标准动作为 `read`（列表+详情）、`create`、`update`、`delete`。「特殊动作」指超出这四个的动作：

| 模块 | 标准动作码 | 特殊动作码 | 小计 |
|------|-----------|-----------|------|
| 用户 | `user:read` `user:create` `user:update` `user:delete` | `user:assign_role` | 5 |
| 角色 | `role:read` `role:create` `role:update` `role:delete` | `role:assign_permission` | 5 |
| 权限 | `permission:read` `permission:create` `permission:update` `permission:delete` | — | 4 |
| Agent | `agent:read` `agent:create` `agent:update` `agent:delete` | `agent:publish`（发布/回滚）、`agent:control`（启动/停止） | 6 |
| Prompt | `prompt:read` `prompt:create` `prompt:update` `prompt:delete` | `prompt:publish`（发布/回滚） | 5 |
| 模型 | `model:read` `model:create` `model:update` `model:delete` | — | 4 |
| 供应商 | `provider:read` `provider:create` `provider:update` `provider:delete` | `provider:test`（连接测试） | 5 |
| 知识库 | `knowledge:read` `knowledge:create` `knowledge:update` `knowledge:delete` | `knowledge:upload`（文档上传/删除/重试）、`knowledge:segment`（分段编辑/删除） | 6 |
| 工具 | `tool:read` `tool:create` `tool:update` `tool:delete` | `tool:toggle`（启用/禁用）、`tool:test`（调用测试） | 6 |
| | | | **46** |

`auth`、`captcha` 不设权限码——登录前必须可访问。

#### 6.3.3 种子角色

| 角色 code | 名称 | 授权范围 |
|-----------|------|---------|
| `admin` | 管理员 | 全部 46 条权限码（**该角色在数据层锁定不可改**，见 6.4） |
| `developer` | 开发者 | Agent / Prompt / 模型 / 供应商 / 工具 / 知识库的全部权限；用户、角色、权限仅 `read` |
| `operator` | 运营人员 | `agent:read` `agent:control`、`knowledge:read` `knowledge:upload`、`tool:read` `tool:toggle`、`prompt:read` |
| `viewer` | 访客 | 所有模块（用户、角色、权限、Agent、Prompt、模型、供应商、知识库、工具）的 `read` 权限，无任何写权限 |

**已确认：就用这四个角色**，覆盖管理员、开发、运营、只读四类。后续细分属增量添加，不需返工。

> **`is_superuser` 不是角色属性。** 它是 `users` 表的列，只能挂用户，角色无法携带。种子数据是把 `is_superuser=True` 设给 admin **用户**（`init_data.py:488`），同时给该用户绑 `admin` 角色。实现时勿混淆。

> **现状差异**：当前 `init_data.py` 的 `ROLE_DEFS` 只有 `admin`、`operator` 两个角色（且 `operator` 的权限映射在种子代码里实际是复用 viewer 的 `{user:list, role:list, permission:list}`）；授权层需补齐四角色，由同步脚本重建。

### 6.4 高危权限码（提权路径，必须单独把关）

以下四个码能让持有者**间接获得全部权限**，等同于绕过整套授权：

| 权限码 | 提权方式 |
|--------|---------|
| `user:assign_role` | 把 `admin` 角色（含全部 46 码）分给任意账号（包括自己） |
| `role:assign_permission` | 给自己的角色补上任意权限码 |
| `role:create` + `user:assign_role` | 新建「全权限角色」再绑给自己 |
| `permission:create` | 造出权限码本身（会污染权限表） |

**约束要求**：

1. 这四个码**禁止授予 `developer` / `operator` / `viewer`**（6.3.3 已按此设定），只给 `admin`
2. **`admin` 角色在数据层锁定，不可被修改**。原因：若 admin 角色可改，任何持有 `role:assign_permission` 的账号都能改写它，进而形成提权；锁定后该路径被堵死
3. 授予这些码的操作记入应用日志

**「锁定」的实现口径**：

- `PUT /roles/{id}` 与 `PUT /roles/{id}/permissions` 两个接口，对 `admin` 角色的请求直接拒绝（返回 `BizException`）
- 拒绝依据 `role.code == "admin"`，**不要用 `role.id`**（id 会因库不同而变化）
- 同步脚本 `sync_permissions.py` 是唯一可以写 admin 角色映射的入口（见 6.5），普通接口一律不可
- **代价**：以后调整 admin 角色权限需改代码（`PERM_DEFS`）并重跑同步脚本，不能从界面操作

### 6.5 种子数据如何写进已有库（阻塞项，必须先解决）

`init_data.py` 的 `seed_auth()`（`init_data.py:458`）开头是守卫 `if await _count(db, User): return`（`init_data.py:460`）——**只要库里已有一个用户，整个认证种子直接返回**。本项目已有 admin 账号，因此改完 `PERM_DEFS` 再跑 `init_data.py` **什么都不会发生**，旧的 12 条通配符权限会原样留在库里。

**处理方式（已确认方案 B：独立同步脚本）**：

新增 `scripts/sync_permissions.py`：按 `PERM_DEFS` 做 upsert（按 code 查，缺则插、有则更新），并按角色定义重建映射。幂等、可重复执行、不依赖库是否为空。

> **`PERM_DEFS` 从哪来**：权限码的单一事实来源是 `src/core/permissions.py` 的 `Perm` 常量（见 6.6.5）；同步脚本的 `PERM_DEFS` 与 `init_data.py` 的权限定义都应从 `Perm` 派生（或直接导入常量），避免「常量模块、`init_data.py`、同步脚本」三处定义漂移。

**已确认：删除旧码。** 同步脚本按以下顺序执行：

1. 先删 `role_permissions` 中指向旧权限码的关联行（避免外键悬空或静默残留）
2. 再删 `permissions` 表中旧码的 12 行
3. 最后按新的 `PERM_DEFS` upsert 46 条新码，并按 6.3.3 的角色定义重建 `role_permissions` 映射

**注意**：admin 角色在 `role_permissions` 中的映射由该脚本重建，这也是它唯一被允许写 admin 角色的地方（见 6.4）。脚本须**幂等**。

> **实现提示**：项目当前**没有 `scripts/` 包**，也没有 `sync_permissions.py`。方案 B 与 6.6.3 的引导脚本都需要新建，且要能拿到数据库连接（复用 `src/infra/database.py` 的引擎与会话工厂），不必依赖应用运行。打包方式倾向 `scripts/` 包 + `__main__`。

### 6.6 授权判定机制

#### 6.6.1 判定流程

```
1. 解析 JWT → user_id          （复用 get_current_user）
2. 查 User（roles 已 eager load）
3. is_superuser == True ？ → 放行（短路）
4. 汇总 sum(每个 role 的 permissions) → set[str]
5. 所需权限码 ∈ 该集合 ？ → 放行
                        → 否则抛 BizException(40301)
```

第 4 步每次请求都要做。`Role.permissions` 已是 `lazy="selectin"`（`src/modules/role/model.py:23`），但**实现后必须实测 SQL 条数**，避免列表接口逐行查权限（反目标 6.2#4）。

#### 6.6.2 用法约定

```python
from src.core.permissions import Perm

@router.post("", ...)
async def create_role(
    data: RoleCreate,
    user: User = Depends(require(Perm.ROLE_CREATE)),
):
    ...
```

- `require(code)` 返回依赖函数，内部先调 `get_current_user` 再校验权限码
- 权限码**必须引用常量**，不写裸字符串
- 「已登录但不校验具体权限」的接口（如 `GET /users/me`）仍用 `get_current_user`

**关于「默认拒绝」——需要澄清一个常见误解。**

FastAPI **没有默认拒绝机制**。一个没写 `require()` 的接口，运行时就是完全开放的；`require()` 无法「自动生效」。因此未声明权限的接口**不会**被自动拦截，唯一的防线是 6.6.6 的覆盖测试。这意味着：

- 覆盖测试**必须接入 CI**（或至少写进开发规范中作为提交前必跑项），否则「漏一个」会在运行时静默通过，反目标 6.2#2 直接失效
- 这不是理论风险——本期要改 73 个接口（其中 72 个需 `require()`，`GET /users/me` 仅需登录），逐个手改很容易漏

#### 6.6.3 超管短路

`is_superuser=True` 的账号跳过所有权限码校验。

**保留理由**：授权上线后，若权限表配错或新接口漏配码，常规用户会被全部锁死。超管是逃生舱，保证任何情况下都有一个能进系统的账号。

**约束**（控制这个绕过点）：

1. 该字段**不出现在**用户创建/编辑接口的入参中
2. 只能通过引导脚本授予
3. 授予操作记入应用日志（`loguru`）
4. 见下方引导路径

**引导路径（bootstrap）**：上面第 2 条有循环依赖——它假设「已有一个可用超管」，而逃生舱要防的恰恰是「没有任何可用超管」（唯一管理员被停用/误删，或标志被置回 `False`）。那时没有 API 能恢复。

需要一条**不依赖现有超管**的恢复通道（已确认选方案 i）：

- **方案 i（已确认）**：独立脚本 `python -m scripts.grant_superuser <username>`，直连数据库置标志。需服务器/数据库访问权，不构成对外攻击面。
- 方案 ii（未采纳）：`.env` 的 `BOOTSTRAP_SUPERUSER`，应用启动时若用户存在则强制置超管。不采纳：没必要让应用每次启动都带提权入口。

> **注意**：`POST /users` 的入参（`UserCreate`）不含 `is_superuser`，所以**在已有数据库上把某个账号恢复为超管，唯一途径就是这个脚本**（全新库的 `init_data.py` 也会种一个超管 admin，但那只覆盖空库场景）。它属于必须交付的内容，不是可选项。

**逃生舱之外还有一条更宽的提权通道**：持有 `user:assign_role` 的账号能把 `admin` 角色（含全部 46 码）分给自己或他人，完全绕开 `is_superuser`。所以只锁这一个标志是不够的，见 6.4。

#### 6.6.4 越权响应约定

沿用 `BizException` 约定（HTTP 200 + 业务码）：

```json
{ "code": 40301, "message": "无权限执行此操作", "data": null }
```

**注意有两条不同的 401 通路，响应体形状不一样：**

| 情况 | 后端行为 | 实际响应体 |
|------|---------|-----------|
| 完全没带 token | FastAPI 的 `oauth2_scheme` 抛 `HTTPException(401)` | **HTTP 401**，body `{"detail": "Not authenticated"}`，**没有 `code` 字段** |
| token 失效/过期 | `get_current_user` 抛 `BizException(401)` | **HTTP 200**，body `{"code": 401, ...}` |
| 缺权限（新增） | `require()` 抛 `BizException(40301)` | **HTTP 200**，body `{"code": 40301, ...}` |

**前端必须同时按 HTTP 状态码和业务码分支**，只判断其中一个会漏掉一种情况：

```typescript
// 现状：client.ts:25 只看 res.status === 401
// 该分支对「token 过期」永远不命中（那时是 HTTP 200）
if (res.status === 401) { /* 没带 token 的情况 */ }
const json = await res.json()
if (json.code === 401) { /* token 过期 */ }
if (json.code === 40301) { /* 无权限 */ }
```

**前端行为约定**：

| 情况 | 前端行为 |
|------|---------|
| HTTP 401 或 `code === 401` | 清 token → 跳 `/login` |
| `code === 40301` | 提示「无权限」→ **留在当前页**（用户是登录态，跳登录页会造成困惑） |
| 其他 | 维持现有通用错误抛出 |

**这是新增的前端工作，不是「沿用现有」**，需计入工作量。

#### 6.6.5 权限码必须是常量

`require("role:create")` 的隐患：写错了不报错。`require("role:craete")` 是合法字符串，既不 ImportError 也不启动崩溃，只会运行时**静默拒绝所有用户**（含管理员），且报错是「无权限」，排查方向会被带偏。

因此权限码集中定义（`src/core/permissions.py`），`require(Perm.ROLE_CREATE)` 拼错属性名会立即 `AttributeError`，启动即暴露。好处是权限码有单一事实来源，常量模块、种子数据、前端类型都从这里派生。

#### 6.6.6 防遗漏的覆盖测试

权限漏配是本期最大风险，且**运行时没有兜底**（见 6.6.2）。需要一个测试遍历 `app.routes`，断言每个业务路由都声明了权限依赖。三个实现坑：

**坑一：`require()` 没有稳定身份可比对。** 它每次调用返回新闭包，测试无法用函数对象匹配。需在 `require()` 内部打标记：

```python
def require(code: str):
    async def _checker(...): ...
    _checker.__permission__ = code     # 供覆盖测试识别
    return _checker
```

**坑二：FastAPI 依赖是嵌套的。** 权限依赖在 `route.dependant.dependencies`，而 `require()` 内部又 `Depends(get_current_user)`，只看第一层会漏。测试须**递归遍历**依赖树找标记。

**坑三：`app.routes` 里混着 FastAPI 自带路由。** 遍历会拿到 `/openapi.json`、`/docs`、`/docs/oauth2-redirect`、`/redoc`，它们没有权限依赖，**不处理的话测试第一次跑就是红的**。测试需先过滤出业务路由（按模块 router 的 `routes` 收集），或把这几个也列进豁免。

**豁免名单**须逐个列出并写明理由：

| 类别 | 路由 | 理由 |
|------|------|------|
| 登录前必须可用 | `POST /auth/login`、`GET /captcha`、`POST /captcha` | 未登录就要能调 |
| 仅需登录 | `GET /users/me` | 取自己的信息，无权限码语义 |
| 无需认证 | `GET /health` | 健康检查 |
| FastAPI 自带 | `/openapi.json`、`/docs`、`/docs/oauth2-redirect`、`/redoc` | 框架生成，不属业务 |

**不要用路径前缀匹配写豁免**（如「`/auth` 开头全豁免」）——那等于给整段前缀开后门，将来在该前缀下新增接口会静默绕过检查。

**关于 CI**：项目当前没有 CI 配置文件（无 `.github/workflows/`）。上线的第一步是新增一个可复跑的测试文件（如 `test/test_permission_coverage.py`）并确保 `pytest` 能跑到；接入 CI 的最低要求是把它挂进 GitHub Actions 或提交前钩子，确保每次改动都跑。

### 6.7 接口补全清单（73 个）

**auth、captcha 除外**，其余 73 个接口逐一列出。实现时按此表核对，不要只看模块小节标题。

#### user（8）

| 接口 | 权限码 |
|------|--------|
| `POST /users` | `user:create` |
| `GET /users` | `user:read` |
| `GET /users/search` | `user:read` |
| `GET /users/{id}` | `user:read` |
| `GET /users/{id}/roles` | `user:read` |
| `GET /users/me` | 仅登录（`get_current_user`） |
| `PUT /users/{id}/roles` | `user:assign_role` |
| `DELETE /users/{id}` | `user:delete` |

> `user:update` 暂无对应接口（用户编辑未实现）。保留该码以便后续使用，权限页标注「未启用」。

#### role（7）

| 接口 | 权限码 |
|------|--------|
| `GET /roles/` | `role:read` |
| `GET /roles/search` | `role:read` |
| `GET /roles/{role_id}` | `role:read` |
| `POST /roles` | `role:create` |
| `PUT /roles/{role_id}` | `role:update` |
| `DELETE /roles/{role_id}` | `role:delete` |
| `PUT /roles/{role_id}/permissions` | `role:assign_permission` |

#### permission（6）

| 接口 | 权限码 |
|------|--------|
| `GET /permissions/` | `permission:read` |
| `GET /permissions/search` | `permission:read` |
| `GET /permissions/{permission_id}` | `permission:read` |
| `POST /permissions` | `permission:create` |
| `PUT /permissions/{permission_id}` | `permission:update` |
| `DELETE /permissions/{permission_id}` | `permission:delete` |

#### agent（10）

| 接口 | 权限码 |
|------|--------|
| `POST /agents` | `agent:create` |
| `GET /agents` | `agent:read` |
| `GET /agents/{agent_id}` | `agent:read` |
| `GET /agents/{agent_id}/versions` | `agent:read` |
| `PUT /agents/{agent_id}` | `agent:update` |
| `DELETE /agents/{agent_id}` | `agent:delete` |
| `POST /agents/{agent_id}/start` | `agent:control` |
| `POST /agents/{agent_id}/stop` | `agent:control` |
| `POST /agents/{agent_id}/publish` | `agent:publish` |
| `POST /agents/{agent_id}/rollback` | `agent:publish` |

#### prompt（8）

| 接口 | 权限码 |
|------|--------|
| `POST /prompts` | `prompt:create` |
| `GET /prompts` | `prompt:read` |
| `GET /prompts/{prompt_id}` | `prompt:read` |
| `GET /prompts/{prompt_id}/versions` | `prompt:read` |
| `PUT /prompts/{prompt_id}` | `prompt:update` |
| `DELETE /prompts/{prompt_id}` | `prompt:delete` |
| `POST /prompts/{prompt_id}/publish` | `prompt:publish` |
| `POST /prompts/{prompt_id}/rollback` | `prompt:publish` |

#### model（5）

| 接口 | 权限码 |
|------|--------|
| `POST /models` | `model:create` |
| `GET /models` | `model:read` |
| `GET /models/{model_id}` | `model:read` |
| `PUT /models/{model_id}` | `model:update` |
| `DELETE /models/{model_id}` | `model:delete` |

#### provider（6）

| 接口 | 权限码 |
|------|--------|
| `POST /providers` | `provider:create` |
| `GET /providers` | `provider:read` |
| `GET /providers/{provider_id}` | `provider:read` |
| `PUT /providers/{provider_id}` | `provider:update` |
| `DELETE /providers/{provider_id}` | `provider:delete` |
| `POST /providers/{provider_id}/test` | `provider:test` |

#### knowledge（15）

| 接口 | 权限码 |
|------|--------|
| `POST /knowledge-bases` | `knowledge:create` |
| `GET /knowledge-bases` | `knowledge:read` |
| `GET /knowledge-bases/{kb_id}` | `knowledge:read` |
| `PUT /knowledge-bases/{kb_id}` | `knowledge:update` |
| `PUT /knowledge-bases/{kb_id}/config` | `knowledge:update` |
| `DELETE /knowledge-bases/{kb_id}` | `knowledge:delete` |
| `POST /knowledge-bases/{kb_id}/documents` | `knowledge:upload` |
| `GET /knowledge-bases/{kb_id}/documents` | `knowledge:read` |
| `DELETE /knowledge-bases/{kb_id}/documents/{doc_id}` | `knowledge:upload` |
| `POST /knowledge-bases/{kb_id}/documents/{doc_id}/retry` | `knowledge:upload` |
| `GET /knowledge-bases/{kb_id}/documents/{doc_id}/segments` | `knowledge:read` |
| `GET /knowledge-bases/{kb_id}/segments` | `knowledge:read` |
| `PUT /knowledge-bases/{kb_id}/segments/{seg_id}` | `knowledge:segment` |
| `DELETE /knowledge-bases/{kb_id}/segments/{seg_id}` | `knowledge:segment` |
| `POST /knowledge-bases/{kb_id}/retrieval-test` | `knowledge:read` |

> **已确认：不单列 `knowledge:test`。** 检索测试复用 `knowledge:read`——能读知识库的人做检索测试是合理的，且文档列表页本身就需要检索能力。虽然会调用 Embedding 产生费用，但按「接口级粒度」的边界，不为此额外细分权限码。

#### tool（8）

| 接口 | 权限码 |
|------|--------|
| `POST /tools` | `tool:create` |
| `GET /tools` | `tool:read` |
| `GET /tools/{tool_id}` | `tool:read` |
| `PUT /tools/{tool_id}` | `tool:update` |
| `DELETE /tools/{tool_id}` | `tool:delete` |
| `POST /tools/{tool_id}/enable` | `tool:toggle` |
| `POST /tools/{tool_id}/disable` | `tool:toggle` |
| `POST /tools/{tool_id}/test` | `tool:test` |

**核对口径**：8+7+6+10+8+5+6+15+8 = **73**。

### 6.8 前端联动

#### 6.8.1 当前状态

`GET /users/me` 返回 `UserRead`（`src/modules/user/schema.py:12`），只有 4 个字段——`id`、`username`、`email`、`is_active`，**既无 `roles` 也无 `permissions`，更无 `is_superuser`**。

`DashboardLayout.tsx` 菜单是写死的静态数组（第 46-48 行可见 `/system/users`、`/system/roles`、`/system/permissions` 直接硬编码），所有角色看到同样入口。

#### 6.8.2 需要新增的能力

`GET /users/me` 返回体增加 `permissions: string[]` 和 `is_superuser: boolean`，前端据此：

1. **菜单显隐**：菜单项声明所需权限码，无权限则不渲染入口
2. **按钮级控制**：新增/编辑/删除按钮按权限码控制可用性
3. **越权兜底**：接口返回 40301 时提示「无权限」，不刷新页面数据

> **实现选择**：**新增独立的 `UserMeRead`，不要改 `UserRead`。** `UserRead` 被创建/列表/搜索/详情多处复用，直接在它上面加 `permissions` 会让列表接口的每一行都需要加载 `roles → permissions`；更糟的是会把 `is_superuser` 泄露进列表响应，与 6.6.3 第 1 条约束相悖。`UserMeRead` 只在 `/users/me` 使用，语义干净。

#### 6.8.3 关键原则

**前端隐藏仅是体验优化，不是安全边界。** 所有校验以后端为准（反目标 6.2#3）。前端不得依赖「按钮藏了所以接口安全」。

### 6.9 验收标准

**功能验收**：

1. 种子数据执行后，`admin` 可登录且拥有全部权限
2. `viewer` 角色调用任何写接口（如 `POST /roles`）返回 `{code: 40301}`
3. 未登录调用受保护接口被拒绝（无 token 时是 HTTP 401 + `detail`，token 过期时是 HTTP 200 + `code:401`）
4. `operator` 能看到 Agent 列表并启动/停止，但删除按钮不可见，且直接 `DELETE /agents/{id}` 返回 40301
5. 菜单随角色变化：`viewer` 登录后看不到「系统管理」下的写操作入口
6. 持有非超管账号时，`POST /users` 创建的账号默认无任何角色，不能访问任何业务接口

**非功能验收**：

1. **无遗漏**：6.6.6 的覆盖测试通过，**且已接入 CI**
2. **无性能退化**：列表接口（如 `GET /agents?page=1&page_size=20`）不因逐行查权限产生 N+1；实测 SQL 条数并记录
3. **可回溯**：超管授予、高危权限码授予的操作在应用日志中可查

### 6.10 实施顺序

1. 权限码常量集中定义（`src/core/permissions.py`）
2. `require()` 依赖实现（含 `__permission__` 标记）+ 超管短路
3. 权限种子同步脚本 `scripts/sync_permissions.py`：删旧 12 条（含关联）→ upsert 新 46 条 → 重建角色映射（见 6.5）
4. `admin` 角色锁定：`PUT /roles/{id}` 与 `PUT /roles/{id}/permissions` 拒绝改 admin（见 6.4）
5. 存量 9 个模块共 73 个接口逐个补 `require()`（按 6.7 清单逐行核对）
6. 覆盖测试（含三类豁免 + FastAPI 自带路由过滤）并接入 CI
7. `GET /users/me` 新增 `UserMeRead` schema
8. 超管引导脚本 `scripts/grant_superuser.py`（见 6.6.3）
9. 前端：`client.ts` 同时按 HTTP 状态码与业务码分支 + 菜单/按钮联动

### 6.11 决策记录（全部已确认）

| # | 问题 | 结论 |
|---|------|---------|
| 0 | 授权粒度定在哪一层 | **接口级（已确认）**，见 6.2 |
| 1 | 权限码统一为具体动作风格，取消 `agent:*` | **采纳（已确认）**，见 6.3.1 |
| 2 | `is_superuser` 短路是否保留 | **保留（已确认）**，加约束 + 引导脚本，见 6.6.3 |
| 3 | 超管引导用脚本还是启动时读环境变量 | **独立脚本（已确认）**，见 6.6.3 |
| 4 | 检索测试是否单列 `knowledge:test` | **不单列（已确认）**，复用 `knowledge:read` |
| 5 | `user:update` 无对应接口 | **保留码并标注未启用（已确认）** |
| 6 | 智能助手是否本期展开 | **V2 不实现（已确认）**，仅登记不设计，见第七章 |
| 7 | 四个种子角色是否够用 | **就用这四个（已确认）**，见 6.3.3 |
| 8 | 旧权限码删除还是标废弃 | **删除（已确认）**，见 6.5 |
| 9 | 是否在数据层锁定 `admin` 角色不可改 | **锁死不可改（已确认）**，见 6.4 |

**全部决策项已确认，无遗留。**

---

## 七、智能助手（登记备查，V3 不实现）

**已确认：本次迭代不实现智能助手，后续单独排期。**

本章只登记，不做设计，也不进入验收。待授权层上线稳定后，单独走一轮需求对齐。

留下的待澄清问题（供下一期讨论起点）：

1. 定位是「对话式操作平台的助手」还是「独立聊天产品」？
2. 是否接入知识库（RAG）？
3. 复用现有 `agent` 模块，还是独立模型？

**对本期交付的影响**：无。不产生接口、不改数据模型、不占验收项。

---

## 八、数据统计与对话日志（前端 Mock 阶段，后端待实现）

以下模块前端页面与 Mock 数据已就绪，后端 API 尚未实现（仍使用 mock 数据）：

| 模块 | 状态 | 说明 |
|------|------|------|
| 对话日志 `/conversations` | 📋 后端待实现 | 前端 mock 有 Conversation / ConversationTurn / TurnTrace |
| 数据统计 `/analytics` | 📋 后端待实现 | 用量、费用、效果评估 |
| 系统管理扩展（`/system/api-keys`、`audit`、`alerts`、`settings`） | 📋 后端待实现 | 目前仅 users/roles/permissions 对接真实后端 |

---

## 九、开发约定与规范

### 9.1 后端开发规范

**新增业务模块的标准步骤**：

1. 在 `src/modules/` 下创建模块目录
2. 创建 `model.py`（继承 `BaseModel`）
3. 创建 `schema.py`（Pydantic: XxxCreate, XxxUpdate, XxxRead）
4. 创建 `repository.py`（继承 `BaseRepository[Model]`，定义 `SEARCH_FIELDS`）
5. 创建 `service.py`（注入 Repository，实现业务逻辑）
6. 创建 `api.py`（定义路由，通过 `Depends` 注入 Service）
7. 在 `src/main.py` 中注册路由：`app.include_router(router, prefix="/api/v1")`
8. 在 `alembic/env.py` 中导入新模型
9. 执行 `alembic revision --autogenerate -m "xxx"` + `alembic upgrade head`
10. **（授权层上线后）** 在每个路由上声明 `require(Perm.XXX)`，并在 `src/core/permissions.py` 添加对应常量

**代码风格**：PEP 8 / PEP 257，必须使用类型提示（Pydantic v2、SQLAlchemy 2.0 类型化）；通过 `Depends` 依赖注入；自定义异常 `BizException(code, message)`（`core/exceptions.py`）。

**API 响应格式**（统一）：

```json
{
  "code": 200,
  "message": "success",
  "data": { ... }
}
```

**分页响应**：

```json
{
  "code": 200,
  "message": "success",
  "data": {
    "items": [...],
    "total": 100,
    "page": 1,
    "page_size": 20
  }
}
```

**业务异常**：

```python
raise BizException(code=10001, message="验证码不存在或已过期")
# 返回 HTTP 200，body: {"code": 10001, "message": "...", "data": null}
```

### 9.2 前端开发规范

**新增页面的标准步骤**：

1. 在 `app/src/pages/<module>/` 下创建页面组件
2. 在 `index.ts` 中导出
3. 在 `App.tsx` 中添加路由
4. 在 `DashboardLayout.tsx` 中添加导航菜单项（如需要）

**新增服务接口的标准步骤**：

1. 在 `services/api/<module>.ts` 中定义类型并实现 API 版本
2. 在 `services/mock/<module>.ts` 中实现 Mock 版本
3. 在 `services/<module>.ts` 中做 Mock/API 切换导出

**文件命名**：页面组件 PascalCase；服务文件 camelCase；类型文件 camelCase。路径别名：`@/` 映射到 `app/src/`。

**TypeScript 严格模式**：`strict`、`noUnusedLocals`、`noUnusedParameters` 均为 true。ESLint 扁平配置：`js.configs.recommended`、`tseslint.configs.recommended`、`react-hooks`、`react-refresh`。

### 9.3 测试指南

- 后端：pytest + pytest-asyncio，测试在 `test/`；异步测试需 `@pytest.mark.asyncio` 装饰器（无全局 pytest 配置文件）
- 前端：暂未配置测试运行器（Vitest/Jest 尚未引入）
- 授权层上线后：覆盖测试须接入 CI（见 6.6.6）

### 9.4 提交与 PR 规范

提交为单行中文摘要（如 "知识库文件上传完成"、"rbac 模块基础功能完成"）。分支命名 `Feat_xxx`；PR 流程：Fork → 功能分支 → 提交 → 创建 PR。

---

## 十、环境搭建

### 10.1 一键启动（推荐）

直接双击项目根目录的 `start.bat`。自动完成：创建虚拟环境 → 安装前后端依赖 → 准备数据库 → 启动前后端 → 打开浏览器。无需 Docker，数据库用 SQLite（`chenguang.db`），缓存用 fakeredis（内存实现）。

- 前端界面：http://localhost:5173
- 后端接口：http://localhost:8080
- API 文档：http://localhost:8080/docs
- 默认账号：`admin` / `123456`

服务已在运行时重复执行是安全的：脚本会检测到端口占用并跳过启动。

### 10.2 手动启动

```bash
# 后端（项目根）
.venv\Scripts\python.exe -m uvicorn src.main:app --host 127.0.0.1 --port 8080
# 或
uvicorn src.main:app --port 8080 --reload

# 前端（app 目录）
cd app
npm.cmd run dev      # 本机执行策略禁 npm.ps1 时必须用 npm.cmd
```

### 10.3 可选基础设施

```bash
docker compose -f docker/docker-compose.yaml up -d   # MySQL / Redis / MinIO
```

### 10.4 健康检查

- 后端：`GET http://localhost:8080/health`
- 前端：浏览器访问 `http://localhost:5173`

---

## 十一、关键依赖清单

### 后端 (Python)

| 包 | 用途 |
|---|---|
| fastapi | Web框架 |
| uvicorn | ASGI服务器 |
| sqlalchemy | 异步ORM |
| asyncmy | MySQL异步驱动 |
| aiosqlite | SQLite 异步驱动（本地开发） |
| alembic | 数据库迁移 |
| pydantic / pydantic-settings | 数据校验 / 配置管理 |
| redis / fakeredis | 缓存客户端（fakeredis 本地内存实现） |
| minio | 对象存储（知识库文档） |
| PyJWT | JWT编解码 |
| bcrypt | 密码加密 |
| captcha + pillow | 图片验证码生成 |
| loguru | 日志 |

### 前端 (Node.js)

| 包 | 用途 |
|---|---|
| react / react-dom | UI框架 |
| react-router-dom | 路由 |
| radix-ui | 无样式UI原语（Shadcn底层） |
| tailwindcss | 原子CSS |
| lucide-react | 图标库 |
| class-variance-authority + clsx + tailwind-merge | 样式工具 |
| vite | 构建工具 |
| typescript | 类型系统 |

---

## 十二、待实现功能清单

### 后端待实现模块

| 优先级 | 模块 | 状态 | 说明 |
|---|---|---|---|
| P0 | **授权层（RBAC 授权）** | 📋 待实施 | 见第六章：46 权限码、4 角色、73 接口补 `require()`、2 个脚本、覆盖测试、admin 锁定 |
| P1 | 对话日志 | 📋 待实现 | 对话列表/详情、标注、导出 |
| P1 | 数据统计 | 📋 待实现 | 用量统计、费用分析、效果评估 |
| P1 | 系统管理扩展 | 📋 待实现 | API Key 管理、审计日志、告警规则、系统配置 |
| P2 | 智能助手 | 📋 下一期登记 | 见第七章 |

### 前端待完善

1. ~~**API客户端增强**：添加 Authorization header（JWT token注入）~~ ✅ 已完成
2. ~~**登录页对接**：调用真实 `/api/v1/auth/login`，存储token~~ ✅ 已完成
3. ~~**路由守卫**：未登录重定向到 `/login`~~ ✅ 已完成
4. ~~**错误处理**：统一处理 401（token过期）→ 跳转登录~~ ✅ 部分完成（需补 `code:401` 与 `code:40301` 分支，见 6.6.4）
5. ~~**用户管理页对接**：`/system/users` 对接真实后端 CRUD + 分配角色 + 分页~~ ✅ 已完成
6. ~~**角色管理页对接**：`/system/roles` 对接真实后端 CRUD + 分配权限 + 分页~~ ✅ 已完成
7. ~~**权限管理页**：`/system/permissions` 完整 CRUD + 分页 + 模块分类~~ ✅ 已完成
8. ~~**业务模块页面对接**：Agent/Prompt/Knowledge/Tool 的创建、详情、版本管理页面全部使用新 API 类型~~ ✅ 已完成
9. **权限联动**：菜单/按钮按权限码显隐 + 40301 处理 📋（随授权层）
10. 表单校验：集成 React Hook Form + Zod
11. 图表集成：集成 Recharts 展示趋势图

---

## 十三、前端 API 接口规范（后端实现参考）

前端已定义的完整 API 接口列表，后端实现时需遵循此规范。详见 `app/docs/10-API接口规范.md`。

通用响应格式：

```typescript
interface ApiResponse<T> {
  code: 0          // 成功（注意：后端实际返回 code: 200，前端两种都认）
  message: 'success'
  data: T
}

interface PaginatedResponse<T> {
  data: T[]
  total: number
  page: number
  pageSize: number
}
```

**前端 `apiClient` 会自动提取 `response.data`**，所以后端返回 `{"code": 200, "message": "success", "data": {...}}` 即可，前端拿到的就是 `data` 部分。

**后端实际分页字段**为 `items`（而非 `data`），格式见 9.1**分页响应**。

### 13.1 核心接口对应关系（已对接）

| 功能 | 前端调用 | 后端接口 |
|------|---------|---------|
| 获取验证码 | `authService.getCaptcha()` | `GET /api/v1/captcha` |
| 用户登录 | `authService.login(...)` | `POST /api/v1/auth/login` |
| 用户列表（分页） | `apiSystemService.getUsers(...)` | `GET /api/v1/users/search` |
| 创建用户 | `apiSystemService.createUser(...)` | `POST /api/v1/users` |
| 删除用户 | `apiSystemService.deleteUser(id)` | `DELETE /api/v1/users/{id}` |
| 分配用户角色 | `apiSystemService.assignUserRoles(...)` | `PUT /api/v1/users/{id}/roles` |
| 角色列表 | `apiSystemService.getRoles()` | `GET /api/v1/roles/` |
| 创建角色 | `apiSystemService.createRole(...)` | `POST /api/v1/roles` |
| 更新角色 | `apiSystemService.updateRole(...)` | `PUT /api/v1/roles/{id}` |
| 删除角色 | `apiSystemService.deleteRole(id)` | `DELETE /api/v1/roles/{id}` |
| 分配角色权限 | `apiSystemService.assignRolePermissions(...)` | `PUT /api/v1/roles/{id}/permissions` |
| 权限列表 | `apiSystemService.getPermissions()` | `GET /api/v1/permissions/` |
| 创建权限 | `apiSystemService.createPermission(...)` | `POST /api/v1/permissions` |
| 更新权限 | `apiSystemService.updatePermission(...)` | `PUT /api/v1/permissions/{id}` |
| 删除权限 | `apiSystemService.deletePermission(id)` | `DELETE /api/v1/permissions/{id}` |

---

## 十四、设计文档索引

前端详细设计文档位于 `app/docs/`：

| 文件 | 内容 |
|------|------|
| `00-架构总览.md` | 系统架构、路由、技术栈、数据服务层设计、开发约定 |
| `01-工作台.md` | Dashboard数据大盘设计 |
| `02-Agent管理.md` | Agent全生命周期管理设计 |
| `03-模型管理.md` | 模型和供应商管理设计 |
| `04-Prompt管理.md` | Prompt工程化管理设计 |
| `05-知识库管理.md` | RAG知识库全流程设计 |
| `06-工具管理.md` | 工具注册和编排设计 |
| `07-对话日志.md` | 对话记录和链路追踪设计 |
| `08-数据统计.md` | 用量、费用、效果评估设计 |
| `09-系统管理.md` | 用户、角色、安全、审计设计 |
| `10-API接口规范.md` | 完整接口定义、Mock层设计、切换方案 |

资料文件：`docs/design/`（设计资料）、`docs/ui/`（UI 原型 HTML）、`docs/openapi.json`（OpenAPI 导出）、`docs/全模块更新后crud.json`。

---

## 十五、变更记录

### V3.0 — 全量整合版（2026-12-18）

- 将 `PROJECT_SPEC.md`（V1）与 `docs/prd/PROJECT_SPEC_V2.md`（V2 增量）整合为独立自足的全量文档
- 保留 V1 全部架构/规范/环境内容，压缩前端细节为架构骨架
- 合并 V2 授权层设计为第六章，按「已实现 / 待实施」逐章标注状态
- 新增术语表、文档阅读约定、后端开发步骤补授权层要求
- 新增授权层待实现优先级（P0）到待实现清单
- V2 审查记录保留为附录 A

### V2.0 — 授权层设计（原《PROJECT_SPEC_V2.md》）

- 盘点 V1 授权缺口：11 个模块共 76 个接口（其中 9 个业务模块 73 个接口）中，仅 2 个有登录校验，零权限校验
- 定义 46 条权限码规范与 4 个种子角色
- 定义判定流程、超管短路及引导路径、越权响应约定
- 逐条列出 73 个接口的权限码对照表
- 明确授权粒度为接口级，登记其已知边界
- 登记前端 mock 风格不一致与 `client.ts` 401 分支失效问题
- 智能助手登记为下一期（V2 不实现）

**已确认的决策项**：授权粒度=接口级；权限码统一为「模块:动作」取消通配符；保留 `is_superuser` 短路 + 独立引导脚本；检索测试复用 `knowledge:read`；`user:update` 保留待用；智能助手 V2 不实现；种子角色用四个；旧 12 条权限码删除；`admin` 角色锁死不可改。

### V1 里程碑（原《PROJECT_SPEC.md》变更记录摘要）

**2026-03-19 — 前端对接真实后端（认证 + 系统管理）**：重写 `client.ts`（JWT 注入、401 跳转、业务码处理）、新增 `api/auth.ts` 与 `mock/auth.ts` 与 `services/auth.ts`、重写 `api/system.ts`、新增 `AuthGuard`、重写 `Login.tsx`、`Users.tsx`、`Roles.tsx`、更新 `DashboardLayout.tsx` 退出逻辑。

**2026-03-19（二）— 用户/角色/权限分页 + 权限管理完整页面**：新增通用分页组件 `Pagination.tsx`；Users/Roles 加页码；新增 `Permissions.tsx`（完整 CRUD + 模块分类 + 分页）；补 25 条 mock 权限数据。

**2026-03-20 — 业务模块页面全面对接新 API 类型**：Agent/Prompt/Knowledge/Tool 的 Create/Detail/Versions 重写，全部改为 snake_case 字段（`model_id`、`call_count_7d`、`success_rate`、`avg_latency` 等）；版本页支持真实回滚；Tool Detail 支持 JSON 参数测试。

**2026-03-20（二）— 知识库管理完整功能（MinIO + 配置 + 分段预览）**：`KnowledgeBaseRead` 新增分段/检索策略字段，`DocumentRead` 新增 `minio_path`；新增 `updateKnowledgeBaseConfig`、`retryDocument`、`getDocumentSegments`、`testRetrieval` 接口；Create/Detail/Documents/Segments/Test 页面重写；新增 `app/docs/知识库后端开发流程.md`。

---

## 附录 A：V2 审查记录（保留备查）

V2 初稿完成后由独立审查者（不参与写作、直接读代码）复核，确认并修正：

| 严重度 | 问题 | 处理 |
|--------|------|------|
| 事实错误 | 登录校验接口数误计为 5（`grep -c` 把 import 与函数定义计入），实际为 2 | 已修正，见 6.1 |
| 事实错误 | 权限码条数误计为 47，实为 46 | 已修正，见 6.3.2 |
| 事实错误 | 把 `is_superuser` 当作角色属性 | 已修正，见 6.3.3 注 |
| 事实错误 | permission 模块 GET 路由数量写错（3 个写成 2 个） | 已逐条列出，见 6.7 |
| 事实错误 | knowledge 漏了文档列表路由，两个分段列表路由被并成一条 | 已补全 15 条，见 6.7 |
| 事实错误 | `conversation:read` 行号引用错误（168 实际是 `agent:use`） | 已更正为 95/112/126/142，见 5.3 |
| 设计缺陷 | 宣称「默认拒绝」，但 FastAPI 无此机制，运行时无兜底 | 已改为明确说明 + CI 要求，见 6.6.2 |
| 设计缺陷 | 覆盖测试会因 FastAPI 自带路由（`/docs` 等）直接失败 | 已补坑三与豁免项，见 6.6.6 |
| 设计缺陷 | 漏掉「分配 admin 角色」这条更宽的提权通道 | 新增 6.4 高危权限码一节 |
| 设计缺陷 | 未说明两条 401 通路响应体不同（一个无 `code` 字段） | 已补，见 6.6.4 |
| 设计缺陷 | 未说明 `UserRead` 被复用会污染列表接口 | 已定 `UserMeRead`，见 6.8.2 |
| 设计缺陷 | 超管逃生舱存在循环依赖 | 已补引导脚本方案，见 6.6.3 |
| 设计缺陷 | `require("...")` 裸字符串无法防拼写错误 | 改为常量，见 6.6.5 |
| 描述失实 | 「沿用现有 401 处理」——该分支实为死代码 | 已改写，见 6.6.4 |
| 表述问题 | 原 3.3 表头称「仅列特殊码」但表中含标准码 | 已改为标准/特殊两列，见 6.3.2 |
