# 辰光Agent平台 — 项目说明书 V2（授权层设计）

> 本文档是 `PROJECT_SPEC.md` 的迭代版本。V1 中已实现且本期不变的内容不再重复，请对照 V1 阅读。
>
> 版本：v2.0
> 状态：已评审通过（待实施）
> 评审：作者自审 + 独立审查者复核（见第十一章「审查记录」）+ 需求方确认全部 9 项决策
> 关联文档：`docs/PROJECT_SPEC.md`（V1 基线）

---

## 一、背景与问题

### 1.1 需求来源

本次迭代要求为平台加入 **RBAC 模块**，按两个用例理解：

| 用例 | 含义 | 现状 |
|------|------|------|
| 1.1 认证 | 登录，识别「当前是谁」 | ✅ **已实现，本期不改** |
| 1.2 授权 | 判断「此人能否操作此资源」 | ❌ **零覆盖，本期主体** |

另需登记 **智能助手**（下一期，见第七章）。

### 1.2 认证现状（已可用，仅作说明）

登录链路完整可用，无需改动：

- `POST /api/v1/auth/login`（`src/modules/auth/service.py`）：验证码校验 → 查用户 → bcrypt 验密 → 更新 `last_login` → 签发 JWT
- JWT payload 含 `sub`（用户 ID）、`username`、`email`
- `src/core/deps.py:16` 的 `get_current_user()` 从 `Authorization: Bearer <token>` 解析用户，并检查 `is_active`
- 验证码由 `src/modules/captcha/` 提供，存于 fakeredis，5 分钟过期

### 1.3 授权缺口（本期要解决的问题）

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

**问题二：权限判定完全不存在。**

全库搜索 `require_permission` / `has_permission` / `check_permission` / `require_role`，**零命中**。

**问题三：`is_superuser` 是死字段。**

定义在 `src/modules/user/model.py:18`，全库无任何读取点。

**问题四：`PROJECT_SPEC.md` 的状态标注有误导。**

V1 第 22 行把「RBAC 模块」标为 ✅ 已实现。准确说法是：**认证已实现，授权未实现**。本文档即是对该标注的修正。

**直接后果**：不带任何 token 即可 `POST /api/v1/roles` 建角色、`DELETE /api/v1/users/{id}` 删用户。

---

## 二、范围

### 2.1 本期做（In Scope）

1. 权限码规范定义（46 条）与种子数据（角色、权限、映射）
2. 授权判定的运行时机制
3. 存量 9 个业务模块共 73 个接口的权限校验补全
4. 越权失败的统一响应约定
5. 前端联动：菜单/按钮按权限显隐、越权提示
6. 超管身份的授予与恢复通道

### 2.2 本期不做（Out of Scope）

1. **智能助手**——仅登记，见第七章
2. 数据行级权限（如「只能看自己创建的 Agent」）
3. API Key 鉴权、接口限流（V1 的 `/system/api-keys` 仍是 mock）
4. 权限继承、拒绝规则（deny）、条件权限
5. 审计日志落库（越权尝试记日志即可，不建表）

### 2.3 反目标（这样算失败）

1. **配错权限把人全锁死**，包括管理员自己
2. 校验只覆盖部分接口——**漏一个就等于没做**
3. 前端只是「不显示按钮」，直接调接口仍能成功
4. 权限判定引入 N+1 查询，列表接口明显变慢

### 2.4 授权粒度（本方案的边界，已确认）

**本方案是接口级（API 级）授权**：每个路由声明一个权限码，请求进来时判断「该用户是否持有此码」。粒度定位如下：

| 粒度 | 本方案 | 说明 |
|------|--------|------|
| **接口级** | ✅ **在此层** | `POST /roles` 要 `role:create`；`DELETE /users/{id}` 要 `user:delete` |
| 按钮级 | ⚠️ 仅前端显示控制 | 前端按权限码显隐按钮，后端不单独管「按钮」——按钮藏了，接口仍在守（见 6.3） |
| 数据行级 | ❌ 不做 | 「只能看自己创建的 Agent」属 2.2 范围外 |

**由此产生的一个已知边界**：接口级授权对**列表接口**不区分子集。例如 `GET /agents` 需要 `agent:read`——持有该码者看到的是**全部** Agent，不区分创建者。这不是缺陷，是「本期不做行级权限」的必然结果。

**若将来需要下探到数据行级**，所需改动（属独立一期，不要塞进本期）：

1. 相关表增加归属字段（如 `owner_id`）
2. Repository 层查询统一带归属过滤
3. 明确超管是否可跨归属查看
4. 行级拒绝通常返回 404（隐藏资源存在性），而非 40301——与接口级的语义不同

---

## 三、权限码规范

### 3.1 现状冲突（必须先解决）

`init_data.py` 现有的 12 条权限种子数据混用了两种风格：

```
user:list / user:create / user:update / user:delete   ← 具体动作
role:list / role:assign / permission:list             ← 具体动作
agent:* / model:* / prompt:* / knowledge:* / tool:*   ← 通配符
```

两种并存会让判定逻辑与前端权限树都变复杂。**本期统一为「模块:动作」的具体动作风格，取消通配符。**

### 3.2 选型结论

| 方案 | 说明 | 取舍 |
|------|------|------|
| **A. 模块级具体动作（采纳）** | `user:read`、`user:create`… | 与前端权限页的模块分类展示天然一致；判定简单；数量可控（46 条）；前端 `Permissions.tsx` 用 `code.split(':')[0]` 分组，两种风格都兼容 |
| B. 更细的特殊动作 | 再加 `agent:run` 等 | 当前无真实角色需求驱动，凭空细粒度大概率定错；A→B 是纯增量，不返工 |
| C. 通配符 | `user:*` | 数量最少，但「此人到底能干嘛」不可解释，权限树无法逐项勾选 |

**采纳 A。** 通配符不再作为权限码出现；「拥有全部权限」由超管标志表达（见 4.3），不靠 `*` 匹配。

### 3.3 权限码清单（共 46 条）

标准动作为 `read`（列表+详情）、`create`、`update`、`delete`。下表列出全部权限码，「特殊动作」指超出这四个的动作：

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

### 3.4 种子角色

| 角色 code | 名称 | 授权范围 |
|-----------|------|---------|
| `admin` | 管理员 | 全部 46 条权限码（**该角色在数据层锁定不可改**，见 3.5） |
| `developer` | 开发者 | Agent / Prompt / 模型 / 供应商 / 工具 / 知识库的全部权限；用户与角色仅 `read` |
| `operator` | 运营人员 | `agent:read` `agent:control`、`knowledge:read` `knowledge:upload`、`tool:read` `tool:toggle`、`prompt:read` |
| `viewer` | 访客 | 所有模块的 `read` 权限，无任何写权限 |

**已确认：就用这四个角色**，覆盖管理员、开发、运营、只读四类。后续如需细分（如 auditor、model_admin），属增量添加，不需返工本期设计。

> **`is_superuser` 不是角色属性。** 它是 `users` 表的列（`src/modules/user/model.py:18`），只能挂用户，角色无法携带。种子数据是把 `is_superuser=True` 设给 admin **用户**（`init_data.py:488`），同时给该用户绑 `admin` 角色。实现时勿混淆。

### 3.5 高危权限码（提权路径，必须单独把关）

以下四个码能让持有者**间接获得全部权限**，等同于绕过整套授权。这是逃生舱之外更宽的一条提权通道，必须显式对待：

| 权限码 | 提权方式 |
|--------|---------|
| `user:assign_role` | 把 `admin` 角色（含全部 46 码）分给任意账号（包括自己） |
| `role:assign_permission` | 给自己的角色补上任意权限码 |
| `role:create` + `user:assign_role` | 新建「全权限角色」再绑给自己 |
| `permission:create` | 造出权限码本身（当前无判定影响，但会污染权限表） |

**约束要求**：

1. 这四个码**禁止授予 `developer` / `operator` / `viewer`**（3.4 已按此设定），只给 `admin`
2. **`admin` 角色在数据层锁定，不可被修改**（已确认）。原因：若 admin 角色可改，任何持有 `role:assign_permission` 的账号都能改写它，进而形成提权；锁定后该路径被堵死
3. 授予这些码的操作记入应用日志

**「锁定」的实现口径**（实现时按此执行）：

- `PUT /roles/{id}` 与 `PUT /roles/{id}/permissions` 两个接口，对 `admin` 角色的请求直接拒绝（返回 `BizException`）
- 拒绝依据 `role.code == "admin"`，不要用 `role.id`（id 会因库不同而变化）
- 同步脚本 `sync_permissions.py` 是唯一可以写 admin 角色映射的入口（见 3.6），普通接口一律不可
- **代价**：以后调整 admin 角色权限需改代码（`PERM_DEFS`）并重跑同步脚本，不能从界面操作

### 3.6 种子数据如何写进已有库（阻塞项，必须先解决）

`init_data.py` 的 `seed_auth()`（`init_data.py:458`）开头是守卫：

```python
if await _count(db, User):    # init_data.py:460
    return
```

**只要库里已有一个用户，整个认证种子直接返回。** 本项目已有 admin 账号，因此：改完 `PERM_DEFS` 再跑 `init_data.py` **什么都不会发生**，旧的 12 条通配符权限会原样留在库里，授权层建在一堆没人引用的旧码上。

必须先定处理方式（三选一，**倾向 B**）：

| 方案 | 做法 | 取舍 |
|------|------|------|
| A. 直接改库 | 手工 DELETE 旧权限、改 `PERM_DEFS`、改守卫后重跑 | 最快，但只对本地库有效，别人拉代码后仍会踩坑 |
| **B. 独立同步脚本（倾向）** | 新增 `sync_permissions.py`：按 `PERM_DEFS` 做 upsert（按 code 查，缺则插、有则更新），并按角色定义重建映射 | 幂等、可重复执行、不依赖库是否为空；改权限码不用改库 |
| C. Alembic 迁移 | 写成 migration | 正规，但权限码常调整，每次改码都要写迁移，偏重 |

无论哪种，都要**显式处理旧的 12 条码**（`user:list`、`agent:*` 等）。

**已确认：删除旧码。** 同步脚本按以下顺序执行：

1. 先删 `role_permissions` 中指向旧权限码的关联行（避免外键悬空或静默残留）
2. 再删 `permissions` 表中旧码的 12 行
3. 最后按新的 `PERM_DEFS` upsert 46 条新码，并按 3.4 的角色定义重建 `role_permissions` 映射

**注意**：admin 角色在 `role_permissions` 中的映射由该脚本重建，这也是它唯一被允许写 admin 角色的地方（见 3.5）。脚本须**幂等**——重复执行不产生重复行、不报错。

> **实现提示**：项目当前**没有 `scripts/` 包**，也没有 `sync_permissions.py`。方案 B 与 4.3 的引导脚本都需要新建，且要能拿到数据库连接（复用 `src/infra/database.py` 的引擎与会话工厂），不必依赖应用运行。打包方式（`scripts/` 包 + `__main__`，还是项目根目录单文件）需在实现时定，倾向 `scripts/` 包。

---

## 四、授权判定机制

### 4.1 判定流程

```
1. 解析 JWT → user_id          （复用 get_current_user）
2. 查 User（roles 已 eager load）
3. is_superuser == True ？ → 放行（短路）
4. 汇总 sum(每个 role 的 permissions) → set[str]
5. 所需权限码 ∈ 该集合 ？ → 放行
                        → 否则抛 BizException(40301)
```

第 4 步每次请求都要做。`Role.permissions` 已是 `lazy="selectin"`（`src/modules/role/model.py:23`），但**实现后必须实测 SQL 条数**，避免列表接口逐行查权限（反目标 2.3#4）。

### 4.2 用法约定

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
- 权限码**必须引用常量**（见 4.5），不写裸字符串
- 「已登录但不校验具体权限」的接口（如 `GET /users/me`）仍用 `get_current_user`

**关于「默认拒绝」——需要澄清一个常见误解。**

FastAPI **没有默认拒绝机制**。一个没写 `require()` 的接口，运行时就是完全开放的；`require()` 无法「自动生效」。

因此未声明权限的接口**不会**被自动拦截，唯一的防线是 4.6 的覆盖测试。这意味着：

- 覆盖测试**必须接入 CI**（或至少写进开发规范中作为提交前必跑项），否则「漏一个」会在运行时静默通过，反目标 2.3#2 直接失效
- 这条不是理论风险——本期要改 73 个接口，逐个手改很容易漏

### 4.3 超管短路

`is_superuser=True` 的账号跳过所有权限码校验。

**保留理由**：授权上线后，若权限表配错或新接口漏配码，常规用户会被全部锁死。超管是逃生舱，保证任何情况下都有一个能进系统的账号。

**约束**（控制这个绕过点）：

1. 该字段**不出现在**用户创建/编辑接口的入参中
2. 只能通过引导脚本授予
3. 授予操作记入应用日志（`loguru`）
4. 见下方引导路径

**引导路径（bootstrap）**：上面第 2 条有循环依赖——它假设「已有一个可用超管」，而逃生舱要防的恰恰是「没有任何可用超管」（唯一管理员被停用/误删，或标志被置回 `False`）。那时没有 API 能恢复。

需要一条**不依赖现有超管**的恢复通道，二选一：

- **方案 i（推荐）**：独立脚本 `python -m scripts.grant_superuser <username>`，直连数据库置标志。需服务器/数据库访问权，不构成对外攻击面。
- **方案 ii**：`.env` 的 `BOOTSTRAP_SUPERUSER`，应用启动时若用户存在则强制置超管。

倾向 i：一次性操作，不必让应用每次启动都带提权入口。

> **注意**：`POST /users` 的入参（`UserCreate`）不含 `is_superuser`，所以**创建第一个可用管理员的唯一途径就是这个脚本**。它属于必须交付的内容，不是可选项。

**逃生舱之外还有一条更宽的提权通道**：持有 `user:assign_role` 的账号能把 `admin` 角色（含全部 46 码）分给自己或他人，完全绕开 `is_superuser`。所以只锁这一个标志是不够的，见 3.5。

### 4.4 越权响应约定

沿用 V1 的 `BizException` 约定（HTTP 200 + 业务码）：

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

### 4.5 权限码必须是常量

`require("role:create")` 的隐患：写错了不报错。`require("role:craete")` 是合法字符串，既不 ImportError 也不启动崩溃，只会运行时**静默拒绝所有用户**（含管理员），且报错是「无权限」，排查方向会被带偏。

因此权限码集中定义（如 `src/core/permissions.py`），`require(Perm.ROLE_CREATE)` 拼错属性名会立即 `AttributeError`，启动即暴露。好处是权限码有单一事实来源，常量模块、种子数据、前端类型都从这里派生。

### 4.6 防遗漏的覆盖测试

权限漏配是本期最大风险，且**运行时没有兜底**（见 4.2）。需要一个测试遍历 `app.routes`，断言每个业务路由都声明了权限依赖。三个实现坑：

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

---

## 五、接口补全清单

**auth、captcha 除外**，其余 73 个接口逐一列出。实现时按此表核对，不要只看模块小节标题。

### user（8）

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

### role（7）

| 接口 | 权限码 |
|------|--------|
| `GET /roles` | `role:read` |
| `GET /roles/search` | `role:read` |
| `GET /roles/{role_id}` | `role:read` |
| `POST /roles` | `role:create` |
| `PUT /roles/{role_id}` | `role:update` |
| `DELETE /roles/{role_id}` | `role:delete` |
| `PUT /roles/{role_id}/permissions` | `role:assign_permission` |

### permission（6）

| 接口 | 权限码 |
|------|--------|
| `GET /permissions` | `permission:read` |
| `GET /permissions/search` | `permission:read` |
| `GET /permissions/{permission_id}` | `permission:read` |
| `POST /permissions` | `permission:create` |
| `PUT /permissions/{permission_id}` | `permission:update` |
| `DELETE /permissions/{permission_id}` | `permission:delete` |

### agent（10）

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

### prompt（8）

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

### model（5）

| 接口 | 权限码 |
|------|--------|
| `POST /models` | `model:create` |
| `GET /models` | `model:read` |
| `GET /models/{model_id}` | `model:read` |
| `PUT /models/{model_id}` | `model:update` |
| `DELETE /models/{model_id}` | `model:delete` |

### provider（6）

| 接口 | 权限码 |
|------|--------|
| `POST /providers` | `provider:create` |
| `GET /providers` | `provider:read` |
| `GET /providers/{provider_id}` | `provider:read` |
| `PUT /providers/{provider_id}` | `provider:update` |
| `DELETE /providers/{provider_id}` | `provider:delete` |
| `POST /providers/{provider_id}/test` | `provider:test` |

### knowledge（15）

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

### tool（8）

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

---

## 六、前端联动

### 6.1 当前状态

`GET /users/me` 返回 `UserRead`（`src/modules/user/schema.py:12`），只有 4 个字段——`id`、`username`、`email`、`is_active`，**既无 `roles` 也无 `permissions`，更无 `is_superuser`**。

`DashboardLayout.tsx` 菜单是写死的静态数组（第 47、48 行可见 `/system/roles`、`/system/permissions` 直接硬编码），所有角色看到同样入口。

### 6.2 需要新增的能力

`GET /users/me` 返回体增加 `permissions: string[]` 和 `is_superuser: boolean`，前端据此：

1. **菜单显隐**：菜单项声明所需权限码，无权限则不渲染入口
2. **按钮级控制**：新增/编辑/删除按钮按权限码控制可用性
3. **越权兜底**：接口返回 40301 时提示「无权限」，不刷新页面数据

> **实现选择（我的判断）**：**新增独立的 `UserMeRead`，不要改 `UserRead`。** `UserRead` 被创建/列表/搜索/详情多处复用，直接在它上面加 `permissions` 会让列表接口的每一行都需要加载 `roles → permissions`；更糟的是会把 `is_superuser` 泄露进列表响应，与 4.3 第 1 条约束相悖。`UserMeRead` 只在 `/users/me` 使用，语义干净。

### 6.3 关键原则

**前端隐藏仅是体验优化，不是安全边界。** 所有校验以后端为准（反目标 2.3#3）。前端不得依赖「按钮藏了所以接口安全」。

### 6.4 与前端 mock 数据的不一致（本期不改，登记备查）

| 位置 | 现状 | 问题 |
|------|------|------|
| `mock/data/system.ts:74` | admin 角色权限为 `['*']` | 通配符，3.2 已取消该风格 |
| `mock/data/system.ts:95/112/126/142` | 含 `conversation:read` | `conversation` 不在 3.3 的模块清单中 |
| `mock/data/system.ts:109/142/168/252` | 含 `agent:use` | `use` 不在 3.3 动作清单中 |
| `mock/data/system.ts:379` | 定义了 `conversation:read` 权限项 | 后端无对应模块 |

**本期不处理**：只存在于 `VITE_USE_MOCK=true`，连真实后端时不生效，且 `/system/api-keys`、对话日志本身未实现。

**一处需注意**：权限管理页（`pages/system/Permissions.tsx:25` 等）用 `code.split(':')[0]` 推断模块分组。该逻辑对 `agent:read` 和 `agent:*` 都成立，**换码不会让页面显示坏掉**。

---

## 七、智能助手（V2 不实现，仅登记）

**已确认：V2 版本不实现智能助手，后续单独排期。**

本章只登记，不做设计，也不进入 2.1 范围与第八章验收。待授权层上线稳定后，单独走一轮需求对齐。

留下的待澄清问题（供下一期讨论起点）：

1. 定位是「对话式操作平台的助手」还是「独立聊天产品」？
2. 是否接入知识库（RAG）？
3. 复用现有 `agent` 模块，还是独立模型？

**对本期交付的影响**：无。不产生接口、不改数据模型、不占验收项。

---

## 八、验收标准

### 8.1 功能验收

1. 种子数据执行后，`admin` 可登录且拥有全部权限
2. `viewer` 角色调用任何写接口（如 `POST /roles`）返回 `{code: 40301}`
3. 未登录调用受保护接口被拒绝（无 token 时是 HTTP 401 + `detail`，token 过期时是 HTTP 200 + `code:401`）
4. `operator` 能看到 Agent 列表并启动/停止，但删除按钮不可见，且直接 `DELETE /agents/{id}` 返回 40301
5. 菜单随角色变化：`viewer` 登录后看不到「系统管理」下的写操作入口
6. 持有非超管账号时，`POST /users` 创建的账号默认无任何角色，不能访问任何业务接口

### 8.2 非功能验收

1. **无遗漏**：4.6 的覆盖测试通过，**且已接入 CI**
2. **无性能退化**：列表接口（如 `GET /agents?page=1&page_size=20`）不因逐行查权限产生 N+1；实测 SQL 条数并记录
3. **可回溯**：超管授予、高危权限码授予的操作在应用日志中可查

---

## 九、实施顺序

1. 权限码常量集中定义（`src/core/permissions.py`）
2. `require()` 依赖实现（含 `__permission__` 标记）+ 超管短路
3. 权限种子同步脚本 `scripts/sync_permissions.py`：删旧 12 条（含关联）→ upsert 新 46 条 → 重建角色映射（见 3.6）
4. `admin` 角色锁定：`PUT /roles/{id}` 与 `PUT /roles/{id}/permissions` 拒绝改 admin（见 3.5）
5. 存量 9 个模块共 73 个接口逐个补 `require()`（按第五章清单逐行核对）
6. 覆盖测试（含三类豁免 + FastAPI 自带路由过滤）并接入 CI
7. `GET /users/me` 新增 `UserMeRead` schema
8. 超管引导脚本 `scripts/grant_superuser.py`（见 4.3）
9. 前端：`client.ts` 同时按 HTTP 状态码与业务码分支 + 菜单/按钮联动

---

## 十、决策记录（全部已确认）

| # | 问题 | 结论 |
|---|------|---------|
| 0 | 授权粒度定在哪一层 | **接口级（已确认）**，见 2.4 |
| 1 | 权限码统一为具体动作风格，取消 `agent:*` | **采纳（已确认）**，见 3.2 |
| 2 | `is_superuser` 短路是否保留 | **保留（已确认）**，加约束 + 引导脚本，见 4.3 |
| 3 | 超管引导用脚本还是启动时读环境变量 | **独立脚本（已确认）**，见 4.3 |
| 4 | 检索测试是否单列 `knowledge:test` | **不单列（已确认）**，复用 `knowledge:read` |
| 5 | `user:update` 无对应接口 | **保留码并标注未启用（已确认）** |
| 6 | 智能助手是否本期展开 | **V2 不实现（已确认）**，仅登记不设计，见第七章 |
| 7 | 四个种子角色是否够用 | **就用这四个（已确认）**，见 3.4 |
| 8 | 旧权限码删除还是标废弃 | **删除（已确认）**，见 3.6 |
| 9 | 是否在数据层锁定 `admin` 角色不可改 | **锁死不可改（已确认）**，见 3.5 |

**全部决策项已确认，无遗留。**

---

## 十一、变更记录

### V2.0 — 授权层设计

- 盘点 V1 授权缺口：9 个业务模块共 76 个接口中，仅 2 个有登录校验，零权限校验
- 定义 46 条权限码规范与 4 个种子角色
- 定义判定流程、超管短路及引导路径、越权响应约定
- 逐条列出 73 个接口的权限码对照表
- 明确授权粒度为接口级（2.4），登记其已知边界
- 登记前端 mock 风格不一致与 `client.ts` 401 分支失效问题
- 智能助手登记为下一期（V2 不实现）

**已确认的决策项**（第十章）：授权粒度=接口级；权限码统一为「模块:动作」取消通配符；保留 `is_superuser` 短路 + 独立引导脚本；检索测试复用 `knowledge:read`；`user:update` 保留待用；智能助手 V2 不实现；种子角色用四个；旧 12 条权限码删除；`admin` 角色锁死不可改。

### 审查记录

初稿完成后由独立审查者（不参与写作、直接读代码）复核，确认并修正：

| 严重度 | 问题 | 处理 |
|--------|------|------|
| 事实错误 | 登录校验接口数误计为 5（`grep -c` 把 import 与函数定义计入），实际为 2 | 已修正，见 1.3 |
| 事实错误 | 权限码条数误计为 47，实为 46 | 已修正 |
| 事实错误 | 把 `is_superuser` 当作角色属性 | 已修正，见 3.4 注 |
| 事实错误 | permission 模块 GET 路由数量写错（3 个写成 2 个） | 已逐条列出，见第五章 |
| 事实错误 | knowledge 漏了文档列表路由，两个分段列表路由被并成一条 | 已补全 15 条，见第五章 |
| 事实错误 | `conversation:read` 行号引用错误（168 实际是 `agent:use`） | 已更正为 95/112/126/142，见 6.4 |
| 设计缺陷 | 宣称「默认拒绝」，但 FastAPI 无此机制，运行时无兜底 | 已改为明确说明 + CI 要求，见 4.2 |
| 设计缺陷 | 覆盖测试会因 FastAPI 自带路由（`/docs` 等）直接失败 | 已补坑三与豁免项，见 4.6 |
| 设计缺陷 | 漏掉「分配 admin 角色」这条更宽的提权通道 | 新增 3.5 高危权限码一节 |
| 设计缺陷 | 未说明两条 401 通路响应体不同（一个无 `code` 字段） | 已补，见 4.4 |
| 设计缺陷 | 未说明 `UserRead` 被复用会污染列表接口 | 已定 `UserMeRead`，见 6.2 |
| 设计缺陷 | 超管逃生舱存在循环依赖 | 已补引导脚本方案，见 4.3 |
| 设计缺陷 | `require("...")` 裸字符串无法防拼写错误 | 改为常量，见 4.5 |
| 描述失实 | 「沿用现有 401 处理」——该分支实为死代码 | 已改写，见 4.4 |
| 表述问题 | 3.3 表头称「仅列特殊码」但表中含标准码 | 已改为标准/特殊两列 |
