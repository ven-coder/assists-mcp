# assists-mcp

AssistsX 节点分析服务的 MCP Server：通过 HTTP 连接 `assistsx_platform` 局域网节点服务，为 Cursor Agent 编写 `assistsx-js` 自动化提供页面节点信息与截图。

默认以 **slim / 查询 / 摘要** 降低回灌上下文的 token；完整树可落盘后再按需读取。

## 前置条件

1. 手机安装并打开 **AssistsX**，开启无障碍服务  
2. 设置中开启 **节点分析服务**（默认端口 `8888`）  
3. 电脑与手机同一局域网，记下地址，例如 `http://192.168.1.10:8888`

## 安装

```bash
cd assists-mcp
npm install
npm run build
```

```bash
ASSISTS_NODE_SERVICE_URL=http://192.168.1.10:8888 npm run dev
```

## 环境变量

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `ASSISTS_NODE_SERVICE_URL` | 节点服务根地址 | `http://127.0.0.1:8888` |
| `CREATE_ASSISTSX_VUE_BIN` | 可选，本地 `create-assistsx-vue` 的 `cli.mjs` 绝对路径；设置后不再走 `npx` | （未设置则用 `npx create-assistsx-vue@latest`） |

工具参数 `baseUrl` 可临时覆盖。

## Cursor MCP 配置示例

```json
{
  "mcpServers": {
    "assists": {
      "command": "node",
      "args": ["/绝对路径/assists-mcp/dist/index.js"],
      "env": {
        "ASSISTS_NODE_SERVICE_URL": "http://192.168.1.10:8888"
      }
    }
  }
}
```

## 推荐调用顺序（省 token）

1. **`get_page_summary`** — 先看包名、尺寸、样例文案/viewId/可点击节点  
2. **`find_nodes`** — 按 text / viewId / className / des 精确查，写 `findById` / `findByTags`  
3. **`get_subtree`** — 只需局部结构时，按 `path` 或 `viewId` 下钻  
4. **`get_node_screenshot`** — 按节点裁剪区域截图，视觉确认选择器  
5. **`get_screen_screenshot`** — 需要整屏/当前窗口截图时  
6. **`get_current_page_nodes`** — 需要整树时用默认 `mode=slim`；`raw` 慎用  
7. **`save_page_nodes`** — 整树落到本地文件，对话里只留路径 + 摘要

## 工具一览

### `get_page_summary`

低 token 摘要：`packageName`、屏幕宽高、节点计数、样例 texts / viewIds / clickable。

| 参数 | 说明 |
|------|------|
| `sampleLimit` | 样例条数，默认 15 |
| `scope` / `baseUrl` | 可选 |

### `find_nodes`

按条件查询，**不回整树**。至少提供：`viewId` | `text` | `des` | `className` | `clickableOnly`。

| 参数 | 说明 |
|------|------|
| `match` | `contains`（默认）\| `equals` |
| `limit` | 默认 30，最大 100 |

返回：`path`、`viewId`、`text`、`className`、`centerX/Y` 等，便于生成 assistsx-js 选择器。

### `get_subtree`

按 `path`（如 `0/2/1`）或精确 `viewId` 取子树。

| 参数 | 说明 |
|------|------|
| `maxDepth` | 默认 6 |
| `mode` | `slim`（默认）\| `raw` |

### `get_screen_screenshot`

获取当前屏（或当前窗口）截图。返回 MCP `image/png` + 元数据。

| 参数 | 说明 |
|------|------|
| `save` | 默认 `true`，写入本地临时目录 |
| `outputDir` | 可选落盘目录 |
| `scope` | `active_window`（默认）\| `all_windows` |

### `get_node_screenshot`

同一次 capture 后，按节点 `boundsInScreen` 裁剪区域截图。

| 参数 | 说明 |
|------|------|
| `path` / `viewId` / `text` | 至少其一；`viewId`/`text` 为精确匹配 |
| `padding` | 向外扩像素，默认 0 |
| `save` | 默认 `true` |
| `scope` | 默认 `active_window` |

**坐标说明：**

- `all_windows`：PNG 为整屏，直接用绝对 `boundsInScreen`
- `active_window`：PNG 已按活动窗口根裁切，裁剪时会减去根节点 `left/top`，避免偏移

### `get_current_page_nodes`

拉取当前页节点树。

| 参数 | 说明 |
|------|------|
| `mode` | **`slim`（默认）**：剪掉空/不可见节点，只留自动化常用字段；`raw`：完整字段 |
| `fields` | 仅 `raw` 时生效，字段与 node-view 导出一致 |

`slim` 字段大致为：`text` / `des` / `hintText` / `viewId` / `className` / `packageName` / `centerX` / `centerY` / `isClickable` / `isScrollable` / `isSelected` / `children`。

### `save_page_nodes`

整树写入本地 JSON，工具响应只含 `filePath` + `summary`。

| 参数 | 说明 |
|------|------|
| `mode` | 默认 `slim` |
| `outputDir` | 默认系统临时目录 `assists-mcp-captures` |

### `create_assistsx_vue`

用官方脚手架创建 **Vue 3 + Vite + TypeScript** AssistsX 项目（`create-assistsx-vue`）。

**调用约定：**

1. 若用户未说明创建位置，先**不传** `location` 调用本工具，会返回选择题（`needsUserChoice`）
2. 把选项展示给用户，确认后再带 `location` + 绝对路径 `targetPath` 调用一次完成创建

| 参数 | 说明 |
|------|------|
| `location` | `here`：在已有目录初始化（`--here`）；`path`：在指定路径新建项目目录。省略则返回选择题 |
| `targetPath` | **绝对路径**。`here` 时为要初始化的目录；`path` 时为新建项目目录（含文件夹名） |
| `skipInstall` | 为 `true` 时传 `--skip-install`，只拷模板不装依赖 |

对应命令：

```bash
# location=here
npx create-assistsx-vue@latest --here

# location=path
npx create-assistsx-vue@latest /absolute/path/to/my-app
```

本地联调可设置 `CREATE_ASSISTSX_VUE_BIN` 指向 `create-assistsx-vue/bin/cli.mjs`。

## 响应格式

文本类工具返回紧凑 JSON。截图类工具额外带一条 `image/png` content，元数据示例：

```json
{
  "screenWidth": 1080,
  "screenHeight": 2400,
  "scope": "active_window",
  "filePath": "/tmp/assists-mcp-captures/screen_....png"
}
```

## 调用链路

与 ais-node-view 一致：

1. `GET /api/data-paths?scope=...`  
2. `GET /api/text?path=...`  
3. `GET /api/image?path=...`（截图 PNG；节点裁剪在 MCP 本地完成）

## License

MIT
