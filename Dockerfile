# One image for all Finoryt processes (api, worker, bot, web, migrations); the command differs per service.
FROM node:24-bookworm-slim AS build
ENV NEXT_TELEMETRY_DISABLED=1 CI=1
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/* \
 && corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build

FROM node:24-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
# openssl: Prisma schema engine (migrations); no telemetry, no build tools in the runtime image.
# python3 + pyarrow: the only reader for Bybit EU Tax API reports (ORC, Snappy), see ADR-0012 (revised 2026-12-03).
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates python3 python3-venv && rm -rf /var/lib/apt/lists/* \
 && python3 -m venv /opt/orc && /opt/orc/bin/pip install --no-cache-dir pyarrow==26.0.1 \
 && corepack enable
ENV BYBIT_ORC_PYTHON=/opt/orc/bin/python
WORKDIR /app
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 3000 3001
CMD ["node", "apps/api/dist/main.js"]
