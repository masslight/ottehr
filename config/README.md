# Config

This directory holds Infrastructure-as-Code (IaC) configuration files for resources used by Ottehr. Structuring required resources as static configuration files allows us to use IaC tools like [Terraform](https://developer.hashicorp.com/terraform) to ensure deployed environments match what is expected by the application. It also consolidates the source of resource setup down to a single location and separates resource declaration from [deployment](/deploy/README.md).

All Oystehr resources are defined in the `oystehr/` subdirectory. The files are in JSON format and must adhere to one of the schema versions defined in [the Schema package](/packages/spec/README.md).

## Per-environment configuration

Per-environment configuration is specified by JSON files in the .env directory. Learn how to configure your .env JSON files in the [.env README](./.env/README.md).

## Overriding core resources

Resources the application itself needs (apps, roles, M2M clients, zambdas and so on) are defined in the `oystehr-core/` subdirectory. To change one for a deployment, define a resource of the same type with the same key in `oystehr/`, or in `oystehr/env/<env>/` to change it in a single environment. It replaces the whole core resource, so copy the core definition and edit it. Core resources with other keys are left as they are.

For example, to turn on MFA for the EHR application in `staging` only, copy the `OTTEHR_EHR` app from `oystehr-core/apps.json` into `oystehr/env/staging/apps.json` and add `"mfaEnabled": true`.

## Who may invoke a zambda

Roles do not list zambdas. Every `http_auth` zambda in a `zambdas.json` declares its `access`, and each role's `Zambda:InvokeFunction` grants are generated from that:

```json
"GET-APPOINTMENTS": {
  "name": "get-appointments",
  "type": "http_auth",
  "access": { "minimumEhrRole": "staff" },
```

`minimumEhrRole` is the least-privileged EHR role that needs the zambda (`staff`, `clinician`, `provider` or `administrator`; each role also gets everything the roles before it get). Use `"patient": true` for zambdas the patient portal calls, `"billingAdmin": true` for the billing app, any combination of the three, or `{ "m2mOnly": true }` when no user should invoke it. `npm run lint:config` fails on a zambda that leaves it out. The full rules are in [the Schema package](/packages/spec/README.md#zambda-access).

The local zambda server does not check access policies, so a wrong `access` only shows up in a deployed environment: a user below the minimum role gets a 403 from Oystehr.

## Canonical FHIR Resources

Canonical FHIR resources are referenced by an `url` and `version` instead of a UUID. As a result, you cannot update them in-place without potentially breaking whatever is referencing them. However, they can be deleted and recreated without fixing references.

Every version of a canonical resource should exist for all time. You can use IaC to ensure both existence and content. However, managing large numbers of historical resources can get unwieldy. We've created a simple system for organizing these resources.

First, create your resource and include its version number encoded in the configuration object key:

```json
// filename = "config/oystehr/ehr-insurance-update-questionnaire.json"
{
    "fhirResources": {
        "ehr-insurance-update-questionnaire-1_0_4": {
            "status": "active",
            "url": "...",
            "version": "1.0.4"
        }
    }
}
```

Before you make a change to the resource, use the `bump-canonical-version` npm script to archive the previous version and bump the current one:

```shell
npm run bump-canonical-version config/oystehr/ehr-insurance-update-questionnaire.json minor
```

This will add to (or create) an archive file containing bumped versions of all versioned resources in the source file. `ActivityDefinition` resources will be marked `retired` to match expectations in the In-House Labs feature of Ottehr:

```json
// filename = "config/oystehr/ehr-insurance-update-questionnaire-archive.json"
{
    "fhirResources": {
        "ehr-insurance-update-questionnaire-1_0_4": {
            "resourceType": "Questionnaire",
            "status": "active", // status not updated
            "url": "...",
            "version": "1.0.4"
        },
        "in-house-lab-activity-definition-1_1_2": {
            "resourceType": "ActivityDefinition",
            "status": "retired", // status updated
            "url": "...",
            "version": "1.1.2"
        }
    }
}
```

The original file will show the updated version:

```json
// filename = "config/oystehr/ehr-insurance-update-questionnaire-archive.json"
{
    "fhirResources": {
        "ehr-insurance-update-questionnaire-1_1_0": {
            "status": "active",
            "url": "...",
            "version": "1.1.0"
        }
    }
}
```

You can now make version-safe changes to the resource. The next time you apply changes to an environment, the old resource will be retired and the new version will be created.

To bump the version of a single canonical resource in a file that contains many, specify its key when calling `bump-canonical-version`:

```shell
npm run bump-canonical-version config/oystehr/in-house-lab-activity-definitions.json activity-definition-flu-vid-1_0_0 minor
```

## Generation

These static configuration files are combined with dynamic, per-environment config values by the `npm run generate` script in [`deploy/`](/deploy/README.md). Values and references are resolved according to the rules in the [`packages/spec/`](/packages/spec/README.md) schema `generate()` function.

## Migration

To upgrade to a newer schema version, you must iteratively run upgrade scripts from `scripts/config/*-migrate.ts`. For example, to upgrade all config files from schema version `2025-03-19` to `2025-09-25` on macOS:

```bash
ls config/oystehr | xargs -I@ npx tsx ~/code/ottehr/scripts/config/20250925-migrate.ts ~/code/ottehr/config/oystehr/@
```
