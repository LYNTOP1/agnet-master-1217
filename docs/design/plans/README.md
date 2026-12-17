# 辰光 Agent 平台 V2 授权层实施计划书索引

> 本目录存放基于 `docs/prd/PROJECT_SPEC_V2.md` 拆分的各模块实施计划书。
> 计划书只描述设计、接口契约、数据库模型与实施步骤，不包含可执行源码。

**规划日期：** 2026-12-17
**依据文档：** `docs/prd/PROJECT_SPEC_V2.md`（V2.0，授权层设计）
**基线文档：** `docs/PROJECT_SPEC.md`（V1）

## 总体架构（已确定）

| 维度 | 决策 |
|------|------|
| 系统形态 | 前后端分离，非单体应用 |
| 前端 | React 19 + TypeScript + Vite，面向 PC 浏览器；无移动端、无小程序 |
| 后端 | Python 3.13 + FastAPI + SQLAlchemy 2.0（async）+ Pydantic v2 |
| API 前缀 | `/api/v1` |
| 数据传输 | REST/JSON；统一响应外壳 `{code, message, data}` |
| 认证 | JWT（`Authorization: Bearer <token>`）；本期只做授权，不改登录链路 |
| 授权粒度 | 接口级（API 级）；不做数据行级权限 |
| 数据库 | 开发环境 SQLite（`chenguang.db`），生产可切换 MySQL；SQLAlchemy 2.0 ORM |
| 前端原型 | 静态 HTML + CSS + JavaScript，位于 `docs/ui/` |
| UI 设计基线 | `docs/design/ui/ChenguangAgentDesign.md` |

## 计划书清单

| 计划书 | 模块 | 核心范围 | 依赖 |
|--------|------|----------|------|
| [core-authz-plan.md](core-authz-plan.md) | 核心授权层 | 46 条权限码常量、`require()` 依赖、超管短路、40301/403xx 错误码、覆盖测试与 CI | 无 |
| [scripts-plan.md](scripts-plan.md) | 引导与同步脚本 | `scripts/sync_permissions.py`、`scripts/grant_superuser.py`、`init_data.py` 对齐 | core-authz |
| [database-plan.md](database-plan.md) | 数据库总体设计 | 全库概念模型（类图）+ 物理模型（ER 模型）+ RBAC 数据迁移口径 | core-authz |
| [user-plan.md](user-plan.md) | 用户模块 | 8 个接口权限、`UserMeRead`、用户角色分配日志 | core-authz、role |
| [role-plan.md](role-plan.md) | 角色模块 | 7 个接口权限、`admin` 角色锁定、高危权限码守卫 | core-authz、scripts |
| [permission-plan.md](permission-plan.md) | 权限模块 | 6 个接口权限、内置权限码保护、权限编码格式校验 | core-authz、scripts |
| [agent-plan.md](agent-plan.md) | Agent 模块 | 10 个接口权限、Agent/Prompt 版本相关 UI 权限显隐 | core-authz |
| [prompt-plan.md](prompt-plan.md) | Prompt 模块 | 8 个接口权限、发布/回滚权限 | core-authz |
| [model-plan.md](model-plan.md) | 模型模块 | 5 个接口权限、模型与供应商关系 | core-authz |
| [provider-plan.md](provider-plan.md) | 供应商模块 | 6 个接口权限、连接测试权限 | core-authz |
| [knowledge-plan.md](knowledge-plan.md) | 知识库模块 | 15 个接口权限、上传/分段/检索测试权限划分 | core-authz |
| [tool-plan.md](tool-plan.md) | 工具模块 | 8 个接口权限、启停/测试权限 | core-authz |
| [frontend-plan.md](frontend-plan.md) | 前端联动与 UI 设计 | `client.ts` 双通路 401/40301 处理、权限上下文、菜单/按钮显隐、静态原型校对 | core-authz、user |

## Global Constraints（全局约束，所有计划书共同适用）

1. **前后端分离**：前端 React 生态 PC 端；无鸿蒙、Android、iOS、微信小程序端。
2. **不写代码**：本目录只产出计划文档；编码在后续实施阶段按计划执行。
3. **认证不动**：`POST /api/v1/auth/login`、`GET/POST /api/v1/captcha` 保持登录前可访问，不加权限码。
4. **46 条权限码**：统一「模块:动作」风格，取消通配符。权限码只能引用 `src/core/permissions.py` 中的常量，不写裸字符串。
5. **权限判定以超级管理员短路为逃生舱**：`is_superuser=True` 跳过权限码校验；该字段不出现在用户创建/编辑入参，只能由引导脚本授予并记录日志。
6. **统一响应**：越权返回 HTTP 200 + `{code: 40301, message: "无权限执行此操作", data: null}`；未带 token 为 HTTP 401 + `{"detail": "Not authenticated"}`；token 过期/无效为 HTTP 200 + `{code: 401}`。
7. **前端显隐不是安全边界**：所有权限最终以后端校验为准。
8. **粒度边界**：只做接口级授权；不做数据行级权限、权限继承、deny、条件权限。
9. **无 N+1**：权限判定只针对当前登录用户，列表接口不得逐行查权限；实施后实测 SQL 条数并记录。
10. **无遗漏**：73 个业务接口逐一核对补全（72 个挂 `require()`，`GET /users/me` 仅需登录），并由覆盖测试与 CI 兜底。
11. **`admin` 角色锁定**：按 `role.code == "admin"` 判断；普通接口禁止修改，只允许 `scripts/sync_permissions.py` 重建映射。
12. **高危权限码**：`user:assign_role`、`role:assign_permission`、`role:create`、`permission:create` 仅允许授予 `admin` 角色；授予操作写应用日志（loguru）。
13. **本期不实现**：智能助手、API Key 鉴权、限流、审计日志落库、行级权限。

## 运维命令索引（由 `scripts-plan.md` 定义）

| 命令 | 用途 | 适用场景 |
|------|------|----------|
| `python -m scripts.sync_permissions` | 清理 9 条废弃旧权限码、upsert 4 个种子角色与 46 条权限、重建种子角色映射 | 存量库升级、权限码变更后 |
| `python -m scripts.grant_superuser <username>` | 将指定用户名置为超级管理员 | 无可用超管时的恢复通道 |

> 旧 12 条权限码中，`user:create`、`user:update`、`user:delete` 与 V2 新 46 条重叠，同步时保留为合法新码并更新元数据；其余 9 条废弃码删除。详见 `scripts-plan.md` 第 2.3 节。

## 建议实施顺序

1. `core-authz-plan.md`：权限码常量 → `require()` → 超管短路 → 覆盖测试骨架。
2. `scripts-plan.md`：同步权限种子 → `admin` 角色映射重建 → 超管引导脚本。
3. `database-plan.md`：核对概念/物理模型与权限数据变更口径（无新增表）。
4. `role-plan.md` + `permission-plan.md`：管理员角色锁定、高危权限码守卫。
5. 9 个业务模块计划书：按第五章接口清单逐条补 `require()`。
6. `frontend-plan.md`：`UserMeRead` 消费、401/40301 分支、菜单/按钮显隐、静态原型校对。
7. 覆盖测试接入 CI，完成 8.1/8.2 验收。

## 文档状态说明

- 本目录所有计划书状态：**待实施**。
- 涉及现有代码路径均以仓库当前结构为准；接口路径以 `src/main.py` 注册的 `/api/v1` 前缀为准。
- 如后续需求变更，先更新 `docs/prd/PROJECT_SPEC_V2.md`，再同步更新对应模块计划书。
