# 辰光 Agent 平台数据库设计报告

| 项目 | 内容 |
|------|------|
| 文档版本 | v3.0（全量整合 / 含 V2 授权层） |
| 日期 | 2026-12-18 |
| 依据 | `docs/prd/PROJECT_SPEC_V3.md`、`docs/design/plans/database-plan.md`、`docs/design/plans/core-authz-plan.md`、`docs/design/plans/scripts-plan.md`、`src/modules/*/model.py` |
| 关系型数据库 | 生产 MySQL 8.0+；开发期 SQLite（SQLAlchemy async） |
| NoSQL 数据库 | Redis（开发期用 fakeredis 内存实现） |

## 1. 设计概述

### 1.1 设计目标与原则

- **单一事实来源**：表结构以 `src/modules/*/model.py` 为代码基线，并与 PRD V3 及数据库计划书保持一致。
- **领域内聚**：按认证授权、模型、Prompt、知识库、工具、Agent 六个领域组织 15 张表（13 张实体表 + 2 张关联表）。
- **约束下沉**：唯一性、外键引用与删除行为由数据库约束承接，冗余统计字段（`document_count`、`segment_count` 等）由服务层事务维护。
- **可迁移**：同一套 SQLAlchemy 模型在 SQLite（开发）与 MySQL（生产）间切换；两套 SQL 脚本语义等价。
- **最小密钥面**：密码仅存 bcrypt 哈希；验证码等短生命周期状态放 Redis，不落关系库。

### 1.2 技术选型

| 类别 | 选型 | 用途与说明 |
|------|------|------------|
| 关系型（生产） | MySQL 8.0+ / InnoDB / utf8mb4 | 持久化全部业务实体，支持事务、外键、JSON 列 |
| 关系型（开发） | SQLite 3（`chenguang.db`） | 本地零依赖开发与单测，`PRAGMA foreign_keys = ON` |
| NoSQL | Redis（生产）/ fakeredis（本地内存） | 验证码、以及规划的缓存 / 限流 / Token 黑名单等短生命周期数据 |

### 1.3 交付物清单

| 文件 | 说明 |
|------|------|
| `docs/design/db/script.sql` | MySQL 8 建库建表脚本（15 张表、索引、外键、注释） |
| `docs/design/db/init_data.sql` | MySQL 初始化数据脚本（RBAC 与演示数据，可重复执行） |
| `docs/design/db/script.sqlite.sql` | SQLite 开发版结构脚本（与 MySQL 版等价） |
| `docs/design/db/init_data.sqlite.sql` | SQLite 开发版初始化数据脚本 |
| `docs/design/db/conceptual-er.html` / `conceptual-er.png` | 概念设计模型（ER 概念图，13 实体、6 领域、11 关系） |
| `docs/design/db/physical-er.html` / `physical-er.png` | 物理设计模型（15 表全部列、类型、PK/FK/UK、ON DELETE） |
| `docs/design/db/DATABASE_DESIGN.md` | 本报告 |

---

## 2. 概念设计模型

### 2.1 领域与实体划分

概念模型收敛为 13 个实体，按六个领域组织：

| 领域 | 实体 | 说明 |
|------|------|------|
| 01 认证授权域 | `users`、`roles`、`permissions` | RBAC 主体与权限定义 |
| 02 模型域 | `model_providers`、`models` | 供应商与大语言模型 |
| 03 Prompt 域 | `prompts` | Prompt 模板及其版本快照 |
| 04 知识库域 | `knowledge_bases`、`documents`、`segments` | 知识库 → 文档 → 分段三层结构 |
| 05 工具域 | `tools` | 可被 Agent 调用的工具定义 |
| 06 Agent 域 | `agents` | Agent 配置、统计与版本快照 |

两个关联实体 `user_roles`、`role_permissions` 在概念图中以关系表达，在逻辑/物理模型中落地为关联表。

### 2.2 实体关系与基数

| 关系 | 基数 | 外键 / 约束 | 删除行为 |
|------|------|-------------|----------|
| User ↔ Role | M:N | `user_roles(user_id, role_id)` | CASCADE |
| Role ↔ Permission | M:N | `role_permissions(role_id, permission_id)` | CASCADE |
| ModelProvider → Model | 1:N | `models.provider_id` | CASCADE |
| Model → Agent | 1:N（可空） | `agents.model_id` | SET NULL |
| Prompt → PromptVersion | 1:N | `prompt_versions.prompt_id` | CASCADE |
| KnowledgeBase → Document | 1:N | `documents.knowledge_base_id` | CASCADE |
| Document → Segment | 1:N | `segments.document_id` | CASCADE |
| KnowledgeBase → Segment | 1:N（冗余直连） | `segments.knowledge_base_id` | CASCADE |
| Agent → AgentVersion | 1:N | `agent_versions.agent_id` | CASCADE |

上表 9 组关系对应 11 条外键约束（含 2 个关联表各 2 条）。其中 `segments.knowledge_base_id` 为按知识库检索而保留的冗余外键，与 `document_id` 一并由数据库级联维护。

### 2.3 概念模型图

概念图见同目录 `conceptual-er.html`，高清 PNG 见 `conceptual-er.png`（4160×2960，居中导出）。图中仅展示实体、关键属性与关系基数；完整字段与约束见物理模型图。

---

## 3. 逻辑设计模型

### 3.1 表清单

| # | 表名 | 类型 | 主键 | 说明 |
|---|------|------|------|------|
| 1 | `users` | 实体表 | `id` | 用户账号，含 bcrypt 哈希与超管标志 |
| 2 | `roles` | 实体表 | `id` | 角色（`admin` 为受保护角色） |
| 3 | `permissions` | 实体表 | `id` | 权限码（`模块:动作`，无通配符） |
| 4 | `user_roles` | 关联表 | (`user_id`, `role_id`) | 用户-角色多对多 |
| 5 | `role_permissions` | 关联表 | (`role_id`, `permission_id`) | 角色-权限多对多 |
| 6 | `model_providers` | 实体表 | `id` | 模型供应商 |
| 7 | `models` | 实体表 | `id` | 大语言模型，`model_id` 唯一 |
| 8 | `prompts` | 实体表 | `id` | Prompt 模板 |
| 9 | `prompt_versions` | 实体表 | `id` | Prompt 版本快照 |
| 10 | `knowledge_bases` | 实体表 | `id` | 知识库及检索/分段配置 |
| 11 | `documents` | 实体表 | `id` | 知识库文档及处理状态 |
| 12 | `segments` | 实体表 | `id` | 文档分段 |
| 13 | `tools` | 实体表 | `id` | 工具定义，名称唯一 |
| 14 | `agents` | 实体表 | `id` | Agent 配置与统计 |
| 15 | `agent_versions` | 实体表 | `id` | Agent 版本快照 |

### 3.2 核心业务规则

- **RBAC 无通配符**：权限码统一为 `模块:动作`（如 `agent:read`），角色与用户均通过关联表显式授予，不存在 `*` 通配。
- **超管逃生通道**：`users.is_superuser = TRUE` 时绕过权限码校验，仅由引导脚本授予，防止管理员被锁死。
- **受保护角色**：`roles.code = 'admin'` 不可通过接口修改或删除，且始终保有全部权限。
- **高危权限码**：`user:assign_role`、`role:assign_permission`、`permission:create` 等用于间接提权，仅 `admin` 默认拥有。
- **版本快照**：`prompts` 与 `agents` 保存当前版本标识，`prompt_versions` / `agent_versions` 保存发布快照（`is_current` 标记当前版本）。
- **知识库层级**：`knowledge_bases → documents → segments`；冗余计数（文档数、分段数）由服务层维护，分段同时保留 `knowledge_base_id` 以便按知识库直接检索。
- **模型删除安全**：删除模型时 `agents.model_id` 置 NULL，避免 Agent 配置被级联误删。
- **JSON 字段**：Prompt 变量/标签、工具配置、Agent 配置等使用 JSON 存储，MySQL 为原生 `JSON`，SQLite 退化为 `TEXT`。

### 3.3 RBAC 授权模型

初始数据提供 4 个角色、46 个权限码、96 条角色权限映射：

| 角色 | code | 权限数 | 定位 |
|------|------|--------|------|
| 管理员 | `admin` | 46 | 全部权限，受保护角色 |
| 开发者 | `developer` | 34 | Agent/Prompt/模型/供应商/工具/知识库全部权限，用户与角色只读 |
| 运营人员 | `operator` | 7 | Agent 启停、知识库上传、工具启停 |
| 访客 | `viewer` | 9 | 9 个模块的只读权限 |

权限模块分布：`user`、`role`、`permission`、`provider`、`model`、`prompt`、`knowledge`、`document`、`segment`、`tool`、`agent`、`agent_version` 等，共 46 条（详见 `init_data.sql`）。

---

## 4. 物理设计模型

### 4.1 MySQL 物理规范

- 引擎：`InnoDB`；字符集：`utf8mb4`；排序规则：`utf8mb4_unicode_ci`。
- 主键：`BIGINT NOT NULL AUTO_INCREMENT`（关联表使用复合主键）。
- 时间字段：`created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`，`updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`。
- 布尔字段：`BOOLEAN`（MySQL 映射为 `TINYINT(1)`）。
- 金额/比率：`NUMERIC(10,6)`、`NUMERIC(5,2)`。
- 命名：唯一键 `uq_<表>_<列>`，普通索引 `idx_<表>_<列>`，外键 `fk_<表>_<列>`。
- 所有表和列均带中文 `COMMENT`；外键显式声明 `ON DELETE CASCADE` 或 `SET NULL`。

### 4.2 表结构明细

> 共 15 张表、146 个列、6 个唯一约束、9 个显式普通索引、11 条外键。完整 DDL 见 `script.sql`。

**认证授权域**

| 表 | 列（类型） | 约束 |
|----|-----------|------|
| `users` | `id BIGINT`、`username VARCHAR(50)`、`email VARCHAR(100)`、`hashed_password VARCHAR(255)`、`is_active BOOLEAN`、`is_superuser BOOLEAN`、`last_login DATETIME`、`created_at`、`updated_at` | PK `id`；UK `username`、`email` |
| `roles` | `id BIGINT`、`code VARCHAR(100)`、`name VARCHAR(100)`、`description VARCHAR(200)`、`created_at`、`updated_at` | PK `id`；UK `code` |
| `permissions` | `id BIGINT`、`code VARCHAR(100)`、`name VARCHAR(100)`、`description VARCHAR(200)`、`created_at`、`updated_at` | PK `id`；UK `code` |
| `user_roles` | `user_id BIGINT`、`role_id BIGINT` | PK (`user_id`,`role_id`)；FK → `users.id`、`roles.id`，均 CASCADE；索引 `role_id` |
| `role_permissions` | `role_id BIGINT`、`permission_id BIGINT` | PK (`role_id`,`permission_id`)；FK → `roles.id`、`permissions.id`，均 CASCADE；索引 `permission_id` |

**模型域**

| 表 | 列（类型） | 约束 |
|----|-----------|------|
| `model_providers` | `id BIGINT`、`name VARCHAR(100)`、`type VARCHAR(50)`、`status VARCHAR(50)`、`endpoint VARCHAR(500)`、`api_key TEXT`、`description VARCHAR(500)`、`created_at`、`updated_at` | PK `id` |
| `models` | `id BIGINT`、`name VARCHAR(100)`、`model_id VARCHAR(100)`、`provider_id BIGINT`、`capabilities VARCHAR(500)`、`context_length INT`、`status VARCHAR(50)`、`input_price NUMERIC(10,6)`、`output_price NUMERIC(10,6)`、`currency VARCHAR(10)`、`is_default BOOLEAN`、`description TEXT`、`created_at`、`updated_at` | PK `id`；UK `model_id`；FK `provider_id` → `model_providers.id` CASCADE；索引 `provider_id` |

**Prompt 域**

| 表 | 列（类型） | 约束 |
|----|-----------|------|
| `prompts` | `id BIGINT`、`name VARCHAR(200)`、`description VARCHAR(500)`、`category VARCHAR(50)`、`tags JSON`、`content TEXT`、`variables JSON`、`version VARCHAR(50)`、`status VARCHAR(50)`、`created_by VARCHAR(100)`、`created_at`、`updated_at` | PK `id` |
| `prompt_versions` | `id BIGINT`、`prompt_id BIGINT`、`version VARCHAR(50)`、`content TEXT`、`changelog VARCHAR(500)`、`is_current BOOLEAN`、`published_by VARCHAR(100)`、`published_at DATETIME`、`created_at`、`updated_at` | PK `id`；FK `prompt_id` → `prompts.id` CASCADE；索引 `prompt_id` |

**知识库域**

| 表 | 列（类型） | 约束 |
|----|-----------|------|
| `knowledge_bases` | `id BIGINT`、`name VARCHAR(200)`、`description VARCHAR(500)`、`status VARCHAR(50)`、`document_count INT`、`segment_count INT`、`embedding_model VARCHAR(100)`、`chunk_method VARCHAR(20)`、`chunk_size INT`、`chunk_overlap INT`、`retrieval_strategy VARCHAR(20)`、`top_k INT`、`similarity_threshold FLOAT`、`created_by VARCHAR(100)`、`created_at`、`updated_at` | PK `id` |
| `documents` | `id BIGINT`、`knowledge_base_id BIGINT`、`file_name VARCHAR(500)`、`file_type VARCHAR(50)`、`file_size VARCHAR(50)`、`minio_path VARCHAR(1000)`、`status VARCHAR(50)`、`segment_count INT`、`word_count INT`、`error_message TEXT`、`uploaded_by VARCHAR(100)`、`processed_at DATETIME`、`created_at`、`updated_at` | PK `id`；FK `knowledge_base_id` → `knowledge_bases.id` CASCADE；索引 `knowledge_base_id` |
| `segments` | `id BIGINT`、`knowledge_base_id BIGINT`、`document_id BIGINT`、`position INT`、`content TEXT`、`word_count INT`、`token_count INT`、`hit_count INT`、`created_at`、`updated_at` | PK `id`；FK `knowledge_base_id` → `knowledge_bases.id` CASCADE；FK `document_id` → `documents.id` CASCADE；索引 `knowledge_base_id`、`document_id` |

**工具域**

| 表 | 列（类型） | 约束 |
|----|-----------|------|
| `tools` | `id BIGINT`、`name VARCHAR(200)`、`description TEXT`、`type VARCHAR(50)`、`status VARCHAR(50)`、`config JSON`、`function_definition JSON`、`call_count_7d INT`、`success_rate NUMERIC(5,2)`、`avg_latency INT`、`created_by VARCHAR(100)`、`created_at`、`updated_at` | PK `id`；UK `name` |

**Agent 域**

| 表 | 列（类型） | 约束 |
|----|-----------|------|
| `agents` | `id BIGINT`、`name VARCHAR(200)`、`description TEXT`、`type VARCHAR(50)`、`status VARCHAR(50)`、`model_id BIGINT`、`config JSON`、`success_rate NUMERIC(5,2)`、`call_count_7d INT`、`version VARCHAR(50)`、`created_by VARCHAR(100)`、`created_at`、`updated_at` | PK `id`；FK `model_id` → `models.id` SET NULL；索引 `model_id` |
| `agent_versions` | `id BIGINT`、`agent_id BIGINT`、`version VARCHAR(50)`、`config JSON`、`changelog VARCHAR(500)`、`is_current BOOLEAN`、`published_by VARCHAR(100)`、`published_at DATETIME`、`created_at`、`updated_at` | PK `id`；FK `agent_id` → `agents.id` CASCADE；索引 `agent_id` |

### 4.3 约束与索引汇总

| 类别 | 对象 | 说明 |
|------|------|------|
| 唯一约束 | `users.username`、`users.email`、`roles.code`、`permissions.code`、`models.model_id`、`tools.name` | 6 个业务唯一键 |
| 普通索引（显式） | `user_roles.role_id`、`role_permissions.permission_id`、`models.provider_id`、`prompt_versions.prompt_id`、`documents.knowledge_base_id`、`segments.knowledge_base_id`、`segments.document_id`、`agents.model_id`、`agent_versions.agent_id` | 9 个；反向关联与按父 ID 查询 |
| 外键 | 11 条，见 §2.2 | 10 条 CASCADE，1 条 SET NULL（`agents.model_id`） |
| 主键 | 13 表 `id BIGINT AUTO_INCREMENT` + 2 关联表复合主键 | 防止重复授权 |

说明：`database-plan.md` §2.3 写明“V2 不新增索引”是针对 ORM 层声明而言；脚本中的 9 个普通索引为物理层外键列补充索引（MySQL InnoDB 会为外键自动建立，SQLite 需显式创建），用于支撑反向查询与外键级联检查。

索引设计围绕列表页与详情页的高频查询：关联表反向索引支撑按角色/权限反查用户与角色；`segments` 同时按知识库与文档建立索引，支撑知识库检索和文档分段读取。

### 4.4 SQLite 开发版差异

`script.sqlite.sql` 与 MySQL 版表结构、约束、索引等价，仅做方言适配：

| 项 | MySQL | SQLite |
|----|-------|--------|
| 主键自增 | `BIGINT AUTO_INCREMENT` | `INTEGER PRIMARY KEY AUTOINCREMENT` |
| 外键开关 | 默认开启 | 需 `PRAGMA foreign_keys = ON` |
| 注释 | 列/表 `COMMENT` | 不支持，改为脚本内注释 |
| `updated_at` | `ON UPDATE CURRENT_TIMESTAMP` | 由 ORM `onupdate=func.now()` 或服务层维护 |
| JSON | 原生 `JSON` | `TEXT` 存储 JSON 字符串 |
| 建库语句 | `CREATE DATABASE` + `USE` | 直接打开 `chenguang.db` |

### 4.5 物理模型图

物理图见 `physical-er.html` 与 `physical-er.png`（5200×3200，居中导出）。图中按认证授权、模型/Agent/工具、Prompt/知识库三个水平带排布 15 张表，展示全部列、SQL 类型与 `PK/FK/UK` 标记；外键连线锚定到具体列行并标注 `ON DELETE CASCADE` / `ON DELETE SET NULL`，焦点表 `segments` 及 `documents → segments` 外键使用强调色。

---

## 5. 初始化数据设计

### 5.1 种子内容

| 表 | 行数 | 内容 |
|----|------|------|
| `roles` | 4 | `admin`、`developer`、`operator`、`viewer` |
| `permissions` | 46 | 全量权限码，`模块:动作` 格式，无通配符 |
| `role_permissions` | 96 | admin 46 + developer 34 + operator 7 + viewer 9 |
| `users` | 1 | `admin`，邮箱 `admin@example.com`，bcrypt 哈希，`is_superuser = 1` |
| `user_roles` | 1 | admin 用户绑定 `admin` 角色 |
| `model_providers` | 5 | OpenAI、Anthropic、阿里云通义千问、智谱AI、DeepSeek（示例数据） |
| `models` | 10 | 覆盖 5 个供应商的演示模型，含能力、上下文、价格与默认标记 |
| `prompts` | 4 | 智能客服助手、代码审查专家、文案润色助手、多语言翻译模板 |
| `prompt_versions` | 4 | 每个 Prompt 一条当前版本快照 |
| `knowledge_bases` | 3 | 产品帮助中心、公司规章制度、技术知识库 |
| `documents` | 4 | 3 个知识库下的 4 篇演示文档 |
| `segments` | 8 | 文档分段示例（每篇 2 段） |
| `tools` | 4 | 天气查询、网络搜索、计算器、代码执行器 |
| `agents` | 4 | 智能客服助手、代码审查助手、营销文案生成器、数据分析助手 |
| `agent_versions` | 4 | 每个 Agent 一条当前版本快照 |

### 5.2 幂等与执行顺序

- 两个初始化脚本均先按“子表 → 父表”顺序 `DELETE` 全部业务表，再插入种子数据，可重复执行。
- MySQL：`mysql -u root -p < script.sql`，随后 `mysql -u root -p chenguang < init_data.sql`。
- SQLite：`sqlite3 chenguang.db < script.sqlite.sql`，随后 `sqlite3 chenguang.db < init_data.sqlite.sql`。
- 已在 SQLite 内存库实测：初始化后 1 用户 / 4 角色 / 46 权限 / 96 角色权限 / `PRAGMA foreign_key_check` 为空；重复执行结果一致。

### 5.3 管理员账号与安全

- 演示账号：`admin` / `123456`，密码以 bcrypt 哈希存储，`is_superuser = 1` 且绑定 `admin` 角色。
- 首次登录后应立即修改密码；生产环境需通过引导脚本设置强密码，并在上线前更换演示供应商的 `api_key`。
- `roles.code = 'admin'` 受保护，不可通过接口删除/改名；`is_superuser` 仅允许引导脚本授予。

---

## 6. NoSQL（Redis）设计

### 6.1 职责边界

Redis 只承载**短生命周期、可重建、高并发读写**的状态；业务主数据、权限映射、版本快照全部保留在关系库。当前开发环境通过 `src/infra/redis_cache.py` 注入 `fakeredis.aioredis.FakeRedis`（接口与 Redis 一致），无需 Docker 即可运行；生产切换为真实 Redis 仅需替换客户端实现。

### 6.2 Key 命名规范

```
<业务域>:<资源>:<标识>[:<维度>]
```

- 全部小写，冒号分层；使用业务语义而非数据库表名。
- 所有 Key 必须显式设置 TTL（除显式声明的持久缓存外），禁止无过期 Key 堆积。
- 值统一采用字符串（JSON 文本）或 Redis 原生结构；不使用 pickle 等不可读序列化。

### 6.3 当前已实现的 Key

| Key 模式 | 类型 | 值 | TTL | 写入/读取 | 状态 |
|----------|------|----|-----|-----------|------|
| `captcha:{uuid}` | String | 4 位验证码明文（大写字母+数字，去除易混淆字符） | 300 秒 | `CaptchaService.create_captcha` 写入；`verify_captcha` 校验后立即 `DEL` | 已实现 |

说明：验证码校验大小写不敏感；不存在或过期返回 `BizException(10001)`，不匹配返回 `BizException(10002)`；校验成功后删除，防止重放。

### 6.4 规划中的 Key（尚未接入代码）

> 以下为后续迭代建议，当前代码尚未实现，接入时需与本表保持同步。

| Key 模式 | 类型 | 值 | TTL | 用途 |
|----------|------|----|-----|------|
| `auth:token:blacklist:{jti}` | String | `"1"` | 与 JWT 剩余有效期一致 | 登出/强制下线时使 Token 失效 |
| `rbac:user:{user_id}:permissions` | Set | 权限码集合 | 300 秒 | 缓存用户权限集合，授权变更时删除 |
| `model:list:available` | String(JSON) | 可用模型列表 | 60 秒 | 模型列表读多写少缓存 |
| `ratelimit:{scope}:{identifier}` | String(计数器) | 请求计数 | 窗口长度（如 60 秒） | 登录、验证码、AI 调用限流 |
| `idempotency:{request_id}` | String(JSON) | 首次响应摘要 | 24 小时 | 创建类接口幂等防重 |

### 6.5 缓存策略与一致性

- **Cache-Aside**：读时先查 Redis，未命中回源关系库并回填；写操作先更新关系库，再删除相关 Key，避免脏读。
- **权限缓存失效**：角色权限或用户角色变更时，删除 `rbac:user:*` 相关 Key；权限仍以关系库为最终事实来源。
- **内存策略**：生产 Redis 建议 `maxmemory-policy allkeys-lru`；验证码与黑名单类 Key 不应被提前淘汰，可独立 DB 或单独实例隔离。
- **可用性降级**：Redis 不可用时验证码接口返回明确错误；缓存类 Key 应降级直查数据库，不阻塞主流程。

---

## 7. 安全设计

- 密码：bcrypt 哈希（演示哈希为 `$2b$12$...`），不可逆；接口不返回 `hashed_password`。
- 授权：后端依赖注入校验权限码；前端仅做菜单/按钮显隐，不作为安全边界。
- 防提权：高危权限默认仅 `admin` 拥有；`is_superuser` 仅引导脚本可写；`admin` 角色受保护。
- 外键完整性：`PRAGMA foreign_keys = ON`（SQLite）与 InnoDB 外键（MySQL）双重保证引用一致。
- 敏感配置：供应商 `api_key` 当前以 `TEXT` 存储，生产环境应加密（如 KMS/应用层加密）并限制查询返回；本设计在字段长度上预留了空间。
- Redis：验证码 Key 设置短 TTL 并在验证后删除；生产环境启用密码、绑定内网、限制命令（禁用 `FLUSHALL`/`KEYS` 等）。
- SQL 脚本不包含生产密钥；演示数据中的供应商 `api_key` 仅为占位值。

---

## 8. 性能、容量与扩展

- **索引覆盖**：列表查询按 `created_at` 排序的场景较少；当前索引聚焦外键反向查询与唯一键查找。数据量增长后可按需增加 `(status, created_at)`、`(knowledge_base_id, status)` 等复合索引。
- **大字段隔离**：`segments.content`、`documents.error_message`、`prompts.content` 为 `TEXT`，不参与索引，避免行膨胀；向量数据由外部向量库/检索服务承担，不在 MySQL 中存储。
- **统计冗余**：`document_count`、`segment_count`、`call_count_7d`、`success_rate` 等为读取优化的冗余字段，写路径在事务内更新；需定期校验一致性。
- **分页**：统一使用 `PageParams` 的 `page/page_size`，SQL 层 `LIMIT/OFFSET`；深分页场景后续可改为基于 `id` 的游标分页。
- **容量估算**：初始版本单实例 MySQL 可支撑十万级用户、百万级文档分段；知识库分段与对话内容增长最快，建议按 `knowledge_base_id` 归档或分区。

---

## 9. 迁移与运维

### 9.1 开发期（SQLite）

1. 运行 `bootstrap_db.py` 建库/迁移；数据库损坏时自动备份并重建。
2. 运行 `init_data.py` 写入演示数据（幂等）。
3. 结构变更通过 Alembic 生成迁移（`alembic revision --autogenerate -m "msg"`），`env.py` 复用 `settings.DATABASE_URL`。
4. 注意：当前 `init_data.py` 仍为旧版种子（2 角色、12 权限），与 `init_data.sql` / `init_data.sqlite.sql`（4 角色、46 权限、96 条映射）不一致，切换上线前需同步更新 `init_data.py`。

### 9.2 上线切换（SQLite → MySQL）

1. 在 MySQL 8 执行 `script.sql` 建库建表。
2. 执行 `init_data.sql` 初始化 RBAC 与种子数据（按需裁剪演示数据）。
3. 调整 `src/core/config.py` 的 `DATABASE_URL` 为 MySQL async 连接串，并在 `docker/docker-compose.yaml` 启动 MySQL / Redis / MinIO。
4. 若需迁移存量开发数据，导出 SQLite 业务表并转换（剔除自增 ID 冲突、JSON 文本转原生 JSON），按外键顺序导入后执行 `PRAGMA foreign_key_check` 等价校验（MySQL `CHECK`/外键校验）。
5. 切换后回归验证登录、RBAC 鉴权、知识库检索、Agent 版本发布等关键路径。

### 9.3 备份与恢复

- MySQL：每日全量备份 + binlog 增量；备份文件保留 7–30 天并异地存放。
- Redis：仅存短期状态，可接受丢失重建；如启用黑名单/限流，需评估开启 AOF 的持久化成本。
- MinIO：知识库原始文件与数据库记录通过 `documents.minio_path` 关联，备份时需保证对象存储与数据库时点一致。

---

## 10. 结论

本设计以 15 张关系表承载全部业务主数据，以 11 条外键和 6 个唯一约束保证引用完整性与业务唯一性；RBAC 采用显式权限码与受保护管理员机制，满足 V2 授权层“无通配符、可审计、可降级”的要求；Redis 承担验证码等短生命周期状态，并为后续缓存、限流、Token 黑名单预留清晰的键空间。MySQL 生产版与 SQLite 开发版脚本语义等价，配合概念/物理 ER 图与可重复执行的初始化脚本，可直接支撑当前开发与后续上线迁移。
