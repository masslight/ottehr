# Spec

This package contains versioned schema definitions for Ottehr static configuration. These schema classes are used by the Terraform generation process to convert JSON spec files into Terraform configuration.

## Overview

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        config/oystehr/                                  │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐   │
│  │ zambdas.json │ │  apps.json   │ │  roles.json  │ │   env/local/ │   │
│  └──────┬───────┘ └──────┬───────┘ └──────┬───────┘ │ zambdas.json │   │
│         │                │                │         └──────┬───────┘   │
└─────────┼────────────────┼────────────────┼────────────────┼───────────┘
          │                │                │                │
          └────────────────┴────────────────┴────────────────┘
                                    │
                                    ▼
                    ┌───────────────────────────────┐
                    │  generate-oystehr-resources   │
                    │  1. Read all JSON specs       │
                    │  2. Validate schema version   │
                    │  3. Select Schema class       │
                    └───────────────┬───────────────┘
                                    │
                                    ▼
                    ┌───────────────────────────────┐
                    │      Schema20250925           │
                    │  1. Validate each spec        │
                    │  2. Check for duplicates      │
                    │  3. Merge all resources       │
                    │  4. Generate TF JSON files    │
                    └───────────────┬───────────────┘
                                    │
                                    ▼
                    ┌───────────────────────────────┐
                    │       deploy/oystehr/         │
                    │  zambdas.tf.json              │
                    │  apps.tf.json                 │
                    │  roles.tf.json                │
                    │  ...                          │
                    └───────────────────────────────┘
```

## Schema Versions

| Version      | File                 | Status      | Notable Features        |
| ------------ | -------------------- | ----------- | ----------------------- |
| `2025-03-19` | `schema-20250319.ts` | Legacy      | Base resource types     |
| `2025-09-25` | `schema-20250925.ts` | **Current** | Added `outputs` support |

All spec files must use the same schema version. The version is specified in each JSON file:

```json
{
  "schema-version": "2025-09-25",
  "zambdas": { ... }
}
```

## Supported Resource Types

| Resource Type   | Terraform Resource              | Description                          |
| --------------- | ------------------------------- | ------------------------------------ |
| `project`       | `oystehr_project_configuration` | Project settings                     |
| `apps`          | `oystehr_application`           | OAuth applications                   |
| `buckets`       | `oystehr_z3_bucket`             | Z3 storage buckets                   |
| `faxNumbers`    | `oystehr_fax_number`            | Fax numbers                          |
| `fhirResources` | `oystehr_fhir_resource`         | FHIR resources (Subscriptions, etc.) |
| `labRoutes`     | `oystehr_lab_route`             | Lab routing configuration            |
| `m2ms`          | `oystehr_m2m`                   | Machine-to-machine clients           |
| `roles`         | `oystehr_role`                  | Access roles                         |
| `secrets`       | `oystehr_secret`                | Secrets                              |
| `zambdas`       | `oystehr_zambda`                | Serverless functions                 |
| `outputs`       | Terraform outputs               | Custom output values                 |

## Variable and Reference Syntax

### Variables `#{var/...}`

Variables are replaced with values from the environment-specific `.env/<env>.json` file:

```json
{
  "apps": {
    "EHR": {
      "loginRedirectUri": "#{var/EHR_REDIRECT_URL}"
    }
  }
}
```

### References `#{ref/...}`

References allow resources to reference other resources' attributes:

```json
{
  "fhirResources": {
    "MY_SUBSCRIPTION": {
      "resource": {
        "channel": {
          "endpoint": "zapehr-lambda:#{ref/zambdas/MY-ZAMBDA/id}"
        }
      }
    }
  }
}
```

Reference format: `#{ref/<resourceType>/<resourceName>/<field>}`

## Validation Rules

The Schema class enforces these validation rules:

1. **Unknown Keys** - Only known top-level keys are allowed
2. **Required Resources** - At least one resource type must be present
3. **No Duplicates** - Resource names must be unique across ALL spec files
4. **Schema Version Match** - All specs must have the same schema version (validated in orchestrator)

### Duplicate Detection Example

If `config/oystehr/zambdas.json` contains:

```json
{ "zambdas": { "MY-ZAMBDA": { ... } } }
```

And `config/oystehr/env/local/zambdas.json` contains:

```json
{ "zambdas": { "MY-ZAMBDA": { ... } } }  // ERROR: duplicate!
```

The Schema class will throw: `duplicate resource name "MY-ZAMBDA" in resource type: zambdas`

## Environment-Specific Configuration

Resources can be deployed only to specific environments by placing them in `config/oystehr/env/<env>/`:

```
config/oystehr/
├── zambdas.json           # Base zambdas (all environments)
├── apps.json              # Base apps (all environments)
└── env/
    ├── local/
    │   └── zambdas.json   # Only for local environment
    └── e2e/
        └── zambdas.json   # Only for e2e environment
```

When deploying to `local`, both `config/oystehr/zambdas.json` AND `config/oystehr/env/local/zambdas.json` are merged.

When deploying to `production`, only `config/oystehr/zambdas.json` is used (no env-specific folder).

## Bucket Configuration

Example bucket spec:

```json
{
  "schema-version": "2025-09-25",
  "buckets": {
    "MY_BUCKET": {
      "name": "#{var/PROJECT_ID}-my-bucket",
      "retainInEnvironments": ["production", "staging", "demo"]
    }
  }
}
```

`retainInEnvironments` controls the generated `removal_policy` per environment: the bucket is
`retain`ed when the current `ENVIRONMENT` is in the list, and `delete`d everywhere else. This
protects buckets in production-like environments while letting lower/ephemeral environments
freely destroy and recreate buckets (e.g. across branch switches). An empty list or a missing
field means `delete` in every environment, and it must be an array of environment name strings.
Generation also throws if buckets are defined but `ENVIRONMENT` is not set, so a misconfigured
environment can never silently mark buckets deletable. The legacy single-value `removalPolicy` field
is no longer supported — generation throws if a bucket still uses it, forcing migration to
`retainInEnvironments`.

Deletable buckets (those `delete`d in the current environment) are generated with
`force_destroy = true`, so `terraform destroy` empties and removes the bucket even when it
still holds objects. `force_destroy` requires the `oystehr` provider at version `0.0.22` or later.

## Zambda Configuration

Example zambda spec:

```json
{
  "schema-version": "2025-09-25",
  "zambdas": {
    "MY-ZAMBDA": {
      "name": "my-zambda",
      "type": "http_auth", // http_auth | http_open | cron | subscription
      "runtime": "nodejs26.x",
      "timeout": "900", // seconds (optional)
      "memorySize": "1024", // MB (optional)
      "src": "src/path/to/index",
      "zip": ".dist/zips/my-zambda.zip",
      "schedule": {
        // only for cron type
        "expression": "cron(0 * * * ? *)"
      },
      "subscription": {
        // only for subscription type
        "criteria": "Task?status=requested",
        "reason": "Handle new tasks",
        "event": "create"
      }
    }
  }
}
```

### Execution roles

Every zambda whose code needs a permission runs under its own execution role, which allows what that code needs and
no more. A zambda with an execution role is handed a token limited to the role's access policy on every invocation,
as `accessToken` on its input. `wrapHandler` keeps it for the length of the invocation, and the functions a zambda
gets its own token from (`getAuth0Token`, `checkOrCreateM2MClientToken`, `getZambdaToken`) return it, so no zambda
is written differently for having a role.

Deployed, the role's token is the only one a zambda acts with. An invocation that was handed none and asks for its
own token fails with `MissingExecutionRoleTokenError`; it does not fall back to the shared `ZAMBDAS_ADMIN` M2M
client, which can do far more than any role, because a fallback would work and hide that the role was never used.
Each deployed invocation logs what it has: `credentials: execution role` or `credentials: none (no execution role
token)`. The shared client is still defined and deployed, and is what the local server, the tests and the scripts
act with, where there are no roles. Nothing deployed uses it: its token is minted in one function
(`getAuth0Token`), which refuses a deployed invocation.

Three things follow. A zambda that needs no permission has no role, so it must not ask for a token at all. A
deployment's own zambdas need roles as much as the core ones do: after changing or adding a zambda in `config/`,
run `--write-roles` (below) before deploying, or its first call fails. And a handler asks for its token on every
invocation, with `checkOrCreateM2MClientToken`, rather than keeping the first one it was given.

The roles are generated, not written by hand:

```bash
cd packages/zambdas
npm run zambda-permissions -- --write-roles
```

That rewrites the zambda role file of each config set with one role per zambda, named after it, and points each
zambda at its own in `zambdas.json`. The sets are the clinical zambdas (`config/oystehr-core/zambda-roles.json`), the
billing zambdas (`config/billing-app-core/zambda-roles.json`), and a deployment's or an environment's own, where
it has a `zambdas.json` (`config/oystehr/zambda-roles.json`, `config/oystehr/env/<env>/zambda-roles.json`). A change made to a role
file by hand is overwritten. Run it after a change to what a zambda's code requests, and commit the result with the
change: the check below fails until the roles match the code. A zambda runs under a role of its own config set: the
clinical and the billing set are each deployed as their own Terraform module, and an environment's zambdas exist
only in that environment, so their roles do too.

A zambda references its role like this:

```json
{
  "zambdas": {
    "MY-ZAMBDA": {
      "name": "my-zambda",
      "executionRoleId": "#{ref/roles/ZAMBDA_MY_ZAMBDA/id}"
    }
  }
}
```

Generation passes the role to `oystehr_zambda` as `execution_role_id`, which requires the `oystehr` provider at version
`0.0.26` or later. To detach a role, remove `executionRoleId` from the zambda and apply: the provider clears the role of
a zambda that has none set.

Oystehr refuses to delete a role a zambda still runs under, and Terraform by default deletes a resource that has left
the config before it updates the resources that referenced it. So generation marks every role a zambda runs under
`create_before_destroy`, which makes Terraform take the zambda off the role first. The role and the reference to it can
then be removed in one apply, which is also what deploying a branch without the role over an environment that has it
amounts to.

Terraform reads that setting from state, as of the last apply that still had the role. An environment whose role was
created before generation did this needs one apply from a config that still has the role, changes or not, before the
role can be removed that way. Otherwise the apply fails with `This role cannot be deleted because it is used by 1
zambda(s)`, and keeps failing, because the zambda's update waits for the delete.

Detaching works; deleting the role afterwards currently does not. Once a zambda has run under a role, Oystehr refuses to
delete that role even after the zambda is detached: `This role may not be deleted because it has assignees`. An apply
that removes roles therefore detaches every zambda and then fails on the deletes, and so does each apply after it, until
the roles are removed on Oystehr's side. Treat giving a zambda a role as something a deploy cannot yet fully undo.

A prototype in `packages/zambdas/scripts/zambda-permissions` derives the permissions a zambda's code needs by reading
everything its handler can reach, which is what its role has to allow:

```bash
cd packages/zambdas
npm run zambda-permissions -- GET-APPOINTMENTS --explain  # each permission, and the code it comes from
npm run zambda-permissions -- GET-APPOINTMENTS --role     # the access policy of a role that grants them
npm run zambda-permissions -- --check                     # what the unit tests hold every zambda to
npm run zambda-permissions -- --all                       # how far the analysis gets across every zambda
```

It follows the resource type of a FHIR request from the SDK call back to where the type is written, through the
helpers in between, and reads what a call to any other Oystehr service needs from the SDK's documentation, so a
derived policy covers every service the zambda calls: Z3, Zambda, RCM, messaging, eRx and the rest. Which function a
Zambda call invokes, and whether a presigned Z3 URL uploads or downloads, is followed back from the call's argument
the same way; one that is only known at runtime gets `Zambda:Function:*`, or both Z3 actions. Z3 permissions are on
`Z3:*`: a bucket's name starts with the project's ID, which a role cannot name. An
`_include` or a chained search is granted search and read on every type FHIR lets its reference point at, and on
every resource type (`FHIR:*`) when the reference may point at anything. A request it cannot complete is reported as
unresolved, and the permissions of a zambda that has one are incomplete: a resource type that only exists at runtime,
a raw `fetch` to an Oystehr API (make the call through the SDK instead). Every request counts as the zambda's own,
whichever token makes it. See the header of `analyzer.ts` for what it recognizes and what it cannot see.

It takes TypeScript's word for a type. A write whose resource type comes from a value, such as a delete built from
each resource a search returned, is given the types that value is declared to hold. A search with `_include` or
`_revinclude` returns more types than the one searched, so type it with all of them
(`fhir.search<Appointment | Patient | Encounter>`) when what comes back is written or deleted by its own type;
typed with fewer, the role lacks the rest and nothing says so until the request is refused.

`--check` runs with the zambda unit tests (`packages/zambdas/test/unit/zambda-permissions-check.test.ts`), so CI runs
it wherever it runs them. It holds a role to exactly what the code under it needs, and fails, saying what to do, when:

- a zambda whose code needs a permission has no execution role, or one that needs none has a role;
- a zambda without a role asks for a token of its own (it reaches `getAuth0Token`), which fails when deployed;
- a zambda needs a permission its role does not allow. Nothing else catches this before deployment: the local server
  and the integration tests use the shared M2M client, which may do anything;
- a role allows a permission that no zambda running under it needs;
- a zambda role file holds a role no zambda runs under, or a zambda runs under a role of another config set.
  `--write-roles` puts all of these right;
- any zambda, with a role or without, makes a request the analyzer cannot resolve, because a role that is enough
  and no more cannot be written for it. Write the request so its resource type and method can be read from the
  code: a literal, or a value typed as the literals it can be. A search or read whose type really is chosen at
  runtime says so on the line above it and is given every type: `// zambda-permissions: any-type -- <why>`;
- any zambda sends a token to an Oystehr API with a raw `fetch`, which is unresolved too. Make the call through the
  SDK. A request to another service with that service's own credentials is acknowledged on the line above it:
  `// zambda-permissions: covered -- <where it goes and with whose credentials>`.

## Testing

```bash
cd packages/spec
npm install
npm test
```

Tests cover:

- Duplicate detection across spec files
- Successful merge of unique resources
- Unknown key rejection
- Required resource type validation
- Zambda execution roles

## Usage in Deploy

The schema is used by `deploy/generate-oystehr-resources.ts`:

```typescript
import { Schema20250925 } from '../packages/spec/src/schema-20250925';

const schema = new Schema20250925(specFiles, vars, outputPath, zambdasDirPath);
await schema.generate(); // Writes *.tf.json files
```
