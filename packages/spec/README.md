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
5. **Zambda Access** - Every `http_auth` zambda says who may invoke it, and roles do not list zambdas by hand (see [Zambda Access](#zambda-access))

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
      "access": { "minimumEhrRole": "staff" }, // who may invoke it; see Zambda Access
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

## Zambda Access

No role lists the zambdas it may invoke. Each zambda declares its `access`, each role declares the
`zambdaAccess` it holds, and generation writes the role's `Zambda:InvokeFunction` statement from the two
(`src/zambda-access.ts`).

### On a zambda: `access`

| `access`                                            | Who may invoke the zambda                                 |
| --------------------------------------------------- | --------------------------------------------------------- |
| `{ "minimumEhrRole": "staff" }`                     | That EHR role and every role after it                     |
| `{ "patient": true }`                               | Patients, from the patient portal                         |
| `{ "billingAdmin": true }`                          | Billing Admins, from the billing app                      |
| `{ "minimumEhrRole": "provider", "patient": true }` | Any combination of the three above                        |
| `{ "m2mOnly": true }`                               | No user: only M2M clients (other zambdas, crons, scripts) |

The EHR roles are, least access first: `staff`, `clinician`, `provider`, `administrator`. A role holds
everything the roles before it hold, so a zambda names only the first role that needs it.

- `http_auth` zambdas **must** declare `access`. One without it could be invoked by no user, which nobody
  would notice before it is deployed: the local zambda server does not check access policies.
- `http_open` zambdas are public and declare `access` only when an app also calls them with the user's token.
- `cron` and `subscription` zambdas are never invoked by a user and must not declare it.

`access` is the layer in front of a zambda, not a replacement for the checks inside one. A zambda that
narrows further (to Customer Support, to the visit's own provider, to the patient's own records) keeps
doing so.

### On a role: `zambdaAccess`

```json
{
  "roles": {
    "STAFF": {
      "name": "Staff",
      "zambdaAccess": "staff", // staff | clinician | provider | administrator | patient | billingAdmin
      "accessPolicy": [{ "resource": ["FHIR:Patient"], "action": ["FHIR:Read"], "effect": "Allow" }]
    }
  }
}
```

Generation appends one statement to the role's `accessPolicy`, listing every zambda whose `access` admits
that level. A role with `zambdaAccess` must not list `Zambda:Function:...` resources itself. A role without
it is generated exactly as written, so a deployment's own narrow role may still name individual zambdas.

Roles are core resources, but they are also granted the billing app's zambdas, which are generated
separately: the deploy script hands those to the core schema as `options.externalZambdas`.

### Lint

`npm run lint:config` (part of `npm run lint`) checks every JSON file under `config/` with two rules from
`packages/eslint-plugin-ottehr`, and reports on the line at fault:

- `ottehr/zambda-access` - a zambda's `access` is present and valid.
- `ottehr/role-zambda-grants` - a role's `zambdaAccess` is a known level, no role allows
  `Zambda:Function:*`, and a role with `zambdaAccess` lists no zambdas by hand.

Generation fails on the same problems, so a spec that skipped lint still cannot be deployed.

### Custom zambdas in a deployment

A deployment that defines its own `http_auth` zambdas in `config/oystehr/` must add `access` to each of
them; generation stops with the list of those that have none.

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
- Zambda access: validation, the statement generated for each role, and the committed config

## Usage in Deploy

The schema is used by `deploy/generate-oystehr-resources.ts`:

```typescript
import { Schema20250925 } from '../packages/spec/src/schema-20250925';

// externalZambdas: zambdas deployed by another set of spec files that these roles may also invoke
const schema = new Schema20250925(specFiles, vars, outputPath, zambdasDirPath, { externalZambdas });
await schema.generate(); // Writes *.tf.json files
```
