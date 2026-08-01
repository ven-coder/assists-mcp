#!/usr/bin/env bash
# 同步两套文档语料：assistsx-js-docs → embedded-docs/，assists-docs → embedded-assists-docs/
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo "[INFO] === sync assistsx-js-docs ==="
bash "$SCRIPT_DIR/sync-assistsx-js-docs.sh"

echo "[INFO] === sync assists-docs ==="
bash "$SCRIPT_DIR/sync-assists-docs.sh"

echo "[SUCCESS] 两套文档语料已同步"
