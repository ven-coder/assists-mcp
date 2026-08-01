#!/usr/bin/env bash
# 构建 linux/amd64 并推送到阿里云 ACR：assists/assists-mcp:<版本>
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

readonly ALIYUN_REGISTRY="crpi-yqabni7g6epq6jtl.cn-guangzhou.personal.cr.aliyuncs.com"
readonly IMAGE_REPO="${ALIYUN_REGISTRY}/assists/assists-mcp"
: "${PLATFORM:=linux/amd64}"
: "${DOCKER_HUB_MIRROR:=swr.cn-north-4.myhuaweicloud.com/ddn-k8s/docker.io/library}"

TAG="${1:-}"
if [[ -z "$TAG" ]]; then
  echo "用法: $0 <镜像版本号>   例如: $0 0.7.0" >&2
  exit 1
fi

FULL_IMAGE="${IMAGE_REPO}:${TAG}"

if ! docker info >/dev/null 2>&1; then
  if command -v colima >/dev/null 2>&1; then
    echo "[INFO] 启动 colima..."
    colima start
  fi
fi

if ! docker info >/dev/null 2>&1; then
  echo "错误: Docker 不可用" >&2
  exit 1
fi

BUILDER="ais-cross-build"
if ! docker buildx inspect "$BUILDER" >/dev/null 2>&1; then
  docker buildx create --name "$BUILDER" --driver docker-container --bootstrap --use
else
  docker buildx use "$BUILDER"
fi

echo "[INFO] 同步文档语料 (assistsx-js-docs + assists-docs) ..."
bash "$SCRIPT_DIR/scripts/sync-docs.sh"

echo "[INFO] 构建并推送: ${FULL_IMAGE} (${PLATFORM})"
docker buildx build \
  --platform "$PLATFORM" \
  --build-arg "DOCKER_HUB_MIRROR=${DOCKER_HUB_MIRROR}" \
  -t "$FULL_IMAGE" \
  --push \
  .

echo "[SUCCESS] 已推送: ${FULL_IMAGE}"
