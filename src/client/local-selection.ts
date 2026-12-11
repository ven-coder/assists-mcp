import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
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

/** 读取显式保存的默认设备；只认 selection.json，不再按文件时间猜测。 */
export async function readSavedSelection(): Promise<string | undefined> {
  try {
    const data = JSON.parse(await readFile(selectionFile(), 'utf8')) as { deviceId?: unknown }
    if (typeof data.deviceId === 'string' && /^[a-f0-9]{64}$/.test(data.deviceId)) return data.deviceId
  } catch { /* 兼容尚未保存选择的旧版本 */ }
  return undefined
}
