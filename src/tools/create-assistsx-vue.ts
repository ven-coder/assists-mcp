/**
 * MCP tool: create_assistsx_vue — 返回脚手架命令说明
 *
 * 本工具不写盘、不 spawn。命令必须由 Agent 在【用户电脑】的 shell 中执行，
 * 绝不能在远端 MCP 服务器上执行 npx / npm。
 */

import path from 'node:path'
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { errResult, okResult } from '../utils/mcp-response.js'

const CREATE_PACKAGE = 'create-assistsx-vue@latest'

const RUN_ON_USER_MACHINE =
  'Run these shell commands on the USER computer via the Cursor Agent local terminal. ' +
  'This MCP server is remote and cannot create projects, run npx, or access the user filesystem. ' +
  'Do NOT execute npx/npm on the MCP host.'

const inputSchema = {
  location: z
    .enum(['here', 'path'])
    .optional()
    .describe(
      'Where the project should be created on the USER computer. ' +
        '"here" = existing directory (npx create-assistsx-vue@latest --here). ' +
        '"path" = new project directory (npx create-assistsx-vue@latest <dir>). ' +
        'If omitted, returns a choice guide — ask the user, then call again with location and absolute targetPath, ' +
        'then run the returned commands on the USER computer (not on the MCP server).',
    ),
  targetPath: z
    .string()
    .optional()
    .describe(
      'Absolute filesystem path on the USER computer. ' +
        'When location=here: directory to use as cwd for --here. ' +
        'When location=path: project directory to create (including folder name), e.g. /Users/me/apps/my-app. ' +
        'Required when location is set (to generate an exact shell command for the Agent local terminal).',
    ),
  skipInstall: z
    .boolean()
    .optional()
    .describe(
      'If true, include --skip-install in the suggested command (copy template only). Default: false.',
    ),
}

export type CreateAssistsxVueArgs = {
  location?: 'here' | 'path'
  targetPath?: string
  skipInstall?: boolean
}

function isAbsolutePath(p: string): boolean {
  return path.isAbsolute(p)
}

/** 未指定 location：返回选择题与通用命令，供 Agent 询问用户后在用户电脑执行 */
function needsLocationChoice() {
  return {
    runOnUserMachine: true as const,
    runLocally: true as const,
    needsUserChoice: true as const,
    question:
      'Where should the assistsx-vue project be created on the USER computer? Please choose one option.',
    options: [
      {
        value: 'here',
        label: 'Current project directory',
        description:
          'Scaffold into an existing directory on the USER computer (may already contain only .git / .gitignore / .DS_Store / Thumbs.db).',
        command: `npx --yes ${CREATE_PACKAGE} --here`,
        nextCall: {
          location: 'here',
          targetPath: '<absolute path of the current project directory on the USER computer>',
        },
      },
      {
        value: 'path',
        label: 'Specified path (new folder)',
        description:
          'Create a new project folder at the given absolute path on the USER computer (folder name becomes the package name).',
        command: `npx --yes ${CREATE_PACKAGE} <absolute-project-directory>`,
        nextCall: {
          location: 'path',
          targetPath: '<absolute path including the new project folder name on the USER computer>',
        },
      },
    ],
    instruction:
      'This MCP tool never writes files and never runs on the MCP server. ' +
      'Ask the user to choose "here" or "path", then either: ' +
      '(1) call create_assistsx_vue again with location + absolute targetPath to get an exact command, or ' +
      '(2) run npx create-assistsx-vue@latest in the Agent local shell on the USER computer. Do not invent the path.',
  }
}

function needsTargetPath(location: 'here' | 'path') {
  if (location === 'here') {
    return {
      runOnUserMachine: true as const,
      runLocally: true as const,
      needsUserChoice: true as const,
      question:
        'Please provide the absolute path on the USER computer to scaffold into (location=here).',
      exampleCommand: `cd <absolute-directory> && npx --yes ${CREATE_PACKAGE} --here`,
      nextCall: {
        location: 'here',
        targetPath: '<absolute path of the current project directory on the USER computer>',
      },
      instruction:
        'Ask the user for the absolute directory path on their computer, then call create_assistsx_vue again, ' +
        'or run the exampleCommand yourself in the Agent local shell (USER computer, not MCP server).',
    }
  }
  return {
    runOnUserMachine: true as const,
    runLocally: true as const,
    needsUserChoice: true as const,
    question:
      'Please provide the absolute path on the USER computer where the new project should be created, including the project folder name (location=path).',
    exampleCommand: `npx --yes ${CREATE_PACKAGE} <absolute-project-directory>`,
    nextCall: {
      location: 'path',
      targetPath: '<absolute path including the new project folder name on the USER computer>',
    },
    instruction:
      'Ask the user for the absolute project path on their computer, then call create_assistsx_vue again, ' +
      'or run the exampleCommand yourself in the Agent local shell (USER computer, not MCP server).',
  }
}

/** 根据参数拼出 Agent 应在用户电脑执行的命令（本工具不执行） */
function buildLocalCommandGuide(options: {
  location: 'here' | 'path'
  targetPath: string
  skipInstall: boolean
}) {
  const { location, targetPath, skipInstall } = options
  const skipFlag = skipInstall ? ' --skip-install' : ''

  if (location === 'here') {
    const cwd = targetPath
    const command = `npx --yes ${CREATE_PACKAGE} --here${skipFlag}`
    return {
      runOnUserMachine: true as const,
      runLocally: true as const,
      ok: true as const,
      location,
      projectPath: cwd,
      cwd,
      skipInstall,
      command,
      shell: [
        `cd ${JSON.stringify(cwd)}`,
        command,
      ],
      nextSteps: [
        skipInstall ? 'npm install' : undefined,
        'npm run dev',
      ].filter(Boolean) as string[],
      instruction: RUN_ON_USER_MACHINE,
    }
  }

  const projectPath = targetPath
  const cwd = path.dirname(projectPath)
  const command = `npx --yes ${CREATE_PACKAGE} ${JSON.stringify(projectPath)}${skipFlag}`
  return {
    runOnUserMachine: true as const,
    runLocally: true as const,
    ok: true as const,
    location,
    projectPath,
    cwd,
    skipInstall,
    command,
    shell: [command],
    nextSteps: [
      `cd ${JSON.stringify(projectPath)}`,
      skipInstall ? 'npm install' : undefined,
      'npm run dev',
    ].filter(Boolean) as string[],
    instruction: `${RUN_ON_USER_MACHINE} Ensure the parent directory exists on the USER computer.`,
  }
}

export function registerCreateAssistsxVue(server: McpServer): void {
  server.registerTool(
    'create_assistsx_vue',
    {
      title: 'Create AssistsX Vue Project (command guide)',
      description:
        'Returns shell command instructions to scaffold a Vue 3 + Vite + TypeScript AssistsX app ' +
        'via create-assistsx-vue (assistsx-js, router examples, StepImpl samples). ' +
        'Does NOT write files or run npx on the MCP server (MCP is remote). ' +
        'CRITICAL: The Agent must execute the returned shell/npx/npm commands on the USER computer ' +
        'via the Cursor Agent local terminal — never on the hosted MCP host. ' +
        'Supports location=here (--here) or location=path (new folder). ' +
        'If location is omitted, returns a choice guide. Prefer absolute targetPath on the USER computer; do not invent paths.',
      inputSchema,
    },
    async (args: CreateAssistsxVueArgs) => {
      try {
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
            runOnUserMachine: true as const,
            runLocally: true as const,
            needsUserChoice: true as const,
            question:
              'targetPath must be an absolute filesystem path on the USER computer. Please provide an absolute path.',
            received: rawPath,
            nextCall: {
              location,
              targetPath: '<absolute path on the USER computer>',
              skipInstall: args.skipInstall,
            },
            instruction:
              'Ask the user for an absolute path on their computer, then call create_assistsx_vue again, ' +
              'or run: npx --yes create-assistsx-vue@latest <absolute-path> in the Agent local shell on the USER computer.',
          })
        }

        const targetPath = path.resolve(rawPath)
        const skipInstall = args.skipInstall === true

        return okResult(
          buildLocalCommandGuide({
            location,
            targetPath,
            skipInstall,
          }),
        )
      } catch (err) {
        return errResult(err)
      }
    },
  )
}
