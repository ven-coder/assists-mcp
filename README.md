# assists-mcp

AssistsX Companion 的 MCP Server：支持通过云端中继，或在电脑本地通过 ADB / 局域网连接 `assistsx_platform`，为 Agent 提供节点、截图和自动化能力。

线上使用 **Streamable HTTP + OAuth 2.1**；本地使用 **stdio** 和经用户确认的设备配对，不需要云账号。

默认以 **slim / 查询 / 摘要** 降低回灌上下文的 token；完整树可落盘后再按需读取。

## 线上前置条件

1. 手机安装并打开 **AssistsX**，开启无障碍服务  
2. 手机登录账号，设置中打开 **MCP → 云端 MCP 连接**（并保持「当前 MCP 设备」开启）  
3. （可选）设置中打开 **MCP → 允许远程执行 JS**，供 `execute_js` 使用  
4. 本机或公网可访问 assists-server（OAuth AS）与本 MCP（RS）  
5. MCP 客户端已按对应接入教程配置并 Connect 本 MCP（`url` 指向 HTTP MCP）

## 安装

```bash
cd assists-mcp
npm install
npm run build
```

```bash
npm run dev
```

## 本地 stdio 与配对

手机安装支持本地 MCP 的 AssistsX 平台版，开启无障碍与「MCP → 本地 MCP」。电脑需要 Node.js 18+；ADB 模式还需要 Android SDK Platform Tools 和已授权的 USB 或无线调试。

在源码目录构建后可使用 `node dist/index.js pair --device-transport adb` 或 `node dist/index.js pair --device-transport lan`。手机扫描终端二维码，或在手机选择手动配对并输入终端中的配对信息，确认电脑后完成配对。使用本地 MCP 的 Agent 也可以调用 `pair_device` 打开电脑的本地配对页面，并调用同一工具的 `status` 查询结果。局域网模式要求两端网络互通；网络隔离时可使用 ADB。

从支持 `auto` 的版本起，可以在客户端配置中使用以下格式：

```json
{
  "mcpServers": {
    "assists": {
      "command": "npx",
      "args": ["-y", "assists-mcp", "--mode", "local", "--device-transport", "auto"]
    }
  }
}
```

配对凭据保存在电脑用户目录下的 `~/.config/assists-mcp/devices`；手机上可以撤销单台或全部电脑授权。默认设备按 `ASSISTS_MCP_DEVICE_ID` → 最近一次配对 / 选择的记录（`selection.json`）确定；重新扫码成功后切换默认设备并持久保存。可配置环境变量 `ASSISTS_MCP_DEVICE_ID` 为配对时显示的设备 ID 前缀；多台 ADB 设备时可指定 `ASSISTS_MCP_ADB_SERIAL`。手机局域网地址变化后会自动重发现：连接失败时扫描本机各网段的 MCP 端口，用配对时固定的证书指纹确认身份，命中后把新地址写回配对文件；也可用 `ASSISTS_MCP_DEVICE_HOST` 强制指定地址。手机在后台被系统冻结时首次连接可能需要 20~60 秒，客户端会等待该冷启动，连上后由 10 秒心跳复用同一条长连接，后续请求恢复到毫秒级。密钥和配对数据不应分享给其他人。

`auto` 优先尝试已授权设备的 ADB，再尝试相同设备的已配对局域网连接。首次配对默认优先使用 ADB；若希望断开 ADB 后仍能自动连接，请通过 `pair_device` 的 `transport: "lan"` 再配对同一台手机。连接建立后不会自动重试可能已执行的操作；断线后的下一次调用会重新选择连接。也可以将 `auto` 换成 `adb` 或 `lan` 固定连接方式。

### 常驻 daemon 与手机免扫码连接

本地模式现在默认走常驻 daemon：第一个 Agent 启动时自动拉起，后续所有 Agent 复用同一个进程、同一条手机连接和同一份心跳（`~/.config/assists-mcp/daemon.json` 记录实际端口与 token）。

```bash
node dist/index.js daemon start     # 手动拉起（已运行则直接复用）
node dist/index.js daemon status    # 版本 / pid / 端口 / 已配对设备数
node dist/index.js service install  # 注册登录自启：launchd / systemd --user / 计划任务
node dist/index.js service status
```

手机端在 **AssistsX → 设置 → MCP → 本地 MCP → 附近电脑** 中直接发现电脑并点「连接」，不需要二维码或配对码。电脑侧同时提供：

- mDNS `_assistsx-mcp._tcp`：路由器允许组播时最快；
- UDP `39174` 广播：每 2 秒一次，端口漂移也能拿到实际值；
- `/24` 端口扫描（`7802`–`7809`）：前两者被拦时的兜底。

端口规划：`7800` 本机 MCP、`7801` stdio 桥接、`7802` 局域网发现（被占用时自动向后顺延，并随广播下发）。Agent 也可以调用 `discover_devices` 查看附近手机、`forget_device` 清理记录。

ADB 模式不再需要扫码：`pair_device`（或 `assists-mcp pair --device-transport adb` 之外的自动路径）会通过已授权的 `adb forward` 自动完成接入。首次纯无线调试仍需系统配对码，或先用一次 USB。

跨网段、组播被拦时仍可用二维码兜底：`node dist/index.js pair --device-transport lan`。设置 `ASSISTS_MCP_DAEMON=0` 可退回每个进程各自直连的旧行为。



### 同时连接多台手机（本地模式）

本地模式可以在一个 daemon 里同时保持多台手机连接，并在每次工具调用时用 `device` 参数指定目标：

- `device` 支持 ADB serial（推荐；配对记录里有 serial 时可用）或配对时终端显示的 12 位设备 ID 前缀；
- 不传 `device` 时使用默认设备（`ASSISTS_MCP_DEVICE_ID` → `selection.json`）；只有一台配对设备时自动选中；
- 存在多台设备又没有默认选择时直接报错并列出候选，避免静默操作到错误的手机；
- 用 `list_devices` 查看已配对设备、serial、局域网地址、当前是否已连接；
- 多台手机可以同时保持连接：新手机从「附近电脑」接入只会切换默认设备，不会断开已连接的其它手机；
- 同一台手机上的调用仍然串行执行，不同手机之间并行、互不阻塞；
- 本地 HTTP daemon 共享同一个进程，所有客户端共用这套多设备连接池，每个请求各自携带 `device`；
- 云端模式仍以服务端「当前激活设备」为准，传 `device` 会返回明确的不支持提示。

### 本地连接排查日志（local-mcp.log）

本地 MCP 的连接事件单独写入 `~/.config/assists-mcp/logs/local-mcp.log`（可用 `ASSISTS_MCP_LOG_DIR` 改目录），JSONL 一行一个事件：目标解析、ADB / 局域网尝试、成功失败、心跳状态变化、RPC reqId、enroll、撤销与局域网发现。单文件最多 **1MB**，写满后丢弃最旧内容、只保留最新约 0.9MB，不生成 `.1` 历史文件；心跳只在状态变化时记录，日志不含 token / 证书。

```bash
tail -n 100 ~/.config/assists-mcp/logs/local-mcp.log
grep '"event":"connect_fail"' ~/.config/assists-mcp/logs/local-mcp.log | tail
grep 'd937d904' ~/.config/assists-mcp/logs/local-mcp.log
```

手机侧对应日志在 App 内部 `files/log-local-mcp.txt`，debug 包可用 `adb exec-out run-as com.ven.assistsx.platform cat files/log-local-mcp.txt` 读取，便于两端按 `reqId` / `sessionId` 对齐排查。

### 多 Agent 共享同一个连接（本地 HTTP daemon）

本地模式默认就是共享 daemon：`--mode local` 启动的 stdio 客户端会先找 `daemon.json`，存在就通过本地桥接端口复用，不存在才自动拉起一个。需要显式指定监听地址或改回进程内直连时：

```bash
node dist/index.js serve --device-transport auto --listen 127.0.0.1:7800
# 或让客户端各自直连（旧行为）
ASSISTS_MCP_DAEMON=0 npx assists-mcp --mode local --device-transport auto
```

启动后会打印 MCP 地址与 Bearer token（首次启动自动生成并保存在 `~/.config/assists-mcp/local-http-token`，之后重启复用）：

```text
url   = http://127.0.0.1:7800/mcp
token = <token>  (Authorization: Bearer <token>)
```

客户端改为远程 MCP 并带上同一个 header：

```json
{
  "mcpServers": {
    "assists": {
      "type": "http",
      "url": "http://127.0.0.1:7800/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

各客户端的写法略有差异：OpenCode 用 `"type": "remote"`，Cursor 用 `"url"`，Claude Code 用 `claude mcp add --transport http`。

- 每个客户端一个独立 MCP session，但设备连接、配对凭据、心跳和换网重发现只有一份；
- 设备调用在 daemon 内串行执行（心跳不受影响），避免两个 Agent 的点击 / 切前台互相打断；
- 只监听 `127.0.0.1`，默认要求 token；`--no-token` 可关闭校验（仅限完全可信的本机）；
- daemon 需要先于 Agent 启动并常驻（macOS 可用 LaunchAgent，Linux 可用 systemd），daemon 退出时所有 Agent 一起断线。

## 线上传输与 OAuth

| 项 | 说明 |
|----|------|
| 进程位置 | 远端（本机 Docker / 家用机 / 公网托管） |
| 客户端配置 | 仅 `url`，如 `https://admin.assists.cn/mcp`（各端写法见官网 `/mcp/setup`） |
| 鉴权 | 标准 OAuth 2.1；无 Bearer → `401` + Protected Resource Metadata |
| 凭证 | 客户端各自保存 access/refresh；MCP 仅按 session 内存缓存当前 Bearer |

远端 MCP **没有用户桌面、也没有用户项目目录**：`npx` / `npm run dev` 等必须由 Agent 在**用户电脑**上执行。

本地模式启动后会定期向已配对手机发送心跳，手机端「已配对电脑」可显示连接状态和实际使用的 ADB / 局域网通道。状态表示 MCP 进程最近可与手机通信，并不代表 AI 正在调用工具。旧版手机端或电脑端不支持状态显示，但仍可正常连接。

ADB 连接中断后会定期重试；同一手机从无线 ADB 切换到 USB（或反向切换）时，如果当前只有一台可用的 ADB 设备，会尝试使用该设备并验证已配对的手机证书。心跳失败及恢复信息写入本地诊断日志，MCP 进程需要重启后才能加载更新。

### 登录流程（以 Cursor Connect 为例，各客户端等价）

1. 在 MCP 客户端发起授权（Cursor MCP 面板 Connect 等）→ 未授权时收到 `401`，自动发现 AS 并打开系统浏览器  
2. 用户在 Admin 同意页登录并批准  
3. 客户端换 token 后带 Bearer 访问 `/mcp`  
4. **新 Agent 对话无需再调登录工具**  
5. 直接使用 `get_page_summary` / `find_nodes` 等  

> Claude Code / Codex / OpenCode 等端授权同理（命令与入口略不同，见官网各 `/mcp/setup` 页）。  

### 连接与状态工具

| 工具 | 说明 |
|------|------|
| `auth_status` | 当前 Bearer / 订阅状态（只读） |
| `get_connection_status` | 查看当前激活设备与在线状态 |

## 环境变量

启动时会自动加载项目根目录 `.env` / `.env.local`（**不覆盖**已存在的环境变量）。可复制 `.env.example` 为 `.env`。

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `ASSISTS_SERVER_URL` | assists-server API 根地址 | `http://127.0.0.1:3001` |
| `ASSISTS_OAUTH_ISSUER_URL` | OAuth issuer（写入 PRM） | 同 `ASSISTS_SERVER_URL` |
| `ASSISTS_MCP_RESOURCE_URL` | MCP resource（须与客户端 `url` 一致） | `http://127.0.0.1:3100/mcp` |
| `ASSISTS_MCP_HTTP_PORT` | HTTP 监听端口 | `3100` |
| `ASSISTS_MCP_LOCAL_LISTEN` | `serve` 模式监听地址（`host:port`） | `127.0.0.1:7800` |
| `ASSISTS_MCP_LOCAL_TOKEN` | `serve` 模式 Bearer token；不设置时读取/生成 `~/.config/assists-mcp/local-http-token` | 自动生成 |
| `ASSISTS_MCP_DOCS_ROOT` | 嵌入的 **assistsx-js-docs** 根目录 | `<cwd>/embedded-docs` |
| `ASSISTS_MCP_ASSISTS_DOCS_ROOT` | 嵌入的 **assists-docs** 根目录 | `<cwd>/embedded-assists-docs` |
| `ASSISTS_MCP_PRACTICES_DOCS_ROOT` | 嵌入的 **assistsx-practices-docs** 根目录 | `<cwd>/embedded-assistsx-practices-docs` |
| `ASSISTS_MCP_SKILLS_ROOT` | 嵌入的 **assistsx-skills** 根目录 | `<cwd>/embedded-skills` |
| `ASSISTSX_JS_DOCS_PATH` | `docs:sync` 时 assistsx-js-docs 源仓路径 | `<repo>/../../assistsx-js-docs` |
| `ASSISTS_DOCS_PATH` | `docs:sync` 时 assists-docs 源仓路径 | `<repo>/../../assists-docs` |
| `ASSISTSX_PRACTICES_DOCS_PATH` | `docs:sync` 时 assistsx-practices-docs 源仓路径 | `<repo>/../../assistsx-practices-docs` |
| `ASSISTSX_SKILLS_PATH` | `skills:sync` / `docs:sync` 时 assistsx-skills 源仓路径 | `<repo>/../../assistsx-skills` |

本地模式的四套嵌入资源默认位于安装包目录，环境变量仍可显式覆盖。

线上模式的节点/截图/JS/日志经 `POST /api/mcp/relay` 转发至已激活的在线设备；本地模式使用已配对设备的加密 RPC。

`create_assistsx_vue` **不写盘**：只返回应在**用户电脑** Agent shell 中执行的命令说明。

## MCP 客户端配置示例（以 Cursor 为例）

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

> 其它客户端写法不同：Claude Code 用 `claude mcp add --transport http assists <url>`；Codex 用 `codex mcp add assists --url <url>` + `codex mcp login`；OpenCode 在 `opencode.json` 用 `remote` 类型 + `opencode mcp auth`。详见官网 `/mcp/setup`。

### Docker

```bash
./build-push-aliyun.sh 0.8.5

docker run -d --name assists-mcp --restart unless-stopped \
  --add-host=host.docker.internal:host-gateway \
  -p 3100:3100 \
  -e ASSISTS_MCP_HTTP_PORT=3100 \
  -e ASSISTS_SERVER_URL=http://host.docker.internal:3001 \
  -e ASSISTS_OAUTH_ISSUER_URL=https://admin.assists.cn \
  -e ASSISTS_MCP_RESOURCE_URL=https://admin.assists.cn/mcp \
  crpi-yqabni7g6epq6jtl.cn-guangzhou.personal.cr.aliyuncs.com/assists/assists-mcp:0.8.5
```

对外经 nginx 反代后：`https://admin.assists.cn/mcp`。

## 推荐调用顺序（省 token）

1. **MCP OAuth 授权（Cursor Connect 等）** — 完成客户端授权  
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
   同一时间只运行一个插件；新插件启动前 MCP 会将 AssistsX 切到前台和已安装插件页。切换前用 **`get_running_plugin`** 查看当前插件，再用 **`stop_plugin`** 并传入其 `packageName` 退出。重复启动当前插件会返回现有状态。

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

线上模式的文档 list / read / 检索需 MCP OAuth 且订阅有效；本地模式读取安装包内的离线语料。

### 迁移说明（破坏性）

| 旧 | 新 |
|----|-----|
| 设备码 `auth_login` / `/mcp-authorize` | MCP OAuth 2.1（各客户端 Connect / mcp login 等） |
| `resumeToken` / Cookie / `X-Assists-Mcp-Resume` | 已移除；由客户端自存 token |
| 旧版 `ASSISTS_MCP_TRANSPORT` | 改用 `--mode local --device-transport auto|adb|lan` 启用本地 stdio；默认仍为线上 HTTP |
| `assistsx-docs://` / `search_assistsx_docs` | `assistsx-js-docs://` / `search_assistsx_js_docs` |

### 本地同步文档

```bash
npm run docs:sync    # 含三套 docs + assistsx-skills
npm run skills:sync  # 仅 skills
npm run docs:verify
npm run dev
```

发布镜像时 `./build-push-aliyun.sh <tag>` 会强制 `docs:sync`（含 skills）。

### 发布 npm 包

```bash
npm run release                      # 交互式选版本 → 检查登录 → docs:sync → docs:verify → npm publish
npm run release -- --bump patch      # 直接补丁升级（不询问）
npm run release -- --version 0.8.8   # 指定版本
npm run release -- --bump patch --dry-run   # 演练，不上传且还原版本号
```

脚本会同步改写 `package.json` / `package-lock.json` 的版本号；npm 未登录时自动执行 `npm login --auth-type=web` 调起浏览器。发布失败或演练结束会还原版本号。发布后仍需手动把 CHANGELOG「待发布」改为版本化标题并提交。

## 工具一览（节点）

常用：`get_page_summary`、`find_nodes`、`get_subtree`、`get_current_page_nodes`、`get_node_screenshot`、`get_screen_screenshot`、`save_page_nodes`、`execute_js`、`get_plugin_logs`、`get_mcp_js_run_logs`、`install_lan_plugin`、`list_plugins`、`get_running_plugin`、`run_plugin`、`stop_plugin`、`create_assistsx_vue`、`search_assistsx_js_docs`、`search_assists_docs`、`search_assistsx_practices_docs`。

## License

MIT
