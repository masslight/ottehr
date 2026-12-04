import fs from 'node:fs/promises';
import path from 'node:path';
import { escapeTerraformTemplateSyntax } from './escape-terraform';
import { Schema, SpecFile, withConfigLocals } from './schema';

export const VAR_REGEX = /#\{var\/([^}]+)\}/g;
export const REF_REGEX = /#\{ref\/([^}/]+)\/([^}/]+)\/([^}]+)\}/g;

export type Spec20250925 = {
  project: { [key: string]: any };
  apps: { [key: string]: any };
  buckets: { [key: string]: any };
  faxNumbers: { [key: string]: any };
  fhirResources: { [key: string]: any };
  labRoutes: { [key: string]: any };
  m2ms: { [key: string]: any };
  outputs: { [key: string]: any };
  roles: { [key: string]: any };
  secrets: { [key: string]: any };
  zambdas: { [key: string]: any };
};

export class Schema20250925 implements Schema<Spec20250925> {
  private specFiles: SpecFile[];
  private vars: { [key: string]: any };
  private outputPath: string;
  private zambdasDirPath: string;
  public resources: Spec20250925;

  constructor(specFiles: SpecFile[], vars: { [key: string]: any }, outputPath: string, zambdasDirPath: string) {
    this.specFiles = specFiles;
    this.vars = vars;
    this.outputPath = outputPath;
    this.zambdasDirPath = zambdasDirPath;
    this.resources = {
      project: {},
      apps: {},
      buckets: {},
      faxNumbers: {},
      fhirResources: {},
      labRoutes: {},
      m2ms: {},
      outputs: {},
      roles: {},
      secrets: {},
      zambdas: {},
    };
    for (const [_, specFile] of this.specFiles.entries()) {
      const spec = this.validate(specFile);
      this.resources.project = { ...this.resources.project, ...(spec.project as object) };
      this.resources.apps = { ...this.resources.apps, ...(spec.apps as object) };
      this.resources.buckets = { ...this.resources.buckets, ...(spec.buckets as object) };
      this.resources.faxNumbers = { ...this.resources.faxNumbers, ...(spec.faxNumbers as object) };
      this.resources.fhirResources = { ...this.resources.fhirResources, ...(spec.fhirResources as object) };
      this.resources.labRoutes = { ...this.resources.labRoutes, ...(spec.labRoutes as object) };
      this.resources.m2ms = { ...this.resources.m2ms, ...(spec.m2ms as object) };
      this.resources.outputs = { ...this.resources.outputs, ...(spec.outputs as object) };
      this.resources.roles = { ...this.resources.roles, ...(spec.roles as object) };
      this.resources.secrets = { ...this.resources.secrets, ...(spec.secrets as object) };
      this.resources.zambdas = { ...this.resources.zambdas, ...(spec.zambdas as object) };
    }
  }

  getSchemaVersion(): string {
    return '2025-09-25';
  }

  validate(specFile: SpecFile): Spec20250925 {
    const spec = specFile.spec;
    // Check for unknown top-level keys
    for (const key of Object.keys(spec)) {
      if (
        ![
          'schema-version',
          'project',
          'apps',
          'buckets',
          'faxNumbers',
          'fhirResources',
          'labRoutes',
          'm2ms',
          'outputs',
          'roles',
          'secrets',
          'zambdas',
        ].includes(key)
      ) {
        throw new Error(`${specFile.path} has unknown top-level key: ${key}`);
      }
    }
    // Ensure at least one resource type is present
    if (
      ![
        'project',
        'apps',
        'buckets',
        'faxNumbers',
        'fhirResources',
        'labRoutes',
        'm2ms',
        'outputs',
        'roles',
        'secrets',
        'zambdas',
      ].some((key) => Object.prototype.hasOwnProperty.call(spec, key))
    ) {
      throw new Error(
        `${specFile.path} must have at least one of the following top-level keys: project, apps, buckets, faxNumbers, fhirResources, labRoutes, m2ms, outputs, roles, secrets, zambdas.`
      );
    }
    // Check for duplicate keys within each resource type
    for (const resourceType of [
      'project',
      'apps',
      'buckets',
      'faxNumbers',
      'fhirResources',
      'labRoutes',
      'm2ms',
      'outputs',
      'roles',
      'secrets',
      'zambdas',
    ]) {
      if (Object.prototype.hasOwnProperty.call(spec, resourceType)) {
        const resourceKeys = Object.keys(spec[resourceType as keyof Spec20250925] as object);
        // Check for duplicate names within the spec file
        const uniqueResourceNames = new Set(resourceKeys);
        if (uniqueResourceNames.size !== resourceKeys.length) {
          throw new Error(`${specFile.path} has duplicate names in resource type: ${resourceType}`);
        }
        // Check for duplicate names across spec files
        for (const key of resourceKeys) {
          if (Object.hasOwnProperty.call(this.resources[resourceType as keyof Spec20250925] as any, key)) {
            throw new Error(`${specFile.path} has duplicate resource name "${key}" in resource type: ${resourceType}`);
          }
        }
      }
    }
    return spec as Spec20250925;
  }

  async generate(): Promise<void> {
    // Write out resources
    const projectOutFile = path.join(this.outputPath, 'project.tf.json');
    const projectResources: { resource: { oystehr_project_configuration: { [key: string]: any } } } = {
      resource: { oystehr_project_configuration: {} },
    };
    const projects = Object.entries(this.resources.project);
    if (projects.length) {
      projectResources.resource.oystehr_project_configuration[projects[0][0]] = {
        name: this.getValue(projects[0][1].name, this.resources),
        description: this.getValue(projects[0][1].description, this.resources),
        signup_enabled: this.getValue(projects[0][1].signupEnabled, this.resources),
        default_patient_role_id: this.getValue(projects[0][1].defaultPatientRoleId, this.resources),
      };
    }
    if (Object.keys(projectResources.resource.oystehr_project_configuration).length) {
      await fs.writeFile(projectOutFile, JSON.stringify(projectResources, null, 2));
    } else {
      await fs.rm(projectOutFile, { force: true });
    }

    const appOutFile = path.join(this.outputPath, 'apps.tf.json');
    const appResources: { resource: { oystehr_application: { [key: string]: any } } } = {
      resource: { oystehr_application: {} },
    };
    for (const [appName, app] of Object.entries(this.resources.apps)) {
      appResources.resource.oystehr_application[appName] = {
        name: this.getValue(app.name, this.resources),
        description: this.getValue(app.description, this.resources),
        login_redirect_uri: this.getValue(app.loginRedirectUri, this.resources),
        login_with_email_enabled: this.getValue(app.loginWithEmailEnabled, this.resources),
        allowed_callback_urls: JSON.parse(this.getValue(JSON.stringify(app.allowedCallbackUrls ?? []), this.resources)),
        allowed_logout_urls: JSON.parse(this.getValue(JSON.stringify(app.allowedLogoutUrls ?? []), this.resources)),
        allowed_web_origins_urls: JSON.parse(
          this.getValue(JSON.stringify(app.allowedWebOriginsUrls ?? []), this.resources)
        ),
        allowed_cors_origins_urls: JSON.parse(
          this.getValue(JSON.stringify(app.allowedCORSOriginsUrls ?? []), this.resources)
        ),
        passwordless_sms: this.getValue(app.passwordlessSMS, this.resources),
        mfa_enabled: this.getValue(app.mfaEnabled, this.resources),
        should_send_invite_email: this.getValue(app.shouldSendInviteEmail, this.resources),
        logo_uri: this.getValue(app.logoUri, this.resources),
        refresh_token_enabled: this.getValue(app.refreshTokenEnabled, this.resources),
      };
      // If there is project configuration, we need to wait on it being set up in case they are changing relevant values
      if (Object.keys(projects).length) {
        appResources.resource.oystehr_application[appName].depends_on = [
          `oystehr_project_configuration.${projects[0][0]}`,
        ];
      }
    }
    if (Object.keys(appResources.resource.oystehr_application).length) {
      await fs.writeFile(appOutFile, JSON.stringify(withConfigLocals(appResources), null, 2));
    } else {
      await fs.rm(appOutFile, { force: true });
    }

    const bucketOutFile = path.join(this.outputPath, 'buckets.tf.json');
    const bucketResources: { resource: { oystehr_z3_bucket: { [key: string]: any } } } = {
      resource: { oystehr_z3_bucket: {} },
    };
    if (Object.keys(this.resources.buckets).length && !this.vars.ENVIRONMENT) {
      throw new Error('ENVIRONMENT must be set to resolve bucket removal policies');
    }
    for (const [bucketName, bucket] of Object.entries(this.resources.buckets)) {
      if ('removalPolicy' in bucket) {
        throw new Error(
          `Bucket "${bucketName}" uses the removed "removalPolicy" field; use "retainInEnvironments" instead`
        );
      }
      const rawRetain: unknown = bucket.retainInEnvironments ?? [];
      if (!Array.isArray(rawRetain) || rawRetain.some((env) => typeof env !== 'string')) {
        throw new Error(
          `Bucket "${bucketName}" has an invalid "retainInEnvironments"; expected an array of environment name strings`
        );
      }
      const retainInEnvironments: string[] = rawRetain;
      const shouldRetain = retainInEnvironments.includes(this.vars.ENVIRONMENT);
      bucketResources.resource.oystehr_z3_bucket[bucketName] = {
        name: this.getValue(bucket.name, this.resources),
        removal_policy: shouldRetain ? 'retain' : 'delete',
        force_destroy: shouldRetain ? undefined : true,
      };
    }
    if (Object.keys(bucketResources.resource.oystehr_z3_bucket).length) {
      await fs.writeFile(bucketOutFile, JSON.stringify(bucketResources, null, 2));
    } else {
      await fs.rm(bucketOutFile, { force: true });
    }

    const faxOutFile = path.join(this.outputPath, 'fax.tf.json');
    const faxResources: { resource: { oystehr_fax_number: { [key: string]: any } } } = {
      resource: { oystehr_fax_number: {} },
    };
    for (const [faxName] of Object.entries(this.resources.faxNumbers)) {
      faxResources.resource.oystehr_fax_number[faxName] = {};
    }
    if (Object.keys(faxResources.resource.oystehr_fax_number).length) {
      await fs.writeFile(faxOutFile, JSON.stringify(faxResources, null, 2));
    } else {
      await fs.rm(faxOutFile, { force: true });
    }

    const fhirOutFile = path.join(this.outputPath, 'fhir-resources.tf.json');
    const fhirResources: { resource: { oystehr_fhir_resource: { [key: string]: any } } } = {
      resource: { oystehr_fhir_resource: {} },
    };
    for (const [resourceKey, resource] of Object.entries(this.resources.fhirResources)) {
      const resourceData = structuredClone(resource.resource);
      const managedFields = resource.managedFields ?? undefined;
      fhirResources.resource.oystehr_fhir_resource[resourceKey] = {
        type: this.getValue(resourceData.resourceType, this.resources),
        data: JSON.parse(this.getValue(JSON.stringify(resourceData), this.resources)),
        managed_fields: managedFields,
      };
    }
    if (Object.keys(fhirResources.resource.oystehr_fhir_resource).length) {
      await fs.writeFile(fhirOutFile, JSON.stringify(fhirResources, null, 2));
    } else {
      await fs.rm(fhirOutFile, { force: true });
    }

    const labRoutesOutFile = path.join(this.outputPath, 'lab-routes.tf.json');
    const labRoutesResources: { resource: { oystehr_lab_route: { [key: string]: any } } } = {
      resource: { oystehr_lab_route: {} },
    };
    for (const [routeName, route] of Object.entries(this.resources.labRoutes)) {
      labRoutesResources.resource.oystehr_lab_route[routeName] = {
        account_number: this.getValue(route.accountNumber, this.resources),
        lab_id: this.getValue(route.labId, this.resources),
        primary_name: this.getValue(route.primaryName, this.resources),
        primary_phone: this.getValue(route.primaryPhone, this.resources),
        primary_address: route.primaryAddress
          ? {
              address1: this.getValue(route.primaryAddress.address1, this.resources),
              address2: this.getValue(route.primaryAddress.address2, this.resources),
              city: this.getValue(route.primaryAddress.city, this.resources),
              state_province_code: this.getValue(route.primaryAddress.stateProvinceCode, this.resources),
              postal_code: this.getValue(route.primaryAddress.postalCode, this.resources),
            }
          : undefined,
        client_site_id: this.getValue(route.clientSiteId, this.resources),
        eula_version: this.getValue(route.eulaVersion, this.resources),
        eula_accepter_full_name: this.getValue(route.eulaAccepterFullName, this.resources),
        eula_acceptance_date_time_utc: this.getValue(route.eulaAcceptanceDateTimeUtc, this.resources),
      };
    }
    if (Object.keys(labRoutesResources.resource.oystehr_lab_route).length) {
      await fs.writeFile(labRoutesOutFile, JSON.stringify(labRoutesResources, null, 2));
    } else {
      await fs.rm(labRoutesOutFile, { force: true });
    }

    const m2msOutFile = path.join(this.outputPath, 'm2ms.tf.json');
    const m2mResources: { resource: { oystehr_m2m: { [key: string]: any } } } = {
      resource: { oystehr_m2m: {} },
    };
    for (const [m2mName, m2m] of Object.entries(this.resources.m2ms)) {
      m2mResources.resource.oystehr_m2m[m2mName] = {
        name: this.getValue(m2m.name, this.resources),
        description: this.getValue(m2m.description, this.resources),
        access_policy: {
          rule: JSON.parse(this.getValue(JSON.stringify(m2m.accessPolicy ?? []), this.resources)),
        },
        roles: JSON.parse(this.getValue(JSON.stringify(m2m.roles ?? []), this.resources)),
        jwks_url: this.getValue(m2m.jwksUrl, this.resources),
        client_secret_version: this.getValue(m2m.clientSecretVersion, this.resources),
      };
    }
    if (Object.keys(m2mResources.resource.oystehr_m2m).length) {
      await fs.writeFile(m2msOutFile, JSON.stringify(m2mResources, null, 2));
    } else {
      await fs.rm(m2msOutFile, { force: true });
    }

    const rolesOutFile = path.join(this.outputPath, 'roles.tf.json');
    const roleResources: { resource: { oystehr_role: { [key: string]: any } } } = {
      resource: { oystehr_role: {} },
    };
    for (const [roleName, role] of Object.entries(this.resources.roles)) {
      roleResources.resource.oystehr_role[roleName] = {
        name: this.getValue(role.name, this.resources),
        description: this.getValue(role.description, this.resources),
        access_policy: {
          rule: JSON.parse(this.getValue(JSON.stringify(role.accessPolicy), this.resources)),
        },
      };
    }
    if (Object.keys(roleResources.resource.oystehr_role).length) {
      await fs.writeFile(rolesOutFile, JSON.stringify(roleResources, null, 2));
    } else {
      await fs.rm(rolesOutFile, { force: true });
    }

    const secretsOutFile = path.join(this.outputPath, 'secrets.tf.json');
    const secretResources: { resource: { oystehr_secret: { [key: string]: any } } } = {
      resource: { oystehr_secret: {} },
    };
    for (const [secretName, secret] of Object.entries(this.resources.secrets)) {
      secretResources.resource.oystehr_secret[secretName] = {
        name: this.getValue(secret.name, this.resources),
        value: this.getValue(secret.value, this.resources),
      };
    }
    if (Object.keys(secretResources.resource.oystehr_secret).length) {
      await fs.writeFile(secretsOutFile, JSON.stringify(secretResources, null, 2));
    } else {
      await fs.rm(secretsOutFile, { force: true });
    }

    const zambdasOutFile = path.join(this.outputPath, 'zambdas.tf.json');
    const zambdaResources: {
      resource: { oystehr_zambda: { [key: string]: any }; terraform_data?: { [key: string]: any } };
    } = {
      resource: { oystehr_zambda: {} },
    };
    for (const [zambdaName, zambda] of Object.entries(this.resources.zambdas)) {
      zambdaResources.resource.oystehr_zambda[zambdaName] = {
        name: this.getValue(zambda.name, this.resources),
        runtime: this.getValue(zambda.runtime, this.resources),
        memory_size: this.getValue(zambda.memorySize, this.resources),
        timeout: this.getValue(zambda.timeout, this.resources),
        trigger_method: this.getValue(zambda.type, this.resources),
        schedule: this.getValue(zambda.schedule, this.resources),
        source: path.join(this.zambdasDirPath, this.getValue(zambda.zip, this.resources)),
      };
      if (Object.prototype.hasOwnProperty.call(zambda, 'executionRoleId')) {
        (zambdaResources.resource.terraform_data ??= {})[`${zambdaName}_execution_role`] =
          this.zambdaExecutionRoleResource(zambdaName, zambda.executionRoleId);
      }
    }
    if (Object.keys(zambdaResources.resource.oystehr_zambda).length) {
      await fs.writeFile(zambdasOutFile, JSON.stringify(zambdaResources, null, 2));
    } else {
      await fs.rm(zambdasOutFile, { force: true });
    }

    // There are 3 kinds of outputs: explicit outputs from spec files, implicit outputs from resource references,
    // and implicit outputs of all resource IDs.
    const outputsOutFile = path.join(this.outputPath, 'outputs.tf.json');
    const outputDirectives: { locals: { [key: string]: { value: any } }; output: { [key: string]: { value: any } } } = {
      locals: {},
      output: {},
    };
    // Explicit outputs from spec files:
    for (const [outputName, output] of Object.entries(this.resources.outputs)) {
      outputDirectives.locals[outputName] = { value: this.getValue(output.value, this.resources) };
      outputDirectives.output[outputName] = { value: `\${local.${outputName}.value}` };
    }
    // Implicit outputs from resource references:
    const refMatches = [...JSON.stringify(this.resources).matchAll(REF_REGEX)];
    console.log(`Found ${refMatches.length} references in specs.`);
    for (const [fullMatch, resourceType, resourceName, fieldName] of refMatches) {
      const tfRef = this.getTerraformResourceReference(
        this.resources,
        resourceType as keyof Spec20250925,
        resourceName,
        fieldName
      );
      if (tfRef) {
        console.log(`Reference ${fullMatch} resolved to ${tfRef}`);
        const tfOutputName = this.getTerraformResourceOutputName(fullMatch);
        outputDirectives.locals[tfOutputName] = { value: `\${${tfRef}}` };
        outputDirectives.output[tfOutputName] = { value: `\${local.${tfOutputName}.value}` };
      } else {
        console.log('Warning: could not resolve reference', fullMatch);
      }
    }
    // Implicit outputs of all resource IDs:
    for (const resourceType of Object.keys(this.resources)) {
      if (this.isResourceType(resourceType)) {
        for (const resourceName of Object.keys(this.resources[resourceType as keyof Spec20250925])) {
          const tfRef = this.getTerraformResourceReference(
            this.resources,
            resourceType as keyof Spec20250925,
            resourceName,
            this.getIdentifierForResourceType(resourceType as keyof Spec20250925)
          );
          if (tfRef) {
            const tfOutputName = this.getTerraformResourceOutputName(tfRef);
            outputDirectives.locals[tfOutputName] = { value: `\${${tfRef}}` };
            outputDirectives.output[tfOutputName] = { value: `\${local.${tfOutputName}.value}` };
          }
        }
      }
    }
    if (Object.keys(this.resources.secrets).length) {
      const staticSecretRefs = Object.entries(this.resources.secrets)
        .map(([key, secret]) => `"${this.getValue(secret.name, this.resources)}": oystehr_secret.${key}.value`)
        .join(', ');
      const zambdaSecretsExpr = `\${merge({for k, v in ${
        outputsOutFile.includes('oystehr/') ? 'oystehr_secret.sendgrid_template_ids' : '{}'
      } : k => v.value}, ${
        outputsOutFile.includes('oystehr/')
          ? 'length(oystehr_secret.sendgrid_send_email_api_key) > 0 ? {"SENDGRID_SEND_EMAIL_API_KEY": one(oystehr_secret.sendgrid_send_email_api_key[*].value)} : {}'
          : '{}'
      }, {${staticSecretRefs}})}`;
      outputDirectives.locals['zambda_secrets_for_local_server'] = { value: zambdaSecretsExpr };
      outputDirectives.output['zambda_secrets_for_local_server'] = {
        value: '${local.zambda_secrets_for_local_server.value}',
      };
    }
    // Write out outputs if we have any
    if (Object.keys(outputDirectives.output).length) {
      await fs.writeFile(outputsOutFile, JSON.stringify(outputDirectives, null, 2));
    } else {
      await fs.rm(outputsOutFile, { force: true });
    }
  }

  /**
   * Sets a zambda's execution role: the role in `executionRoleId`, or none when it is `null`. The Oystehr provider's
   * `oystehr_zambda` has no argument for it (as of 0.0.25), so a script sets it through the Zambda API, from a
   * `terraform_data` that is replaced, and so re-run, when the zambda or the role is. Once the provider takes the
   * role, this becomes one argument on `oystehr_zambda`.
   *
   * Terraform drops a destroy-time provisioner together with its block, so deleting `executionRoleId` from a zambda
   * leaves the role attached. To detach a role, set `executionRoleId` to `null` and apply; the key can go afterwards.
   */
  zambdaExecutionRoleResource(zambdaName: string, executionRoleId: unknown): { [key: string]: any } {
    const roleId = executionRoleId === null ? 'none' : this.getValue(executionRoleId, this.resources);
    if (typeof roleId !== 'string' || !roleId || roleId.includes('#{')) {
      throw new Error(
        `Zambda "${zambdaName}" has an executionRoleId that does not resolve: ${JSON.stringify(executionRoleId)}. ` +
          `Reference a role defined in the spec, e.g. "#{ref/roles/MY_ROLE/id}", or use null to detach the role.`
      );
    }
    const setExecutionRole = (role: string, onDestroy?: { [key: string]: string }): { [key: string]: any } => ({
      'local-exec': {
        ...onDestroy,
        working_dir: '${path.root}/../packages/zambdas',
        command: `npm run set-zambda-execution-role -- \${self.triggers_replace.environment} \${self.triggers_replace.zambda_id} ${role}`,
      },
    });
    return {
      // A destroy-time provisioner can only read `self`, so everything either provisioner needs is kept here.
      triggers_replace: {
        environment: '${var.environment}',
        zambda_id: `\${oystehr_zambda.${zambdaName}.id}`,
        execution_role_id: roleId,
      },
      provisioner: [
        setExecutionRole('${self.triggers_replace.execution_role_id}'),
        // Detaches the old role before a replaced role is destroyed. Whatever follows sets the role again and
        // fails if it cannot, so a failure here must not block that, or the teardown of an environment.
        setExecutionRole('none', { when: 'destroy', on_failure: 'continue' }),
      ],
    };
  }

  getValue(value: any, spec: Spec20250925): any {
    if (typeof value !== 'string') {
      return value;
    }
    const varReplacedValue = this.replaceVariableWithValue(value);
    const refReplacedValue = varReplacedValue.replace(
      REF_REGEX,
      (match: string, resourceType: string, resourceName: string, fieldName: string) => {
        const tfRef = this.getTerraformResourceReference(
          spec,
          resourceType as keyof Spec20250925,
          resourceName,
          fieldName
        );
        if (tfRef) {
          return `\${${tfRef}}`;
        }
        return match;
      }
    );
    // Escape Terraform template syntax in literal values
    return escapeTerraformTemplateSyntax(refReplacedValue);
  }

  replaceVariableWithValue(value: string): string {
    return value.replace(VAR_REGEX, (match: string, varName: string) => {
      if (Object.prototype.hasOwnProperty.call(this.vars, varName)) {
        return this.vars[varName];
      }
      return match;
    });
  }

  getTerraformResourceReference(
    spec: Spec20250925,
    resourceType: keyof Spec20250925,
    resourceName: string,
    fieldName: string
  ): string | null {
    if (this.isResourceType(resourceType) && Object.prototype.hasOwnProperty.call(spec[resourceType], resourceName)) {
      const oystehrResource = this.oystehrResourceFromResourceType(resourceType);
      let field = fieldName;
      if (resourceType === 'fhirResources') {
        // Oystehr Terraform provider nests this under "data", schema nests it under "resource"
        field = fieldName.replace(/resource\./, 'data.');
      }
      return `${oystehrResource}.${resourceName}.${field}`;
    }
    return null;
  }

  getTerraformResourceOutputName(fullMatch: string, module?: string): string {
    let transformedMatch = fullMatch.replace(/\//g, '_').replace(/\./g, '_');
    if (transformedMatch.startsWith('#{ref_')) {
      // Strip off the #{ref/ and the closing }
      transformedMatch = transformedMatch.slice(2, -1);
    }
    return `${module ? `module.${module}.` : ''}${transformedMatch}`;
  }

  oystehrResourceFromResourceType(resourceType: keyof Spec20250925): string {
    switch (resourceType) {
      case 'apps':
        return 'oystehr_application';
      case 'buckets':
        return 'oystehr_z3_bucket';
      case 'faxNumbers':
        return 'oystehr_fax_number';
      case 'fhirResources':
        return 'oystehr_fhir_resource';
      case 'labRoutes':
        return 'oystehr_lab_route';
      case 'm2ms':
        return 'oystehr_m2m';
      case 'project':
        return 'oystehr_project_configuration';
      case 'roles':
        return 'oystehr_role';
      case 'secrets':
        return 'oystehr_secret';
      case 'zambdas':
        return 'oystehr_zambda';
      default:
        throw new Error(`Unknown resource type: ${resourceType}`);
    }
  }

  isResourceType(resourceType: string): resourceType is keyof Spec20250925 {
    return [
      'apps',
      'buckets',
      'faxNumbers',
      'fhirResources',
      'labRoutes',
      'm2ms',
      'project',
      'roles',
      'secrets',
      'zambdas',
    ].includes(resourceType);
  }

  getIdentifierForResourceType(resourceType: keyof Spec20250925): string {
    switch (resourceType) {
      case 'apps':
      case 'fhirResources':
      case 'labRoutes':
      case 'm2ms':
      case 'project':
      case 'roles':
      case 'zambdas':
        return 'id';
      case 'faxNumbers':
        return 'number';
      case 'buckets':
      case 'secrets':
        return 'name';
      default:
        throw new Error(`Unknown resource type: ${resourceType}`);
    }
  }

  isObject(spec: any): spec is { [key: string]: unknown } {
    return spec && typeof spec === 'object' && !Array.isArray(spec);
  }
}
