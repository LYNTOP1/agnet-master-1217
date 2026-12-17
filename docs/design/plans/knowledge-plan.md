# 知识库模块（knowledge）实施计划

> **供 agentic worker 使用：** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development 或 superpowers:executing-plans，按任务逐项执行本计划。步骤使用 `- [ ]` 复选框跟踪。
>
> **文档性质：** 本计划书只描述设计、接口契约、数据库模型与实施步骤，不包含可执行源码；实际编码在后续实施阶段按本计划执行。

**Goal:** 给知识库模块 15 个接口补齐接口级权限校验；按「知识库/文档上传/分段管理/检索测试」划分权限码；前端知识库页面按权限显隐。

**Architecture:** `src/modules/knowledge/api.py` 逐路由注入 `Depends(require(Perm.XXX))`：
- 知识库 CRUD 与配置：`knowledge:read/create/update/delete`
- 文档上传、删除、重试：`knowledge:upload`
- 文档列表、文档分段列表、全部分段列表：`knowledge:read`
- 分段编辑/删除：`knowledge:segment`
- 检索测试：复用 `knowledge:read`（spec 决策 4）

**Tech Stack:** FastAPI、SQLAlchemy 2.0 async、Pydantic v2、pytest + pytest-asyncio、MinIO 客户端（现有）。

**Spec:** `docs/prd/PROJECT_SPEC_V2.md`（重点：3.3 knowledge、5 章 knowledge、10 章决策 4）

**依赖计划：** `core-authz-plan.md`、`scripts-plan.md`
**被依赖计划：** `frontend-plan.md`

---

## Global Constraints（全局约束）

- 前后端分离；API 前缀 `/api/v1`，路径保持 `/knowledge-bases`。
- 权限码只引用 `Perm` 常量。
- 不单列 `knowledge:test`；检索测试复用 `knowledge:read`。
- 15 个接口逐一补齐，不遗漏（含两个分段列表路由）。
- 不新增表、不改表结构；沿用 `knowledge_bases`、`documents`、`segments`。
- 上传文档接口需同时保留现有 `get_current_user` 语义（现已有登录校验），改为 `require(Perm.KNOWLEDGE_UPLOAD)` 后仍能得到当前用户作为上传者。
- 本期不做行级权限；`created_by`/`uploaded_by` 仅展示。
- 本计划不编写可执行源码。

## Review Focus

1. **15 个接口漏一个**：文档列表、文档分段列表、全部分段列表三个 GET 容易并成一条写错；测试逐条断言 `__permission__` 与映射表。
2. **文档上传权限被 read 覆盖**：`POST /{kb_id}/documents` 必须 `knowledge:upload`，viewer 调应 40301；但 viewer 可看文档列表（`knowledge:read`）。
3. **分段列表 vs 分段编辑**：`GET /segments`、`GET /documents/{id}/segments` 是 read；`PUT/DELETE /segments/{id}` 是 `knowledge:segment`。operator 仅有 read+upload，无 segment，不能改分段。
4. **检索测试复用 read**：operator/viewer 有 `knowledge:read` 即可做检索测试；不新增 `knowledge:test` 权限码；测试断言 operator 调用 retrieval-test 不被 40301。
5. **跨知识库资源归属**：`DELETE /{kb_id}/documents/{doc_id}`、`PUT /{kb_id}/segments/{seg_id}` 等需验证资源属于路径中的 kb_id；不属于时返回业务错误，不能越权修改其他知识库资源（这是业务完整性，不是行级权限）。
6. **删除级联**：删除知识库级联删除文档与分段；删除文档级联删除分段；计数 `document_count`/`segment_count` 维护不因权限改造回归。
7. **配置文件更新**：`PUT /{kb_id}/config` 使用 `knowledge:update`；修改分段/检索参数后返回更新后的 `KnowledgeBaseRead`。
8. **上传失败与重试**：`POST /{kb_id}/documents/{doc_id}/retry` 使用 `knowledge:upload`，对非 failed 状态处理按现状，避免 500。
9. **列表 N+1**：知识库列表、分段列表分页不逐行查权限；SQL 条数与 page_size 无关。
10. **不存在知识库/文档/分段**：各接口无效 ID 返回业务错误；不能因权限依赖改变错误码顺序（先认证后授权，再业务）。
11. **文件类型/大小限制**：保持现有上传校验，不因权限改造绕过。
12. **检索测试不产生持久化副作用**：仅返回结果；命中计数 `hit_count` 是否增加按现有 service，测试记录基线。

---

## 一、模块现状与接口清单

### 1.1 现有接口（15 个）

| # | 方法与路径 | 当前处理 | 目标权限码 |
|---|-----------|----------|-----------|
| 1 | `POST /api/v1/knowledge-bases` | 无认证 | `knowledge:create` |
| 2 | `GET /api/v1/knowledge-bases` | 无认证 | `knowledge:read` |
| 3 | `GET /api/v1/knowledge-bases/{kb_id}` | 无认证 | `knowledge:read` |
| 4 | `PUT /api/v1/knowledge-bases/{kb_id}` | 无认证 | `knowledge:update` |
| 5 | `PUT /api/v1/knowledge-bases/{kb_id}/config` | 无认证 | `knowledge:update` |
| 6 | `DELETE /api/v1/knowledge-bases/{kb_id}` | 无认证 | `knowledge:delete` |
| 7 | `POST /api/v1/knowledge-bases/{kb_id}/documents` | 仅 `get_current_user` | `knowledge:upload` |
| 8 | `GET /api/v1/knowledge-bases/{kb_id}/documents` | 无认证 | `knowledge:read` |
| 9 | `DELETE /api/v1/knowledge-bases/{kb_id}/documents/{doc_id}` | 无认证 | `knowledge:upload` |
| 10 | `POST /api/v1/knowledge-bases/{kb_id}/documents/{doc_id}/retry` | 无认证 | `knowledge:upload` |
| 11 | `GET /api/v1/knowledge-bases/{kb_id}/documents/{doc_id}/segments` | 无认证 | `knowledge:read` |
| 12 | `GET /api/v1/knowledge-bases/{kb_id}/segments` | 无认证 | `knowledge:read` |
| 13 | `PUT /api/v1/knowledge-bases/{kb_id}/segments/{seg_id}` | 无认证 | `knowledge:segment` |
| 14 | `DELETE /api/v1/knowledge-bases/{kb_id}/segments/{seg_id}` | 无认证 | `knowledge:segment` |
| 15 | `POST /api/v1/knowledge-bases/{kb_id}/retrieval-test` | 无认证 | `knowledge:read` |

### 1.2 角色权限矩阵

| 角色 | read | create | update | delete | upload | segment |
|------|------|--------|--------|--------|--------|---------|
| admin | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| developer | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| operator | ✅ | — | — | — | ✅ | — |
| viewer | ✅ | — | — | — | — | — |

> operator：可看知识库/文档/分段、可上传/删除/重试文档、可做检索测试；不能创建/修改/删除知识库，不能编辑/删除分段。
> viewer：只读 + 检索测试（复用 read）。

### 1.3 现有模型字段

- `KnowledgeBase`：`name`、`description`、`status(empty/indexing/ready/error)`、`document_count`、`segment_count`、`embedding_model`、`chunk_method`、`chunk_size`、`chunk_overlap`、`retrieval_strategy`、`top_k`、`similarity_threshold`、`created_by`、`documents` 关系。
- `Document`：`knowledge_base_id`、`file_name`、`file_type`、`file_size`、`minio_path`、`status(pending/processing/completed/failed)`、`segment_count`、`word_count`、`error_message`、`uploaded_by`、`processed_at`、`segments` 关系。
- `Segment`：`knowledge_base_id`、`document_id`、`position`、`content`、`word_count`、`token_count`、`hit_count`。

---

## 二、数据库设计

本模块不新增表，不修改表结构。涉及 `knowledge_bases`、`documents`、`segments`。

### 2.1 概念模型（类图）

```mermaid
classDiagram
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
    }
    KnowledgeBase "1" --> "*" Document : 包含
    Document "1" --> "*" Segment : 切分
    KnowledgeBase "1" --> "*" Segment : 归属
```

### 2.2 物理模型（ER 模型）

```mermaid
erDiagram
    knowledge_bases ||--o{ documents : "knowledge_base_id"
    documents ||--o{ segments : "document_id"
    knowledge_bases ||--o{ segments : "knowledge_base_id"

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
```

**规则：**
- `documents.knowledge_base_id` 外键 `ON DELETE CASCADE`。
- `segments.document_id` 外键 `ON DELETE CASCADE`；`segments.knowledge_base_id` 外键 `ON DELETE CASCADE`。
- `segments` 同时挂 `knowledge_base_id` 与 `document_id`，两者需一致（由服务层保证）。
- `document_count`、`segment_count`、`word_count`、`hit_count` 为服务层维护的冗余计数，数据库不自动更新。
- 不新增归属字段/行级权限字段。

---

## 三、接口契约

### 3.1 受保护接口与依赖

| 接口 | 依赖 | 备注 |
|------|------|------|
| `POST /api/v1/knowledge-bases` | `require(Perm.KNOWLEDGE_CREATE)` | |
| `GET /api/v1/knowledge-bases` | `require(Perm.KNOWLEDGE_READ)` | 分页 |
| `GET /api/v1/knowledge-bases/{kb_id}` | `require(Perm.KNOWLEDGE_READ)` | |
| `PUT /api/v1/knowledge-bases/{kb_id}` | `require(Perm.KNOWLEDGE_UPDATE)` | |
| `PUT /api/v1/knowledge-bases/{kb_id}/config` | `require(Perm.KNOWLEDGE_UPDATE)` | 分段/检索配置 |
| `DELETE /api/v1/knowledge-bases/{kb_id}` | `require(Perm.KNOWLEDGE_DELETE)` | 级联文档/分段 |
| `POST /api/v1/knowledge-bases/{kb_id}/documents` | `require(Perm.KNOWLEDGE_UPLOAD)` | 依赖返回 user 作为 `uploaded_by` |
| `GET /api/v1/knowledge-bases/{kb_id}/documents` | `require(Perm.KNOWLEDGE_READ)` | 分页 |
| `DELETE /api/v1/knowledge-bases/{kb_id}/documents/{doc_id}` | `require(Perm.KNOWLEDGE_UPLOAD)` | 校验 doc 属于 kb |
| `POST /api/v1/knowledge-bases/{kb_id}/documents/{doc_id}/retry` | `require(Perm.KNOWLEDGE_UPLOAD)` | 校验 doc 属于 kb |
| `GET /api/v1/knowledge-bases/{kb_id}/documents/{doc_id}/segments` | `require(Perm.KNOWLEDGE_READ)` | 分页 |
| `GET /api/v1/knowledge-bases/{kb_id}/segments` | `require(Perm.KNOWLEDGE_READ)` | 分页 |
| `PUT /api/v1/knowledge-bases/{kb_id}/segments/{seg_id}` | `require(Perm.KNOWLEDGE_SEGMENT)` | 校验 seg 属于 kb |
| `DELETE /api/v1/knowledge-bases/{kb_id}/segments/{seg_id}` | `require(Perm.KNOWLEDGE_SEGMENT)` | 校验 seg 属于 kb |
| `POST /api/v1/knowledge-bases/{kb_id}/retrieval-test` | `require(Perm.KNOWLEDGE_READ)` | 复用 read |

### 3.2 行为约定

- 越权统一 HTTP 200 + `code=40301`。
- 资源归属校验：文档/分段 ID 必须属于路径 `kb_id`；不属于返回业务错误（400/404），不执行操作。
- 上传接口移除原来仅有的 `get_current_user` 依赖，改为 `user = Depends(require(Perm.KNOWLEDGE_UPLOAD))`，并用 `user` 填 `uploaded_by`（字段类型需与现有 `str | None` 兼容，按现有 service 逻辑处理）。
- 检索测试调用 embedding 的现有逻辑不改；权限仅限制入口。
- 删除知识库/文档/分段后计数与级联按现有逻辑；测试断言最终状态。

### 3.3 日志

- 知识库创建/删除、文档上传/删除/重试、分段编辑/删除成功后写 info 日志（操作者、kb_id、doc_id/seg_id、动作）。
- 不记录文档正文、文件内容。

---

## 四、UI 页面设计

### 4.1 页面清单

| 路由 | 页面 |
|------|------|
| `/knowledge` | `app/src/pages/knowledge/List.tsx` |
| `/knowledge/create` | `Create.tsx` |
| `/knowledge/:id` | `Detail.tsx` |
| `/knowledge/:id/documents` | `Documents.tsx` |
| `/knowledge/:id/segments` | `Segments.tsx` |
| `/knowledge/:id/test` | `Test.tsx` |

### 4.2 权限显隐

| 页面元素 | 所需权限码 | 无权限行为 |
|----------|-----------|-----------|
| 侧栏「知识库」入口 | `knowledge:read` | 不渲染 |
| 新建知识库按钮/提交 | `knowledge:create` | 隐藏 |
| 编辑知识库/保存配置 | `knowledge:update` | 隐藏/禁用表单 |
| 删除知识库按钮 | `knowledge:delete` | 隐藏 |
| 上传文档按钮/弹窗、删除文档、重试 | `knowledge:upload` | 隐藏 |
| 文档列表、分段列表 | `knowledge:read` | 随菜单 |
| 编辑分段、删除分段 | `knowledge:segment` | 隐藏 |
| 检索测试入口/提交 | `knowledge:read` | 随菜单 |

- operator 视角：可进入知识库、看文档/分段、上传/删除文档、做检索测试；看不到新建知识库、编辑配置、删除知识库、编辑/删除分段按钮。
- 40301 提示「无权限执行此操作」，留在当前页，不刷新列表。
- 静态原型：`docs/ui/v5_kb.html`；校对 operator 与 viewer 视角差异说明。

---

## 五、实施任务

### Task 1: 知识库与文档接口权限补全

**Files:**
- Modify: `src/modules/knowledge/api.py`
- Test: `test/test_knowledge_authz.py`

**Interfaces:**
- Consumes: `require`、`Perm`
- Produces: 15 个路由带 `__permission__`

- [ ] **Step 1: 写权限矩阵测试**
  - 参数化覆盖 15 路由 × 身份：
    - admin/developer 全放行；
    - operator：read 类、upload 类、retrieval-test 放行；create/update/delete/segment 类 40301；
    - viewer：GET 类 + retrieval-test 放行；upload/create/update/delete/segment 类 40301；
    - 无认证 HTTP 401。
  - 断言每个路由 `__permission__` 与 1.1 表完全一致。

- [ ] **Step 2: 运行测试确认失败**
  - Run: `pytest test/test_knowledge_authz.py -v`
  - Expected: FAIL（当前仅上传接口有登录校验）。

- [ ] **Step 3: 添加依赖**
  - 按 3.1 表逐路由添加 `require(Perm.XXX)`。
  - 上传路由改为依赖返回当前用户并填 `uploaded_by`。
  - 不改变路由注册顺序。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_knowledge_authz.py -v`
  - Expected: PASS。

- [ ] **Step 5: 更新覆盖测试映射表**
  - 增加 15 条映射。

- [ ] **Step 6: 提交**
  - `git add src/modules/knowledge/api.py test/test_knowledge_authz.py test/test_permission_coverage.py`
  - `git commit -m "知识库模块：补齐接口级权限校验"`

---

### Task 2: 资源归属校验与分级操作日志

**Files:**
- Modify: `src/modules/knowledge/service.py`
- Modify: `src/modules/knowledge/api.py`
- Test: `test/test_knowledge_operations.py`

**Interfaces:**
- Consumes: `Document`、`Segment` 与 `knowledge_base_id`
- Produces: 归属校验、操作日志、级联行为回归

- [ ] **Step 1: 写操作回归测试**
  - 场景：
    1. 用 kb_A 的 kb_id + kb_B 的 doc_id 调删除/重试/分段列表 → 业务错误，kb_B 文档不变；
    2. 用 kb_A 的 kb_id + kb_B 的 seg_id 调 PUT/DELETE → 业务错误，kb_B 分段不变；
    3. operator 上传文档 → 成功，`uploaded_by` 为当前用户信息；
    4. operator 编辑/删除分段 → 40301；
    5. viewer 做检索测试 → 放行并返回检索结果结构；
    6. 删除知识库 → 文档与分段删除，计数归零（或删除后不可查）；
    7. 删除文档 → 分段删除，知识库 `segment_count` 更新；
    8. 编辑分段 → 内容更新并写日志；
    9. 分段列表分页 SQL 条数不随 page_size 增长；
    10. 不存在的 kb/doc/seg → 业务错误非 500；
    11. 检索测试结果不写入数据库（或记录当前会更新 hit_count 的现状基线）。

- [ ] **Step 2: 运行测试确认失败或基线**
  - Run: `pytest test/test_knowledge_operations.py -v`
  - Expected: 归属校验/日志断言失败；业务回归记录基线。

- [ ] **Step 3: 实现归属校验与日志**
  - 在 service 对应方法加载资源后校验 `knowledge_base_id == kb_id`；不符合抛业务错误（400 或使用现有资源不存在错误，测试固定一种）。
  - 成功后写 info 日志（操作者、kb_id、资源 ID、动作）。
  - 不改现有上传解析/分段算法。

- [ ] **Step 4: 运行测试确认通过**
  - Run: `pytest test/test_knowledge_operations.py -v`
  - Expected: PASS。

- [ ] **Step 5: 提交**
  - `git add src/modules/knowledge/service.py src/modules/knowledge/api.py test/test_knowledge_operations.py`
  - `git commit -m "知识库模块：资源归属校验与操作日志"`

---

### Task 3: 前端知识库页权限显隐说明

**Files:**
- Modify: `docs/design/plans/frontend-plan.md`
- Read: `app/src/pages/knowledge/*.tsx`

**Interfaces:**
- Consumes: 4.2 矩阵
- Produces: 知识库页面按钮显隐任务

- [ ] **Step 1: 盘点按钮与表单**
  - List/Create/Detail/Documents/Segments/Test 中全部操作入口，按 4.2 标注权限码。

- [ ] **Step 2: 写入前端计划**
  - 更新 `frontend-plan.md` 知识库页任务；校对 `docs/ui/v5_kb.html` 的 operator 视角说明。

- [ ] **Step 3: 提交**
  - `git add docs/design/plans/frontend-plan.md`
  - `git commit -m "知识库模块：补充前端权限显隐清单"`

---

## 六、验收检查

| 验收项 | 方法 | 预期 |
|--------|------|------|
| 15 个接口带码 | 覆盖测试映射表 | 15 条全部匹配 |
| operator 上传 | operator 调上传/删除/重试 | 放行 |
| operator 分段编辑 | operator 调 PUT/DELETE segment | 40301 |
| viewer 检索测试 | viewer 调 retrieval-test | 放行 |
| viewer 写操作 | viewer 调 create/upload/update | 40301 |
| 跨 kb 资源 | 用错 kb_id | 业务错误，不修改 |
| 级联删除 | 删除 kb/doc | 文档/分段清理 |
| 列表性能 | SQL 计数 | 不随 page_size 增长 |
| 日志 | 上传/编辑后查 | 含操作者与资源 ID |
