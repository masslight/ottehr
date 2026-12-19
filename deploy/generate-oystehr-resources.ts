/**
 * Generates Terraform JSON configuration files from Ottehr spec files.
 *
 * This script reads JSON spec files from config/oystehr/ and config/oystehr-core/,
 * and optionally from config/oystehr/env/<env>/ for environment-specific resources,
 * then generates Terraform-compatible JSON files in the output directory.
 *
 * Usage: tsx generate-oystehr-resources.ts <config-dir> <env> <output-path>
 *
 * @see packages/spec/README.md for schema documentation
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { BRANDING_CONFIG } from 'utils/lib/ottehr-config/branding';
import { FEATURE_FLAGS_CONFIG } from 'utils/lib/ottehr-config/feature-flags';
import { SENDGRID_CONFIG } from 'utils/lib/ottehr-config/sendgrid';
import { StripeWebhookSigningSecretsSchema } from 'utils/lib/types/data/stripe-webhook.schemas';
import { SpecFile } from '../packages/spec/src/schema';
import { Schema20250319 } from '../packages/spec/src/schema-20250319';
import { Schema20250925, Schema20250925Options } from '../packages/spec/src/schema-20250925';
import { ZambdaAccessSpec } from '../packages/spec/src/zambda-access';

const validSchemas = ['2025-03-19', '2025-09-25'];

// Environments that don't configure it fall back to these defaults so the
// deploy still succeeds, without them the unresolved "#{var/...}" literal is rejected by Oystehr at app create time.
const VAR_DEFAULTS: { [key: string]: string } = {
  BILLING_APP_NAME: 'Ottehr Billing',
  BILLING_APP_LOGO_URI:
    'https://assets-global.website-files.com/653fce065d76f84cf31488ae/65438838a5f9308ca9498887_otter%20logo%20dark.svg',
  BILLING_LOGIN_REDIRECT_URL: 'https://billing-local.ottehr.com',
  BILLING_ALLOWED_URL_1: 'https://billing-local.ottehr.com',
  BILLING_INTEGRATION: '',
  INVOICING_IN_BILLING_APP: 'false',
  PATIENT_BALANCE_SOURCE: 'candid',
  STRIPE_WEBHOOK_SECRET: '',
  STRIPE_PLATFORM_WEBHOOK_SECRET: '',
  STRIPE_CLINICAL_WEBHOOK_SECRET: '',
};

const zambdasDirPath = path.resolve(__dirname, '../packages/zambdas');

// args

async function generate(input: GenerateResourcesArgs): Promise<void> {
  const { configDir, env, outputPath } = input;
  await generateSendgridResources({ configDir, env });
  const varFile = `../config/.env/${env}.json`;
  await generateOystehrResources({
    configDir: `${configDir}/oystehr`,
    coreConfigDir: `${configDir}/oystehr-core`,
    billingCoreConfigDir: `${configDir}/billing-app-core`,
    varFile,
    outputPath: `${outputPath}/oystehr`,
    billingOutputPath: `${outputPath}/billing_app`,
    env,
  });
  await generateRuntimeSeedRemovals({
    runtimeSeedDir: `${configDir}/runtime-seed`,
    outputFile: `${outputPath}/oystehr/removed-locations.tf.json`,
  });
}

/**
 * Resources under config/runtime-seed/ are provisioned at runtime by seed
 * scripts (e.g. seed-runtime-resources), NOT emitted as Terraform resources.
 * Environments that were deployed before this move still have those resources
 * in Terraform state, so a plain apply would try to destroy them. This emits a
 * `removed { ... destroy = false }` block per resource key, dropping them from
 * state without touching the live FHIR resource — letting the runtime seed
 * adopt their lifecycle. It reads whatever the active instance actually ships,
 * so the removals are always instance-correct. Once every environment has
 * applied past this migration, this file (and config/runtime-seed itself
 * remaining in state) is a no-op and the generated output is empty.
 */
async function generateRuntimeSeedRemovals(input: { runtimeSeedDir: string; outputFile: string }): Promise<void> {
  const { runtimeSeedDir, outputFile } = input;
  const resourceKeys: string[] = [];
  try {
    const files = await fs.readdir(runtimeSeedDir, { withFileTypes: true });
    for (const file of files) {
      if (!file.name.endsWith('.json')) {
        continue;
      }
      const content = await fs.readFile(path.join(runtimeSeedDir, file.name), 'utf-8');
      let parsed: { fhirResources?: Record<string, unknown> };
      try {
        parsed = JSON.parse(content);
      } catch (err) {
        throw new Error(`Error parsing runtime-seed file ${file.name}: ${err}`);
      }
      resourceKeys.push(...Object.keys(parsed.fhirResources ?? {}));
    }
  } catch (err: any) {
    // No runtime-seed directory → nothing has been moved out of Terraform.
    if (err.code !== 'ENOENT') {
      throw err;
    }
  }

  if (resourceKeys.length === 0) {
    await fs.rm(outputFile, { force: true });
    return;
  }

  const removed = resourceKeys.map((key) => ({
    from: `oystehr_fhir_resource.${key}`,
    lifecycle: { destroy: false },
  }));
  await fs.writeFile(outputFile, JSON.stringify({ removed }, null, 2));
}
interface GenerateSendgridResources {
  configDir: string;
  env: string;
}

async function generateSendgridResources(input: GenerateSendgridResources): Promise<void> {
  const { configDir, env } = input;
  const templates = Object.values(SENDGRID_CONFIG.templates || {})
    .filter(Boolean)
    .reduce(
      (acc, entry) => {
        if (entry && entry.templateName) {
          const { templateName, ...rest } = entry;
          const keyName = `${templateName}`;
          acc[keyName] = rest;
        }
        return acc;
      },
      {} as Record<string, any>
    );
  let { projectName } = BRANDING_CONFIG;
  if (!projectName) {
    throw new Error('Project name is not defined');
  }
  projectName += `-${env}`;
  const tfModel = {
    projectName,
    featureFlag: FEATURE_FLAGS_CONFIG.sendgridEnabled,
    templates,
  };
  const stringifiedConfig = JSON.stringify(tfModel, null, 2);
  await fs.mkdir(`${configDir}/sendgrid`, { recursive: true });
  await fs.writeFile(`${configDir}/sendgrid/sendgrid.json`, stringifiedConfig, 'utf8');
}

interface GenerateFhirResourcesArgs {
  configDir: string;
  coreConfigDir: string;
  billingCoreConfigDir: string;
  varFile: string;
  outputPath: string;
  billingOutputPath: string;
  env: string;
}
async function generateOystehrResources(input: GenerateFhirResourcesArgs): Promise<void> {
  const { configDir, coreConfigDir, billingCoreConfigDir, varFile, outputPath, billingOutputPath, env } = input;

  if (!configDir) {
    throw new Error('Config directory is required.');
  }

  if (!varFile) {
    throw new Error('Variable file is required.');
  }

  if (!outputPath) {
    throw new Error('Output path is required.');
  }

  // Ensure output directories exist
  await fs.mkdir(outputPath, { recursive: true });
  await fs.mkdir(billingOutputPath, { recursive: true });

  const coreSpecs = await getCoreSpecs(configDir, coreConfigDir, env);
  const billingSpecs = await getBillingSpecs(billingCoreConfigDir);

  let vars: any;
  try {
    vars = JSON.parse(await fs.readFile(varFile, 'utf-8'));
  } catch (err) {
    throw new Error(`Error parsing variable file ${varFile}: ${err}`);
  }
  if (!isObject(vars)) {
    throw new Error(`Variable file ${varFile} is not a valid JSON map.`);
  }
  for (const key of ['STRIPE_WEBHOOK_SECRET', 'STRIPE_CLINICAL_WEBHOOK_SECRET']) {
    if (Array.isArray(vars[key])) {
      StripeWebhookSigningSecretsSchema.parse(vars[key]);
      vars[key] = JSON.stringify(vars[key]);
    }
  }
  const coreVars = { ...VAR_DEFAULTS, ...vars };
  const billingVars = { ...VAR_DEFAULTS, ...vars };

  assertBillingIntegrationSupportsNios(coreVars, env);
  assertBillingAppInvoicingConfig(coreVars, env);

  // Roles live in the core specs, but they are also granted the billing app's zambdas.
  await validateAndGenerateSpecFiles(coreSpecs, coreVars, outputPath, { externalZambdas: zambdasOf(billingSpecs) });
  if (billingSpecs.length > 0) {
    await validateAndGenerateSpecFiles(billingSpecs, billingVars, billingOutputPath);
  }
}

function zambdasOf(specs: SpecFile[]): ZambdaAccessSpec[] {
  return specs.flatMap(({ spec }) =>
    isObject(spec.zambdas) ? (Object.values(spec.zambdas) as ZambdaAccessSpec[]) : []
  );
}

/**
 * With customOrganizationsEnabled on, employer billing lives in the billing app and Candid
 * can't see it, so Ottehr billing must be in the claims path: 'ottehr' alone, or 'all' to also
 * send comparison claims to Candid (those go out without the NIO employer). Candid-only routing —
 * 'candid', or unset, whose runtime default is Candid while secrets migrate — would silently drop
 * employer billing, so generation fails loudly; shouldUseCandid in packages/zambdas backstops
 * secrets edited outside IaC.
 */
function assertBillingIntegrationSupportsNios(vars: { [key: string]: unknown }, env: string): void {
  if (!FEATURE_FLAGS_CONFIG.customOrganizationsEnabled) {
    return;
  }
  const billingIntegration = vars.BILLING_INTEGRATION;
  if (billingIntegration !== 'ottehr' && billingIntegration !== 'all') {
    throw new Error(
      `BILLING_INTEGRATION is '${
        billingIntegration || '(unset)'
      }' for env '${env}', which routes claims through Candid only, but the customOrganizationsEnabled ` +
        `feature flag is on. Non-insurance organizations need Ottehr billing as the system of record: set ` +
        `BILLING_INTEGRATION to 'ottehr' (or 'all' to also send comparison claims to Candid) in ` +
        `config/.env/${env}.json, or turn off customOrganizationsEnabled.`
    );
  }
}

/**
 * INVOICING_IN_BILLING_APP moves Ottehr billing invoicing from the EHR to the billing app, so it only
 * makes sense with that invoicing turned on and Ottehr billing claims in the claims path.
 */
function assertBillingAppInvoicingConfig(vars: { [key: string]: unknown }, env: string): void {
  if (String(vars.INVOICING_IN_BILLING_APP) !== 'true') {
    return;
  }
  if (!FEATURE_FLAGS_CONFIG.ottehrBillingInvoicingEnabled) {
    throw new Error(
      `INVOICING_IN_BILLING_APP is on for env '${env}' but ottehrBillingInvoicingEnabled is off. ` +
        `Turn on ottehrBillingInvoicingEnabled to invoice from the billing app, or turn off INVOICING_IN_BILLING_APP.`
    );
  }
  const billingIntegration = vars.BILLING_INTEGRATION;
  if (billingIntegration !== 'ottehr' && billingIntegration !== 'all') {
    throw new Error(
      `BILLING_INTEGRATION is '${billingIntegration || '(unset)'}' for env '${env}', but INVOICING_IN_BILLING_APP ` +
        `is on. Billing app invoicing needs Ottehr billing claims: set BILLING_INTEGRATION to 'ottehr' or 'all' ` +
        `in config/.env/${env}.json, or turn off INVOICING_IN_BILLING_APP.`
    );
  }
}

async function getCoreSpecs(configDir: string, coreConfigDir: string, env: string): Promise<SpecFile[]> {
  // Read all spec files from the config directory
  const specFiles = await fs.readdir(configDir, { withFileTypes: true });
  const jsonSpecFiles = specFiles
    .filter((file) => file.name.endsWith('.json'))
    .map((file) => path.join(configDir, file.name));

  // Read core config spec files if the directory exists
  const coreSpecPaths = new Set<string>();
  try {
    const coreSpecFiles = await fs.readdir(coreConfigDir, { withFileTypes: true });
    const coreJsonSpecFiles = coreSpecFiles
      .filter((file) => file.name.endsWith('.json'))
      .map((file) => path.join(coreConfigDir, file.name));
    jsonSpecFiles.push(...coreJsonSpecFiles);
    coreJsonSpecFiles.forEach((file) => coreSpecPaths.add(file));
  } catch (err: any) {
    if (err.code !== 'ENOENT') {
      throw err;
    }
    console.log(`No core config directory found at: ${coreConfigDir}`);
  }

  // Read environment-specific specs if directory exists
  const envConfigDir = path.join(configDir, 'env', env);
  try {
    const envDirStats = await fs.stat(envConfigDir);
    if (envDirStats.isDirectory()) {
      console.log(`Loading environment-specific configs from: ${envConfigDir}`);
      const envSpecFiles = await fs.readdir(envConfigDir, { withFileTypes: true });
      const envJsonSpecFiles = envSpecFiles
        .filter((file) => file.name.endsWith('.json'))
        .map((file) => path.join(envConfigDir, file.name));

      jsonSpecFiles.push(...envJsonSpecFiles);
    }
  } catch (err: any) {
    // ONLY ignore "directory not found" - propagate other errors
    if (err.code !== 'ENOENT') {
      throw err;
    }
    console.log(`No environment-specific config directory for: ${env}`);
  }

  const specs: SpecFile[] = await Promise.all(
    jsonSpecFiles.map(async (file) => {
      const content = await fs.readFile(file, 'utf-8');
      try {
        return { path: file, spec: JSON.parse(content) as { [key: string]: unknown } };
      } catch (err) {
        throw new Error(`Error parsing JSON file ${file}: ${err}`);
      }
    })
  );

  return dropOverriddenCoreResources(specs, coreSpecPaths);
}

function dropOverriddenCoreResources(specs: SpecFile[], coreSpecPaths: Set<string>): SpecFile[] {
  const overriddenKeys = new Map<string, Set<string>>();
  for (const { path: specPath, spec } of specs) {
    if (coreSpecPaths.has(specPath) || !isObject(spec)) {
      continue;
    }
    for (const [resourceType, resources] of Object.entries(spec)) {
      if (!isObject(resources)) {
        continue;
      }
      const keys = overriddenKeys.get(resourceType) ?? new Set<string>();
      Object.keys(resources).forEach((key) => keys.add(key));
      overriddenKeys.set(resourceType, keys);
    }
  }

  return specs.map((specFile) => {
    if (!coreSpecPaths.has(specFile.path) || !isObject(specFile.spec)) {
      return specFile;
    }
    const spec = Object.fromEntries(
      Object.entries(specFile.spec).map(([resourceType, resources]) => {
        const keys = overriddenKeys.get(resourceType);
        if (!keys || !isObject(resources)) {
          return [resourceType, resources];
        }
        const kept = Object.entries(resources).filter(([key]) => {
          if (keys.has(key)) {
            console.log(`Core ${resourceType} resource "${key}" from ${specFile.path} is overridden.`);
          }
          return !keys.has(key);
        });
        return [resourceType, Object.fromEntries(kept)];
      })
    );
    return { ...specFile, spec };
  });
}

async function getBillingSpecs(billingCoreConfigDir: string): Promise<SpecFile[]> {
  // Read core config spec files if the directory exists
  const jsonSpecFiles: string[] = [];
  try {
    const coreSpecFiles = await fs.readdir(billingCoreConfigDir, { withFileTypes: true });
    const coreJsonSpecFiles = coreSpecFiles
      .filter((file) => (file.isFile() || file.isSymbolicLink()) && file.name.endsWith('.json'))
      .map((file) => path.join(billingCoreConfigDir, file.name));
    jsonSpecFiles.push(...coreJsonSpecFiles);
  } catch (err: any) {
    if (err.code !== 'ENOENT') {
      throw err;
    }
    console.log(`No core config directory found at: ${billingCoreConfigDir}`);
  }

  const specs: SpecFile[] = await Promise.all(
    jsonSpecFiles.map(async (file) => {
      const content = await fs.readFile(file, 'utf-8');
      try {
        return { path: file, spec: JSON.parse(content) as { [key: string]: unknown } };
      } catch (err) {
        throw new Error(`Error parsing JSON file ${file}: ${err}`);
      }
    })
  );

  return specs;
}

async function validateAndGenerateSpecFiles(
  specs: SpecFile[],
  vars: any,
  outputPath: string,
  options: Schema20250925Options = {}
): Promise<void> {
  if (!specs.every((spec) => isObject(spec) && isObject(spec.spec))) {
    throw new Error('One or more spec files are not valid JSON maps.');
  }
  const schemaVersion = isObject(specs[0].spec) && specs[0].spec['schema-version'];
  if (!schemaVersion || !(typeof schemaVersion === 'string') || !validSchemas.includes(schemaVersion)) {
    throw new Error(`Invalid or missing schema version: ${schemaVersion}`);
  }
  if (!specs.every((spec) => isObject(spec.spec) && spec.spec['schema-version'] === schemaVersion)) {
    throw new Error('All spec files must have the same schema version.');
  }

  // Generate resources for specs
  if (schemaVersion === '2025-03-19') {
    const schema = new Schema20250319(specs, vars, outputPath, zambdasDirPath);
    await schema.generate();
  }
  if (schemaVersion === '2025-09-25') {
    const schema = new Schema20250925(specs, vars, outputPath, zambdasDirPath, options);
    await schema.generate();
  }
}

function isObject(spec: any): spec is { [key: string]: unknown } {
  return spec && typeof spec === 'object' && !Array.isArray(spec);
}

interface GenerateResourcesArgs {
  configDir: string;
  env: string;
  outputPath: string;
}

const validateInput = (): GenerateResourcesArgs => {
  const args = process.argv.slice(2);
  if (args.length !== 3) {
    throw new Error('Usage: tsx generate-oystehr-resources.ts <config-dir> <env> <output-path>');
  }

  const [configDir, env, outputPath] = args;

  console.log('env', env);

  if (!configDir) {
    throw new Error('Config directory is required.');
  }

  if (!env) {
    throw new Error('Environment is required.');
  }

  if (!outputPath) {
    throw new Error('Output path is required.');
  }

  return { configDir, env, outputPath };
};

// Export for testing
export {
  generate,
  generateOystehrResources,
  generateRuntimeSeedRemovals,
  isObject,
  validateInput,
  validSchemas,
  type GenerateResourcesArgs,
  type GenerateFhirResourcesArgs,
};

// Only run when executed directly (not when imported for testing)
const isMainModule = require.main === module || process.argv[1]?.endsWith('generate-oystehr-resources.ts');

if (isMainModule) {
  const validatedArgs = validateInput();
  generate(validatedArgs)
    .then(() => {
      console.log('Done!');
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
