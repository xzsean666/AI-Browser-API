# AI Browser API — 整体架构设计文档

**版本：** 1.0  
**部署方式：** Docker / Docker Compose  
**后端：** Node.js / NestJS  
**前端：** Web 管理后台  
**浏览器：** Chrome / Chromium  
**AI 引擎：** Browser Use、Playwright、Skyvern 等可插拔引擎  
**模型：** 支持多个第三方 LLM API

---

## 1. 项目定位

构建一个可视化管理多个独立 Chrome 浏览器的 AI 自动化平台。

用户既可以像使用普通电脑一样创建 Chrome、打开浏览器、手动登录网站，也可以通过 HTTP API 指定某个 Chrome，让 AI 执行自动化任务。

平台需要支持：

- 可视化创建和管理多个 Chrome。
- 创建空白 Profile，也可以手动登录网站。
- 每个 Chrome 使用独立 Profile，登录状态持久化。
- 一个 Chrome 支持多个标签页。
- API 可以指定使用哪个 Chrome 和哪个标签页。
- 支持自然语言任务和 JSON 指令任务。
- 支持多个第三方模型 API，随时切换。
- 浏览器自动化引擎可以独立更新和替换。
- AI 自动判断任务是否成功，并识别失败原因。
- 所有任务返回统一格式的 JSON 数据。

## 2. 整体架构

```text
                 用户 / 业务系统
                       |
                 HTTP REST API
                       |
          +---------------------------+
          |       Web 管理后台        |
          |                           |
          | Chrome 管理               |
          | Profile 管理              |
          | 浏览器可视化操作           |
          | AI 任务管理               |
          | 模型配置                  |
          | 引擎配置                  |
          +---------------------------+
                       |
          +---------------------------+
          |       NestJS API          |
          |                           |
          | API Gateway               |
          | Chrome Manager            |
          | Profile Manager           |
          | Task Manager              |
          | Model Manager              |
          | Engine Manager             |
          | Result Analyzer           |
          +---------------------------+
                       |
                 Redis / Queue
                       |
          +---------------------------+
          |     Browser Engine        |
          |                           |
          | Browser Use               |
          | Playwright                |
          | Skyvern                   |
          | 其他自动化引擎             |
          +---------------------------+
                       |
                 Chrome Manager
                       |
             +---------+---------+
             |         |         |
             v         v         v
          Chrome 1  Chrome 2  Chrome 3
          Profile A Profile B Profile C
             |         |         |
           网站 A    网站 B    网站 C
```

## 3. Chrome 和 Profile 管理

平台支持创建和管理多个独立 Chrome 实例。

每个 Chrome 都拥有自己的：

- 独立 Profile。
- 独立 Cookie 和 LocalStorage。
- 独立登录状态。
- 独立标签页。
- 独立下载目录。
- 独立浏览器配置。

支持两种创建方式：

**空白 Profile：**
- 创建一个新的 Chrome Profile。
- 启动浏览器。
- 不需要登录任何网站。
- 后续可以随时手动登录。

**人工登录 Profile：**
- 创建 Chrome Profile。
- 通过 Web 远程桌面打开真实 Chrome。
- 像普通电脑一样访问网站。
- 手动输入账号密码并完成登录。
- 自动保存浏览器登录状态。

建议使用独立 Docker 容器和 Docker Volume 管理每个 Chrome。

浏览器实例和 Profile 数据分开管理，删除或重建浏览器容器时默认保留 Profile。

## 4. 可视化管理后台

管理后台提供统一的浏览器管理界面。

主要功能：

- 创建 Chrome。
- 创建空白 Profile。
- 启动、停止和重启 Chrome。
- 删除 Chrome 实例。
- 查看浏览器运行状态。
- 查看 Profile 信息。
- 查看标签页。
- 打开浏览器远程桌面。
- 人工登录网站。
- 人工接管 AI 正在操作的浏览器。
- 查看任务执行记录和结果。

用户可以在后台管理多个 Chrome，就像管理多台独立的浏览器环境。

## 5. AI 浏览器自动化

系统支持两种任务模式。

### 5.1 自然语言模式

用户直接提交自然语言任务，由 AI 分析任务、观察网页、规划操作并执行。

例如：

```json
{
  "mode": "natural",
  "chromeId": "chrome-001",
  "tabId": "tab-001",
  "model": "deepseek",
  "task": "打开订单后台，读取最近十条订单的编号和金额。"
}
```

### 5.2 JSON 指令模式

用户提交明确的浏览器操作步骤，由浏览器执行引擎执行。

例如：

```json
{
  "mode": "actions",
  "chromeId": "chrome-002",
  "actions": [
    {
      "type": "goto",
      "url": "https://example.com"
    },
    {
      "type": "snapshot"
    }
  ]
}
```

JSON 模式主要用于固定流程和可预测的自动化任务。

## 6. 多浏览器引擎管理

采用独立 Browser Engine 架构，不将某个自动化框架绑定到 NestJS 主服务。

初期建议支持：

- Browser Use：自然语言 AI Agent。
- Playwright：结构化浏览器操作。
- Skyvern：可选的 AI 浏览器自动化引擎。

后续可以接入其他浏览器自动化项目或自研 Agent。

通过统一 Adapter 接口对接不同引擎。

每个引擎独立 Docker 部署、独立升级、独立回滚。

所有引擎通过 Chrome DevTools Protocol 连接指定的 Chrome 实例，不自行创建与目标 Profile 无关的浏览器。

## 7. 多模型管理

支持配置多个第三方 LLM API。

初期建议支持：

- OpenAI
- DeepSeek
- Google Gemini
- Qwen
- 其他 OpenAI-compatible API

通过统一 Model Provider 接口接入不同模型。

功能包括：

- 添加和删除模型配置。
- 修改 API 地址和 API Key。
- 配置模型名称。
- 设置默认模型。
- 单个任务指定模型。
- 运行时切换模型。
- 查看模型调用状态。

模型配置和浏览器引擎配置相互独立。

切换模型不需要重启整个系统。

## 8. 任务管理和结果判断

所有任务由统一任务中心管理。

任务状态包括：

- `queued`：等待执行。
- `running`：正在执行。
- `success`：执行成功。
- `failed`：执行失败。
- `waiting_login`：需要重新登录。
- `waiting_human`：需要人工处理。
- `waiting_verification`：需要验证码或 MFA。
- `timeout`：执行超时。
- `cancelled`：用户取消。

### 8.1 AI 自动判断任务结果

AI 执行任务后，系统需要对执行结果进行验证。

判断内容包括：

- 是否完成用户要求。
- 是否出现登录失效。
- 是否需要重新登录。
- 是否出现验证码或 MFA。
- 是否账号权限不足。
- 是否页面加载失败。
- 是否网络异常。
- 是否找不到目标元素。
- 是否网站返回错误。
- 是否任务超时。

不能仅根据浏览器操作完成就认定任务成功，需要结合页面状态和实际结果进行验证。

### 8.2 失败原因分类

建议统一错误代码：

| 错误代码 | 含义 |
|---|---|
| LOGIN_EXPIRED | 登录失效 |
| LOGIN_REQUIRED | 尚未登录 |
| PERMISSION_DENIED | 权限不足 |
| CAPTCHA_REQUIRED | 需要验证码 |
| MFA_REQUIRED | 需要多因素验证 |
| NETWORK_ERROR | 网络异常 |
| PAGE_LOAD_FAILED | 页面加载失败 |
| ELEMENT_NOT_FOUND | 找不到目标元素 |
| ACTION_FAILED | 浏览器操作失败 |
| SITE_ERROR | 网站错误 |
| TASK_TIMEOUT | 任务超时 |
| TASK_GOAL_NOT_MET | 未达到任务目标 |
| UNKNOWN_ERROR | 未知错误 |

### 8.3 统一格式化结果

任务完成后统一返回 JSON，包括：

- taskId
- status
- success
- chromeId
- tabId
- model
- engine
- summary
- data
- verification
- error
- screenshot
- executionLog
- completedAt

调用方可以直接读取 `success`、`status`、`error.code` 和 `data`，不需要自己分析 AI 的自然语言回复。

## 9. HTTP API 规划

### Chrome 管理

| 方法 | 路径 | 功能 |
|---|---|---|
| POST | /api/v1/chromes | 创建 Chrome |
| GET | /api/v1/chromes | 获取 Chrome 列表 |
| GET | /api/v1/chromes/:id | 获取 Chrome 信息 |
| POST | /api/v1/chromes/:id/start | 启动 Chrome |
| POST | /api/v1/chromes/:id/stop | 停止 Chrome |
| DELETE | /api/v1/chromes/:id | 删除 Chrome |

### 标签页管理

| 方法 | 路径 | 功能 |
|---|---|---|
| GET | /api/v1/chromes/:id/tabs | 获取标签页 |
| POST | /api/v1/chromes/:id/tabs | 创建标签页 |
| DELETE | /api/v1/chromes/:id/tabs/:tabId | 关闭标签页 |

### 任务管理

| 方法 | 路径 | 功能 |
|---|---|---|
| POST | /api/v1/tasks | 创建任务 |
| GET | /api/v1/tasks/:id | 查询任务 |
| GET | /api/v1/tasks/:id/result | 获取任务结果 |
| POST | /api/v1/tasks/:id/cancel | 取消任务 |

### 模型管理

| 方法 | 路径 | 功能 |
|---|---|---|
| GET | /api/v1/models | 获取模型列表 |
| POST | /api/v1/models | 添加模型 |
| PUT | /api/v1/models/:id | 修改模型 |
| DELETE | /api/v1/models/:id | 删除模型 |
| PUT | /api/v1/models/default | 切换默认模型 |

### 引擎管理

| 方法 | 路径 | 功能 |
|---|---|---|
| GET | /api/v1/engines | 获取引擎列表 |
| GET | /api/v1/engines/:id | 获取引擎信息 |
| PUT | /api/v1/engines/default | 切换默认引擎 |

## 10. Docker 部署架构

建议使用 Docker Compose 统一管理。

```text
ai-browser-api/
|
+-- docker-compose.yml
+-- .env
|
+-- services/
|   +-- api/                  NestJS API
|   +-- web/                  Web 管理后台
|   +-- browser-manager/      Chrome 生命周期管理
|   +-- browser-use/          Browser Use Worker
|   +-- playwright/           Playwright Worker
|
+-- browser/
|   +-- chrome-base/          Chrome 基础镜像
|
+-- config/
|   +-- models.yml
|   +-- engines.yml
|
+-- data/
|   +-- profiles/             Chrome Profile 数据
|   +-- downloads/            下载文件
|
+-- docs/
    +-- architecture.md
    +-- api.md
    +-- deployment.md
```

主要容器：

| 容器 | 职责 |
|---|---|
| api | NestJS 主服务 |
| web | 可视化管理后台 |
| redis | 任务队列 |
| postgres | 配置和任务数据 |
| browser-manager | Chrome 实例管理 |
| browser-use | 自然语言 Agent |
| playwright-worker | JSON 操作引擎 |
| chrome-* | 独立 Chrome 实例 |

Chrome 实例可以动态创建，每个实例对应自己的 Profile Volume。

## 11. 安全和隔离

- 每个 Chrome 使用独立 Profile 和数据卷。
- 不同 Chrome 的 Cookie 和登录状态互相隔离。
- API 使用 Token 鉴权。
- CDP 接口仅允许内部网络访问。
- 远程桌面使用身份验证和受限访问。
- 模型 API Key 使用安全配置管理。
- 任务执行记录保留审计信息。
- 付款、下单、删除、发送消息等敏感操作需要人工确认。
- 对验证码、MFA 和网站风控采取人工处理方式，不设计绕过机制。

## 12. 最终技术选型

| 模块 | 推荐技术 |
|---|---|
| 后端 API | Node.js / NestJS |
| 前端 | React / Next.js |
| 任务队列 | Redis / BullMQ |
| 数据库 | PostgreSQL |
| 浏览器 | Chrome / Chromium |
| 浏览器连接 | CDP |
| 自然语言 Agent | Browser Use |
| 结构化执行 | Playwright |
| 其他可选引擎 | Skyvern |
| 模型接口 | 多 Provider Adapter |
| 可视化浏览器 | noVNC / Web Remote Desktop |
| 部署 | Docker Compose |

## 13. 最终目标

最终形成一个统一的 AI Browser 管理平台：

1. 用户通过 Web 后台创建任意数量的独立 Chrome。
2. 每个 Chrome 可以创建空白 Profile，也可以人工登录不同网站。
3. 登录状态持久化，重启后仍然保留。
4. 用户可以通过可视化界面直接操作真实 Chrome。
5. 业务系统通过 API 指定 `chromeId` 和 `tabId`。
6. AI 使用指定模型和浏览器引擎执行任务。
7. 系统自动验证执行结果，识别成功、失败及具体原因。
8. 最终以统一 JSON 格式返回执行结果。
9. Browser Use、Playwright、Skyvern 和其他第三方依赖可以独立升级、替换和回滚。

**核心设计原则：**

- 多 Chrome：浏览器实例相互隔离。
- 多 Profile：登录状态独立持久化。
- 多引擎：自动化框架可以替换。
- 多模型：第三方模型可以随时切换。
- 统一 API：业务系统不需要关心底层实现。
- 可视化管理：人工可以随时创建、登录、查看和接管浏览器。
- 结果可验证：AI 不仅执行任务，还要判断是否真正完成，并返回结构化结果。