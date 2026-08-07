# assists-mcp — HTTP MCP Resource Server（多阶段，linux/amd64）
ARG DOCKER_HUB_MIRROR=swr.cn-north-4.myhuaweicloud.com/ddn-k8s/docker.io/library
FROM ${DOCKER_HUB_MIRROR}/node:18-alpine AS builder

WORKDIR /app

RUN sed -i 's/dl-cdn.alpinelinux.org/mirrors.aliyun.com/g' /etc/apk/repositories

COPY package.json package-lock.json ./
RUN npm config set registry https://registry.npmmirror.com && npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

ARG DOCKER_HUB_MIRROR=swr.cn-north-4.myhuaweicloud.com/ddn-k8s/docker.io/library
FROM ${DOCKER_HUB_MIRROR}/node:18-alpine

WORKDIR /app

ENV NODE_ENV=production
ENV TZ=Asia/Shanghai
ENV ASSISTS_MCP_HTTP_PORT=3100

RUN sed -i 's/dl-cdn.alpinelinux.org/mirrors.aliyun.com/g' /etc/apk/repositories \
    && apk add --no-cache tzdata \
    && cp /usr/share/zoneinfo/Asia/Shanghai /etc/localtime \
    && echo "Asia/Shanghai" > /etc/timezone

COPY package.json package-lock.json ./
RUN npm config set registry https://registry.npmmirror.com && npm ci --omit=dev

COPY --from=builder /app/dist ./dist
# 构建前须先 npm run docs:sync（见 build-push-aliyun.sh）
COPY embedded-docs ./embedded-docs
COPY embedded-assists-docs ./embedded-assists-docs
COPY embedded-assistsx-practices-docs ./embedded-assistsx-practices-docs
COPY embedded-skills ./embedded-skills

EXPOSE 3100

CMD ["node", "dist/index.js"]
