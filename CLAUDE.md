# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What Is Ottehr

Ottehr is an open-source, production-ready EHR built on the [Oystehr](https://www.oystehr.com) backend platform. It has three main components:

- **`apps/intake`** — Patient-facing portal (React, runs on port 3002)
- **`apps/ehr`** — Provider-facing EHR (React, runs on port 4002)
- **`packages/zambdas`** — Backend endpoints deployed as Oystehr Zambdas (serverless functions), run locally via an Express emulator on port 3000

## Monorepo Structure

This is a Turborepo + npm workspaces monorepo. Key packages:

- `packages/utils` — Shared types, FHIR helpers, constants, and utilities used by both apps and zambdas
- `packages/ui-components` — Shared React components (MUI-based)
- `packages/zambdas` — All backend endpoints
- `packages/spec` — Versioned schema definitions for IaC config generation
- `packages/config-types` — Shared configuration TypeScript types
- `packages/eslint-plugin-ottehr` — Repo-specific ESLint rules (plain CommonJS, so ESLint loads them unbuilt)
- `config/oystehr/` — Static IaC configuration files (JSON) for Oystehr resources (zambdas, apps, roles, FHIR resources)
- `deploy/` — Terraform deployment scripts and configuration

## Commands

### Running the Full Stack Locally

```bash
npm run apps:start:no-apply  # Starts intake, EHR, and zambdas (skips terraform apply)
npm run apps:start           # Same but runs terraform apply-local first
```

### Running Individual Apps

```bash
npm run ehr:start         # EHR frontend only
npm run intake:start      # Intake frontend only
npm run zambdas:start     # Zambdas local server only
```

### Building

```bash
npm run build             # Build everything via turbo
npm run ehr:build         # Build EHR only
npm run intake:build      # Build intake only
```

### Linting

```bash
npm run lint              # Lint all packages
npm run lint:fix          # Auto-fix lint issues
npm run ehr:lint          # Lint EHR and its dependencies
```

### Testing

```bash
npm test                  # Run all unit/component tests via turbo

# EHR unit tests (vitest)
cd apps/ehr && npm run unit-tests

# EHR component tests (vitest + jsdom)
cd apps/ehr && npm run component-tests

# Run a specific EHR component test file
npx vitest --config ./apps/ehr/vitest.config.component-tests.ts apps/ehr/tests/component/MyTest.test.tsx

# Zambda unit tests (offline — no Auth0 secrets or network needed; no globalSetup)
cd packages/zambdas && npx vitest run --project unit

# Zambda integration tests (needs Auth0 test secrets; globalSetup starts its own server + runs the leak gate)
cd packages/zambdas && npx vitest run --project integration
```

### E2E Tests (Playwright)

```bash
npm run ehr:e2e:local              # EHR E2E tests
npm run ehr:e2e:local:ui           # EHR E2E with Playwright UI
npm run ehr:e2e:local:integration  # EHR E2E in "fast mode" (single FHIR transaction)
npm run intake:e2e:local           # Intake E2E tests
npm run intake:e2e:local:ui        # Intake E2E with Playwright UI
```

E2E tests for EHR live in `apps/ehr/tests/e2e/specs/`; for intake in `apps/intake/tests/specs/`.

To create a test appointment for Playwright MCP testing:
```bash
npx tsx apps/ehr/tests/e2e-utils/create-test-appointment.ts [in-person|telemed]
```

### Zambda Deployment

```bash
cd packages/zambdas && npm run bundle  # Bundles all zambdas to .dist/ as zip files
```

Then upload zips manually to the Oystehr console if needed.

### Config / IaC

```bash
npm run bump-canonical-version config/oystehr/<file>.json [minor|major|patch]  # Version canonical FHIR resources
```

## Architecture

### Zambdas (Backend)

Each endpoint in `packages/zambdas/src/ehr/` or `packages/zambdas/src/patient/` follows the same pattern:
- `index.ts` — Lambda handler, exports `index` function using `wrapHandler()`
- `validateRequestParameters.ts` — Input validation, only when it needs more than the endpoint's Zod schema (auth headers, specific secrets, cross-field rules)
- `helpers.ts` — Business logic helpers

Validate a request body with `validateWithSchema(schema, input)` from `packages/zambdas/src/shared/validation.ts`: it rejects a missing body or secrets and malformed JSON, applies the endpoint's Zod schema, and returns the parsed body plus `secrets`. Call it straight from the handler rather than wrapping it in a new `validateRequestParameters.ts`; name the result's type with `ValidatedZambdaInput<typeof Schema>`.

Zambdas use `wrapHandler` from `../../shared/lambda` for consistent error handling. They authenticate via machine-to-machine (M2M) tokens cached in module scope across warm invocations.

Every zambda whose code needs a permission runs under its own execution role (`executionRoleId` in `zambdas.json`; roles in the `zambda-roles.json` beside it: `config/oystehr-core/`, `config/billing-app-core/` and each `config/oystehr/env/<env>/`), and is handed a token limited to that role's access policy on every invocation. `wrapHandler` keeps that token for the invocation, and `checkOrCreateM2MClientToken`, `getAuth0Token` and `getZambdaToken` return it, so a zambda gets its token the usual way and never mints one itself. Deployed, there is no fallback: an invocation that was handed no role token and asks for one fails with `MissingExecutionRoleTokenError` rather than acting as the shared M2M client, which only the local server, the tests and the scripts use. So ask for the token on every invocation (`token = await checkOrCreateM2MClientToken(token, secrets)`, not `if (!token)`), and don't ask for one in a zambda that needs no permission. The role files are generated: after changing what a zambda requests, run `npm run zambda-permissions -- --write-roles` (in `packages/zambdas`) and commit the result; never edit a role by hand. `npm run zambda-permissions -- --check` derives what each zambda's code needs and fails when a zambda that needs a permission has no role, a zambda without a role asks for a token, a role lacks a permission or allows one nothing needs, or a role is unused, saying what to run; `npm run zambda-permissions -- <ZAMBDA-KEY> --explain` shows the code each permission comes from. The same check fails, in any zambda, on a request whose permission cannot be read from the code: call Oystehr through the SDK, never a raw `fetch`, and write a FHIR request's resource type and method as literals or as values typed as the literals they can be. It runs with the zambda unit tests (`packages/zambdas/test/unit/zambda-permissions-check.test.ts`). See "Execution roles" in `packages/spec/README.md`.

Billing zambdas (every zambda in `config/billing-app-core/zambdas.json`) use FHIR through the client `createBillingClient` makes (`packages/zambdas/src/billing/shared.ts`), typed `BillingOystehr`, whose reads and writes are scoped to billing-tagged resources; task handlers pass `{ createClient: createBillingClient }` to `wrapTaskHandler`. The type-aware `ottehr/billing-fhir-client-only` lint rule checks where billing code gets its clients. A client a function receives as a parameter is its callers' to answer for, so helpers take a plain `Oystehr`. Any other client whose type doesn't say what it can see (`new Oystehr`, a plain `Oystehr` a helper returns, `any`) is reported wherever billing code uses it for FHIR or hands it on, and so is a cast to a client type. Getting a `ClinicalOystehr` or `UnscopedOystehr` takes a justified exception on the line that gets it, after which the client is used freely; `ottehr/require-disable-reason` makes the exception say why after `--`: `// eslint-disable-next-line ottehr/billing-fhir-client-only -- reads the clinical encounter`.

The local server (`packages/zambdas/src/local-server/index.ts`) reads `config/oystehr/zambdas.json` to register all routes as Express endpoints, enabling local development without deploying.

### Frontend Apps (EHR & Intake)

Both apps are Vite + React + TypeScript + MUI. State management uses Zustand stores. API calls go through `apps/ehr/src/api/api.ts` (or equivalent in intake), which dispatches to zambda endpoints via `@oystehr/sdk`.

**EHR feature structure** follows `apps/ehr/src/features/<feature>/`:
- `in-person/` and `telemed/` subdirectories for visit-type-specific logic
- `store/` — Zustand stores (e.g., `parsedAppointment.store.ts`)
- `hooks/` — React Query hooks and data-fetching logic
- `queries/` — React Query definitions
- `components/` — Feature-specific components
- `pages/` — Route-level page components

**FHIR Appointment data flow (EHR)**: Raw FHIR bundle → `parseBundle()` in `apps/ehr/src/features/visits/shared/stores/appointment/parser/parser.ts` → two separate Zustand stores (raw for telemed compatibility, parsed for new in-person code).

### Shared Packages

- `utils` is imported by both frontend apps and zambdas: FHIR helpers, types, secrets utilities, and constants under `packages/utils/lib/`.
- `ui-components` is imported by EHR and intake for shared MUI-based components.

### Imports: no barrel files

Import every symbol from the module that declares it, never through a file that re-exports (`export * from`, `export { x } from`). The workspace packages have no entry module, so `utils`, `ui-components`, `test-utils` and `config-types` are always imported by subpath, e.g. `import { APIErrorCode } from 'utils/lib/types/errors'`. Barrels make vitest load whole packages into every test file and are how most import cycles formed.

ESLint rejects re-exports; `npm run lint:barrels` is the full check (it also catches `import { x } from './x'; export { x }`), and `npx tsx scripts/debarrel.ts --apply` rewrites importers mechanically. When mocking in tests, `vi.mock` the declaring module too — a mock of any other path intercepts nothing. The one exception is `apps/*/src/themes/`: a theme's index modules are its contract, swapped via `THEME_PATH`.

### IaC & Config

Static Oystehr resource definitions live in `config/oystehr/` as JSON files validated by schema versions defined in `packages/spec/`. The `deploy/` directory contains Terraform scripts that consume these configs to provision environments. Schema version `2025-09-25` is current.

Canonical FHIR resources (referenced by URL + version) must be versioned using `npm run bump-canonical-version` before modification—never edit them in-place.

## EHR Feature Flags

Feature flags are defined in `packages/utils/lib/ottehr-config/feature-flags/index.ts` and validated against the Zod schema in `packages/config-types/config/feature-flags.ts`. The EHR re-exports them at `apps/ehr/src/constants/feature-flags.ts`.

## Testing Conventions

- **Component tests** (`*.test.tsx`) run in jsdom via vitest; located in `apps/ehr/tests/component/`
- **Unit tests** (`*.test.ts`) run in node via vitest
- **Zambda integration tests** require the local server running; use `setupIntegrationTest()` from `packages/zambdas/test/helpers/integration-test-setup.ts` which sets up a full FHIR appointment graph and cleans up after
- **E2E tests** (Playwright, `*.spec.ts`) use credentials from `apps/ehr/env/tests.local.json`

## Git Workflow

- Never push to `develop`, `main` or a `release/*` branch, reverts included. Commit to a feature branch and open a pull request. This holds even when a session is set up to push to one of them: branch from it instead.
- Pre-commit hook runs `lint-staged`
- A custom git merge driver resolves `package.json`/`package-lock.json` version conflicts by picking the higher version—run `./scripts/setup-git-merge-driver.sh` to install it
- `config/` and `apps/ehr/tests/e2e-utils/seed-data/` use the "ours" merge strategy to preserve local versions during upstream merges
