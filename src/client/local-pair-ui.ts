import { spawn } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import QRCode from 'qrcode'
import { pairLocalDevice } from './local-pair.js'

let state: { status: 'idle' | 'waiting' | 'paired' | 'failed'; url?: string; error?: string; message?: string } = { status: 'idle' }
let running = false

function openBrowser(url: string): void {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32.exe' : 'xdg-open'
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url]
  const child = spawn(command, args, { detached: true, stdio: 'ignore' })
  child.on('error', () => undefined)
  child.unref()
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
}

function pageLanguage(header?: string): 'zh-CN' | 'en' {
  const preferences = (header || '').split(',').map((item, index) => {
    const [tag, ...params] = item.trim().split(';')
    const weight = params.map((param) => /^\s*q\s*=\s*([\d.]+)\s*$/i.exec(param)).find(Boolean)
    const quality = weight ? Number(weight[1]) : 1
    return { tag: tag.toLowerCase(), quality: Number.isFinite(quality) ? quality : 0, index }
  }).filter((item) => item.quality > 0 && item.quality <= 1)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)
  const match = preferences.find(({ tag }) => /^(zh|en)(-|$)/.test(tag))
  return match?.tag.startsWith('en') ? 'en' : 'zh-CN'
}

export function pairingStatus(): typeof state { return { ...state } }

export async function beginPairing(transport: 'adb' | 'lan'): Promise<typeof state> {
  if (running) throw new Error('A pairing session is already running.')
  running = true
  let page: Server | undefined
  let resolveReady!: () => void
  let rejectReady!: (error: unknown) => void
  const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject })
  void pairLocalDevice(transport, async (code) => {
    const svg = await QRCode.toString(code, { type: 'svg', errorCorrectionLevel: 'M' })
    page = createServer((req, res) => {
      const addr = page?.address()
      const allowedHost = addr && typeof addr !== 'string' ? `127.0.0.1:${addr.port}` : ''
      if (req.method !== 'GET' || req.url !== '/' || req.headers.host !== allowedHost ||
          (req.headers.origin && req.headers.origin !== `http://${allowedHost}`)) {
        res.writeHead(403).end(); return
      }
      const language = pageLanguage(req.headers['accept-language'])
      const labels = language === 'en'
        ? { title: 'Assists MCP pairing', prompt: 'Scan this code in AssistsX, or copy the pairing data into the app.', manual: 'Manual pairing data' }
        : { title: 'Assists MCP 配对', prompt: '请在 AssistsX 中扫描二维码，或复制配对信息到手机 App。', manual: '手动配对信息' }
      const html = `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${labels.title}</title><style>body{font-family:sans-serif;max-width:640px;margin:3rem auto;padding:1rem}svg{width:min(100%,420px)}pre{white-space:pre-wrap;word-break:break-all}</style></head><body><h1>${labels.title}</h1><p>${labels.prompt}</p>${svg}<details><summary>${labels.manual}</summary><pre>${escapeHtml(code)}</pre></details></body></html>`
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
        'content-language': language, 'vary': 'Accept-Language',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'x-content-type-options': 'nosniff' }).end(html)
    })
    await new Promise<void>((resolve, reject) => page!.once('error', reject).listen(0, '127.0.0.1', resolve))
    const address = page.address()
    if (!address || typeof address === 'string') throw new Error('Unable to open pairing page.')
    const url = `http://127.0.0.1:${address.port}/`
    state = { status: 'waiting', url }
    openBrowser(url)
    resolveReady()
  }).then(() => { state = { status: 'paired', ...(process.env.ASSISTS_MCP_DEVICE_ID?.trim() || process.env.ASSISTS_MCP_DEVICE_CONFIG?.trim() ? { message: 'Explicit device configuration takes precedence over the paired device.' } : {}) } }, (error: unknown) => {
    state = { status: 'failed', error: error instanceof Error ? error.message : String(error) }
    rejectReady(error)
  }).finally(() => { running = false; page?.close() })
  await ready
  return pairingStatus()
}
