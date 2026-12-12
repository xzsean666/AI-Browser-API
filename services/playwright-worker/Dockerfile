FROM node:24-bookworm-slim AS builder

RUN npm install -g pnpm@12.15.0

WORKDIR /app

COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/contracts ./packages/contracts
COPY services/playwright-worker ./services/playwright-worker

RUN sed -i '/^overrides:/,$d' pnpm-workspace.yaml \
    && pnpm --filter @ai-browser/playwright-worker... install --no-frozen-lockfile \
    && pnpm --filter @ai-browser/contracts build \
    && pnpm --filter @ai-browser/playwright-worker build

FROM node:24-bookworm-slim AS runner

ENV NODE_ENV=production \
    PLAYWRIGHT_WORKER_PORT=3003 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

WORKDIR /app

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=builder /app/packages/contracts/node_modules ./packages/contracts/node_modules
COPY --from=builder /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=builder /app/services/playwright-worker/package.json ./services/playwright-worker/package.json
COPY --from=builder /app/services/playwright-worker/node_modules ./services/playwright-worker/node_modules
COPY --from=builder /app/services/playwright-worker/dist ./services/playwright-worker/dist

RUN chown -R node:node /app

USER node

EXPOSE 3003

HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3003/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "services/playwright-worker/dist/server.js"]
