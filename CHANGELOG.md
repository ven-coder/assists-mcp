# 更新日志

面向接入 Assists MCP 的开发者与运营：记录 MCP Server 的能力与排障体验变化。
用户可见的生态级汇总另见 `assistsx-platform`「待发布」。

## 待发布

- **修复**：电脑换网 / 更换 IP 后，「附近电脑」仍显示连接失败——常驻 daemon 启动时把当时的局域网 IP 写死在广播载荷里，之后换网也不会更新。现在 UDP 广播载荷、mDNS TXT、`/discover` 与 `daemon.json` 都会按当前网络实时刷新 `hosts`；手机端同步增加 `/discover` 校验与 TCP 兜底，并用实际可达地址刷新，旧版本电脑端也能被手机侧自愈
- **修复**：本地源码与 `npx assists-mcp@latest` 两套配置同时使用时，谁先启动谁决定常驻 daemon 版本且长期不更新。现在版本统一取自 `package.json`；客户端发现 daemon 版本更旧会自动平滑重启升级到当前版本，daemon 版本更高或相同则直接复用不降级，残留无响应 registry/lock 也会自动清理
- **修复**：一台电脑已连接手机 A 时，再用手机 B 从「附近电脑」接入，会把 A 的连接清掉并显示「连接中断」。现在新手机接入只切换默认设备，已连接的其它手机继续心跳、保持连接；心跳同时覆盖缓存连接与当前默认设备
- **新增**：本地 MCP 连接诊断日志 `~/.config/assists-mcp/logs/local-mcp.log`（JSONL，单文件上限 1MB、只保留最新内容）。记录目标解析、ADB / 局域网连接尝试与结果、心跳状态变化、RPC reqId / 耗时、enroll、撤销与发现结果，便于 Agent 直接读文件排查连接问题；不含 token / 证书
- **修复**：手机上在「附近电脑」点「连接」后提示已连接、但「已配对电脑」一直显示未连接——enroll 成功后没有把这台手机设为默认设备，daemon 继续连原来的默认手机。现在接入（附近电脑 / ADB 自动接入）与扫码配对一致，会立即切换默认设备并重连，手机端 1~2 秒内显示「已连接 · 局域网」
- **新增**：本地模式常驻 daemon。首次调用自动拉起（`assists-mcp serve`），之后所有 Agent 共享同一个进程、同一条手机连接与心跳；`daemon start|stop|status|restart` 可手动管理，`service install|uninstall|status` 可注册为登录自启（launchd / systemd --user / 计划任务）
- **新增**：手机免扫码接入。手机在 AssistsX「本地 MCP → 附近电脑」中直接发现并连接电脑，无需二维码或配对码；电脑通过 mDNS + UDP 广播 + 端口扫描三级发现，端口被占用时自动顺延并随广播下发实际端口
- **新增**：`discover_devices` 工具——列出局域网内已开启本地 MCP 的手机；`forget_device` 工具——清理某台手机的本地配对记录
- **新增**：设备身份以手机 ANDROID_ID 为准，证书指纹只做传输校验；同一台手机重复连接 / 重装 App 后不再产生新的设备条目，历史重复记录在启动时自动合并
- **新增**：`pair_device` 的 ADB 模式直接通过已授权的 adb 设备自动接入（`adb forward` + 环回 enroll），不再要求扫码
- **优化**：`list_devices` 增加机型、设备名、设备键，便于多设备选择
- **兼容**：保留二维码配对（`assists-mcp pair`）作为跨网段 / 广播被拦时的兜底；`ASSISTS_MCP_DAEMON=0` 可退回进程内直连

- **新增**：本地模式支持 MCP 同时连接多台手机，并在每次工具调用时用可选的 `device` 参数指定目标（ADB serial 或配对时显示的设备 ID 前缀）；不传时仍用默认设备，单设备用法与旧版完全兼容。同一台手机上的调用仍串行，不同手机之间并行互不阻塞
- **新增**：`list_devices` 工具（本地模式）——列出已配对设备的 serial、配对方式、局域网地址、实际连接状态与当前默认设备，便于 Agent 选择 `device`
- **优化**：存在多台配对设备且没有默认选择（`ASSISTS_MCP_DEVICE_ID` / `selection.json`）时明确报错并列出候选，不再按文件时间静默猜测设备
- **优化**：`get_connection_status` 支持 `device` 参数并返回 `deviceId` / `pairedDeviceCount`
- **说明**：云端模式仍以服务端「当前激活设备」为准；传 `device` 会返回明确的不支持提示

## 0.8.8（2026-12-10）· 已发布

- **修复**：两台手机同时插着 USB 时，用 Wi-Fi 扫码配对的新手机一直显示「未连接」，必须拔掉另一台才恢复——adb 侧的多设备歧义直接让连接失败，连局域网兜底都没走到。现在只要选中设备有局域网配对记录就直接走局域网，`Multiple devices` 只在确实没有其它连接方式时才报错
- **优化**：连接失败时 `get_connection_status` 一并返回心跳的最近失败原因，便于区分「多设备歧义 / 手机换网 / 配对失效」
- **修复**：`get_page_summary` / `find_nodes` / 截图等采集类工具在手机上采集卡住时会一直等到 60 秒超时，且错误只有一句 `timeout`。现在手机端最多等 10 秒就返回失败并自动恢复采集通道，MCP 侧展示手机给出的具体原因（例如提示重新开启无障碍服务）
- **修复**：手机端关闭本地 MCP 再打开后要等几十秒才连上。现在 keep-alive 连接被手机端关闭时立即触发一次心跳重试，断开期间按 1 秒节奏重试（持续失败才逐步放慢到 10 秒），恢复后回到 10 秒心跳；配合手机端去掉新连接的反向 DNS 阻塞，实测 45 秒降到约 1 秒（手机界面显示约 2~3 秒）
- **修复**：撤销配对后重新扫码配对，手机上「已连接」要等约 30 秒才出现——手机端未读请求体就返回 401，keep-alive 连接上残留的 body 被当成下一个请求行，后续心跳全部 400。客户端现在把纯文本的框架级 4xx 视为「本次请求未被执行」，丢掉这条连接换新连接重试一次；错误信息带上响应体便于定位
- **修复**：撤销配对后若由**另一个进程**重新配对，正在运行的进程会一直用旧 token 发心跳（401）永不恢复。心跳收到 401 时重新读取配对文件，token 变了就立即换用新 token 重试
- **新增**：`assists-mcp serve --device-transport auto` 本地共享 daemon（Streamable HTTP）。多个 Agent 连同一个进程，共享一条手机连接、一份心跳和一次换网重发现；设备调用串行执行，避免并发操作互相打断。默认只监听 `127.0.0.1` 并要求 Bearer token（首次启动生成到 `~/.config/assists-mcp/local-http-token`）
- **修复**：手机换网 / 局域网 IP 变化后连接永久失效——配对文件里的地址只在配对时写入一次，心跳一直重连旧地址。现在连接失败时按配对时固定的证书指纹在同网段重新发现手机，并原子写回新地址（`ASSISTS_MCP_DEVICE_HOST` 仍可强制指定）
- **修复**：手机在后台被系统冻结时首次 TLS/HTTP 响应要 20~60 秒，而建链探测只等 5 秒、心跳只等 4 秒，每次都中途掐断、永远进不了热连接。探测超时放宽到 90 秒、心跳 60 秒；连上后由 10 秒心跳保持连接复用，后续请求恢复到毫秒级
- **修复**：Node 19+ 的 `https.globalAgent` 自带 5 秒空闲超时，比 10 秒心跳更短，导致每条请求都新建连接、每次都重走一次冷握手（实测 20~60 秒）。改为本地 RPC 专用 keep-alive 连接池，实测同一连接复用后为 0.2~0.5 秒
- **优化**：局域网地址失效时先做秒级 TCP 探测再进入重发现，避免白等一次完整请求超时
- **修复**：云端中继同时返回通用 `message` 和具体 `error` 时，MCP 错误曾只展示通用文案；现在合并展示两者，并保留服务端错误码

## 0.8.5（2026-10-26）· 已发布

- **新增**：`get_running_plugin` / `stop_plugin` 工具；`run_plugin` 返回启动状态，并在新插件启动前请求手机端切换 AssistsX 到前台插件列表

## 0.8.4（2026-09-17）· 已发布

- **移除**：删除 `auth_logout`、`scan_devices`、`connect_device`、`disconnect_device` 4 个 MCP 工具，简化工具列表与 Agent 上下文
- **优化**：清理相关工具引用与文档提示，设备激活由手机端或管理后台统一管理

## 0.8.3（2026-09-14）· 已发布

- **修复**：`ocr_screen_texts` / `find_text_position` 工具始终返回空结果（`{"ok":true}` 无文字数据）——JS 代码使用 IIFE `(async function(){...})()` 模式，设备端 Runner 以 `new AsyncFunction(code)` 执行时外层无 `return`，IIFE 返回值被丢弃；改为直接函数体 `return`（与 `execute_js` 约定一致）
- **修复**：OCR 工具 handler 解包逻辑——`result?.result ?? result` 在 `result.result` 为 null 时退回整个传输信封；改为校验业务字段（`payload.supported === false`、`payload.error`、`payload == null`）走 `errResult`
- **修复**：OCR 工具 `timeoutMs` 参数不生效——mlkit 方法签名只收 `options`，`timeout` 被当作第二位置参数忽略；改为放入 `options.timeout`

- **新增**：`ocr_screen_texts` / `find_text_position` 工具——设备端 ML Kit 中文 OCR 定位屏幕文字，无障碍树无稳定节点/文字时兜底
- **新增**：每次工具调用生成 `traceId`，随中继请求贯穿至手机端，实现端到端关联
- **新增**：本地 JSONL 诊断日志（`ASSISTS_MCP_LOG_DIR` 指定目录，单文件 20MB 轮转），排查「工具失败 / 超时 / 离线」无需 adb
- **新增**：`ASSISTS_MCP_VERBOSE=1` 记录工具调用的完整参数与结果（默认仅脱敏摘要）
- **新增**：`server_fetch` 失败（HTTP 状态 / 错误码 / 响应体）、HTTP 请求耗时与异常等关键事件写入诊断日志
- **新增**：文档与工具描述全面兼容多 MCP 客户端（Cursor / Claude Code / Codex / OpenCode）——README 补充各端接入命令与多端授权并存说明，服务器指令新增 OCR 软触发关键词
