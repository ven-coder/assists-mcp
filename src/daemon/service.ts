/**
 * 登录自启：让 daemon 在用户登录后常驻，手机随时都能扫到。
 *
 * 三个平台各用系统原生机制：launchd / systemd --user / 计划任务。
 * 入口必须是稳定路径（全局安装或固定副本），不能用 npx 临时缓存目录。
 */

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { daemonLogDir } from './paths.js'
import { daemonEntry } from './spawn.js'

const execFileAsync = promisify(execFile)
const LABEL = 'com.assistsx.assists-mcp'
const UNIT = 'assists-mcp.service'
const TASK = 'assists-mcp-daemon'

function launchAgentPath(): string {
  return path.join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`)
}

function systemdUnitPath(): string {
  const base = process.env.XDG_CONFIG_HOME?.trim() || path.join(homedir(), '.config')
  return path.join(base, 'systemd', 'user', UNIT)
}

function uid(): number {
  return process.getuid?.() ?? 0
}

function logFile(): string {
  return path.join(daemonLogDir(), 'daemon.log')
}

function xmlEscape(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]!)
}

async function tryExec(command: string, args: string[]): Promise<{ ok: boolean; output: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, { timeout: 20_000 })
    return { ok: true, output: `${stdout}${stderr}`.trim() }
  } catch (error) {
    const detail = error as { stdout?: string; stderr?: string; message?: string }
    return { ok: false, output: `${detail.stdout ?? ''}${detail.stderr ?? detail.message ?? ''}`.trim() }
  }
}

function warnUnstableEntry(entry: string): void {
  if (entry.includes('/_npx/') || entry.includes('/npm/_npx/')) {
    console.error('Warning: the entry point looks like an npx cache directory and may be cleaned up.')
    console.error('Install globally (npm i -g assists-mcp) before enabling the login service.')
  }
}

async function installDarwin(entry: string): Promise<void> {
  const plistPath = launchAgentPath()
  await mkdir(path.dirname(plistPath), { recursive: true })
  await mkdir(daemonLogDir(), { recursive: true, mode: 0o700 })
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xmlEscape(process.execPath)}</string>
    <string>${xmlEscape(entry)}</string>
    <string>serve</string>
    <string>--device-transport</string>
    <string>auto</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key>
  <dict><key>SuccessfulExit</key><false/></dict>
  <key>WorkingDirectory</key><string>${xmlEscape(homedir())}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>ASSISTS_MCP_LOG_DIR</key><string>${xmlEscape(daemonLogDir())}</string>
    <key>ASSISTS_MCP_DAEMON</key><string>1</string>
  </dict>
  <key>StandardOutPath</key><string>${xmlEscape(logFile())}</string>
  <key>StandardErrorPath</key><string>${xmlEscape(logFile())}</string>
</dict>
</plist>
`
  await writeFile(plistPath, plist, 'utf8')
  await tryExec('launchctl', ['bootout', `gui/${uid()}/${LABEL}`])
  const bootstrap = await tryExec('launchctl', ['bootstrap', `gui/${uid()}`, plistPath])
  if (!bootstrap.ok) {
    // 旧系统没有 bootstrap/bootout。
    await tryExec('launchctl', ['unload', plistPath])
    const load = await tryExec('launchctl', ['load', '-w', plistPath])
    if (!load.ok) throw new Error(`launchctl load failed: ${load.output}`)
  }
  console.error(`Installed launch agent: ${plistPath}`)
}

async function uninstallDarwin(): Promise<void> {
  const plistPath = launchAgentPath()
  await tryExec('launchctl', ['bootout', `gui/${uid()}/${LABEL}`])
  await tryExec('launchctl', ['unload', plistPath])
  await unlink(plistPath).catch(() => undefined)
}

async function installLinux(entry: string): Promise<void> {
  const unitPath = systemdUnitPath()
  await mkdir(path.dirname(unitPath), { recursive: true })
  const unit = `[Unit]
Description=assists-mcp local daemon
After=network-online.target

[Service]
Type=simple
ExecStart=${process.execPath} ${entry} serve --device-transport auto
WorkingDirectory=${homedir()}
Environment=ASSISTS_MCP_LOG_DIR=${daemonLogDir()}
Environment=ASSISTS_MCP_DAEMON=1
Restart=always
RestartSec=2

[Install]
WantedBy=default.target
`
  await writeFile(unitPath, unit, 'utf8')
  const reload = await tryExec('systemctl', ['--user', 'daemon-reload'])
  if (!reload.ok) throw new Error(`systemctl --user daemon-reload failed: ${reload.output}`)
  const enable = await tryExec('systemctl', ['--user', 'enable', '--now', UNIT])
  if (!enable.ok) throw new Error(`systemctl --user enable failed: ${enable.output}`)
  console.error(`Installed user unit: ${unitPath}`)
}

async function uninstallLinux(): Promise<void> {
  await tryExec('systemctl', ['--user', 'disable', '--now', UNIT])
  await unlink(systemdUnitPath()).catch(() => undefined)
  await tryExec('systemctl', ['--user', 'daemon-reload'])
}

function windowsCommand(entry: string): string {
  return `"${process.execPath}" "${entry}" serve --device-transport auto`
}

async function installWindows(entry: string): Promise<void> {
  const result = await tryExec('schtasks', ['/Create', '/F', '/SC', 'ONLOGON', '/TN', TASK, '/TR', windowsCommand(entry)])
  if (!result.ok) throw new Error(`schtasks failed: ${result.output}`)
  await tryExec('schtasks', ['/Run', '/TN', TASK])
  console.error(`Installed scheduled task: ${TASK}`)
}

async function uninstallWindows(): Promise<void> {
  await tryExec('schtasks', ['/End', '/TN', TASK])
  await tryExec('schtasks', ['/Delete', '/F', '/TN', TASK])
}

export async function installService(): Promise<void> {
  const entry = daemonEntry()
  if (!existsSync(entry)) throw new Error(`Daemon entry not found: ${entry}. Run "npm run build" first.`)
  warnUnstableEntry(entry)
  if (process.platform === 'darwin') return installDarwin(entry)
  if (process.platform === 'linux') return installLinux(entry)
  if (process.platform === 'win32') return installWindows(entry)
  throw new Error(`Unsupported platform for service install: ${process.platform}`)
}

export async function uninstallService(): Promise<void> {
  if (process.platform === 'darwin') return uninstallDarwin()
  if (process.platform === 'linux') return uninstallLinux()
  if (process.platform === 'win32') return uninstallWindows()
  throw new Error(`Unsupported platform for service uninstall: ${process.platform}`)
}

export async function serviceStatus(): Promise<string> {
  if (process.platform === 'darwin') {
    const pathExists = existsSync(launchAgentPath())
    const state = await tryExec('launchctl', ['print', `gui/${uid()}/${LABEL}`])
    return `launchd: ${pathExists ? launchAgentPath() : '(not installed)'} — ${state.ok ? 'loaded' : 'not loaded'}`
  }
  if (process.platform === 'linux') {
    const pathExists = existsSync(systemdUnitPath())
    const state = await tryExec('systemctl', ['--user', 'is-active', UNIT])
    return `systemd: ${pathExists ? systemdUnitPath() : '(not installed)'} — ${state.output || 'unknown'}`
  }
  if (process.platform === 'win32') {
    const state = await tryExec('schtasks', ['/Query', '/TN', TASK])
    return `schtasks: ${TASK} — ${state.ok ? 'registered' : 'not registered'}`
  }
  return `unsupported platform: ${process.platform}`
}
