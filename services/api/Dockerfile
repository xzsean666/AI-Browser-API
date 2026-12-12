FROM node:24-bookworm-slim AS builder

RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g pnpm@12.15.0

WORKDIR /app

COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/contracts ./packages/contracts
COPY services/api ./services/api

# Remove host-local override inside container build so kvdb-sdk is fetched from locked Git commit
RUN git config --global http.version HTTP/1.1 \
    && sed -i '/^overrides:/,$d' pnpm-workspace.yaml \
    && pnpm --filter @ai-browser/api... install --no-frozen-lockfile \
    && pnpm --filter @ai-browser/contracts build \
    && pnpm --filter @ai-browser/api build

FROM node:24-bookworm-slim AS runner

ENV NODE_ENV=production \
    API_PORT=3001 \
    ENGINES_CONFIG_PATH=/app/config/engines.yml

WORKDIR /app

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=builder /app/packages/contracts/node_modules ./packages/contracts/node_modules
COPY --from=builder /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=builder /app/services/api/package.json ./services/api/package.json
COPY --from=builder /app/services/api/node_modules ./services/api/node_modules
COPY --from=builder /app/services/api/dist ./services/api/dist
COPY config/engines.yml /app/config/engines.yml

RUN mkdir -p /data/kvdb && chown -R node:node /app /data/kvdb

USER node

EXPOSE 3001

HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "services/api/dist/main.js"]
