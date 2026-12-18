-- =====================================================================
-- 辰光 Agent 平台 · 数据库结构脚本（SQLite 开发版）
-- ---------------------------------------------------------------------
-- 与同目录 script.sql（MySQL 8 生产版）表结构、约束、索引完全等价。
-- 用途：本地开发 / 单测 / bootstrap 建库（chenguang.db）
-- 使用方式：sqlite3 chenguang.db < script.sqlite.sql
-- 注意：
--   1) SQLite 需显式开启外键约束（PRAGMA foreign_keys = ON）
--   2) 自增主键使用 INTEGER PRIMARY KEY AUTOINCREMENT（SQLite 中只有
--      INTEGER PRIMARY KEY 才能自增；SQLAlchemy 侧用 with_variant）
--   3) SQLite 不支持列级 COMMENT / ON UPDATE CURRENT_TIMESTAMP，
--      updated_at 由 ORM 的 onupdate=func.now() 或服务层维护
--   4) JSON 列在 SQLite 中以 TEXT 存储
-- =====================================================================

PRAGMA foreign_keys = ON;

BEGIN TRANSACTION;

-- ---------------------------------------------------------------------
-- 1. 认证授权域
-- ---------------------------------------------------------------------

DROP TABLE IF EXISTS role_permissions;
DROP TABLE IF EXISTS user_roles;
DROP TABLE IF EXISTS permissions;
DROP TABLE IF EXISTS roles;
DROP TABLE IF EXISTS users;

CREATE TABLE users (
  id              INTEGER      NOT NULL PRIMARY KEY AUTOINCREMENT,
  username        VARCHAR(50)  NOT NULL,
  email           VARCHAR(100) NOT NULL,
  hashed_password VARCHAR(255) NOT NULL,
  is_active       BOOLEAN      NOT NULL DEFAULT 1,
  is_superuser    BOOLEAN      NOT NULL DEFAULT 0,
  last_login      DATETIME     NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX uq_users_username ON users (username);
CREATE UNIQUE INDEX uq_users_email ON users (email);

CREATE TABLE roles (
  id          INTEGER      NOT NULL PRIMARY KEY AUTOINCREMENT,
  code        VARCHAR(100) NOT NULL,
  name        VARCHAR(100) NOT NULL,
  description VARCHAR(200) NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX uq_roles_code ON roles (code);

CREATE TABLE permissions (
  id          INTEGER      NOT NULL PRIMARY KEY AUTOINCREMENT,
  code        VARCHAR(100) NOT NULL,
  name        VARCHAR(100) NOT NULL,
  description VARCHAR(200) NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX uq_permissions_code ON permissions (code);

CREATE TABLE user_roles (
  user_id BIGINT NOT NULL,
  role_id BIGINT NOT NULL,
  PRIMARY KEY (user_id, role_id),
  CONSTRAINT fk_user_roles_user_id FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_user_roles_role_id FOREIGN KEY (role_id) REFERENCES roles (id) ON DELETE CASCADE
);
CREATE INDEX idx_user_roles_role_id ON user_roles (role_id);

CREATE TABLE role_permissions (
  role_id       BIGINT NOT NULL,
  permission_id BIGINT NOT NULL,
  PRIMARY KEY (role_id, permission_id),
  CONSTRAINT fk_role_permissions_role_id FOREIGN KEY (role_id) REFERENCES roles (id) ON DELETE CASCADE,
  CONSTRAINT fk_role_permissions_permission_id FOREIGN KEY (permission_id) REFERENCES permissions (id) ON DELETE CASCADE
);
CREATE INDEX idx_role_permissions_permission_id ON role_permissions (permission_id);

-- ---------------------------------------------------------------------
-- 2. 模型供应商与模型域
-- ---------------------------------------------------------------------

DROP TABLE IF EXISTS agents;
DROP TABLE IF EXISTS models;
DROP TABLE IF EXISTS model_providers;

CREATE TABLE model_providers (
  id          INTEGER      NOT NULL PRIMARY KEY AUTOINCREMENT,
  name        VARCHAR(100) NOT NULL,
  type        VARCHAR(50)  NOT NULL,
  status      VARCHAR(50)  NOT NULL DEFAULT 'disconnected',
  endpoint    VARCHAR(500) NOT NULL,
  api_key     TEXT         NULL,
  description VARCHAR(500) NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE models (
  id             INTEGER        NOT NULL PRIMARY KEY AUTOINCREMENT,
  name           VARCHAR(100)   NOT NULL,
  model_id       VARCHAR(100)   NOT NULL,
  provider_id    BIGINT         NOT NULL,
  capabilities   VARCHAR(500)   NULL,
  context_length INTEGER        NOT NULL DEFAULT 4096,
  status         VARCHAR(50)    NOT NULL DEFAULT 'available',
  input_price    NUMERIC(10, 6) NOT NULL DEFAULT 0,
  output_price   NUMERIC(10, 6) NOT NULL DEFAULT 0,
  currency       VARCHAR(10)    NOT NULL DEFAULT 'USD',
  is_default     BOOLEAN        NOT NULL DEFAULT 0,
  description    TEXT           NULL,
  created_at     DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_models_provider_id FOREIGN KEY (provider_id) REFERENCES model_providers (id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX uq_models_model_id ON models (model_id);
CREATE INDEX idx_models_provider_id ON models (provider_id);

-- ---------------------------------------------------------------------
-- 3. Prompt 域
-- ---------------------------------------------------------------------

DROP TABLE IF EXISTS prompt_versions;
DROP TABLE IF EXISTS prompts;

CREATE TABLE prompts (
  id          INTEGER      NOT NULL PRIMARY KEY AUTOINCREMENT,
  name        VARCHAR(200) NOT NULL,
  description VARCHAR(500) NULL,
  category    VARCHAR(50)  NOT NULL DEFAULT 'general',
  tags        JSON         NULL,
  content     TEXT         NOT NULL,
  variables   JSON         NULL,
  version     VARCHAR(50)  NOT NULL DEFAULT 'v0.1',
  status      VARCHAR(50)  NOT NULL DEFAULT 'draft',
  created_by  VARCHAR(100) NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE prompt_versions (
  id           INTEGER      NOT NULL PRIMARY KEY AUTOINCREMENT,
  prompt_id    BIGINT       NOT NULL,
  version      VARCHAR(50)  NOT NULL,
  content      TEXT         NOT NULL,
  changelog    VARCHAR(500) NULL,
  is_current   BOOLEAN      NOT NULL DEFAULT 0,
  published_by VARCHAR(100) NULL,
  published_at DATETIME     NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_prompt_versions_prompt_id FOREIGN KEY (prompt_id) REFERENCES prompts (id) ON DELETE CASCADE
);
CREATE INDEX idx_prompt_versions_prompt_id ON prompt_versions (prompt_id);

-- ---------------------------------------------------------------------
-- 4. 知识库域
-- ---------------------------------------------------------------------

DROP TABLE IF EXISTS segments;
DROP TABLE IF EXISTS documents;
DROP TABLE IF EXISTS knowledge_bases;

CREATE TABLE knowledge_bases (
  id                   INTEGER      NOT NULL PRIMARY KEY AUTOINCREMENT,
  name                 VARCHAR(200) NOT NULL,
  description          VARCHAR(500) NULL,
  status               VARCHAR(50)  NOT NULL DEFAULT 'empty',
  document_count       INTEGER      NOT NULL DEFAULT 0,
  segment_count        INTEGER      NOT NULL DEFAULT 0,
  embedding_model      VARCHAR(100) NOT NULL DEFAULT 'text-embedding-ada-002',
  chunk_method         VARCHAR(20)  NOT NULL DEFAULT 'fixed',
  chunk_size           INTEGER      NOT NULL DEFAULT 500,
  chunk_overlap        INTEGER      NOT NULL DEFAULT 50,
  retrieval_strategy   VARCHAR(20)  NOT NULL DEFAULT 'hybrid',
  top_k                INTEGER      NOT NULL DEFAULT 5,
  similarity_threshold FLOAT        NOT NULL DEFAULT 0.7,
  created_by           VARCHAR(100) NULL,
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE documents (
  id                INTEGER       NOT NULL PRIMARY KEY AUTOINCREMENT,
  knowledge_base_id BIGINT        NOT NULL,
  file_name         VARCHAR(500)  NOT NULL,
  file_type         VARCHAR(50)   NOT NULL,
  file_size         VARCHAR(50)   NULL,
  minio_path        VARCHAR(1000) NULL,
  status            VARCHAR(50)   NOT NULL DEFAULT 'pending',
  segment_count     INTEGER       NOT NULL DEFAULT 0,
  word_count        INTEGER       NOT NULL DEFAULT 0,
  error_message     TEXT          NULL,
  uploaded_by       VARCHAR(100)  NULL,
  processed_at      DATETIME      NULL,
  created_at        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_documents_knowledge_base_id FOREIGN KEY (knowledge_base_id) REFERENCES knowledge_bases (id) ON DELETE CASCADE
);
CREATE INDEX idx_documents_knowledge_base_id ON documents (knowledge_base_id);

CREATE TABLE segments (
  id                INTEGER   NOT NULL PRIMARY KEY AUTOINCREMENT,
  knowledge_base_id BIGINT    NOT NULL,
  document_id       BIGINT    NOT NULL,
  position          INTEGER   NOT NULL,
  content           TEXT      NOT NULL,
  word_count        INTEGER   NOT NULL DEFAULT 0,
  token_count       INTEGER   NOT NULL DEFAULT 0,
  hit_count         INTEGER   NOT NULL DEFAULT 0,
  created_at        DATETIME  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_segments_knowledge_base_id FOREIGN KEY (knowledge_base_id) REFERENCES knowledge_bases (id) ON DELETE CASCADE,
  CONSTRAINT fk_segments_document_id FOREIGN KEY (document_id) REFERENCES documents (id) ON DELETE CASCADE
);
CREATE INDEX idx_segments_knowledge_base_id ON segments (knowledge_base_id);
CREATE INDEX idx_segments_document_id ON segments (document_id);

-- ---------------------------------------------------------------------
-- 5. 工具域
-- ---------------------------------------------------------------------

DROP TABLE IF EXISTS tools;

CREATE TABLE tools (
  id                  INTEGER        NOT NULL PRIMARY KEY AUTOINCREMENT,
  name                VARCHAR(200)   NOT NULL,
  description         TEXT           NULL,
  type                VARCHAR(50)    NOT NULL,
  status              VARCHAR(50)    NOT NULL DEFAULT 'disabled',
  config              JSON           NULL,
  function_definition JSON           NULL,
  call_count_7d       INTEGER        NOT NULL DEFAULT 0,
  success_rate        NUMERIC(5, 2)  NOT NULL DEFAULT 0,
  avg_latency         INTEGER        NOT NULL DEFAULT 0,
  created_by          VARCHAR(100)   NULL,
  created_at          DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX uq_tools_name ON tools (name);

-- ---------------------------------------------------------------------
-- 6. Agent 域
-- ---------------------------------------------------------------------

DROP TABLE IF EXISTS agent_versions;
DROP TABLE IF EXISTS agents;

CREATE TABLE agents (
  id            INTEGER        NOT NULL PRIMARY KEY AUTOINCREMENT,
  name          VARCHAR(200)   NOT NULL,
  description   TEXT           NULL,
  type          VARCHAR(50)    NOT NULL,
  status        VARCHAR(50)    NOT NULL DEFAULT 'draft',
  model_id      BIGINT         NULL,
  config        JSON           NULL,
  success_rate  NUMERIC(5, 2)  NOT NULL DEFAULT 0,
  call_count_7d INTEGER        NOT NULL DEFAULT 0,
  version       VARCHAR(50)    NOT NULL DEFAULT 'v0.1',
  created_by    VARCHAR(100)   NULL,
  created_at    DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_agents_model_id FOREIGN KEY (model_id) REFERENCES models (id) ON DELETE SET NULL
);
CREATE INDEX idx_agents_model_id ON agents (model_id);

CREATE TABLE agent_versions (
  id           INTEGER      NOT NULL PRIMARY KEY AUTOINCREMENT,
  agent_id     BIGINT       NOT NULL,
  version      VARCHAR(50)  NOT NULL,
  config       JSON         NULL,
  changelog    VARCHAR(500) NULL,
  is_current   BOOLEAN      NOT NULL DEFAULT 0,
  published_by VARCHAR(100) NULL,
  published_at DATETIME     NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_agent_versions_agent_id FOREIGN KEY (agent_id) REFERENCES agents (id) ON DELETE CASCADE
);
CREATE INDEX idx_agent_versions_agent_id ON agent_versions (agent_id);

COMMIT;

PRAGMA foreign_key_check;
