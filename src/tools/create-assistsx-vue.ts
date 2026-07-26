/**
 * MCP tool: create_assistsx_vue — 返回本地脚手架命令说明，由 Agent 在本机执行
 *
 * 本工具不写盘、不 spawn。命令参照 create-assistsx-vue：
 * - 当前目录：npx create-assistsx-vue@latest --here
 * - 指定路径：npx create-assistsx-vue@latest <project-directory>
 */

import path from 'node:path'
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { errResult, okResult } from '../utils/mcp-response.js'

const CREATE_PACKAGE = 'create-assistsx-vue@latest'

const inputSchema = {
  location: z
    .enum(['here', 'path'])
    .optional()
    .describe(
      'Where the project should be created. ' +
        '"here" = existing directory (npx create-assistsx-vue@latest --here). ' +
        '"path" = new project directory (npx create-assistsx-vue@latest <dir>). ' +
        'If omitted, returns a choice guide — ask the user, then call again with location and absolute targetPath, ' +
        'or run the documented npx command yourself.',
    ),
  targetPath: z
    .string()
    .optional()
    .describe(
      'Absolute filesystem path. ' +
        'When location=here: directory to use as cwd for --here. ' +
        'When location=path: project directory to create (including folder name), e.g. /Users/me/apps/my-app. ' +
        'Required when location is set (to generate an exact shell command).',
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

/** 未指定 location：返回选择题与通用命令，供 Agent 询问用户或自行执行 */
function needsLocationChoice() {
  return {
    runLocally: true as const,
    needsUserChoice: true as const,
    question:
      'Where should the assistsx-vue project be created? Please choose one option.',
    options: [
      {
        value: 'here',
        label: 'Current project directory',
        description:
          'Scaffold into an existing directory (may already contain only .git / .gitignore / .DS_Store / Thumbs.db).',
        command: `npx --yes ${CREATE_PACKAGE} --here`,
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
        command: `npx --yes ${CREATE_PACKAGE} <absolute-project-directory>`,
        nextCall: {
          location: 'path',
          targetPath: '<absolute path including the new project folder name>',
        },
      },
    ],
    instruction:
      'This MCP tool never writes files. Ask the user to choose "here" or "path", then either: ' +
      '(1) call create_assistsx_vue again with location + absolute targetPath to get an exact command, or ' +
      '(2) run npx create-assistsx-vue@latest yourself in the local shell. Do not invent the path.',
  }
}

function needsTargetPath(location: 'here' | 'path') {
  if (location === 'here') {
    return {
      runLocally: true as const,
      needsUserChoice: true as const,
      question:
        'Please provide the absolute path of the directory to scaffold into (location=here).',
      exampleCommand: `cd <absolute-directory> && npx --yes ${CREATE_PACKAGE} --here`,
      nextCall: {
        location: 'here',
        targetPath: '<absolute path of the current project directory>',
      },
      instruction:
        'Ask the user for the absolute directory path, then call create_assistsx_vue again to get the exact command, ' +
        'or run the exampleCommand yourself after substituting the path.',
    }
  }
  return {
    runLocally: true as const,
    needsUserChoice: true as const,
    question:
      'Please provide the absolute path where the new project should be created, including the project folder name (location=path).',
    exampleCommand: `npx --yes ${CREATE_PACKAGE} <absolute-project-directory>`,
    nextCall: {
      location: 'path',
      targetPath: '<absolute path including the new project folder name>',
    },
    instruction:
      'Ask the user for the absolute project path, then call create_assistsx_vue again to get the exact command, ' +
      'or run the exampleCommand yourself after substituting the path.',
  }
}

/** 根据参数拼出 Agent 应在本机执行的命令（不执行） */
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
      instruction:
        'Run the shell commands above in the Agent local terminal (on the user machine). ' +
        'This MCP tool does not scaffold or install — execute the commands yourself, then continue with npm run dev.',
    }
  }

  const projectPath = targetPath
  const cwd = path.dirname(projectPath)
  const command = `npx --yes ${CREATE_PACKAGE} ${JSON.stringify(projectPath)}${skipFlag}`
  return {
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
    instruction:
      'Run the shell commands above in the Agent local terminal (on the user machine). ' +
      'Ensure the parent directory exists. This MCP tool does not scaffold or install — execute the commands yourself, then npm run dev.',
  }
}

export function registerCreateAssistsxVue(server: McpServer): void {
  server.registerTool(
    'create_assistsx_vue',
    {
      title: 'Create AssistsX Vue Project (command guide)',
      description:
        'Returns local shell instructions to scaffold a Vue 3 + Vite + TypeScript AssistsX app ' +
        'via create-assistsx-vue (assistsx-js, router examples, StepImpl samples). ' +
        'Does NOT write files or run npx — the Agent must execute the returned commands locally. ' +
        'Supports location=here (--here) or location=path (new folder). ' +
        'If location is omitted, returns a choice guide. Prefer absolute targetPath; do not invent paths.',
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
            runLocally: true as const,
            needsUserChoice: true as const,
            question:
              'targetPath must be an absolute filesystem path. Please provide an absolute path.',
            received: rawPath,
            nextCall: {
              location,
              targetPath: '<absolute path>',
              skipInstall: args.skipInstall,
            },
            instruction:
              'Ask the user for an absolute path, then call create_assistsx_vue again, ' +
              'or run: npx --yes create-assistsx-vue@latest <absolute-path> yourself.',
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
