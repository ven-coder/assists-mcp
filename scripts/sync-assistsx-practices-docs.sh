#!/usr/bin/env bash
# 将 assistsx-practices-docs 同步到 embedded-assistsx-practices-docs/，供 MCP Resources 使用
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MCP_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
DEST="${MCP_ROOT}/embedded-assistsx-practices-docs"

# 默认：本仓 ../../assistsx-practices-docs（与 projects-js/assists-mcp 相对）
DEFAULT_DOCS_PATH="$(cd "$MCP_ROOT/../.." && pwd)/assistsx-practices-docs"
DOCS_PATH="${ASSISTSX_PRACTICES_DOCS_PATH:-$DEFAULT_DOCS_PATH}"

if [[ ! -d "$DOCS_PATH" ]]; then
  echo "错误: 找不到 assistsx-practices-docs 目录: $DOCS_PATH" >&2
  echo "请设置 ASSISTSX_PRACTICES_DOCS_PATH 指向文档仓根目录（含 docs/ 与 docs.config.json）" >&2
  exit 1
fi

if [[ ! -f "$DOCS_PATH/docs.config.json" ]]; then
  echo "错误: 缺少 docs.config.json: $DOCS_PATH/docs.config.json" >&2
  exit 1
fi

if [[ ! -d "$DOCS_PATH/docs" ]]; then
  echo "错误: 缺少 docs/ 目录: $DOCS_PATH/docs" >&2
  exit 1
fi

# 可选：同步前跑文档仓校验
if [[ "${ASSISTS_MCP_DOCS_CHECK:-1}" == "1" ]]; then
  if [[ -f "$DOCS_PATH/package.json" ]]; then
    echo "[INFO] 运行 assistsx-practices-docs docs:check ..."
    (
      cd "$DOCS_PATH"
      if [[ -d node_modules ]]; then
        npm run docs:check
      else
        npm ci
        npm run docs:check
      fi
    )
  fi
fi

echo "[INFO] 同步文档: $DOCS_PATH -> $DEST"
rm -rf "$DEST"
mkdir -p "$DEST"
cp "$DOCS_PATH/docs.config.json" "$DEST/docs.config.json"
cp -R "$DOCS_PATH/docs" "$DEST/docs"

DOC_COUNT="$(find "$DEST/docs" -type f -name '*.md' | wc -l | tr -d ' ')"
echo "[SUCCESS] 已同步 ${DOC_COUNT} 篇 Markdown 到 embedded-assistsx-practices-docs/"
