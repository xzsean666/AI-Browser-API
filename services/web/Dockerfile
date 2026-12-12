FROM node:24-bookworm-slim AS builder

RUN npm install -g pnpm@12.15.0

WORKDIR /app

COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/contracts ./packages/contracts
COPY services/web ./services/web

ENV NEXT_TELEMETRY_DISABLED=1

RUN sed -i '/^overrides:/,$d' pnpm-workspace.yaml \
    && pnpm --filter @ai-browser/web... install --no-frozen-lockfile \
    && pnpm --filter @ai-browser/contracts build \
    && pnpm --filter @ai-browser/web build

FROM node:24-bookworm-slim AS runner

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

WORKDIR /app

COPY --from=builder /app/services/web/.next/standalone ./
COPY --from=builder /app/services/web/.next/static ./services/web/.next/static

RUN chown -R node:node /app

USER node

EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "services/web/server.js"]
