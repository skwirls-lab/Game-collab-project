# Game server image. Build context is the repository root, because the server bundles packages/shared.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY packages/client/package.json packages/client/
COPY packages/headless/package.json packages/headless/
RUN npm ci --ignore-scripts
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/server packages/server
RUN npm run build -w @game/server

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/packages/server/dist/server.cjs ./server.cjs
USER node
EXPOSE 8080
CMD ["node", "server.cjs"]
