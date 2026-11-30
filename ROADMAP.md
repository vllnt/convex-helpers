# Roadmap — @vllnt/convex-helpers

> The host-`ctx` / pure-function complement of the vllnt Convex component fleet — every cross-cutting Convex boilerplate that needs no sandboxed state, with stateful concerns deferred to components.

**Now:** `first-release` and `absorb-convex-mcp` (0.1.0, 0.2.0 and 0.3.0 are published; the open items below remain)
**Last updated:** 2026-11-30

> **Design (first principles):** a helper may hold only PURE functions or host-`ctx` glue;
> the instant a capability needs its own sandboxed state (a table, a cron, isolation) it is a
> **component**, not a helper. So this library is the COMPLEMENT of the component fleet — not a
> wholesale clone of the official `convex-helpers` (a pre-component grab-bag, half of which has
> since graduated into `@convex-dev/*` components we are required to consume, not rebuild). Where it
> matches upstream (`./builders`, `./validators` and the planned table-stakes modules) it is an
> API-compatible re-implementation (see NOTICE). The edge is the gap-fillers official ignores;
> stateful concerns are Non-goals (see bottom).

## foundation [DONE]

**Goal:** Stand up the type-B package at the Universal standard with the function-boundary builder every other primitive composes onto.
**Exit criteria:** `@vllnt/convex-helpers` builds, lints, and typechecks green at 100% coverage; `./builders` is published; the package is named `@vllnt/convex-helpers` (not the stub `@vllnt/convex`).

- [x] foundation.1 Scaffold the type-B package structure to the Universal standard (#1, #2)
- [x] foundation.2 Reconcile the package name `@vllnt/convex` → `@vllnt/convex-helpers` (README, `package.json`, exports map)
- [x] foundation.3 Ship `./builders` — `customQuery`/`customMutation`/`customAction`/`customCtx` (#3); composition helpers remain planned
- [x] foundation.4 Wire the 100% coverage gate + `ci.yml` (Universal standard; CI runs `pnpm test:coverage`)

## dx-gap-fillers [PLANNED]

**Goal:** Ship the five host-`ctx` primitives the official `convex-helpers` has no answer for — the library's differentiation.
**Exit criteria:** errors, auth-glue, env, tracing, and test factories each ship with happy + ≥1 adversarial E2E at 100% coverage, and each names a real consumer.

- [ ] dx-gap-fillers.1 `./errors` — `AppError(code)` + HTTP-status map + `toResponse()`; the `code` survives the `ConvexError` wire boundary (#4)
- [ ] dx-gap-fillers.2 `./auth` — provider-agnostic `requireIdentity(ctx)` / `getCurrentSubject(ctx)` over `ctx.auth` (zero-config across ≥2 auth providers)
- [ ] dx-gap-fillers.3 `./env` — `defineEnv(zodSchema)` cold-start validation with named missing/invalid-var errors
- [ ] dx-gap-fillers.4 `./tracing` — span emit + `traceparent` propagation through `ctx.runQuery`/`runMutation`/`scheduler`, over `@vllnt/logger`; logs-first → PostHog/Axiom/Datadog (Convex has no native OTLP)
- [ ] dx-gap-fillers.5 `./testing` — `register(t)` + fixture factories (`defineFactory`) + `withIdentity`

## table-stakes [PLANNED]

**Goal:** Match-or-beat the official `convex-helpers` surface for the remaining host-`ctx` primitives so adopting ours never regresses ergonomics.
**Exit criteria:** relationships, validators+zod, query-shaping, RLS, triggers, HTTP, and webhook verify/replay/routing + provider adapters all ship at 100% coverage; the filter-undersizes-page bug (convex-helpers #864) has a passing regression test.

- [ ] table-stakes.1 `./relationships` — `getOneFrom`/`getManyFrom`/`getManyVia` + `asyncMap` (query count O(1) in batch size, not O(N))
- [ ] table-stakes.2 `./validators` + `./zod` — `partial`/`typedV`/`doc`/`literals` + the zod↔convex bridge (one source, zero validator↔type drift)
- [ ] table-stakes.3 `./pagination` `./stream` `./filter` — `getPage`/`mergedStream`/`filter`; **beat:** filter never undersizes a page (regression test vs #864) (#5)
- [ ] table-stakes.4 `./rls` — `RowLevelSecurity` reader/writer wrappers + a pure `requireRole` guard
- [ ] table-stakes.5 `./triggers` — atomic in-transaction denormalization / cascade delete
- [ ] table-stakes.6 `./http` — `corsRouter`/`jsonResponse`/`resolveBearer`/hono adapter; error → status via `./errors` (#6)
- [ ] table-stakes.7 Webhook core in `./http` — `createWebhookHandler({ verify, replay, routes })`: HMAC-SHA256 signature verification (configurable header + secret), raw-body extraction, pure timestamp replay guard (configurable tolerance), event-type → handler routing with per-handler error isolation, structured transient-vs-permanent error responses + `@vllnt/logger` hooks, Convex HTTP-action compatible (`Request` → `Response`). Absorbs the host-`ctx` half of the retired `convex-webhook` (`vllnt/convex-webhook#1`; see `IDEAS.md`); exactly-once dedup + delivery tracking stay in the `convex-idempotency` component, never a table here — hub `retire-webhook-mcp`
- [ ] table-stakes.8 Webhook provider adapters in `./http` — pre-built verify configs (pure, no state): Polar (HMAC), GitHub (HMAC-SHA256), Stripe (HMAC-SHA256 + timestamp), Typefully (HMAC-SHA256 + timestamp), Adapty (custom, `event_id` based), Generic (bring-your-own verify fn). Minimum for platform needs: Polar + GitHub

## react-tooling [PLANNED]

**Goal:** Ship the optional, tree-shakeable `./react` client layer so a backend-only consumer pulls zero React.
**Exit criteria:** `./react` exports useQuery-with-status, the query cache, session hooks, and an optimistic-from-mutation helper; render-tested in jsdom; coverage-included at 100%; `react`/`convex/react` are optional peer deps.

- [ ] react-tooling.1 `./react` — `useQuery`-with-status + `makeUseQueryWithStatus`
- [ ] react-tooling.2 Query cache provider + hooks (kills remount loading flicker)
- [ ] react-tooling.3 Session hooks — `useSessionQuery`/`useSessionMutation`/`useSessionAction` + `SessionProvider`
- [ ] react-tooling.4 Optimistic-update helper that infers from the mutation handler (**beat:** no duplicated server logic)
- [ ] react-tooling.5 jsdom render tests + `coverage.include` at 100% (backend pulls zero React)

## first-release [ACTIVE]

**Goal:** Publish `@vllnt/convex-helpers` 0.1.0 with full docs and a real second consumer.
**Exit criteria:** 0.1.0 on npm via OIDC `publish.yml` (provenance, no `NPM_TOKEN`); README + llms document the host-`ctx`-complement scope and the `@vllnt/logger` boundary; ≥2 real backends consume it end-to-end (Rule of Three).

- [ ] first-release.1 Docs — README + `llms.txt`: the host-`ctx`-complement scope, the `@vllnt/logger` boundary (logging vs tracing), and the component-deferral table
- [ ] first-release.2 Wire into ≥2 real backends (two host applications) end-to-end
- [x] first-release.3 Publish 0.1.0 via the standard OIDC `publish.yml` (published 2026-09-01; 0.2.0 and 0.3.0 followed)

## absorb-convex-mcp [ACTIVE]

**Goal:** Absorb `@vllnt/convex-mcp`'s host-side library surface (expose Convex functions as MCP tools, zero own tables) into this library as a tree-shakeable `./mcp` entry, then deprecate the standalone package and migrate its consumers — it is host-`ctx` glue with no sandboxed state, so by the fleet's own type rules it belongs here, not in a separate repo.
**Exit criteria:** `./mcp` ships at 100% coverage with feature parity to `convex-mcp` v0.3.1 (`createMCPServer` + `query`/`mutation`/`action`/`resource` typed wrappers, default-deny auth, validator→zod conversion, `onToolCall` lifecycle hook, generic-error masking, cursor pagination + two-phase discovery); `@modelcontextprotocol/sdk` is an **optional** peer dep (backend-only consumers pull zero MCP code); every live `@vllnt/convex-mcp` consumer is repointed to `@vllnt/convex-helpers/mcp` and E2E-green; `convex-mcp` is deprecated read-only (`npm deprecate` + README banner) and the hub `retire-webhook-mcp.3`/`.4` + the Component-Standard Type-C example are reconciled. **Sequenced after `table-stakes.2` (reuses the `./zod` bridge) and after `first-release` — must not block 0.1.0.**

> **Note (2026-11-30):** the owner pulled the build-out (`.2`–`.5`) forward, ahead of the planned
> sequence, and `./mcp` shipped in 0.1.0 (2026-09-01) at 100% coverage. The phase stays `[ACTIVE]`
> until consumer migration + deprecation (`.1`, `.6`, `.7`) complete its exit criteria.

- [ ] absorb-convex-mcp.1 Consumer inventory — find every live `@vllnt/convex-mcp` consumer across host repositories; confirm migration is worth it (or that it's zero-consumer, like the webhook retirement)
- [x] absorb-convex-mcp.2 Port the MCP library surface into `./mcp` — `createMCPServer` + `query`/`mutation`/`action`/`resource` typed wrappers, default-deny auth, validator→zod converter, `onToolCall` lifecycle hook, generic-error masking; `@modelcontextprotocol/sdk` + `zod` as **optional** peer deps, tree-shakeable (done 2026-06-15 — ported verbatim from `@vllnt/convex-mcp`)
- [x] absorb-convex-mcp.3 Port pagination — cursor HMAC encode/decode (constant-time verify), two-phase discovery (`tools/list_summary` + `tools/describe`), pageSize validation (done 2026-06-15)
- [x] absorb-convex-mcp.4 Tests — brought `convex-mcp`'s tests + `convex-test` e2e over; 100% coverage on `./mcp` (161 tests); happy + adversarial (auth-denied, bad/forged cursor, oversized page) (done 2026-06-15)
- [x] absorb-convex-mcp.5 Docs — README `./mcp` section + `docs/API.md` + llms + CHANGELOG + AGENTS/CLAUDE; migration note `@vllnt/convex-mcp` → `@vllnt/convex-helpers/mcp` (done 2026-06-15)
- [ ] absorb-convex-mcp.6 Migrate consumers — repoint each live consumer; verify E2E green
- [ ] absorb-convex-mcp.7 Deprecate `convex-mcp` — `npm deprecate` pointing to `@vllnt/convex-helpers/mcp`, README banner, archive the repo read-only; reconcile hub `retire-webhook-mcp.3`/`.4` + the Component-Standard Type-C example

## Non-goals — deferred to components (dependency policy)

Explicitly NOT in this library — each needs its own sandboxed state, so it is a component; consume it, never rebuild it here:

- Rate limiting → `@convex-dev/rate-limiter`
- Migrations → `@convex-dev/migrations`
- Action retries / durable jobs → `@convex-dev/action-retrier` · `@convex-dev/workflow` · `@convex-dev/workpool`
- Aggregates / counts → `@convex-dev/aggregate` · `@convex-dev/sharded-counter`
- Idempotency / webhook exactly-once → `@vllnt/convex-idempotency`
- Feature flags → `@vllnt/convex-flags`
- Stored RBAC → `@vllnt/convex-permissions` (a pure `requireRole` guard stays here — see table-stakes.4)
- Structured logging (pure) → `@vllnt/logger` (`/convex` + `/posthog`) — consumed by `./tracing`, never re-implemented

## Later

- CLI parity with official `convex-helpers` — `ts-api-spec` / `open-api-spec` generators (only on a real consumer ask)
- Standard Schema interop (`toStandardSchema`) once the ecosystem demand is real
- `compareValues` helper if a host needs index-order comparison in JS
