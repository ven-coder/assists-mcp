#!/usr/bin/env bash
# 同步三套文档语料：assistsx-js-docs / assists-docs / assistsx-practices-docs
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo "[INFO] === sync assistsx-js-docs ==="
bash "$SCRIPT_DIR/sync-assistsx-js-docs.sh"

echo "[INFO] === sync assists-docs ==="
bash "$SCRIPT_DIR/sync-assists-docs.sh"

echo "[INFO] === sync assistsx-practices-docs ==="
bash "$SCRIPT_DIR/sync-assistsx-practices-docs.sh"

echo "[SUCCESS] 三套文档语料已同步"
