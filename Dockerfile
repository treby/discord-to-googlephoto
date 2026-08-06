# syntax=docker/dockerfile:1
ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# devcontainer用ステージ（.devcontainer/devcontainer.json の build.target で参照）
# nodeユーザーでもグローバルインストールできるようnpm prefixをホーム配下へ向ける
FROM node:${NODE_VERSION}-bookworm AS dev
ENV NPM_CONFIG_PREFIX=/home/node/.npm-global
ENV PATH=/home/node/.npm-global/bin:$PATH

FROM node:${NODE_VERSION}-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
# "type": "module" の解決に package.json が必要
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Railwayのボリュームはroot所有でマウントされるため、非rootユーザーへは切り替えない
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD node -e 'fetch("http://127.0.0.1:"+(process.env.PORT||3000)+"/healthz").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))'
CMD ["node", "dist/index.js"]
