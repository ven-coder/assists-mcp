import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export type AdbDevice = { serial: string; state: string }

export function parseAdbDevices(output: string): AdbDevice[] {
  return output.split(/\r?\n/).slice(1).flatMap((line) => {
    const match = /^([^\s]+)\s+(\S+)/.exec(line.trim())
    return match ? [{ serial: match[1], state: match[2] }] : []
  })
}

async function adb(args: string[]): Promise<string> {
  try {
    const result = await execFileAsync('adb', args, { timeout: 15_000, maxBuffer: 1024 * 1024 })
    return result.stdout.trim()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('ADB not found. Install Android SDK Platform Tools and add adb to PATH.')
    }
    throw new Error(`ADB failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export async function listAdbDevices(): Promise<AdbDevice[]> {
  return parseAdbDevices(await adb(['devices']))
}

export async function selectAdbDevice(serial?: string): Promise<AdbDevice> {
  const devices = await listAdbDevices()
  if (serial) {
    const selected = devices.find((device) => device.serial === serial)
    if (!selected) throw new Error(`ADB device not found: ${serial}`)
    if (selected.state !== 'device') throw new Error(`ADB device ${serial} is ${selected.state}; check its authorization and connection.`)
    return selected
  }
  const ready = devices.filter((device) => device.state === 'device')
  if (ready.length > 1) throw new Error('Multiple ADB devices found; set ASSISTS_MCP_ADB_SERIAL to select one.')
  if (!ready.length) {
    const unavailable = devices.map((device) => `${device.serial} (${device.state})`).join(', ')
    throw new Error(unavailable ? `No authorized ADB device: ${unavailable}` : 'No ADB device found. Connect a device and enable USB debugging.')
  }
  return ready[0]
}

export async function forwardAdbPort(serial: string, remotePort: number): Promise<{ port: number; close: () => Promise<void> }> {
  if (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535) throw new Error('Invalid device port')
  const output = await adb(['-s', serial, 'forward', 'tcp:0', `tcp:${remotePort}`])
  const port = Number(output)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ADB did not return an allocated port')
  let closed = false
  return { port, close: async () => {
    if (closed) return
    await adb(['-s', serial, 'forward', '--remove', `tcp:${port}`])
    closed = true
  } }
}

export async function reverseAdbPort(serial: string, hostPort: number): Promise<{ port: number; close: () => Promise<void> }> {
  const port = Number(await adb(['-s', serial, 'reverse', 'tcp:0', `tcp:${hostPort}`]))
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ADB did not return an allocated reverse port')
  return { port, close: () => adb(['-s', serial, 'reverse', '--remove', `tcp:${port}`]).then(() => undefined) }
}
