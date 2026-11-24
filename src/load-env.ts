/**
 * 启动时加载项目根目录 .env（不覆盖已有 process.env，便于命令行/客户端环境覆盖）
 */

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

dotenv.config({ path: path.join(packageRoot, '.env'), quiet: true })
dotenv.config({ path: path.join(packageRoot, '.env.local'), override: false, quiet: true })
