FROM node:24-bookworm-slim AS builder

RUN npm install -g pnpm@12.15.0

WORKDIR /app

COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/contracts ./packages/contracts
COPY services/browser-manager ./services/browser-manager

RUN sed -i '/^overrides:/,$d' pnpm-workspace.yaml \
    && pnpm --filter @ai-browser/browser-manager... install --no-frozen-lockfile \
    && pnpm --filter @ai-browser/contracts build \
    && pnpm --filter @ai-browser/browser-manager build

FROM node:24-bookworm-slim AS runner

ENV NODE_ENV=production \
    BROWSER_MANAGER_PORT=3002

WORKDIR /app

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=builder /app/packages/contracts/node_modules ./packages/contracts/node_modules
COPY --from=builder /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=builder /app/services/browser-manager/package.json ./services/browser-manager/package.json
COPY --from=builder /app/services/browser-manager/node_modules ./services/browser-manager/node_modules
COPY --from=builder /app/services/browser-manager/dist ./services/browser-manager/dist

RUN chown -R node:node /app

USER node

EXPOSE 3002

HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3002/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "services/browser-manager/dist/server.js"]
