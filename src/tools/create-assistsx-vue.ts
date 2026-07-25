/**
 * MCP tool: create_assistsx_vue — 用 create-assistsx-vue 脚手架创建 Vue AssistsX 项目
 *
 * 命令参照 create-assistsx-vue README：
 * - 当前目录：npx create-assistsx-vue@latest --here
 * - 指定路径：npx create-assistsx-vue@latest <project-directory>
 */

import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { isHttpTransport } from '../config.js'
import { errResult, okResult } from '../utils/mcp-response.js'

const CREATE_PACKAGE = 'create-assistsx-vue@latest'

const inputSchema = {
  location: z
    .enum(['here', 'path'])
    .optional()
    .describe(
      'Where to scaffold the project. ' +
        '"here" = scaffold into an existing directory (npx create-assistsx-vue@latest --here). ' +
        '"path" = create a new project directory (npx create-assistsx-vue@latest <dir>). ' +
        'If omitted, returns a choice question — ask the user, then call again with location set.',
    ),
  targetPath: z
    .string()
    .optional()
    .describe(
      'Absolute filesystem path. ' +
        'When location=here: the directory to scaffold into (used as cwd for --here). ' +
        'When location=path: the project directory to create (including folder name), e.g. /Users/me/apps/my-app. ' +
        'Required when location is set.',
    ),
  skipInstall: z
    .boolean()
    .optional()
    .describe(
      'If true, pass --skip-install (copy template only; run npm install yourself). Default: false.',
    ),
}

export type CreateAssistsxVueArgs = {
  location?: 'here' | 'path'
  targetPath?: string
  skipInstall?: boolean
}

type RunResult = {
  code: number
  stdout: string
  stderr: string
}

function isAbsolutePath(p: string): boolean {
  return path.isAbsolute(p)
}

/** 未指定 location 时返回选择题，供 Agent 询问用户后再调用 */
function needsLocationChoice() {
  return {
    needsUserChoice: true as const,
    question:
      'Where should the assistsx-vue project be created? Please choose one option.',
    options: [
      {
        value: 'here',
        label: 'Current project directory',
        description:
          'Scaffold into an existing directory (may already contain only .git / .gitignore / .DS_Store / Thumbs.db).',
        command: 'npx create-assistsx-vue@latest --here',
        nextCall: {
          location: 'here',
          targetPath: '<absolute path of the current project directory>',
        },
      },
      {
        value: 'path',
        label: 'Specified path (new folder)',
        description:
          'Create a new project folder at the given absolute path (folder name becomes the package name).',
        command: 'npx create-assistsx-vue@latest <project-directory>',
        nextCall: {
          location: 'path',
          targetPath: '<absolute path including the new project folder name>',
        },
      },
    ],
    instruction:
      'Ask the user to choose "here" or "path". After they answer, call create_assistsx_vue again with location and an absolute targetPath. Do not guess the path.',
  }
}

function needsTargetPath(location: 'here' | 'path') {
  if (location === 'here') {
    return {
      needsUserChoice: true as const,
      question:
        'Please provide the absolute path of the current project directory to scaffold into (location=here).',
      nextCall: {
        location: 'here',
        targetPath: '<absolute path of the current project directory>',
      },
      instruction:
        'Ask the user for the absolute directory path, then call create_assistsx_vue again.',
    }
  }
  return {
    needsUserChoice: true as const,
    question:
      'Please provide the absolute path where the new project should be created, including the project folder name (location=path).',
    nextCall: {
      location: 'path',
      targetPath: '<absolute path including the new project folder name>',
    },
    instruction:
      'Ask the user for the absolute project path, then call create_assistsx_vue again.',
  }
}

function runNpx(args: string[], cwd: string): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const isWin = process.platform === 'win32'
    const cmd = isWin ? 'npx.cmd' : 'npx'
    const child = spawn(cmd, args, {
      cwd,
      env: process.env,
      shell: isWin,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer | string) => {
      stdout += String(chunk)
    })
    child.stderr.on('data', (chunk: Buffer | string) => {
      stderr += String(chunk)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      resolve({ code: code ?? 1, stdout, stderr })
    })
  })
}

/**
 * 支持通过环境变量 CREATE_ASSISTSX_VUE_BIN 指向本地 cli.mjs，便于未发布时联调。
 * 未设置时使用 npx create-assistsx-vue@latest。
 */
async function runScaffold(options: {
  location: 'here' | 'path'
  targetPath: string
  skipInstall: boolean
}): Promise<RunResult & { command: string; cwd: string; projectPath: string }> {
  const { location, targetPath, skipInstall } = options
  const localBin = process.env.CREATE_ASSISTSX_VUE_BIN?.trim()

  if (location === 'here') {
    const cwd = targetPath
    // --here 要求工作目录已存在
    await mkdir(cwd, { recursive: true })
    const args = localBin
      ? [localBin, '--here']
      : ['--yes', CREATE_PACKAGE, '--here']
    if (skipInstall) args.push('--skip-install')
    const command = localBin
      ? `node ${args.join(' ')}`
      : `npx ${args.join(' ')}`
    const result = localBin
      ? await runNode(args, cwd)
      : await runNpx(args, cwd)
    return { ...result, command, cwd, projectPath: cwd }
  }

  // location=path：把绝对路径传给脚手架；父目录必须先存在，否则 spawn cwd 会 ENOENT
  const projectPath = targetPath
  const cwd = path.dirname(projectPath)
  await mkdir(cwd, { recursive: true })
  const args = localBin
    ? [localBin, projectPath]
    : ['--yes', CREATE_PACKAGE, projectPath]
  if (skipInstall) args.push('--skip-install')
  const command = localBin
    ? `node ${args.join(' ')}`
    : `npx ${args.join(' ')}`
  const result = localBin
    ? await runNode(args, cwd)
    : await runNpx(args, cwd)
  return { ...result, command, cwd, projectPath }
}

function runNode(args: string[], cwd: string): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd,
      env: process.env,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer | string) => {
      stdout += String(chunk)
    })
    child.stderr.on('data', (chunk: Buffer | string) => {
      stderr += String(chunk)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      resolve({ code: code ?? 1, stdout, stderr })
    })
  })
}

export function registerCreateAssistsxVue(server: McpServer): void {
  server.registerTool(
    'create_assistsx_vue',
    {
      title: 'Create AssistsX Vue Project',
      description:
        'Scaffold a Vue 3 + Vite + TypeScript AssistsX app via create-assistsx-vue ' +
        '(assistsx-js, router examples, StepImpl samples). ' +
        'Supports location=here (current directory with --here) or location=path (new folder). ' +
        'If location is omitted, returns a choice question — ask the user, then call again with ' +
        'location and absolute targetPath. Do not invent the path.',
      inputSchema,
    },
    async (args: CreateAssistsxVueArgs) => {
      try {
        if (isHttpTransport()) {
          return errResult(
            new Error(
              'create_assistsx_vue is disabled when ASSISTS_MCP_TRANSPORT=http (public/remote MCP). ' +
                'Run assists-mcp locally with stdio transport to scaffold projects on disk.',
            ),
          )
        }

        const location = args.location
        if (!location) {
          return okResult(needsLocationChoice())
        }

        const rawPath = args.targetPath?.trim()
        if (!rawPath) {
          return okResult(needsTargetPath(location))
        }

        if (!isAbsolutePath(rawPath)) {
          return okResult({
            needsUserChoice: true,
            question:
              'targetPath must be an absolute filesystem path. Please provide an absolute path.',
            received: rawPath,
            nextCall: {
              location,
              targetPath: '<absolute path>',
              skipInstall: args.skipInstall,
            },
            instruction:
              'Ask the user for an absolute path, then call create_assistsx_vue again.',
          })
        }

        const targetPath = path.resolve(rawPath)
        const skipInstall = args.skipInstall === true

        const result = await runScaffold({
          location,
          targetPath,
          skipInstall,
        })

        if (result.code !== 0) {
          return errResult(
            new Error(
              [
                `create-assistsx-vue failed (exit ${result.code}).`,
                `command: ${result.command}`,
                `cwd: ${result.cwd}`,
                result.stderr.trim() || result.stdout.trim() || '(no output)',
              ].join('\n'),
            ),
          )
        }

        return okResult({
          ok: true,
          location,
          projectPath: result.projectPath,
          command: result.command,
          cwd: result.cwd,
          skipInstall,
          stdout: result.stdout.trim() || undefined,
          nextSteps: [
            ...(location === 'path' ? [`cd ${result.projectPath}`] : []),
            skipInstall ? 'npm install' : undefined,
            'npm run dev',
          ].filter(Boolean),
        })
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
