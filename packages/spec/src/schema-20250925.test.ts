import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Schema20250925 } from './schema-20250925';

describe('Schema20250925', () => {
  describe('duplicate detection', () => {
    it('throws error when zambda key exists in multiple spec files', () => {
      const baseSpec = {
        path: 'base/zambdas.json',
        spec: {
          'schema-version': '2025-09-25',
          zambdas: { 'MY-ZAMBDA': { name: 'my-zambda', type: 'http_auth' } },
        },
      };
      const envSpec = {
        path: 'env/local/zambdas.json',
        spec: {
          'schema-version': '2025-09-25',
          zambdas: { 'MY-ZAMBDA': { name: 'my-zambda', type: 'cron' } }, // Duplicate!
        },
      };

      expect(() => new Schema20250925([baseSpec, envSpec], {}, '/out', '/zambdas')).toThrow(
        'duplicate resource name "MY-ZAMBDA"'
      );
    });

    it('merges unique zambdas from multiple specs successfully', () => {
      const baseSpec = {
        path: 'base/zambdas.json',
        spec: {
          'schema-version': '2025-09-25',
          zambdas: { 'BASE-ZAMBDA': { name: 'base', type: 'http_auth' } },
        },
      };
      const envSpec = {
        path: 'env/local/zambdas.json',
        spec: {
          'schema-version': '2025-09-25',
          zambdas: { 'ENV-ZAMBDA': { name: 'env', type: 'cron' } },
        },
      };

      const schema = new Schema20250925([baseSpec, envSpec], {}, '/out', '/zambdas');
      expect(Object.keys(schema.resources.zambdas)).toEqual(['BASE-ZAMBDA', 'ENV-ZAMBDA']);
    });

    it('throws error when app key exists in multiple spec files', () => {
      const spec1 = {
        path: 'apps1.json',
        spec: {
          'schema-version': '2025-09-25',
          apps: { 'MY-APP': { name: 'my-app' } },
        },
      };
      const spec2 = {
        path: 'apps2.json',
        spec: {
          'schema-version': '2025-09-25',
          apps: { 'MY-APP': { name: 'my-app-duplicate' } },
        },
      };

      expect(() => new Schema20250925([spec1, spec2], {}, '/out', '/zambdas')).toThrow(
        'duplicate resource name "MY-APP"'
      );
    });
  });

  // NOTE: Schema version validation is done in generate-oystehr-resources.ts,
  // not in the Schema class itself. The Schema class trusts that all specs
  // passed to it have been pre-validated to have the same schema version.

  describe('multiple specs merge', () => {
    it('merges zambdas from multiple specs with same schema version', () => {
      const spec1 = {
        path: 'a.json',
        spec: { 'schema-version': '2025-09-25', zambdas: { A: { name: 'a' } } },
      };
      const spec2 = {
        path: 'b.json',
        spec: { 'schema-version': '2025-09-25', zambdas: { B: { name: 'b' } } },
      };

      const schema = new Schema20250925([spec1, spec2], {}, '/out', '/zambdas');
      expect(Object.keys(schema.resources.zambdas)).toEqual(['A', 'B']);
    });
  });

  describe('unknown key detection', () => {
    it('throws error when spec has unknown top-level key', () => {
      const spec = {
        path: 'bad.json',
        spec: {
          'schema-version': '2025-09-25',
          zambdas: {},
          unknownKey: {},
        },
      };

      expect(() => new Schema20250925([spec], {}, '/out', '/zambdas')).toThrow('unknown top-level key: unknownKey');
    });
  });

  describe('resource type validation', () => {
    it('throws error when spec has no resource types', () => {
      const spec = {
        path: 'empty.json',
        spec: {
          'schema-version': '2025-09-25',
        },
      };

      expect(() => new Schema20250925([spec], {}, '/out', '/zambdas')).toThrow(
        'must have at least one of the following top-level keys'
      );
    });
  });
});

describe('Schema20250925 generate()', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'spec-test-'));
    await fs.mkdir(path.join(tmpDir, 'oystehr'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  describe('zambda_secrets output', () => {
    it('keys local zambda secrets by secret name and merges sendgrid secrets', async () => {
      const spec = {
        path: 'secrets.json',
        spec: {
          'schema-version': '2025-09-25',
          secrets: {
            MY_API_KEY: { name: 'my-api-key', value: 'val1' },
            ANOTHER_SECRET: { name: 'another-secret', value: 'val2' },
          },
        },
      };

      const schema = new Schema20250925([spec], {}, `${tmpDir}/oystehr`, '/zambdas');
      await schema.generate();

      const outputsContent = await fs.readFile(path.join(`${tmpDir}/oystehr`, 'outputs.tf.json'), 'utf8');
      const outputs = JSON.parse(outputsContent);

      expect(outputs.locals.zambda_secrets_for_local_server).toBeDefined();
      const value: string = outputs.locals.zambda_secrets_for_local_server.value;
      // Static secret references
      expect(value).toContain('"my-api-key": oystehr_secret.MY_API_KEY.value');
      expect(value).toContain('"another-secret": oystehr_secret.ANOTHER_SECRET.value');
      expect(value).not.toContain('"MY_API_KEY":');
      // SendGrid dynamic refs (always included; their presence at apply-time is guarded by length checks)
      expect(value).toContain('{for k, v in oystehr_secret.sendgrid_template_ids : k => v.value}');
      expect(value).toContain(
        'length(oystehr_secret.sendgrid_send_email_api_key) > 0 ? {"SENDGRID_SEND_EMAIL_API_KEY": one(oystehr_secret.sendgrid_send_email_api_key[*].value)} : {}'
      );
    });

    it('does not emit zambda_secrets when no secrets are defined', async () => {
      const spec = {
        path: 'zambdas.json',
        spec: {
          'schema-version': '2025-09-25',
          zambdas: {
            'MY-ZAMBDA': {
              name: 'my-zambda',
              type: 'http_auth',
              runtime: 'nodejs26.x',
              memorySize: 512,
              timeout: 30,
              zip: 'my-zambda.zip',
            },
          },
        },
      };

      const schema = new Schema20250925([spec], {}, tmpDir, '/zambdas');
      await schema.generate();

      const outputsContent = await fs.readFile(path.join(tmpDir, 'outputs.tf.json'), 'utf8');
      const outputs = JSON.parse(outputsContent);

      expect(outputs.output.zambda_secrets_for_local_server).toBeUndefined();
    });
  });

  describe('outputs', () => {
    it('outputs values are defined as locals', async () => {
      const spec = {
        path: 'secrets.json',
        spec: {
          'schema-version': '2025-09-25',
          secrets: {
            MY_API_KEY: { name: 'my-api-key', value: 'val1' },
            ANOTHER_SECRET: { name: 'another-secret', value: 'val2' },
          },
        },
      };

      const schema = new Schema20250925([spec], {}, tmpDir, '/zambdas');
      await schema.generate();

      const outputsContent = await fs.readFile(path.join(tmpDir, 'outputs.tf.json'), 'utf8');
      const outputs = JSON.parse(outputsContent);

      expect(outputs.locals.zambda_secrets_for_local_server).toBeDefined();
      expect(outputs.output.zambda_secrets_for_local_server).toBeDefined();
      const value: string = outputs.output.zambda_secrets_for_local_server.value;
      expect(value).toContain('local.zambda_secrets_for_local_server');
    });
  });

  describe('buckets', () => {
    const bucketSpecRetainingIn = (
      retainInEnvironments: string[]
    ): {
      path: string;
      spec: {
        [key: string]: unknown;
      };
    } => ({
      path: 'buckets.json',
      spec: {
        'schema-version': '2025-09-25',
        buckets: {
          MY_BUCKET: {
            name: '#{var/PROJECT_ID}-my-bucket',
            retainInEnvironments,
          },
        },
      },
    });

    const readBucket = async (): Promise<{ name: string; removal_policy: string; force_destroy?: boolean }> => {
      const content = await fs.readFile(path.join(tmpDir, 'buckets.tf.json'), 'utf8');
      return JSON.parse(content).resource.oystehr_z3_bucket.MY_BUCKET;
    };

    it('retains the bucket when the current environment is in retainInEnvironments', async () => {
      const schema = new Schema20250925(
        [bucketSpecRetainingIn(['production'])],
        {
          ENVIRONMENT: 'production',
        },
        tmpDir,
        '/zambdas'
      );
      await schema.generate();

      const bucket = await readBucket();
      expect(bucket.removal_policy).toBe('retain');
      expect(bucket.force_destroy).toBeUndefined();
    });

    it('deletes the bucket when the current environment is not in retainInEnvironments', async () => {
      const schema = new Schema20250925(
        [bucketSpecRetainingIn(['production'])],
        {
          ENVIRONMENT: 'local',
        },
        tmpDir,
        '/zambdas'
      );
      await schema.generate();

      const bucket = await readBucket();
      expect(bucket.removal_policy).toBe('delete');
      expect(bucket.force_destroy).toBe(true);
    });

    it('deletes in every environment when retainInEnvironments is empty', async () => {
      const schema = new Schema20250925(
        [bucketSpecRetainingIn([])],
        {
          ENVIRONMENT: 'production',
        },
        tmpDir,
        '/zambdas'
      );
      await schema.generate();

      const bucket = await readBucket();
      expect(bucket.removal_policy).toBe('delete');
      expect(bucket.force_destroy).toBe(true);
    });

    it('resolves #{var/...} references in the bucket name', async () => {
      const schema = new Schema20250925(
        [bucketSpecRetainingIn(['production'])],
        {
          ENVIRONMENT: 'production',
          PROJECT_ID: 'proj-123',
        },
        tmpDir,
        '/zambdas'
      );
      await schema.generate();

      expect((await readBucket()).name).toBe('proj-123-my-bucket');
    });

    it('throws when buckets are defined but ENVIRONMENT is not set', async () => {
      const schema = new Schema20250925([bucketSpecRetainingIn(['production'])], {}, tmpDir, '/zambdas');

      await expect(schema.generate()).rejects.toThrow('ENVIRONMENT must be set to resolve bucket removal policies');
    });

    it('deletes in every environment when retainInEnvironments is omitted', async () => {
      const spec = {
        path: 'buckets.json',
        spec: {
          'schema-version': '2025-09-25',
          buckets: {
            MY_BUCKET: {
              name: '#{var/PROJECT_ID}-my-bucket',
            },
          },
        },
      };
      const schema = new Schema20250925(
        [spec],
        {
          ENVIRONMENT: 'production',
        },
        tmpDir,
        '/zambdas'
      );
      await schema.generate();

      const bucket = await readBucket();
      expect(bucket.removal_policy).toBe('delete');
      expect(bucket.force_destroy).toBe(true);
    });

    it('throws when a bucket uses the removed removalPolicy field', async () => {
      const spec = {
        path: 'buckets.json',
        spec: {
          'schema-version': '2025-09-25',
          buckets: {
            MY_BUCKET: {
              name: '#{var/PROJECT_ID}-my-bucket',
              removalPolicy: 'retain',
            },
          },
        },
      };
      const schema = new Schema20250925(
        [spec],
        {
          ENVIRONMENT: 'production',
        },
        tmpDir,
        '/zambdas'
      );

      await expect(schema.generate()).rejects.toThrow(
        'Bucket "MY_BUCKET" uses the removed "removalPolicy" field; use "retainInEnvironments" instead'
      );
    });

    it('throws when retainInEnvironments is not an array of strings', async () => {
      const spec = {
        path: 'buckets.json',
        spec: {
          'schema-version': '2025-09-25',
          buckets: {
            MY_BUCKET: {
              name: '#{var/PROJECT_ID}-my-bucket',
              retainInEnvironments: 'production',
            },
          },
        },
      };
      const schema = new Schema20250925(
        [spec],
        {
          ENVIRONMENT: 'production',
        },
        tmpDir,
        '/zambdas'
      );

      await expect(schema.generate()).rejects.toThrow(
        'Bucket "MY_BUCKET" has an invalid "retainInEnvironments"; expected an array of environment name strings'
      );
    });
  });

  describe('committed config', () => {
    const CONFIG_DIRS = ['config/oystehr', 'config/oystehr-core'];

    const repoRoot = path.resolve(__dirname, '..', '..', '..');

    async function readSpecFiles(dir: string): Promise<{ path: string; spec: any }[]> {
      const absDir = path.join(repoRoot, dir);
      const entries = await fs.readdir(absDir);
      const specs: { path: string; spec: any }[] = [];
      for (const entry of entries.filter((e) => e.endsWith('.json')).sort()) {
        const abs = path.join(absDir, entry);
        specs.push({ path: path.join(dir, entry), spec: JSON.parse(await fs.readFile(abs, 'utf-8')) });
      }
      return specs;
    }

    it.each(CONFIG_DIRS)('loads %s without duplicate resource keys', async (dir) => {
      const specs = await readSpecFiles(dir);
      expect(specs.length).toBeGreaterThan(0);
      expect(() => new Schema20250925(specs, {}, tmpDir, '/zambdas')).not.toThrow();
    });

    it('loads all config dirs together without duplicate resource keys', async () => {
      const specs = (await Promise.all(CONFIG_DIRS.map(readSpecFiles))).flat();
      expect(() => new Schema20250925(specs, {}, tmpDir, '/zambdas')).not.toThrow();
    });

    // Each of these is deployed as its own Terraform module, so a zambda's role has to be in the same one. An
    // environment's own zambdas are deployed with the clinical ones, with their roles beside them.
    const ENVS_WITH_ZAMBDAS = ['e2e', 'e2e2', 'e2e3', 'e2e4', 'e2e5', 'local', 'staging', 'testing'];
    it.each([
      ['the clinical zambdas', CONFIG_DIRS, 'GET-APPOINTMENTS', 'ZAMBDA_GET_APPOINTMENTS'],
      ['the billing zambdas', ['config/billing-app-core'], 'CHECK-ELIGIBILITY', 'ZAMBDA_CHECK_ELIGIBILITY'],
      ...ENVS_WITH_ZAMBDAS.map((env): [string, string[], string, string] => [
        `the clinical zambdas in ${env}`,
        [...CONFIG_DIRS, `config/oystehr/env/${env}`],
        'TEST-ENV-CLEANUP',
        'ZAMBDA_TEST_ENV_CLEANUP',
      ]),
    ])('resolves every execution role of %s to a committed role of the same module', async (_set, dirs, key, role) => {
      const specs = (await Promise.all(dirs.map(readSpecFiles))).flat();
      const schema = new Schema20250925(specs, {}, tmpDir, '/zambdas');
      const executionRoles = Object.fromEntries(
        Object.entries(schema.resources.zambdas)
          .filter(([, zambda]) => zambda.executionRoleId != null)
          .map(([zambdaKey, zambda]) => [zambdaKey, schema.getValue(zambda.executionRoleId, schema.resources)])
      );

      expect(executionRoles[key]).toBe(`\${oystehr_role.${role}.id}`);
      // A reference to a role that is not in the spec is left as written, and would reach the Zambda API as a role id.
      const unresolved = Object.entries(executionRoles).filter(
        ([, resolved]) => !/^\$\{oystehr_role\.\w+\.id\}$/.test(resolved)
      );
      expect(unresolved).toEqual([]);
    });

    it('suffixes every archived canonical resource key with a version', async () => {
      const specs = await readSpecFiles('config/oystehr');
      const offenders: string[] = [];
      for (const { path: specPath, spec } of specs.filter((s) => s.path.includes('-archive.'))) {
        for (const [key, entry] of Object.entries<any>(spec.fhirResources ?? {})) {
          if (!entry?.resource?.version) continue;
          if (!/-\d+_\d+_\d+$/.test(key)) {
            offenders.push(`${specPath}: archived key "${key}" has no -<major>_<minor>_<patch> suffix`);
          }
        }
      }
      expect(offenders).toEqual([]);
    });
  });

  describe('zambda execution roles', () => {
    const generate = async (zambda: Record<string, unknown>): Promise<{ zambda: any; roles: Record<string, any> }> => {
      const spec = {
        'schema-version': '2025-09-25',
        roles: {
          MY_ROLE: { name: 'My Role', accessPolicy: [] },
          STAFF_ROLE: { name: 'Staff', accessPolicy: [] },
        },
        zambdas: {
          'MY-ZAMBDA': { name: 'my-zambda', type: 'http_auth', runtime: 'nodejs22.x', zip: 'my-zambda.zip', ...zambda },
        },
      };
      await new Schema20250925([{ path: 'zambdas.json', spec }], {}, tmpDir, '/zambdas').generate();
      const zambdas = JSON.parse(await fs.readFile(path.join(tmpDir, 'zambdas.tf.json'), 'utf8'));
      const roles = JSON.parse(await fs.readFile(path.join(tmpDir, 'roles.tf.json'), 'utf8'));
      return { zambda: zambdas.resource.oystehr_zambda['MY-ZAMBDA'], roles: roles.resource.oystehr_role };
    };
    const generateZambda = async (zambda: Record<string, unknown>): Promise<any> => (await generate(zambda)).zambda;

    it('gives the zambda the role its executionRoleId references', async () => {
      const zambda = await generateZambda({ executionRoleId: '#{ref/roles/MY_ROLE/id}' });

      expect(zambda.execution_role_id).toBe('${oystehr_role.MY_ROLE.id}');
    });

    // The provider clears the role of a zambda whose execution_role_id is not set.
    it('sets no role on a zambda without an executionRoleId', async () => {
      const zambda = await generateZambda({});

      expect(zambda).not.toHaveProperty('execution_role_id');
    });

    // Without it Terraform deletes a removed role before it takes the zambda off the role, and Oystehr refuses.
    it('makes a role a zambda runs under create_before_destroy, so both can be removed in one apply', async () => {
      const { roles } = await generate({ executionRoleId: '#{ref/roles/MY_ROLE/id}' });

      expect(roles.MY_ROLE.lifecycle).toEqual({ create_before_destroy: true });
      expect(roles.STAFF_ROLE).not.toHaveProperty('lifecycle');
    });

    it('leaves roles as they were when no zambda runs under one', async () => {
      const { roles } = await generate({});

      expect(roles.MY_ROLE).not.toHaveProperty('lifecycle');
    });
  });

  describe('apps', () => {
    it('exposes resolved app inputs as a local and keeps depends_on on the resource', async () => {
      const spec = {
        path: 'apps.json',
        spec: {
          'schema-version': '2025-09-25',
          project: { PROJECT: { name: 'Project' } },
          apps: {
            APP: {
              name: 'App',
              loginRedirectUri: '#{var/APP_URL}',
              allowedCallbackUrls: ['#{var/APP_URL}', 'https://extra.example.com'],
            },
          },
        },
      };
      await new Schema20250925([spec], { APP_URL: 'https://app.example.com' }, tmpDir, '/zambdas').generate();

      const apps = JSON.parse(await fs.readFile(path.join(tmpDir, 'apps.tf.json'), 'utf8'));
      const { depends_on, ...resource } = apps.resource.oystehr_application.APP;
      expect(depends_on).toEqual(['oystehr_project_configuration.PROJECT']);
      expect(apps.locals.oystehr_application_APP_config).toEqual(resource);
      expect(resource).toMatchObject({
        login_redirect_uri: 'https://app.example.com',
        allowed_callback_urls: ['https://app.example.com', 'https://extra.example.com'],
      });

      const project = JSON.parse(await fs.readFile(path.join(tmpDir, 'project.tf.json'), 'utf8'));
      expect(project).not.toHaveProperty('locals');
    });

    it('removes apps.tf.json and its locals when the apps are removed', async () => {
      const spec = { path: 'apps.json', spec: { 'schema-version': '2025-09-25', apps: { APP: { name: 'App' } } } };
      await new Schema20250925([spec], {}, tmpDir, '/zambdas').generate();
      expect(await fs.readdir(tmpDir)).toContain('apps.tf.json');

      await new Schema20250925([], {}, tmpDir, '/zambdas').generate();
      expect(await fs.readdir(tmpDir)).not.toContain('apps.tf.json');
    });
  });
});
