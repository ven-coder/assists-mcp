# assists-mcp

AssistsX Companion 的 MCP Server：自动发现并连接局域网中的 `assistsx_platform`，为 Cursor Agent 编写 `assistsx-js` 自动化提供页面节点信息与截图。

默认以 **slim / 查询 / 摘要** 降低回灌上下文的 token；完整树可落盘后再按需读取。

## 前置条件

1. 手机安装并打开 **AssistsX**，开启无障碍服务  
2. 设置中打开 **节点分析服务**（局域网 Companion HTTP `:8888`，供浏览器/节点 API）  
3. 设置中打开 **MCP → 允许被发现**（mDNS + `/api/mcp/info`，供 assists-mcp 扫描；可与节点分析分开开关）  
4. （可选）设置中打开 **MCP → 允许远程执行 JS**，供 `execute_js` 使用  
5. 电脑与手机同一局域网（或使用下方 adb reverse）  
6. Cursor 已配置并启动本 MCP（**无需再写死手机 IP**）

## 安装

```bash
cd assists-mcp
npm install
npm run build
```

```bash
npm run dev
```

## 推荐用法（自动发现）

1. 手机打开 **MCP → 允许被发现**（建议同时开启 **节点分析服务**，便于保活与本地排障）  
2. 在 Cursor 中用自然语言，例如：「扫描手机」「连接 AssistsX」  
3. Agent 会调用 `scan_devices`（**mDNS 与 HTTP 多线程全网扫描并行**，全部结束后合并返回，不提前结束）  
4. 若发现多台设备，Agent 会列出供你选择，再调用 `connect_device`  
5. 连接成功后会写入 `~/.assists-mcp/last-device.json`；下次 MCP 启动会优先自动重连。  
断线后（含手机关闭 MCP「允许被发现」）会以 **1 秒间隔无限重试**；此时 `get_connection_status` 返回 **reconnecting（重连中）**，不会仍显示已连接。主动 `disconnect_device` 或重新扫描/连接时停止重试。

连接后即可照常使用 `get_page_summary` / `find_nodes` 等工具，**不必再传 IP**。

### 连接相关工具

| 工具 | 说明 |
|------|------|
| `scan_devices` | 发现局域网 Companion（mDNS → HTTP 兜底） |
| `connect_device` | 按 `deviceId` / `deviceName` / `index` 连接并保存 |
| `get_connection_status` | 查看当前连接状态 |
| `disconnect_device` | 断开；可选 `clearSaved` 清除上次设备 |

## 环境变量

启动时会自动加载项目根目录 `.env` / `.env.local`（**不覆盖**已存在的环境变量，故命令行或 Cursor `mcp.json` 的 `env` 优先级更高）。可复制 `.env.example` 为 `.env`。

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `ASSISTS_MCP_MODE` | 运行模式：`local`（局域网发现）或 `cloud`（经 assists-server 中继） | `local` |
| `ASSISTS_SERVER_URL` | cloud 模式 assists-server 根地址 | `http://127.0.0.1:3001` |
| `ASSISTS_MCP_TRANSPORT` | MCP 传输：`stdio`（Cursor 本地）或 `http`（公网托管） | `stdio` |
| `ASSISTS_MCP_HTTP_PORT` | `TRANSPORT=http` 时监听端口 | `3100` |
| `ASSISTS_MCP_CLIENT` | 授权完成后引导跳回的宿主：`cursor` / `opencode` / `claude`（CLI） / `claude-desktop`（写入授权页 `?client=`） | （无；也可由 `auth_login` 参数或环境推断） |
| `ASSISTS_NODE_SERVICE_URL` | local 模式手动指定节点服务根地址（跳过自动发现时） | （无；未连接时回退 `http://127.0.0.1:8888`） |
| `CREATE_ASSISTSX_VUE_BIN` | 本地 `create-assistsx-vue` 的 `cli.mjs` 绝对路径 | （未设置则用 `npx`） |

地址解析优先级（local）：工具参数 `baseUrl` → 当前已连接设备 → `ASSISTS_NODE_SERVICE_URL` → `http://127.0.0.1:8888`。

cloud 模式忽略 `baseUrl`；节点/截图/JS/日志经 `POST /api/mcp/relay` 转发至已激活的在线设备。

## 本地双模式联调

### local（默认）

与原先一致：手机开 MCP「允许被发现」+ 节点分析，Cursor 通过 stdio 启动 assists-mcp，Agent 调用 `scan_devices` → `connect_device` → 节点工具。

### cloud

1. 启动 assists-server（默认 `http://127.0.0.1:3001`）
2. 手机 AssistsX 登录同一账号并保持在线（平台 WebSocket）
3. Cursor MCP 配置 `ASSISTS_MCP_MODE=cloud`（见下方示例）
4. Agent 调用 `auth_login` → 浏览器批准 user code → `scan_devices`（云端设备列表）→ `connect_device`（激活设备）→ 节点工具经 relay

cloud 鉴权工具：

| 工具 | 说明 |
|------|------|
| `auth_status` | 查看登录与订阅状态 |
| `auth_login` | 设备码登录并写入 `~/.assists-mcp/credentials.json` |
| `auth_logout` | 清除凭证 |

Relay 映射（与 local capture 对齐）：`get_data_paths` → `get_text` / `get_image`；`js_run`；`plugin_logs`。

`ASSISTS_MCP_TRANSPORT=http` 时 `create_assistsx_vue` 禁用写盘（公网 MCP 不应在服务器上脚手架）。

## Cursor MCP 配置示例

**local + stdio（默认）**

```json
{
  "mcpServers": {
    "assists": {
      "command": "node",
      "args": ["/绝对路径/assists-mcp/dist/index.js"],
      "env": {
        "ASSISTS_MCP_MODE": "local"
      }
    }
  }
}
```

**cloud + stdio（联调 assists-server）**

```json
{
  "mcpServers": {
    "assists-cloud": {
      "command": "node",
      "args": ["/绝对路径/assists-mcp/dist/index.js"],
      "env": {
        "ASSISTS_MCP_MODE": "cloud",
        "ASSISTS_SERVER_URL": "http://127.0.0.1:3001"
      }
    }
  }
}
```

**cloud + HTTP（公网托管 MCP 进程）**

在项目根配置 `.env`（见 `.env.example`），然后：

```bash
npm start
```

也可用命令行临时覆盖，例如：`ASSISTS_SERVER_URL=https://your-server npm start`。

Cursor 侧按 MCP Streamable HTTP 客户端配置连接 `http://host:3100/mcp`（具体字段依 Cursor 版本而定）。

### USB 调试（adb reverse）

不连局域网时：

```bash
adb reverse tcp:8888 tcp:8888
```

保持手机 MCP 开启，电脑侧使用默认 `127.0.0.1:8888` 即可。

## 推荐调用顺序（省 token）

1. **`scan_devices` / `connect_device`** — 首次或换机时先连上手机  
2. **`get_page_summary`** — 先看包名、尺寸、样例文案/viewId/可点击节点  
3. **`find_nodes`** — 按 text / viewId / className / des 精确查  
4. **`get_subtree`** — 按 `path` 或 `viewId` 下钻  
5. **`get_node_screenshot`** — 节点区域截图确认选择器  
6. **`get_screen_screenshot`** — 整屏/当前窗口截图  
7. **`get_current_page_nodes`** — 需要整树时用默认 `mode=slim`；`raw` 慎用  
8. **`save_page_nodes`** — 整树落到本地文件

## 工具一览（节点）

### `get_page_summary`

低 token 摘要：`packageName`、屏幕宽高、节点计数、样例 texts / viewIds / clickable。

### `find_nodes`

按条件查询，**不回整树**。至少提供：`viewId` | `text` | `des` | `className` | `clickableOnly`。

### `get_subtree`

按 `path`（如 `0/2/1`）或精确 `viewId` 取子树。

### `get_screen_screenshot` / `get_node_screenshot`

截图类工具返回 MCP `image/png` + 元数据。

### `get_current_page_nodes` / `save_page_nodes`

整树查询或落盘。

### `create_assistsx_vue`

用官方脚手架创建 Vue 3 + Vite + TypeScript AssistsX 项目。

### `execute_js`

在已连接设备上打开浮窗 Runner，执行下发的 JavaScript（注入 `AssistsX` / `AssistsXAsync` / `Step` / `Node`）。

| 参数 | 说明 |
|------|------|
| `code` | 要执行的 JS（可用 `return` 返回可 JSON 序列化的结果） |
| `timeoutMs` | 超时毫秒，默认 30000，最大 120000 |
| `autoClose` | 执行结束后是否自动关闭浮窗，默认 `true` |
| `baseUrl` | 可选，覆盖当前连接地址 |

需要手机设置开启 **允许远程执行 JS**。

### `get_plugin_logs`

列出或读取已连接设备上的插件运行日志（`files/log-{packageName}/default.txt`）。

| 参数 | 说明 |
|------|------|
| `packageName` | 可选。省略则返回可用插件列表与当前运行中插件；指定则读取该插件日志全文 |
| `fileName` | 可选，日志基础名（不含 `.txt`），默认 `default` |
| `maxChars` | 可选，截断长度（保留文件头部） |
| `baseUrl` | 可选，覆盖当前连接地址 |

需要 Companion 服务在跑（节点分析 / MCP 可发现 / MCP 远程 JS 任一开启即可）。

## 调用链路

与 ais-node-view 一致：

1. `GET /api/data-paths?scope=...`  
2. `GET /api/text?path=...`  
3. `GET /api/image?path=...`

发现与状态：

1. `GET /api/mcp/info`（含 `jsRunEnabled`）  
2. WebSocket `ws://host:8888/ws/mcp`（MCP → 手机推送连接状态）  
3. mDNS 服务类型：`_assists-mcp._tcp`

远程执行：

1. `POST /api/mcp/js-run`（Body：`{ code, timeoutMs?, autoClose? }`）

插件日志：

1. `GET /api/mcp/plugin-logs`（Query：`packageName?`、`fileName?`、`maxChars?`）

## License

MIT
