# Roadmap

Work top to bottom. Tick `[x]` when a task meets the definition of done in `CLAUDE.md`.
Each milestone ends with its **acceptance check** — do it before moving on.

---

## M0 — Scaffold

- [x] pnpm workspace with `packages/*`, `apps/*`; `tsconfig.base.json` (strict,
      `noUncheckedIndexedAccess`, ESM, `moduleResolution: bundler` for web /
      `NodeNext` for node packages); per-package `tsconfig.json` with project references.
- [x] Biome config; root scripts `dev`, `test`, `typecheck`, `lint`, `format`, `analyze`.
- [x] Vitest workspace config; one trivial test per package so `pnpm test` runs.
- [x] Empty packages: `schema`, `plugin-api`, `core`, `treesitter`, `store`,
      `lang-typescript`; apps: `api`, `web`, `cli`.
- [x] `.env.example` (see ARCHITECTURE §8), config loader with zod in `apps/api`.
- [x] GitHub Actions CI (ubuntu + windows): typecheck, lint, test.
- [x] `docs/DECISIONS.md` entry for anything you changed from the docs.

**Acceptance:** fresh clone → `pnpm install && pnpm typecheck && pnpm lint && pnpm test`
all green on Linux and Windows CI; `pnpm dev` starts api (`/api/health` responds) and
web (blank page with app name).

---

## M1 — Schema, fetch, pipeline skeleton, TypeScript plugin, store, API

- [x] `packages/schema`: types + zod schemas from `GRAPH_SCHEMA.md`; ID helpers with
      unit tests (POSIX paths, collision suffix, external IDs incl. scoped npm names).
- [x] `packages/plugin-api`: `LanguagePlugin`, `SymbolIndex` types, stoplist, helpers.
- [x] `core`: GitHub URL parser/validator (+ security tests).
- [x] `core`: `Fetcher` interface; `GitHubFetcher` (ref → SHA, size check, tarball
      download) and `LocalDirFetcher` (tests).
- [x] `core`: safe tar extraction (+ malicious tarball tests, SECURITY §7).
- [x] `core`: walker + filters (ignored dirs: `.git`, `node_modules`, `vendor`, `dist`,
      `build`, `target`, `bin`, `obj`, `__pycache__`, `.venv`, `venv`; binary detection;
      size; minified/generated rules).
- [x] `core`: language detection by extension; plugin registry.
- [x] `core`: orchestrator running stages 1–11 (ARCHITECTURE §3), progress callbacks,
      per-phase timings, error isolation per file and per plugin, edge validation,
      duplicate edge merging, structure nodes, stats.
- [x] `lang-typescript` (Tier 3, TS only for now): program creation from tsconfig with
      overrides, definitions, imports (internal/external), calls via TypeChecker,
      extends/implements, workspace package mapping.
- [x] `fixtures/typescript` + `expected-edges.json`; golden test passing.
- [x] `store`: migrations, `GraphStore` interface + SQLite impl, bulk insert in one
      transaction, queries: subgraph, node detail, callflow, deps, search (FTS5).
- [x] `core`: rollup computation (dir and file level).
- [x] `apps/api`: all endpoints in `API.md`, in-process queue, cache by commit SHA,
      rate limiting, helmet, CORS, error mapping; API tests with `inject()`.
- [x] `apps/cli`: `pnpm analyze <url> [--ref] [--out]` prints stats, optional JSON dump.
- [x] Startup recovery: re-queue (once) or fail analyses left mid-run by a restart;
      clean `DATA_DIR/tmp`; graceful shutdown (DEPLOYMENT §6).
- [x] Config never depends on `process.cwd()`; port from `HTTP_PLATFORM_PORT` then `PORT`.

**Acceptance:** `pnpm analyze https://github.com/sindresorhus/ky` completes, prints
stats with TS resolution rate ≥ 90%, and the same analysis via `POST /api/analyses`
reaches `done`; `GET /graph`, `/callflow`, `/deps`, `/search`, `/source` return
sensible data.

---

## M2 — Frontend explorer

- [x] App shell, routing, theme (light/dark), API client + TanStack Query hooks, typed
      with `schema` types.
- [x] Home page: form with validation, examples, recent (localStorage + API).
- [x] Progress view with polling and failure state.
- [x] Explorer layout: header, file tree, canvas, detail panel, code panel (resizable).
- [x] Map tab: compound dir nodes, expand/focus, breadcrumb, toolbar filters, hover
      highlight, sizing by degree, confidence styling, PNG export.
- [x] Call flow tab: dagre LR layout, depth controls, re-focus with history, edge →
      call-site line in code panel.
- [x] Dependencies tab: three-column view, depth control, externals grouped.
- [x] Detail panel and code panel (Shiki, lazy languages, GitHub link, copy, fullscreen).
- [x] Search (Ctrl/Cmd+K, `/`).
- [x] URL-driven state; empty/loading/error states; responsive drawers < 900px.
- [x] Production build: API serves `apps/web/dist` with SPA fallback.
- [ ] `scripts/make-deploy-bundle.ts` and a dry-run deployment following
      `docs/DEPLOYMENT.md` (web.config, app pool, permissions) on the Windows server.

**Acceptance:** analyzing `pmndrs/zustand` from the home page lands on a usable map;
selecting a function shows its call flow; selecting a file shows its dependencies; the
code panel shows the right lines; a shared URL reopens the same view. The same works
when deployed on IIS, including after an app pool recycle.

---

## M3 — Tree-sitter engine + Python

- [x] `packages/treesitter`: `web-tree-sitter` init, grammar loading (pinned versions,
      "all grammars load" test), query runner, definition tree building, reference →
      enclosing definition attachment, per-file timeout.
- [x] Generic resolver helpers in `plugin-api` implementing LANGUAGE_PLUGINS §5 steps
      as composable functions (self/super lookup, binding-map lookup, same-module lookup,
      local-variable type inference, name-match with stoplist).
- [x] `lang-python`: spec + queries, `prepare` (package roots from layout/pyproject),
      import resolution (absolute, relative, aliased, wildcard, `__init__` re-export),
      method/self handling, decorators, `__init__` constructor calls, test detection.
- [x] `fixtures/python` + golden test.
- [x] Polyglot check: fixture with TS + Python in one repo produces one coherent graph.
- [x] UI: low-resolution banner, language chips reflect stats.

**Acceptance:** analyze 2 real Python repos (< 300 files); resolution rate ≥ 65%;
`name-match` share < 20%; record results in `DECISIONS.md`.

---

## M4 — JavaScript, Go, Java

- [x] JavaScript through `lang-typescript` (`allowJs`, CommonJS `require`/`module.exports`,
      ESM, `index.js` resolution) + `fixtures/javascript`.
- [x] `lang-go` (go.mod, package-per-directory scope, receiver methods, stdlib grouping)
      + fixture.
- [x] `lang-java` (packages, imports incl. wildcard/static, nested classes, overload
      disambiguation by arg count) + fixture.
- [x] Worker-thread pool for extraction (keep single-thread fallback for debugging).
- [x] Per-file extraction cache by content hash.

**Acceptance:** each language meets its TESTING §4 target on 2 real repos. ✅ (lead re-run, D43)

---

## M5 — C#, Rust, PHP, Ruby

- [x] `lang-csharp` (namespace map, usings/aliases, partial classes, csproj packages).
- [x] `lang-rust` (Cargo crates/workspaces, module tree, `use` forms, impl/trait blocks).
- [x] `lang-php` (PSR-4 from composer.json, `use` forms, `$this`/`self`/`parent`/static).
- [x] `lang-ruby` (reopened classes, require/require_relative, Rails/Zeitwerk heuristic,
      mixins, bare-identifier call rule).
- [x] Fixtures + golden tests for each.

**Acceptance:** each language meets its target; support matrix updated. (Support matrix and
fixture golden tests complete; real-repo smoke runs pending.)

---

## M6 — Precision tier (optional, needs sandbox)

- [ ] Design doc in `DECISIONS.md`: sandbox technology, resource limits, network policy.
- [ ] SCIP ingestion: parse `index.scip` (protobuf) → map occurrences to our node IDs →
      upgrade matching edges to `exact`, add missing ones.
- [ ] Start with one indexer (e.g. scip-python or scip-java), behind a feature flag.

**Acceptance:** on the same repo, Tier 2 run increases `exact` share without lowering
resolution rate; sandbox escape tests documented.

---

## M7 — C / C++

- [ ] `lang-cpp`: include resolution (relative, CMake dirs, common dirs,
      compile_commands.json read-only), header/definition linking, namespaces, classes.
- [ ] Fixture + golden test; accept lower targets.

---

## Later (keep the design friendly to these)

- Incremental re-analysis on new commits (diff file hashes).
- Cross-language edges (frontend HTTP calls ↔ backend route handlers) — heuristic.
- Kotlin, Swift, Scala, Dart.
- GraphRAG: embeddings per symbol (signature + docstring + body summary), graph-aware
  retrieval, evals; then agents that propose pull requests with human approval.
