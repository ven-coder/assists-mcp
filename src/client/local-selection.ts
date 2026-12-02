import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

const directory = () => path.join(homedir(), '.config', 'assists-mcp', 'devices')
const selectionFile = () => path.join(directory(), 'selection.json')

export async function saveSelection(id: string): Promise<void> {
  await mkdir(directory(), { recursive: true, mode: 0o700 })
  const file = selectionFile()
  const temp = `${file}.${randomBytes(8).toString('hex')}.tmp`
  await writeFile(temp, JSON.stringify({ deviceId: id }), { mode: 0o600, flag: 'wx' })
  await rename(temp, file)
}

export async function selectedDevice(files: string[]): Promise<string | undefined> {
  try {
    const data = JSON.parse(await readFile(selectionFile(), 'utf8')) as { deviceId?: unknown }
    if (typeof data.deviceId === 'string' && /^[a-f0-9]{64}$/.test(data.deviceId)) return data.deviceId
  } catch { /* 兼容尚未保存选择的旧版本 */ }
  const candidates = await Promise.all(files.map(async (file) => ({ file, time: (await stat(file)).mtimeMs })))
  candidates.sort ( (a, b) => b.time - a.time || a.file.localeCompare(b.file))
  const match = candidates[0] && /^([a-f0-9]{64})-(?:adb|lan)\.json$/.exec(path.basename(candidates[0].file))
  return match?.[1]
}
