# ADR-0001: Technology stack

- Status: **Proposed** — to be accepted in story M00-02
- Date: 1 Dec 2026

## Context

WHIN-MKT must look and behave like WHIN-Finance, share sign-in and the Inbox, and exchange data with Finance and CRM. WHIN-Finance's front end uses React and the `@whinora/whin-ui` package (`packages/whin-ui` in the Finance repository); the design kit in `design/` is the same look as plain CSS.

## Decision (proposed)

| Layer | Choice | Why |
| --- | --- | --- |
| Front end | React + TypeScript + Vite, `@whinora/whin-ui`, Lucide icons | Same components as Finance; no visual drift |
| API | Node.js (TypeScript) — **use the same framework as WHIN-Finance** | One team, shared libraries |
| Database | PostgreSQL (per-region clusters); row-level tenant isolation | Relational data, JSONB for flexible fields |
| Events / journeys | Durable workflow engine (e.g. Temporal) + queue | Journeys must never lose or double-send |
| Analytics | Columnar store (e.g. ClickHouse) fed from events | Fast funnels and attribution |
| Files | S3-compatible object storage per region | Assets, imports, exports |
| AI | AI gateway service in front of model providers; agent runtime with tool registry; MCP server | Control, metering, guardrails |
| Hosting | India region and UAE region; containers | Data residency |

## Local development (now)

Until M00-02 is done, the repo runs with **Node 22 only and no installs**: `server/` uses Node's built-in `http` and `node:sqlite`; `apps/web/public` uses the WHIN kit CSS. This keeps every story runnable on localhost from day one. M00-02 replaces this with the accepted stack and keeps `npm start` as the single entry point.

## To confirm with the owner

1. WHIN-Finance's API framework and database, so WHIN-MKT matches.
2. Hosting provider for India and UAE.
3. Whether `@whinora/whin-ui` can be consumed as a package from this repo.
