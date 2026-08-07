#!/usr/bin/env bash
# 将 assistsx-skills 同步到 embedded-skills/，供 MCP skill:// Resources 使用
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MCP_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
DEST="${MCP_ROOT}/embedded-skills"

# 默认：本仓 ../../assistsx-skills（与 projects-js/assists-mcp 相对）
DEFAULT_SKILLS_PATH="$(cd "$MCP_ROOT/../.." && pwd)/assistsx-skills"
SKILLS_PATH="${ASSISTSX_SKILLS_PATH:-$DEFAULT_SKILLS_PATH}"

if [[ ! -d "$SKILLS_PATH" ]]; then
  echo "错误: 找不到 assistsx-skills 目录: $SKILLS_PATH" >&2
  echo "请设置 ASSISTSX_SKILLS_PATH 指向 skill 仓根目录（含 skills/ 与 skills.config.json）" >&2
  exit 1
fi

if [[ ! -f "$SKILLS_PATH/skills.config.json" ]]; then
  echo "错误: 缺少 skills.config.json: $SKILLS_PATH/skills.config.json" >&2
  exit 1
fi

if [[ ! -d "$SKILLS_PATH/skills" ]]; then
  echo "错误: 缺少 skills/ 目录: $SKILLS_PATH/skills" >&2
  exit 1
fi

# 可选：同步前跑 skill 仓校验
if [[ "${ASSISTS_MCP_DOCS_CHECK:-1}" == "1" ]]; then
  if [[ -f "$SKILLS_PATH/package.json" ]]; then
    echo "[INFO] 运行 assistsx-skills skills:check ..."
    (
      cd "$SKILLS_PATH"
      if [[ -d node_modules ]]; then
        npm run skills:check
      else
        npm ci
        npm run skills:check
      fi
    )
  fi
fi

echo "[INFO] 同步 skills: $SKILLS_PATH -> $DEST"
rm -rf "$DEST"
mkdir -p "$DEST"
cp "$SKILLS_PATH/skills.config.json" "$DEST/skills.config.json"
cp -R "$SKILLS_PATH/skills" "$DEST/skills"

SKILL_COUNT="$(find "$DEST/skills" -type f -name 'SKILL.md' | wc -l | tr -d ' ')"
echo "[SUCCESS] 已同步 ${SKILL_COUNT} 个 SKILL.md 到 embedded-skills/"
