# syntax=docker/dockerfile:1
# WHIN-MKT API image. Build from the repository root:
#   docker build -f deploy/api.Dockerfile -t whin-mkt-api .
# Runs the API (dist/main.js) and also the one-off commands, from /app:
#   node scripts/migrate.ts                 (pnpm db:migrate)
#   node scripts/platform-create-admin.ts   (pnpm --filter @whin-mkt/api platform:create-admin)
# The scripts are TypeScript run by Node 24's built-in type stripping, so src/ and scripts/ ship too.

ARG NODE_IMAGE=node:24-trixie-slim

FROM ${NODE_IMAGE} AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable
WORKDIR /repo
# Lockfile and manifests first, so the install layer is cached between code changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @whin-mkt/api
COPY apps/api apps/api
# The API's type check includes test/cdp-sdk.e2e.test.ts, which imports the SDK source (M21-02).
COPY packages/cdp-sdk/src packages/cdp-sdk/src
# The API's type check also includes hub/sdk-conformance.test.ts, which imports the connector SDK source (M22-10).
COPY packages/connector-sdk/src packages/connector-sdk/src
RUN pnpm --filter @whin-mkt/api build
# Production dependencies only, in a self-contained folder (no workspace links: the API has none).
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter @whin-mkt/api --prod deploy --legacy /out \
 && rm -rf /out/dist /out/test /out/eval /out/coverage \
 && cp -r apps/api/dist /out/dist

FROM ${NODE_IMAGE} AS runtime
# Chromium prints the privacy-report PDFs (playwright-core drives it; PDF_CHROMIUM_PATH points at it).
# Noto fonts shape Arabic and Hindi. tini reaps Chromium's child processes.
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-noto-core fonts-noto-color-emoji tini ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=4200 \
    PDF_CHROMIUM_PATH=/usr/bin/chromium
WORKDIR /app
COPY --from=build --chown=node:node /out /app
USER node
EXPOSE 4200
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||4200)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/main.js"]
