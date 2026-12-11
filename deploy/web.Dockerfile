# syntax=docker/dockerfile:1
# WHIN-MKT web image (Next.js production server). Build from the repository root:
#   docker build -f deploy/web.Dockerfile -t whin-mkt-web .
# Nothing is baked in at build time: the web app uses no NEXT_PUBLIC_* settings and reads API_URL,
# PILOT_MODE, WEB_ORIGIN, INTERNAL_PROXY_SECRET… from the environment when it runs.

ARG NODE_IMAGE=node:24-trixie-slim

FROM ${NODE_IMAGE} AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages/whin-ui/package.json packages/whin-ui/package.json
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @whin-mkt/web...
COPY packages/whin-ui packages/whin-ui
COPY apps/web apps/web
# next build type-checks the whole app, tests included; one test reads the API's country packs.
COPY apps/api/src/modules/country-packs/packs apps/api/src/modules/country-packs/packs
# NEXT_OUTPUT=standalone: next.config.ts then writes .next/standalone (server.js + traced files).
RUN NODE_ENV=production NEXT_OUTPUT=standalone pnpm --filter @whin-mkt/web build

FROM ${NODE_IMAGE} AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends tini && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3200
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
# Standalone output leaves out public/: it holds the website SDK served at /sdk/whin-cdp.js (M21-02).
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3200
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3200)+'/sign-in',{redirect:'manual'}).then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/web/server.js"]
