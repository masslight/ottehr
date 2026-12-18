import Oystehr from '@oystehr/sdk';
import { randomUUID } from 'crypto';
import { M2MClientMockType } from 'utils/lib/auth/user-me.helper';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  InsertFullAppointmentDataBaseResult,
  insertInPersonAppointmentBase,
  setupIntegrationTest,
} from '../helpers/integration-test-seed-data-setup';

// Happy path for admin-rename-template: create a template, then rename it.
describe('admin-rename-template integration — happy path', () => {
  let oystehrZambdas: Oystehr;
  let base: InsertFullAppointmentDataBaseResult;
  let cleanup: () => Promise<void>;
  let templateId: string;
  // A second template with a name we try to collide with when renaming.
  let otherTemplateId: string;
  let otherTemplateName: string;

  beforeAll(async () => {
    const setup = await setupIntegrationTest('admin-rename-template.test.ts', M2MClientMockType.provider);
    oystehrZambdas = setup.oystehrTestUserM2M;
    cleanup = setup.cleanup;
    base = await insertInPersonAppointmentBase(setup.oystehr, setup.processId);
    const created = await oystehrZambdas.zambda.execute({
      id: 'admin-create-template',
      encounterId: base.encounter.id,
      templateName: `IT Rename ${randomUUID().slice(0, 8)}`,
    });
    templateId = (created.output as { templateId: string }).templateId;

    otherTemplateName = `IT Rename Other ${randomUUID().slice(0, 8)}`;
    const other = await oystehrZambdas.zambda.execute({
      id: 'admin-create-template',
      encounterId: base.encounter.id,
      templateName: otherTemplateName,
    });
    otherTemplateId = (other.output as { templateId: string }).templateId;
  }, 60_000);

  afterAll(async () => {
    for (const id of [templateId, otherTemplateId]) {
      if (!id) continue;
      try {
        await oystehrZambdas.zambda.execute({ id: 'admin-delete-template', templateId: id });
      } catch {
        // best-effort
      }
    }
    await cleanup();
  });

  it('renames a template', async () => {
    const newName = `IT Renamed ${randomUUID().slice(0, 8)}`;
    const response = await oystehrZambdas.zambda.execute({ id: 'admin-rename-template', templateId, newName });
    const output = response.output as { templateId: string; newName: string };
    expect(output).toBeDefined();
    expect(output.newName).toBe(newName);
    expect(output.templateId).toBe(templateId);
  });

  // Regression for HOST-1262: renaming onto a name another template already uses must be rejected,
  // so apply-template never finds two templates with the same title.
  it('rejects renaming a template to a name another template already uses', async () => {
    await expect(
      oystehrZambdas.zambda.execute({ id: 'admin-rename-template', templateId, newName: otherTemplateName })
    ).rejects.toThrow();
  });

  // A template matches the case-insensitive title search against itself, so a case-only rename of the
  // same template must be allowed (excludeTemplateId).
  it('allows a case-only rename of the same template', async () => {
    const lowerName = `it case ${randomUUID().slice(0, 8)}`;
    const created = await oystehrZambdas.zambda.execute({
      id: 'admin-create-template',
      encounterId: base.encounter.id,
      templateName: lowerName,
    });
    const caseTemplateId = (created.output as { templateId: string }).templateId;
    try {
      const response = await oystehrZambdas.zambda.execute({
        id: 'admin-rename-template',
        templateId: caseTemplateId,
        newName: lowerName.toUpperCase(),
      });
      expect((response.output as { newName: string }).newName).toBe(lowerName.toUpperCase());
    } finally {
      try {
        await oystehrZambdas.zambda.execute({ id: 'admin-delete-template', templateId: caseTemplateId });
      } catch {
        // best-effort
      }
    }
  });
});
