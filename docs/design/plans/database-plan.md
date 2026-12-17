# 数据库总体设计（概念模型与物理模型）实施计划

> **供 agentic worker 使用：** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development 或 superpowers:executing-plans，按任务逐项执行本计划。步骤使用 `- [ ]` 复选框跟踪。
>
> **文档性质：** 本计划书只描述设计、接口契约、数据库模型与实施步骤，不包含可执行源码；实际编码在后续实施阶段按本计划执行。

**Goal:** 产出辰光 Agent 平台全库的概念模型（类图）与物理模型（ER 模型），并明确 V2 授权层对数据库的影响为「零表结构变更、权限数据同步」。

**Architecture:** 后端 FastAPI + SQLAlchemy 2.0 async，开发库 SQLite（`chenguang.db`），可切换 MySQL。9 个业务领域表组（用户、角色、权限、供应商、模型、Prompt（含版本）、知识库（含文档、分段）、工具、Agent（含版本））对应 13 张实体表 + 2 张关联表，共 15 张表。13 张实体表继承 `id`（BigInteger，SQLite 变体 Integer，自增主键）、`created_at`、`updated_at`；`user_roles`、`role_permissions` 为复合主键关联表，无 `id` 与时间列。V2 不改任何表结构，只通过同步脚本替换权限码数据。

**Tech Stack:** SQLAlchemy 2.0 async、SQLite/aiosqlite、MySQL（可选）、Alembic（已有迁移工具，V2 不新增迁移）。

**Spec:** `docs/prd/PROJECT_SPEC_V2.md`（重点：1.3、2.2、3.4、3.6、4.1、6.2）

**依赖计划：** `core-authz-plan.md`、`scripts-plan.md`
**被依赖计划：** 所有业务模块计划书引用的表结构以本计划为准

---

## Global Constraints（全局约束）

- 前后端分离；数据库设计以服务端 API 契约为主，不面向移动端/小程序。
- 13 张实体表主键统一 `id`，不自造业务主键；`user_roles`、`role_permissions` 使用复合主键。业务唯一标识用唯一索引（如 `username`、`email`、`permissions.code`、`roles.code`）。
- 13 张实体表含 `created_at`、`updated_at`（SQLAlchemy `TimestampMixin`）；`user_roles`、`role_permissions` 两张关联表无此列。
- 关联表使用复合主键，天然防重复。
- 外键删除行为与现有模型一致：用户/角色/权限关联 `ON DELETE CASCADE`；Agent→模型、Prompt 等引用按现有定义（`SET NULL` 或 `CASCADE`）保持不变。
- V2 **不新增/删除/修改任何表或列**；不做审计日志落库、不做 API Key 表、不做行级权限归属字段。
- 权限数据以 `src/core/permissions.py` 为单一事实来源，由 `scripts/sync_permissions.py` 写入。
- 不编写迁移脚本；若实施中发现模型与物理模型差异，先登记差异再决定是否另开一期。
- 本计划不产出可执行源码。

## Review Focus

1. **物理模型字段类型与 SQLite/MySQL 兼容性**：主键使用 BigInteger 并带 SQLite Integer 变体；金额/百分比精度按现有 `Numeric` 定义，不得随意改类型。
2. **级联删除范围**：删除知识库应级联文档与分段；删除文档应级联分段；删除 Agent/Prompt 应级联版本；删除角色不应误删用户；删除权限应级联 `role_permissions`。
3. **关联表重复行**：`user_roles`、`role_permissions` 复合主键防止同组合重复插入；脚本和接口都不得插入重复映射。
4. **外键引用完整性**：SQLite 默认不强制外键（需 `PRAGMA foreign_keys=ON`）；数据清理与同步脚本必须显式先删关联行。
5. **空值与默认值**：Agent/工具/Prompt 的 JSON 配置列可为空；知识库计数/检索参数有默认值；时间字段 `published_at`/`processed_at`/`last_login` 可为空。
6. **权限与角色 code 唯一**：同步脚本 upsert 依赖唯一约束；重复 code 会导致歧义。
7. **用户与角色关系多对多**：同一用户可挂多个角色，权限判定为并集；数据库层不强制「用户至少一个角色」。
8. **字符长度**：`username` 50、`email` 100、`hashed_password` 255、`permission.code` 100、`role.code` 100、`file_name` 500、`minio_path` 1000 等上限不得缩减。
9. **计数冗余字段**：`knowledge_bases.document_count`/`segment_count`、`documents.segment_count`、`call_count_7d` 等由服务层维护，数据库不自动计算；ER 模型需标注为冗余计数。
10. **不做行级权限字段**：V2 不增加 `owner_id` 等归属字段；若未来新增属下一期变更。

---

## 一、概念模型（类图）

### 1.1 全领域类图

```mermaid
classDiagram
    %% ===== 用户与权限域 =====
    class User {
      +int id
      +string username
      +string email
      +string hashed_password
      +bool is_active
      +bool is_superuser
      +datetime last_login
      +datetime created_at
      +datetime updated_at
    }
    class Role {
      +int id
      +string code
      +string name
      +string description
      +datetime created_at
      +datetime updated_at
    }
    class Permission {
      +int id
      +string code
      +string name
      +string description
      +datetime created_at
      +datetime updated_at
    }
    class UserRole {
      +int user_id
      +int role_id
    }
    class RolePermission {
      +int role_id
      +int permission_id
    }

    %% ===== 模型供应商域 =====
    class ModelProvider {
      +int id
      +string name
      +string type
      +string status
      +string endpoint
      +text api_key
      +string description
      +datetime created_at
      +datetime updated_at
    }
    class LLMModel {
      +int id
      +string name
      +string model_id
      +int provider_id
      +string capabilities
      +int context_length
      +string status
      +decimal input_price
      +decimal output_price
      +string currency
      +bool is_default
      +text description
      +datetime created_at
      +datetime updated_at
    }

    %% ===== Prompt 域 =====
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
      +datetime created_at
      +datetime updated_at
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
      +datetime created_at
      +datetime updated_at
    }

    %% ===== 知识库域 =====
    class KnowledgeBase {
      +int id
      +string name
      +string description
      +string status
      +int document_count
      +int segment_count
      +string embedding_model
      +string chunk_method
      +int chunk_size
      +int chunk_overlap
      +string retrieval_strategy
      +int top_k
      +float similarity_threshold
      +string created_by
      +datetime created_at
      +datetime updated_at
    }
    class Document {
      +int id
      +int knowledge_base_id
      +string file_name
      +string file_type
      +string file_size
      +string minio_path
      +string status
      +int segment_count
      +int word_count
      +text error_message
      +string uploaded_by
      +datetime processed_at
      +datetime created_at
      +datetime updated_at
    }
    class Segment {
      +int id
      +int knowledge_base_id
      +int document_id
      +int position
      +text content
      +int word_count
      +int token_count
      +int hit_count
      +datetime created_at
      +datetime updated_at
    }

    %% ===== 工具域 =====
    class Tool {
      +int id
      +string name
      +text description
      +string type
      +string status
      +json config
      +json function_definition
      +int call_count_7d
      +decimal success_rate
      +int avg_latency
      +string created_by
      +datetime created_at
      +datetime updated_at
    }

    %% ===== Agent 域 =====
    class Agent {
      +int id
      +string name
      +text description
      +string type
      +string status
      +int model_id
      +json config
      +decimal success_rate
      +int call_count_7d
      +string version
      +string created_by
      +datetime created_at
      +datetime updated_at
    }
    class AgentVersion {
      +int id
      +int agent_id
      +string version
      +json config
      +string changelog
      +bool is_current
      +string published_by
      +datetime published_at
      +datetime created_at
      +datetime updated_at
    }

    %% ===== 关系 =====
    User "1" --> "*" UserRole : 拥有
    Role "1" --> "*" UserRole : 关联
    Role "1" --> "*" RolePermission : 授予
    Permission "1" --> "*" RolePermission : 被授予
    ModelProvider "1" --> "*" LLMModel : 提供
    LLMModel "1" --> "0..*" Agent : 被配置
    Prompt "1" --> "*" PromptVersion : 版本
    KnowledgeBase "1" --> "*" Document : 包含
    Document "1" --> "*" Segment : 切分
    KnowledgeBase "1" --> "*" Segment : 归属
    Agent "1" --> "*" AgentVersion : 版本
```

**Concept semantics:**
- `LLMModel.input_price`、`output_price`：精度 Numeric(10,6)，单位为每 1K tokens；`Agent.success_rate`、`Tool.success_rate`：精度 Numeric(5,2)，百分比。
- 其余字段类型与物理模型一致；类图省略精度标注。

### 1.2 概念说明

| 领域 | 核心实体 | 关系 | 说明 |
|------|----------|------|------|
| 认证授权 | User、Role、Permission + 两张关联表 | User-Role 多对多；Role-Permission 多对多 | `is_superuser` 为用户属性，与 admin 角色独立 |
| 模型 | ModelProvider、LLMModel | Provider 1:N Model | 删除 Provider 级联删除模型（现有 `ondelete=CASCADE`） |
| Prompt | Prompt、PromptVersion | Prompt 1:N 版本 | 发布/回滚产生版本快照 |
| 知识库 | KnowledgeBase、Document、Segment | KB 1:N Document；Document 1:N Segment；KB 1:N Segment | 分段同时归属文档与知识库 |
| 工具 | Tool | 无外键 | 配置与 function_definition 为 JSON |
| Agent | Agent、AgentVersion | Agent 1:N 版本；Model 1:N（可空）Agent | 删除模型时 Agent.model_id 置空 |

**未建表领域（仅前端 mock，本期不落库）：** 对话日志、数据统计、API 密钥、审计日志、告警规则、系统配置。V2 明确不做审计日志落库与 API Key 鉴权。

---

## 二、物理模型（ER 模型）

### 2.1 全库 ER 图

```mermaid
erDiagram
    users ||--o{ user_roles : "user_id"
    roles ||--o{ user_roles : "role_id"
    roles ||--o{ role_permissions : "role_id"
    permissions ||--o{ role_permissions : "permission_id"
    model_providers ||--o{ models : "provider_id"
    models ||--o{ agents : "model_id"
    prompts ||--o{ prompt_versions : "prompt_id"
    knowledge_bases ||--o{ documents : "knowledge_base_id"
    documents ||--o{ segments : "document_id"
    knowledge_bases ||--o{ segments : "knowledge_base_id"
    agents ||--o{ agent_versions : "agent_id"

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
    permissions {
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
    role_permissions {
        bigint role_id PK,FK
        bigint permission_id PK,FK
    }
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
        varchar(500) capabilities
        int context_length
        varchar(50) status
        decimal(10,6) input_price
        decimal(10,6) output_price
        varchar(10) currency
        boolean is_default
        text description
        datetime created_at
        datetime updated_at
    }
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
    knowledge_bases {
        bigint id PK
        varchar(200) name
        varchar(500) description
        varchar(50) status
        int document_count
        int segment_count
        varchar(100) embedding_model
        varchar(20) chunk_method
        int chunk_size
        int chunk_overlap
        varchar(20) retrieval_strategy
        int top_k
        float(0.7) similarity_threshold
        varchar(100) created_by
        datetime created_at
        datetime updated_at
    }
    documents {
        bigint id PK
        bigint knowledge_base_id FK
        varchar(500) file_name
        varchar(50) file_type
        varchar(50) file_size
        varchar(1000) minio_path
        varchar(50) status
        int segment_count
        int word_count
        text error_message
        varchar(100) uploaded_by
        datetime processed_at
        datetime created_at
        datetime updated_at
    }
    segments {
        bigint id PK
        bigint knowledge_base_id FK
        bigint document_id FK
        int position
        text content
        int word_count
        int token_count
        int hit_count
        datetime created_at
        datetime updated_at
    }
    tools {
        bigint id PK
        varchar(200) name UK
        text description
        varchar(50) type
        varchar(50) status
        json config
        json function_definition
        int call_count_7d
        decimal(5,2) success_rate
        int avg_latency
        varchar(100) created_by
        datetime created_at
        datetime updated_at
    }
    agents {
        bigint id PK
        varchar(200) name
        text description
        varchar(50) type
        varchar(50) status
        bigint model_id FK
        json config
        decimal(5,2) success_rate
        int call_count_7d
        varchar(50) version
        varchar(100) created_by
        datetime created_at
        datetime updated_at
    }
    agent_versions {
        bigint id PK
        bigint agent_id FK
        varchar(50) version
        json config
        varchar(500) changelog
        boolean is_current
        varchar(100) published_by
        datetime published_at
        datetime created_at
        datetime updated_at
    }
```

### 2.2 表列定义与约束（核对表）

#### users（用户）

| 列 | 类型 | 约束 | 默认 | 说明 |
|----|------|------|------|------|
| id | BigInteger / SQLite Integer | PK, autoincrement | — | 主键 |
| username | String(50) | UNIQUE, INDEX, NOT NULL | — | 用户名 |
| email | String(100) | UNIQUE, INDEX, NOT NULL | — | 邮箱 |
| hashed_password | String(255) | NOT NULL | — | bcrypt 哈希 |
| is_active | Boolean | NOT NULL | True | 是否启用 |
| is_superuser | Boolean | NOT NULL | False | 超管标志；只能由引导脚本授予 |
| last_login | DateTime | NULL | NULL | 最后登录时间 |
| created_at / updated_at | DateTime | NOT NULL | 数据库 now() | 审计时间 |

#### roles（角色）

| 列 | 类型 | 约束 | 默认 | 说明 |
|----|------|------|------|------|
| id | BigInteger / SQLite Integer | PK | — | 主键 |
| code | String(100) | UNIQUE, NOT NULL | — | 角色编码；`admin` 受保护 |
| name | String(100) | NOT NULL | — | 角色名称 |
| description | String(200) | NULL | NULL | 描述 |
| created_at / updated_at | DateTime | NOT NULL | now() | — |

#### permissions（权限）

| 列 | 类型 | 约束 | 默认 | 说明 |
|----|------|------|------|------|
| id | BigInteger / SQLite Integer | PK | — | 主键 |
| code | String(100) | UNIQUE, NOT NULL | — | 权限编码「模块:动作」 |
| name | String(100) | NOT NULL | — | 权限名称 |
| description | String(200) | NULL | NULL | 描述 |
| created_at / updated_at | DateTime | NOT NULL | now() | — |

#### user_roles（用户-角色关联）

| 列 | 类型 | 约束 | 说明 |
|----|------|------|------|
| user_id | BigInteger | PK, FK → users.id ON DELETE CASCADE | 用户 |
| role_id | BigInteger | PK, FK → roles.id ON DELETE CASCADE | 角色 |

#### role_permissions（角色-权限关联）

| 列 | 类型 | 约束 | 说明 |
|----|------|------|------|
| role_id | BigInteger | PK, FK → roles.id ON DELETE CASCADE | 角色 |
| permission_id | BigInteger | PK, FK → permissions.id ON DELETE CASCADE | 权限 |

#### model_providers（模型供应商）

| 列 | 类型 | 约束 | 默认 | 说明 |
|----|------|------|------|------|
| id | BigInteger | PK | — | 主键 |
| name | String(100) | NOT NULL | — | 名称 |
| type | String(50) | NOT NULL | — | openai/anthropic/aliyun/azure/local/custom |
| status | String(50) | NOT NULL | disconnected | connected/disconnected/error |
| endpoint | String(500) | NOT NULL | — | API 端点 |
| api_key | Text | NULL | NULL | 密钥 |
| description | String(500) | NULL | NULL | 描述 |
| created_at / updated_at | DateTime | NOT NULL | now() | — |

#### models（LLM 模型）

| 列 | 类型 | 约束 | 默认 | 说明 |
|----|------|------|------|------|
| id | BigInteger | PK | — | 主键 |
| name | String(100) | NOT NULL | — | 显示名称 |
| model_id | String(100) | UNIQUE, NOT NULL | — | 模型标识（如 gpt-4o） |
| provider_id | BigInteger | FK → model_providers.id ON DELETE CASCADE, NOT NULL | — | 所属供应商 |
| capabilities | String(500) | NULL | NULL | 逗号分隔能力 |
| context_length | Integer | NOT NULL | 4096 | 上下文长度 |
| status | String(50) | NOT NULL | available | available/unavailable/rate_limited |
| input_price | Numeric(10,6) | NOT NULL | 0 | 每 1K tokens 输入价 |
| output_price | Numeric(10,6) | NOT NULL | 0 | 每 1K tokens 输出价 |
| currency | String(10) | NOT NULL | USD | 币种 |
| is_default | Boolean | NOT NULL | False | 默认模型 |
| description | Text | NULL | NULL | 描述 |
| created_at / updated_at | DateTime | NOT NULL | now() | — |

#### prompts（Prompt 模板）

| 列 | 类型 | 约束 | 默认 | 说明 |
|----|------|------|------|------|
| id | BigInteger | PK | — | 主键 |
| name | String(200) | NOT NULL | — | 名称 |
| description | String(500) | NULL | NULL | 描述 |
| category | String(50) | NOT NULL | general | 分类 |
| tags | JSON | NULL | NULL | 标签数组 |
| content | Text | NOT NULL | — | 当前正文 |
| variables | JSON | NULL | NULL | 变量定义数组 |
| version | String(50) | NOT NULL | v0.1 | 当前版本号 |
| status | String(50) | NOT NULL | draft | draft/published |
| created_by | String(100) | NULL | NULL | 创建者 |
| created_at / updated_at | DateTime | NOT NULL | now() | — |

#### prompt_versions（Prompt 版本）

| 列 | 类型 | 约束 | 默认 | 说明 |
|----|------|------|------|------|
| id | BigInteger | PK | — | 主键 |
| prompt_id | BigInteger | FK → prompts.id ON DELETE CASCADE, NOT NULL | — | 所属 Prompt |
| version | String(50) | NOT NULL | — | 版本号 |
| content | Text | NOT NULL | — | 内容快照 |
| changelog | String(500) | NULL | NULL | 变更说明 |
| is_current | Boolean | NOT NULL | False | 是否当前版本 |
| published_by | String(100) | NULL | NULL | 发布者 |
| published_at | DateTime | NULL | NULL | 发布时间 |
| created_at / updated_at | DateTime | NOT NULL | now() | — |

#### knowledge_bases（知识库）

| 列 | 类型 | 约束 | 默认 | 说明 |
|----|------|------|------|------|
| id | BigInteger | PK | — | 主键 |
| name | String(200) | NOT NULL | — | 名称 |
| description | String(500) | NULL | NULL | 描述 |
| status | String(50) | NOT NULL | empty | ready/indexing/error/empty |
| document_count | Integer | NOT NULL | 0 | 冗余计数 |
| segment_count | Integer | NOT NULL | 0 | 冗余计数 |
| embedding_model | String(100) | NOT NULL | text-embedding-ada-002 | 向量模型 |
| chunk_method | String(20) | NOT NULL | fixed | fixed/sentence/paragraph |
| chunk_size | Integer | NOT NULL | 500 | 分段大小 tokens |
| chunk_overlap | Integer | NOT NULL | 50 | 重叠 tokens |
| retrieval_strategy | String(20) | NOT NULL | hybrid | vector/fulltext/hybrid |
| top_k | Integer | NOT NULL | 5 | 返回数量 |
| similarity_threshold | Float | NOT NULL | 0.7 | 相似度阈值 |
| created_by | String(100) | NULL | NULL | 创建者 |
| created_at / updated_at | DateTime | NOT NULL | now() | — |

#### documents（文档）

| 列 | 类型 | 约束 | 默认 | 说明 |
|----|------|------|------|------|
| id | BigInteger | PK | — | 主键 |
| knowledge_base_id | BigInteger | FK → knowledge_bases.id ON DELETE CASCADE, NOT NULL | — | 所属知识库 |
| file_name | String(500) | NOT NULL | — | 文件名 |
| file_type | String(50) | NOT NULL | — | pdf/docx/md/txt/html/csv |
| file_size | String(50) | NULL | NULL | 文件大小（展示字符串） |
| minio_path | String(1000) | NULL | NULL | MinIO 路径 |
| status | String(50) | NOT NULL | pending | pending/processing/completed/failed |
| segment_count | Integer | NOT NULL | 0 | 冗余计数 |
| word_count | Integer | NOT NULL | 0 | 字数 |
| error_message | Text | NULL | NULL | 失败原因 |
| uploaded_by | String(100) | NULL | NULL | 上传者 |
| processed_at | DateTime | NULL | NULL | 完成时间 |
| created_at / updated_at | DateTime | NOT NULL | now() | — |

#### segments（分段）

| 列 | 类型 | 约束 | 默认 | 说明 |
|----|------|------|------|------|
| id | BigInteger | PK | — | 主键 |
| knowledge_base_id | BigInteger | FK → knowledge_bases.id ON DELETE CASCADE, NOT NULL | — | 所属知识库 |
| document_id | BigInteger | FK → documents.id ON DELETE CASCADE, NOT NULL | — | 所属文档 |
| position | Integer | NOT NULL | — | 文档内序号 |
| content | Text | NOT NULL | — | 分段内容 |
| word_count | Integer | NOT NULL | 0 | 字数 |
| token_count | Integer | NOT NULL | 0 | Token 数 |
| hit_count | Integer | NOT NULL | 0 | 命中次数 |
| created_at / updated_at | DateTime | NOT NULL | now() | — |

#### tools（工具）

| 列 | 类型 | 约束 | 默认 | 说明 |
|----|------|------|------|------|
| id | BigInteger | PK | — | 主键 |
| name | String(200) | UNIQUE, NOT NULL | — | 工具名 |
| description | Text | NULL | NULL | 描述 |
| type | String(50) | NOT NULL | — | builtin/http_api/custom_function |
| status | String(50) | NOT NULL | disabled | enabled/disabled/error |
| config | JSON | NULL | NULL | 类型相关配置 |
| function_definition | JSON | NULL | NULL | OpenAI 格式定义 |
| call_count_7d | Integer | NOT NULL | 0 | 统计 |
| success_rate | Numeric(5,2) | NOT NULL | 0 | 成功率 % |
| avg_latency | Integer | NOT NULL | 0 | 平均延迟 ms |
| created_by | String(100) | NULL | NULL | 创建者 |
| created_at / updated_at | DateTime | NOT NULL | now() | — |

#### agents（Agent）

| 列 | 类型 | 约束 | 默认 | 说明 |
|----|------|------|------|------|
| id | BigInteger | PK | — | 主键 |
| name | String(200) | NOT NULL | — | 名称 |
| description | Text | NULL | NULL | 描述 |
| type | String(50) | NOT NULL | — | conversation/tool/analysis/creative/workflow |
| status | String(50) | NOT NULL | draft | active/inactive/error/draft |
| model_id | BigInteger | FK → models.id ON DELETE SET NULL, NULL | NULL | 关联模型 |
| config | JSON | NULL | NULL | 完整配置 |
| success_rate | Numeric(5,2) | NOT NULL | 0 | 成功率 % |
| call_count_7d | Integer | NOT NULL | 0 | 统计 |
| version | String(50) | NOT NULL | v0.1 | 当前版本 |
| created_by | String(100) | NULL | NULL | 创建者 |
| created_at / updated_at | DateTime | NOT NULL | now() | — |

#### agent_versions（Agent 版本）

| 列 | 类型 | 约束 | 默认 | 说明 |
|----|------|------|------|------|
| id | BigInteger | PK | — | 主键 |
| agent_id | BigInteger | FK → agents.id ON DELETE CASCADE, NOT NULL | — | 所属 Agent |
| version | String(50) | NOT NULL | — | 版本号 |
| config | JSON | NULL | NULL | 配置快照 |
| changelog | String(500) | NULL | NULL | 变更说明 |
| is_current | Boolean | NOT NULL | False | 当前版本 |
| published_by | String(100) | NULL | NULL | 发布者 |
| published_at | DateTime | NULL | NULL | 发布时间 |
| created_at / updated_at | DateTime | NOT NULL | now() | — |

### 2.3 索引清单

| 表 | 索引/唯一约束 | 依据 |
|----|---------------|------|
| users | UNIQUE(username)、UNIQUE(email)；两者在模型上带 index=True | `user/model.py` |
| roles | UNIQUE(code) | `role/model.py` |
| permissions | UNIQUE(code) | `permission/model.py` |
| models | UNIQUE(model_id) | `model/model.py` |
| tools | UNIQUE(name) | `tool/model.py` |
| user_roles | PK(user_id, role_id) | `role/model.py` |
| role_permissions | PK(role_id, permission_id) | `role/model.py` |

> 其余外键列未显式建索引，保持现状；V2 不新增索引，若要优化列表查询可另立任务评估。

### 2.4 V2 数据变更（不涉及表结构）

1. 权限码数据：旧 12 条 → 新 46 条（`scripts/sync_permissions.py`）。
2. 角色数据：补齐 4 个种子角色，重建其权限映射。
3. 用户：不改表结构；`is_superuser` 只由 `scripts/grant_superuser.py` 修改。
4. 无 Alembic 迁移；若要在全新库上初始化，沿用 `bootstrap_db.py` + `init_data.py`（同步后对齐）。

### 2.5 与前端 mock 数据的差异（登记，不改库）

| 前端 mock 概念 | 后端表 | 处理 |
|----------------|--------|------|
| 对话日志（conversations） | 无表 | 本期不落库；菜单项权限控制见前端计划 |
| 数据统计（analytics） | 无表 | 本期不落库 |
| API 密钥（api_keys） | 无表 | 本期不做 |
| 审计日志（audit_logs） | 无表 | 越权日志写 loguru，不建表 |
| 告警规则（alert_rules） | 无表 | 本期不做 |
| 系统配置（system_settings） | 无表 | 本期不做 |

---

## 三、UI 页面设计

数据库设计本身不直接对应页面。与数据库相关的页面展示规则：

- 权限管理页展示 46 条权限，按模块（user/role/permission/agent/prompt/model/provider/knowledge/tool）分组；后端返回真实数据后不再依赖 mock。
- 权限编码格式提示为「模块:动作」；页面不使用通配符。
- 角色管理页展示 4 个种子角色；`admin` 显示受保护标识。
- 以上页面视觉与任务见 `frontend-plan.md`；本计划只确认数据字段与显示名称来自 `permissions`、`roles` 表。

---

## 四、实施任务

### Task 1: 核对物理模型与代码一致性

**Files:**
- Create: `docs/design/plans/database-plan.md`（本文件已含模型；实施时如有差异在此记录）
- Read: `src/modules/*/model.py`、`src/core/base_model.py`

**Interfaces:**
- Consumes: 各模块 ORM 模型定义
- Produces: 差异清单（如无差异标注「无」）

- [ ] **Step 1: 逐表核对**
  - 按「2.2 表列定义与约束核对表」逐项核对 15 张表：表名、列名、类型、可空、默认值、外键与删除行为、唯一约束。
  - 核对范围明确为 15 张表：`users`、`roles`、`permissions`、`user_roles`、`role_permissions`、`model_providers`、`models`、`prompts`、`prompt_versions`、`knowledge_bases`、`documents`、`segments`、`tools`、`agents`、`agent_versions`。
  - 输出核对结果：一致 / 不一致项（写明文件和字段）。

- [ ] **Step 2: 差异处理**
  - 若存在不一致：以现有代码为准更新本计划文档，不修改 ORM 代码（V2 不改表结构）。
  - 若需改表结构，登记为「超出 V2 范围」，不执行。

- [ ] **Step 3: 提交**
  - `git add docs/design/plans/database-plan.md`
  - `git commit -m "数据库设计：核对并确认全库概念与物理模型"`

---

### Task 2: 确认无迁移与权限数据口径

**Files:**
- Read: `bootstrap_db.py`、`init_data.py`、`scripts/sync_permissions.py`（实施后）
- Modify: `docs/design/plans/database-plan.md`（如需要）

**Interfaces:**
- Consumes: `scripts-plan.md` 的同步脚本、`core-authz-plan.md` 的权限常量
- Produces: 权限数据变更确认记录

- [ ] **Step 1: 验证全新库初始化路径**
  - 在新数据库文件上执行 `bootstrap_db.py` 建表与 `init_data.py` 初始化；核对表结构、角色/权限数据符合本计划 2.4。
  - 记录表数量与各表是否带 `created_at`/`updated_at`。

- [ ] **Step 2: 验证存量库同步路径**
  - 对存量库执行 `python -m scripts.sync_permissions`；核对权限 46、角色 4、映射 46/34/7/9、无旧码。
  - 确认未产生表结构变更（对比迁移前 schema 或 Alembic 无新版本）。

- [ ] **Step 3: 确认无 Alembic 新迁移**
  - Run: `alembic current` 与仓库迁移目录检查
  - Expected: 无 V2 新增迁移。

- [ ] **Step 4: 提交**
  - `git add docs/design/plans/database-plan.md`
  - `git commit -m "数据库设计：确认V2授权层无表结构变更"`

---

## 五、验收检查

| 验收项 | 方法 | 预期 |
|--------|------|------|
| 表数量 | 列出实际表 | 15 张表：users、roles、permissions、user_roles、role_permissions、model_providers、models、prompts、prompt_versions、knowledge_bases、documents、segments、tools、agents、agent_versions |
| 主键与时间列 | 逐表检查 | 13 张实体表有 `id`、`created_at`、`updated_at`；`user_roles`、`role_permissions` 仅复合主键两列 |
| 唯一约束 | 查约束 | username、email、role.code、permission.code、model.model_id、tool.name 唯一 |
| 外键与级联 | 删除测试数据 | 删除知识库→文档/分段消失；删除角色→映射消失；删除模型→Agent.model_id 置空；删除供应商→模型消失 |
| 关联表防重 | 尝试重复插入同一对 ID | 复合主键报错，不产生重复 |
| 权限数据同步 | 运行同步脚本 | 46 权限/4 角色/映射计数正确 |
| 无迁移 | 检查 Alembic 版本 | 无 V2 新增迁移 |
| 前端 mock 差异登记 | 对照 2.5 | 未建表项留在前端 mock，不影响真实后端 |

## 六、风险与应对

| 风险 | 应对 |
|------|------|
| 代码模型与文档不一致 | Task 1 逐表核对；以代码为准记录差异，不改结构 |
| SQLite 未开启外键约束导致级联失效 | 验收时手动删除关联测试；脚本仍按显式顺序清理 |
| 冗余计数字段与真实数据不一致 | 本计划声明为服务层维护；不靠数据库触发器 |
| 误以为 V2 需要新增审计表/API Key 表 | 严格按 spec 2.2 范围外处理 |
| 删除旧权限时外键失败 | 先删 `role_permissions` 再删 `permissions`，见 scripts 计划 |
