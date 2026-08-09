# assists-mcp

AssistsX Companion 的 MCP Server：经 **assists-server 云端中继**连接手机端 `assistsx_platform`，为 Cursor Agent 编写 `assistsx-js` 自动化提供页面节点信息与截图。

仅支持 **Streamable HTTP**（远端托管）。鉴权为 **MCP 规范 OAuth 2.1**：Cursor Connect 浏览器授权后自行保存 Bearer，请求带 `Authorization: Bearer …`。

默认以 **slim / 查询 / 摘要** 降低回灌上下文的 token；完整树可落盘后再按需读取。

## 前置条件

1. 手机安装并打开 **AssistsX**，开启无障碍服务  
2. 手机登录账号，设置中打开 **MCP → 云端 MCP 连接**（并保持「当前 MCP 设备」开启）  
3. （可选）设置中打开 **MCP → 允许远程执行 JS**，供 `execute_js` 使用  
4. 本机或公网可访问 assists-server（OAuth AS）与本 MCP（RS）  
5. Cursor 已配置并 Connect 本 MCP（`url` 指向 HTTP MCP）

## 安装

```bash
cd assists-mcp
npm install
npm run build
```

```bash
npm run dev
```

## 传输与 OAuth（仅 HTTP）

| 项 | 说明 |
|----|------|
| 进程位置 | 远端（本机 Docker / 家用机 / 公网托管） |
| Cursor 配置 | 仅 `url`，如 `https://admin.assists.cn/mcp` |
| 鉴权 | 标准 OAuth 2.1；无 Bearer → `401` + Protected Resource Metadata |
| 凭证 | Cursor 保存 access/refresh；MCP 仅按 session 内存缓存当前 Bearer |

远端 MCP **没有用户桌面、也没有用户项目目录**：`npx` / `npm run dev` 等必须由 Agent 在**用户电脑**上执行。

### 登录流程（Cursor Connect）

1. Cursor MCP 面板 Connect → 未授权时收到 `401`，自动发现 AS 并打开系统浏览器  
2. 用户在 Admin 同意页登录并批准  
3. Cursor 换 token 后带 Bearer 访问 `/mcp`  
4. **新 Agent 对话无需再调登录工具**  
5. `scan_devices` → `connect_device` → `get_page_summary` / `find_nodes` 等  

### 连接相关工具

| 工具 | 说明 |
|------|------|
| `auth_status` | 当前 Bearer / 订阅状态（只读） |
| `auth_logout` | 清除本 session 内存缓存；完整撤销请在 Cursor 断开 OAuth |
| `scan_devices` | 列出 assists-server 上的设备 |
| `connect_device` | 按 `deviceId` / `deviceName` / `index` 激活设备 |
| `get_connection_status` | 查看当前激活设备与在线状态 |
| `disconnect_device` | 说明如何切换激活设备（服务端无 clear-active API） |

## 环境变量

启动时会自动加载项目根目录 `.env` / `.env.local`（**不覆盖**已存在的环境变量）。可复制 `.env.example` 为 `.env`。

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `ASSISTS_SERVER_URL` | assists-server API 根地址 | `http://127.0.0.1:3001` |
| `ASSISTS_OAUTH_ISSUER_URL` | OAuth issuer（写入 PRM） | 同 `ASSISTS_SERVER_URL` |
| `ASSISTS_MCP_RESOURCE_URL` | MCP resource（须与 Cursor `url` 一致） | `http://127.0.0.1:3100/mcp` |
| `ASSISTS_MCP_HTTP_PORT` | HTTP 监听端口 | `3100` |
| `ASSISTS_MCP_DOCS_ROOT` | 嵌入的 **assistsx-js-docs** 根目录 | `<cwd>/embedded-docs` |
| `ASSISTS_MCP_ASSISTS_DOCS_ROOT` | 嵌入的 **assists-docs** 根目录 | `<cwd>/embedded-assists-docs` |
| `ASSISTS_MCP_PRACTICES_DOCS_ROOT` | 嵌入的 **assistsx-practices-docs** 根目录 | `<cwd>/embedded-assistsx-practices-docs` |
| `ASSISTS_MCP_SKILLS_ROOT` | 嵌入的 **assistsx-skills** 根目录 | `<cwd>/embedded-skills` |
| `ASSISTSX_JS_DOCS_PATH` | `docs:sync` 时 assistsx-js-docs 源仓路径 | `<repo>/../../assistsx-js-docs` |
| `ASSISTS_DOCS_PATH` | `docs:sync` 时 assists-docs 源仓路径 | `<repo>/../../assists-docs` |
| `ASSISTSX_PRACTICES_DOCS_PATH` | `docs:sync` 时 assistsx-practices-docs 源仓路径 | `<repo>/../../assistsx-practices-docs` |
| `ASSISTSX_SKILLS_PATH` | `skills:sync` / `docs:sync` 时 assistsx-skills 源仓路径 | `<repo>/../../assistsx-skills` |

节点/截图/JS/日志一律经 `POST /api/mcp/relay` 转发至已激活的在线设备。

`create_assistsx_vue` **不写盘**：只返回应在**用户电脑** Agent shell 中执行的命令说明。

## Cursor MCP 配置示例

```bash
ASSISTS_MCP_HTTP_PORT=3100
ASSISTS_SERVER_URL=http://127.0.0.1:3001
ASSISTS_MCP_RESOURCE_URL=http://127.0.0.1:3100/mcp
ASSISTS_OAUTH_ISSUER_URL=http://127.0.0.1:3001
```

```bash
npm start
```

```json
{
  "mcpServers": {
    "assists": {
      "url": "http://127.0.0.1:3100/mcp"
    }
  }
}
```

公网示例：`"url": "https://admin.assists.cn/mcp"`（仅 `url`，无需 headers / resume）。

### Docker

```bash
./build-push-aliyun.sh 0.8.0

docker run -d --name assists-mcp --restart unless-stopped \
  --add-host=host.docker.internal:host-gateway \
  -p 3100:3100 \
  -e ASSISTS_MCP_HTTP_PORT=3100 \
  -e ASSISTS_SERVER_URL=http://host.docker.internal:3001 \
  -e ASSISTS_OAUTH_ISSUER_URL=https://admin.assists.cn \
  -e ASSISTS_MCP_RESOURCE_URL=https://admin.assists.cn/mcp \
  crpi-yqabni7g6epq6jtl.cn-guangzhou.personal.cr.aliyuncs.com/assists/assists-mcp:0.8.0
```

对外经 nginx 反代后：`https://admin.assists.cn/mcp`。

## 推荐调用顺序（省 token）

1. **Cursor Connect（OAuth）→ `scan_devices` / `connect_device`** — 首次或换机时先连上手机  
2. **`get_page_summary`** — 先看包名、尺寸、样例文案/viewId/可点击节点  
3. **`find_nodes`** — 按 text / viewId / className / des 精确查  
4. **`get_subtree`** — 按 `path` 或 `viewId` 下钻  
5. **`get_node_screenshot`** — 节点区域截图确认选择器  
6. **`get_screen_screenshot`** — 整屏/当前窗口截图  
7. **`get_current_page_nodes`** — 需要整树时用默认 `mode=slim`；`raw` 慎用  
8. **`save_page_nodes`** — 整树落到本地文件  

### 局域网插件开发（安装 / 运行）

1. **`create_assistsx_vue`**（如需脚手架）→ 在用户电脑执行 `npx`，项目目录保持 **`npm run dev`**  
2. **`install_lan_plugin`** → **`list_plugins`**（可选）→ **`run_plugin`** → **`get_plugin_logs`**  

## 文档 Resources（两套语料）

| 语料 | 适用工程 | Search 工具 | Resource URI |
|------|----------|-------------|--------------|
| assistsx-js-docs | `assistsx-js` 插件 / Vue 脚手架 | `search_assistsx_js_docs` | `assistsx-js-docs://{sdkVersion}/{id}` |
| assists-docs | Assists Android（`assists-base` / AssistsCore） | `search_assists_docs` | `assists-docs://{sdkVersion}/{id}` |
| assistsx-practices-docs | Vue 插件工程最佳实践（布局 / 队列 / Step 写法） | `search_assistsx_practices_docs` | `assistsx-practices-docs://{sdkVersion}/{id}` |

### Agent Skills（`skill://`）

| 用途 | URI |
|------|-----|
| 索引 | `skill://index.json` |
| 探针后建 Vue 插件 | `skill://assistsx-js/probe-then-build-vue-plugin/SKILL.md` |
| 排查插件问题 | `skill://assistsx-js/troubleshoot-plugin-issue/SKILL.md` |

实现「自动化插件 / 发朋友圈」类需求时，先 `resources/read` 建插件 SKILL，再探机与脚手架。排查「插件报错 / Step 失败」时，先读排查 SKILL（询问日志权限 → `get_plugin_logs` → 节点 / `execute_js`）。源仓：`assistsx-skills`；同步：`npm run skills:sync`（亦含于 `docs:sync`）。

文档 list / read / 检索与真机中继相同，需 MCP OAuth 且订阅有效。

### 迁移说明（破坏性）

| 旧 | 新 |
|----|-----|
| 设备码 `auth_login` / `/mcp-authorize` | Cursor Connect + OAuth 2.1 |
| `resumeToken` / Cookie / `X-Assists-Mcp-Resume` | 已移除；由 Cursor 存 token |
| stdio / `ASSISTS_MCP_TRANSPORT` | 已移除；仅 Streamable HTTP |
| `assistsx-docs://` / `search_assistsx_docs` | `assistsx-js-docs://` / `search_assistsx_js_docs` |

### 本地同步文档

```bash
npm run docs:sync    # 含三套 docs + assistsx-skills
npm run skills:sync  # 仅 skills
npm run docs:verify
npm run dev
```

发布镜像时 `./build-push-aliyun.sh <tag>` 会强制 `docs:sync`（含 skills）。

## 工具一览（节点）

常用：`get_page_summary`、`find_nodes`、`get_subtree`、`get_current_page_nodes`、`get_node_screenshot`、`get_screen_screenshot`、`save_page_nodes`、`execute_js`、`get_plugin_logs`、`get_mcp_js_run_logs`、`install_lan_plugin`、`list_plugins`、`run_plugin`、`create_assistsx_vue`、`search_assistsx_js_docs`、`search_assists_docs`、`search_assistsx_practices_docs`。

## License

MIT
