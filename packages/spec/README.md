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
      "runtime": "nodejs20.x",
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

By default a zambda calls Oystehr as the shared `ZAMBDAS_ADMIN` M2M client, whose credentials every zambda reads from
its secrets. A zambda with an execution role is instead handed a token limited to that role's access policy on every
invocation, as `accessToken` on its input (`getZambdaToken` in `packages/zambdas/src/shared/auth.ts` picks it up).

Define the role next to the other zambda roles in `config/oystehr-core/zambda-roles.json`, and reference it from the
zambda:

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

The `oystehr` provider has no argument for the role on `oystehr_zambda` (as of `0.0.25`), so generation emits a
`terraform_data` per zambda that runs `npm run set-zambda-execution-role` in `packages/zambdas` whenever the zambda or
the role is created or replaced. That script sets the role through the Zambda API as the M2M client in
`config/.env/<env>.json`, which must be allowed to update zambdas. Terraform does not see a role changed outside of it.

To detach a role, set `"executionRoleId": null` and apply. Do not delete the key first: Terraform drops the resource
together with the provisioner that would detach the role, so the zambda keeps it. Once the `null` has been applied in
every environment, the key and the role can be deleted. A role can also be detached by hand:

```bash
cd packages/zambdas
npm run set-zambda-execution-role -- <env> <zambda id> none
```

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
- Zambda execution role attachment and detachment

## Usage in Deploy

The schema is used by `deploy/generate-oystehr-resources.ts`:

```typescript
import { Schema20250925 } from '../packages/spec/src/schema-20250925';

const schema = new Schema20250925(specFiles, vars, outputPath, zambdasDirPath);
await schema.generate(); // Writes *.tf.json files
```
