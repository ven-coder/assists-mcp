# assists-mcp

AssistsX Companion 的 MCP Server：经 **assists-server 云端中继**连接手机端 `assistsx_platform`，为 Cursor Agent 编写 `assistsx-js` 自动化提供页面节点信息与截图。

默认以 **slim / 查询 / 摘要** 降低回灌上下文的 token；完整树可落盘后再按需读取。

## 前置条件

1. 手机安装并打开 **AssistsX**，开启无障碍服务  
2. 手机登录账号，设置中打开 **MCP → 云端 MCP 连接**（并保持「当前 MCP 设备」开启）  
3. （可选）设置中打开 **MCP → 允许远程执行 JS**，供 `execute_js` 使用  
4. 本机或公网可访问 assists-server  
5. Cursor 已配置并启动本 MCP

## 安装

```bash
cd assists-mcp
npm install
npm run build
```

```bash
npm run dev
```

## 传输模式：stdio（本机）vs HTTP（远端）

| 模式 | MCP 进程跑在哪 | Cursor 怎么配 | 凭证 |
|------|----------------|---------------|------|
| **stdio** | **用户本机**（Cursor 拉起的本地子进程） | `command` + `args` 指向本机 `dist/index.js` | `~/.assists-mcp/credentials.json` |
| **http** | **远端**（家用 Docker / 公网托管） | `url` 如 `https://admin.assists.cn/mcp` | 每个 HTTP session 内存，互不串号 |

stdio **就是本地模式**（开发联调用）；**线上生产是 HTTP 远端托管**。  
远端 MCP **没有用户桌面、也没有用户项目目录**：授权开浏览器、`npx` / `npm run dev` 等都必须由 Agent 在**用户电脑**上执行。

## 推荐用法（云端中继）

1. 手机开启 **云端 MCP 连接**，并设为当前 MCP 设备  
2. Agent 调用 `auth_login` → **立刻**拿到 `verificationUri`  
3. **Agent 在用户本机**用默认浏览器打开该链接（macOS `open "<uri>"`），用户批准  
4. Agent 轮询 `auth_status` 直至 `authenticated=true`  
5. `scan_devices` → `connect_device` → `get_page_summary` / `find_nodes` 等  

### 连接相关工具

| 工具 | 说明 |
|------|------|
| `auth_status` | 查看登录与订阅状态；登录后轮询至 `authenticated=true` |
| `auth_login` | 设备码登录；**立即返回** `verificationUri`，由 Agent 在用户本机打开 |
| `auth_logout` | 清除本 session 凭证 |
| `scan_devices` | 列出 assists-server 上的设备 |
| `connect_device` | 按 `deviceId` / `deviceName` / `index` 激活设备 |
| `get_connection_status` | 查看当前激活设备与在线状态 |
| `disconnect_device` | 说明如何切换激活设备（服务端无 clear-active API） |

### 凭证隔离（多租户）

| 传输 | 凭证存储 | 说明 |
|------|----------|------|
| `stdio`（本机） | `~/.assists-mcp/credentials.json` | Cursor 本地子进程；重启可复用登录 |
| `http`（远端） | 每个 Streamable HTTP session 独立内存 | 公网托管多用户互不串号；session 关闭即清除 |

## 环境变量

启动时会自动加载项目根目录 `.env` / `.env.local`（**不覆盖**已存在的环境变量，故命令行或 Cursor `mcp.json` 的 `env` 优先级更高）。可复制 `.env.example` 为 `.env`。

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `ASSISTS_SERVER_URL` | assists-server 根地址 | `http://127.0.0.1:3001` |
| `ASSISTS_MCP_TRANSPORT` | MCP 传输：`stdio`（**本机** Cursor 子进程）或 `http`（**远端**公网托管） | `stdio` |
| `ASSISTS_MCP_HTTP_PORT` | `TRANSPORT=http` 时监听端口 | `3100` |
| `ASSISTS_MCP_CLIENT` | 授权完成后引导跳回的宿主：`cursor` / `opencode` / `claude`（CLI） / `claude-desktop` | （无；也可由 `auth_login` 参数或环境推断） |
| `ASSISTS_MCP_DOCS_ROOT` | 嵌入的 **assistsx-js-docs** 根目录 | `<cwd>/embedded-docs` |
| `ASSISTS_MCP_ASSISTS_DOCS_ROOT` | 嵌入的 **assists-docs** 根目录 | `<cwd>/embedded-assists-docs` |
| `ASSISTSX_JS_DOCS_PATH` | `docs:sync` 时 assistsx-js-docs 源仓路径 | `<repo>/../../assistsx-js-docs` |
| `ASSISTS_DOCS_PATH` | `docs:sync` 时 assists-docs 源仓路径 | `<repo>/../../assists-docs` |

节点/截图/JS/日志一律经 `POST /api/mcp/relay` 转发至已激活的在线设备。不支持局域网发现与 `ASSISTS_NODE_SERVICE_URL`。

Relay 映射：`get_data_paths` → `get_text` / `get_image`；`js_run`；`plugin_logs`；`plugin_install`；`plugin_list`；`plugin_run`。

`create_assistsx_vue` **不写盘**：只返回应在**用户电脑** Agent shell 中执行的 `npx create-assistsx-vue@latest …` 命令说明（MCP 在远端，不能代跑 npx）。

## Cursor MCP 配置示例

**cloud + stdio（本机进程，联调 assists-server）**

```json
{
  "mcpServers": {
    "assists-cloud": {
      "command": "node",
      "args": ["/绝对路径/assists-mcp/dist/index.js"],
      "env": {
        "ASSISTS_SERVER_URL": "http://127.0.0.1:3001"
      }
    }
  }
}
```

**cloud + HTTP（远端托管 MCP；Agent 须在用户本机打开授权链接）**

在项目根配置 `.env`（见 `.env.example`）：

```bash
ASSISTS_MCP_TRANSPORT=http
ASSISTS_MCP_HTTP_PORT=3100
ASSISTS_SERVER_URL=http://127.0.0.1:3001
```

```bash
npm start
```

也可用命令行临时覆盖，例如：`ASSISTS_SERVER_URL=https://api.example.com npm start`。

用户 Cursor 侧按 MCP Streamable HTTP 配置公网地址（字段名依 Cursor 版本而定），例如：

```json
{
  "mcpServers": {
    "assists": {
      "url": "https://mcp.example.com/mcp"
    }
  }
}
```

HTTP（远端）下 `auth_login` **立即**返回 `verificationUri` + `agentAction`：Agent 必须在**用户本机**执行 `open` / `start` / `xdg-open`，不要让 MCP 服务器开浏览器。每个客户端 session 的登录态相互隔离。

### Docker（公网同域示例）

```bash
# 本机构建推送 ACR（需已 docker login）
./build-push-aliyun.sh 0.7.1

# 家用机
docker run -d --name assists-mcp --restart unless-stopped \
  --add-host=host.docker.internal:host-gateway \
  -p 3100:3100 \
  -e ASSISTS_MCP_TRANSPORT=http \
  -e ASSISTS_MCP_HTTP_PORT=3100 \
  -e ASSISTS_SERVER_URL=http://host.docker.internal:3001 \
  -e ASSISTS_MCP_CLIENT=cursor \
  crpi-yqabni7g6epq6jtl.cn-guangzhou.personal.cr.aliyuncs.com/assists/assists-mcp:0.7.1
```

对外经 nginx 反代后：`https://admin.assists.cn/mcp`。

## 推荐调用顺序（省 token）

1. **`auth_login` → `scan_devices` / `connect_device`** — 首次或换机时先连上手机  
2. **`get_page_summary`** — 先看包名、尺寸、样例文案/viewId/可点击节点  
3. **`find_nodes`** — 按 text / viewId / className / des 精确查  
4. **`get_subtree`** — 按 `path` 或 `viewId` 下钻  
5. **`get_node_screenshot`** — 节点区域截图确认选择器  
6. **`get_screen_screenshot`** — 整屏/当前窗口截图  
7. **`get_current_page_nodes`** — 需要整树时用默认 `mode=slim`；`raw` 慎用  
8. **`save_page_nodes`** — 整树落到本地文件

### 局域网插件开发（安装 / 运行）

1. **`create_assistsx_vue`**（如需脚手架）→ 按返回的 `shell` / `command` 在**用户电脑** Agent shell 执行 `npx`（不要在 MCP 服务器上跑），再在项目目录保持 **`npm run dev`**，记下局域网 URL（如 `http://192.168.x.x:5173`）  
2. **`install_lan_plugin`** — 手机拉取配置并保存（URL 必须当时已可访问）  
3. **`list_plugins`**（可选）— 确认 `packageName`  
4. **`run_plugin`** — 启动插件；**须保持 `npm run dev` 运行**，否则手机打不开局域网页面  
5. **`get_plugin_logs`** — 查看运行日志  

## 文档 Resources（两套语料）

MCP 内嵌两套私有文档（构建时拷贝，不随公开 npm 发布）。**按项目所用库选一套**，不要混用为主语料。

| 语料 | 适用工程 | Search 工具 | Resource URI |
|------|----------|-------------|--------------|
| assistsx-js-docs | `assistsx-js` 插件 / Vue 脚手架 | `search_assistsx_js_docs` | `assistsx-js-docs://{sdkVersion}/{id}` |
| assists-docs | Assists Android（`assists-base` / AssistsCore） | `search_assists_docs` | `assists-docs://{sdkVersion}/{id}` |

| 能力 | 说明 |
|------|------|
| Resources | `list` 元数据，`read` 按 **id** 返回正文（不校验 version 段） |
| search_* | 轻量检索；返回 `corpus` / `scheme` / `uri` / `title` / `summary` 等，**不含全文** |

文档 list / read / 检索与真机中继相同，需先 `auth_login` 且订阅有效。

推荐 Agent 路径：先登录 → 按工程信号选择对应 `search_*_docs` → `resources/read` 取 1–3 篇（勿全量读取）。

写 JS 插件但需要 Bridge 原生语义时：主语料仍为 assistsx-js-docs；可另用 `search_assists_docs` 查 `web.*`，最多再读 1 篇。

### 迁移说明（破坏性）

| 旧 | 新 |
|----|-----|
| `assistsx-docs://` | `assistsx-js-docs://` |
| `search_assistsx_docs` | `search_assistsx_js_docs` |

旧 scheme / 工具名不再注册。

### 本地同步文档

```bash
# 可选：ASSISTSX_JS_DOCS_PATH=... ASSISTS_DOCS_PATH=...
npm run docs:sync
npm run docs:verify
npm run dev
```

也可不 sync，直接用 `ASSISTS_MCP_DOCS_ROOT` / `ASSISTS_MCP_ASSISTS_DOCS_ROOT` 指向各文档仓根目录。

发布镜像时 `./build-push-aliyun.sh <tag>` 会强制 `docs:sync`；镜像内须含 `embedded-docs/` 与 `embedded-assists-docs/`。

## 工具一览（节点）

见各 `src/tools/*.ts` 注册说明。常用：`get_page_summary`、`find_nodes`、`get_subtree`、`get_current_page_nodes`、`get_node_screenshot`、`get_screen_screenshot`、`save_page_nodes`、`execute_js`、`get_plugin_logs`、`install_lan_plugin`、`list_plugins`、`run_plugin`、`create_assistsx_vue`、`search_assistsx_js_docs`、`search_assists_docs`。

## 调用链路

手机端 Companion HTTP（本机 loopback）由云端中继转发：

1. `get_data_paths` → `get_text` / `get_image`  
2. `js_run`  
3. `plugin_logs`  
4. `plugin_install` / `plugin_list` / `plugin_run`  
5. `get_mcp_info`

电脑端不直连手机局域网，不使用 mDNS / `/ws/mcp`。插件开发服务（Vite 等）由手机在局域网访问。

## License

MIT
