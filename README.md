# assists-mcp

[AssistsX](https://www.pgyer.com/assistsx) 的 MCP Server：让 AI Agent 通过 **MCP（Model Context Protocol）** 操作已连接的 Android 手机，提供 **UI 节点查询、截图、JS 执行、插件安装 / 运行、日志读取** 等能力。

- **本地模式（推荐）**：电脑通过 **stdio** 直接连接手机（ADB / 局域网），无需云账号，配置即用。
- **云端模式**：MCP 部署在远端，通过 **Streamable HTTP + OAuth 2.1** 中继到手机，适合托管部署与多端共享。
- 默认以 **slim / 查询 / 摘要** 降低回灌上下文的 token；完整树可落盘后再按需读取。
- 内置 assistsx-js / assists / practices 三套离线文档与 Agent Skills。

## 快速开始（本地 MCP）

### 1. 手机准备

1. 安装并打开 **[AssistsX](https://www.pgyer.com/assistsx)** 平台版（需支持本地 MCP 的版本）。
2. 在系统中开启 AssistsX 的 **无障碍服务**。
3. 在 AssistsX 中打开 **设置 → MCP → 本地 MCP**。

电脑需要 **Node.js 18+**；ADB 模式还需要 Android SDK Platform Tools 和已授权的 USB 或无线调试。

### 2. 配置 MCP 客户端

在 MCP 客户端中添加以下 `stdio` 配置即可（由 `npx` 自动下载，无需提前安装）：

```json
{
  "type": "stdio",
  "command": "npx",
  "args": [
    "-y",
    "--prefer-online",
    "assists-mcp@latest",
    "--mode",
    "local",
    "--device-transport",
    "auto"
  ]
}
```

使用 `mcpServers` 结构的客户端写成：

```json
{
  "mcpServers": {
    "assists": {
      "type": "stdio",
      "command": "npx",
      "args": [
        "-y",
        "--prefer-online",
        "assists-mcp@latest",
        "--mode",
        "local",
        "--device-transport",
        "auto"
      ]
    }
  }
}
```

- `--prefer-online`：优先拉取 `assists-mcp@latest` 最新版。
- `--mode local`：启用本地 stdio 模式；不传时默认是云端 HTTP 模式（见[云端 MCP](#云端-mcp线上模式)）。
- `--device-transport auto`：优先尝试已授权设备的 ADB，再尝试同一台手机的局域网连接；也可改为 `adb` 或 `lan` 固定连接方式。

### 3. 启动 / 激活 MCP

手机「附近电脑」发现依赖电脑端 MCP 进程（本地 daemon）正在运行，因此配对前需要先用以下任一方式启动：

- **通过 Agent 激活（推荐）**：保存配置后，让 MCP 客户端加载配置（重启客户端或在 MCP 面板中启用该服务），然后在 Agent 对话中触发一次本地 MCP 工具（例如让 Agent 调用 `pair_device` 或 `list_devices`）。客户端会自动拉起 `npx` 进程及本地 daemon。
- **通过命令启动**：在终端手动启动常驻 daemon，不依赖 Agent：

  ```bash
  npx -y --prefer-online assists-mcp@latest daemon start
  npx -y --prefer-online assists-mcp@latest daemon status
  ```

  启动后 daemon 会在后台常驻，后续 Agent 也可以直接复用。

### 4. 完成配对

- **直接扫描附近电脑（WiFi，推荐）**：手机打开 **[AssistsX](https://www.pgyer.com/assistsx) → 设置 → MCP → 本地 MCP → 附近电脑**，直接扫描发现电脑并点「连接」，不需要二维码或配对码。配对后可 WiFi 直接连接，无需数据线。
- **二维码配对（可选兜底）**：跨网段或路由器拦截组播 / 广播导致无法直接发现时，运行 `npx -y assists-mcp@latest pair --device-transport lan`，手机扫描终端二维码（或手动输入终端中的配对信息）确认电脑后完成配对。
- **ADB**：已授权 USB / 无线调试后，Agent 调用 `pair_device`（或运行 `npx -y assists-mcp@latest pair --device-transport adb`）会通过已授权的 `adb forward` 自动完成接入。首次纯无线调试仍需系统配对码，或先用一次 USB；网络隔离时可作为局域网配对的替代。
- 也可让 Agent 调用 `pair_device` 打开电脑的本地配对页面，并用同一工具的 `status` 查询结果。

### 5. 验证

配对完成后，在对话中让 Agent 调用 `get_page_summary` 即可看到手机当前页面的包名、尺寸、样例文案 / viewId / 可点击节点等摘要；需要排障时查看[本地连接排查日志](#本地连接排查日志local-mcplog)。

## 本地连接排查日志（local-mcp.log）

本地 MCP 的连接事件单独写入 `~/.config/assists-mcp/logs/local-mcp.log`（可用 `ASSISTS_MCP_LOG_DIR` 改目录），JSONL 一行一个事件：目标解析、ADB / 局域网尝试、成功失败、心跳状态变化、RPC reqId、enroll、撤销与局域网发现。单文件最多 **1MB**，写满后丢弃最旧内容、只保留最新约 0.9MB，不生成 `.1` 历史文件；心跳只在状态变化时记录，日志不含 token / 证书。

```bash
tail -n 100 ~/.config/assists-mcp/logs/local-mcp.log
grep '"event":"connect_fail"' ~/.config/assists-mcp/logs/local-mcp.log | tail
grep 'd937d904' ~/.config/assists-mcp/logs/local-mcp.log
```

手机侧对应日志在 App 内部 `files/log-local-mcp.txt`，debug 包可用 `adb exec-out run-as com.ven.assistsx.platform cat files/log-local-mcp.txt` 读取，便于两端按 `reqId` / `sessionId` 对齐排查。

## 推荐调用顺序（省 token）

1. **`get_page_summary`** — 先看包名、尺寸、样例文案/viewId/可点击节点
2. **`find_nodes`** — 按 text / viewId / className / des 精确查
3. **`get_subtree`** — 按 `path` 或 `viewId` 下钻
4. **`get_node_screenshot`** — 节点区域截图确认选择器
5. **`get_screen_screenshot`** — 整屏/当前窗口截图
6. **`get_current_page_nodes`** — 需要整树时用默认 `mode=slim`；`raw` 慎用
7. **`save_page_nodes`** — 整树落到本地文件

（云端模式在调用前还需完成一次 MCP OAuth 授权，见[连接与授权](#连接与授权)。）

## 局域网插件开发（安装 / 运行）

1. **`create_assistsx_vue`**（如需脚手架）→ 在用户电脑执行 `npx`，项目目录保持 **`npm run dev`**
2. **`install_lan_plugin`** → **`list_plugins`**（可选）→ **`run_plugin`** → **`get_plugin_logs`**
   同一时间只运行一个插件；新插件启动前 MCP 会将 [AssistsX](https://www.pgyer.com/assistsx) 切到前台和已安装插件页。切换前用 **`get_running_plugin`** 查看当前插件，再用 **`stop_plugin`** 并传入其 `packageName` 退出。重复启动当前插件会返回现有状态。

`create_assistsx_vue` **不写盘**：只返回应在**用户电脑** Agent shell 中执行的命令说明。

## 文档 Resources（两套语料）

| 语料 | 适用工程 | Search 工具 | Resource URI |
|------|----------|-------------|--------------|
| assistsx-js-docs | `assistsx-js` 插件 / Vue 脚手架 | `search_assistsx_js_docs` | `assistsx-js-docs://{sdkVersion}/{id}` |
| assists-docs | Assists Android（`assists-base` / AssistsCore） | `search_assists_docs` | `assists-docs://{sdkVersion}/{id}` |
| assistsx-practices-docs | Vue 插件工程最佳实践（布局 / 队列 / Step 写法） | `search_assistsx_practices_docs` | `assistsx-practices-docs://{sdkVersion}/{id}` |

## Agent Skills（`skill://`）

| 用途 | URI |
|------|-----|
| 索引 | `skill://index.json` |
| 探针后建 Vue 插件 | `skill://assistsx-js/probe-then-build-vue-plugin/SKILL.md` |
| 排查插件问题 | `skill://assistsx-js/troubleshoot-plugin-issue/SKILL.md` |

实现「自动化插件 / 发朋友圈」类需求时，先 `resources/read` 建插件 SKILL，再探机与脚手架。排查「插件报错 / Step 失败」时，先读排查 SKILL（询问日志权限 → `get_plugin_logs` → 节点 / `execute_js`）。源仓：`assistsx-skills`；同步：`npm run skills:sync`（亦含于 `docs:sync`）。

> 线上模式的文档 list / read / 检索需 MCP OAuth 且订阅有效；本地模式读取安装包内的离线语料。

## 工具一览（节点）

常用：`get_page_summary`、`find_nodes`、`get_subtree`、`get_current_page_nodes`、`get_node_screenshot`、`get_screen_screenshot`、`save_page_nodes`、`execute_js`、`get_plugin_logs`、`get_mcp_js_run_logs`、`install_lan_plugin`、`list_plugins`、`get_running_plugin`、`run_plugin`、`stop_plugin`、`create_assistsx_vue`、`search_assistsx_js_docs`、`search_assists_docs`、`search_assistsx_practices_docs`。本地多设备模式另有 `list_devices`、`discover_devices`、`forget_device`、`pair_device`。

## 云端 MCP（线上模式）

手机不在同一台电脑旁，或需要多客户端共享设备时使用云端模式。客户端只需配置一个 `url`，通过 Streamable HTTP + OAuth 2.1 连接即可。

### 手机端准备

1. 手机安装并打开 **[AssistsX](https://www.pgyer.com/assistsx)**，开启无障碍服务  
2. 手机登录账号，设置中打开 **MCP → 云端 MCP 连接**（并保持「当前 MCP 设备」开启）  
3. （可选）设置中打开 **MCP → 允许远程执行 JS**，供 `execute_js` 使用  

### 客户端配置

客户端只需要 `url`，如 `https://admin.assists.cn/mcp`：

```json
{
  "mcpServers": {
    "assists": {
      "url": "https://admin.assists.cn/mcp"
    }
  }
}
```

> 其它客户端写法不同：Claude Code 用 `claude mcp add --transport http assists <url>`；Codex 用 `codex mcp add assists --url <url>` + `codex mcp login`；OpenCode 在 `opencode.json` 用 `remote` 类型 + `opencode mcp auth`。详见官网 `/mcp/setup`。

### 连接与授权

1. 在 MCP 客户端发起连接 / 授权（如 Cursor MCP 面板 Connect）→ 自动打开浏览器  
2. 登录并批准授权  
3. 回到客户端即可直接使用 `get_page_summary` / `find_nodes` 等工具，新对话无需再次登录  
4. 可用 `auth_status` 查看授权 / 订阅状态，`get_connection_status` 查看当前激活设备是否在线  

## 开发与发布

### 从源码运行

```bash
cd assists-mcp
npm install
npm run build
npm run dev
```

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

## License

MIT
