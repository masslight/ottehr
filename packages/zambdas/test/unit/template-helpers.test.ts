import { Condition, List, Observation, Procedure } from 'fhir/r4b';
import { chartDataTagSystem } from 'utils/lib/fhir/constants';
import { CODE_SYSTEM_ICD_10 } from 'utils/lib/helpers/rcm/constants';
import { APIErrorCode } from 'utils/lib/types/errors';
import { describe, expect, test } from 'vitest';
import {
  assertTemplateNameAvailable,
  hasTemplateRelevantTag,
  isDiagnosisCondition,
} from '../../src/ehr/shared/template-helpers';

const taggedCondition = (tagField: string, opts: { withIcd10?: boolean } = {}): Condition => ({
  resourceType: 'Condition',
  subject: { reference: 'Patient/p1' },
  encounter: { reference: 'Encounter/e1' },
  meta: { tag: [{ system: chartDataTagSystem(tagField), code: tagField }] },
  code: opts.withIcd10
    ? { coding: [{ system: CODE_SYSTEM_ICD_10, code: 'J45.909', display: 'Unspecified asthma, uncomplicated' }] }
    : undefined,
});

describe('isDiagnosisCondition', () => {
  test('returns true for a Condition tagged `diagnosis` with an ICD-10 code', () => {
    expect(isDiagnosisCondition(taggedCondition('diagnosis', { withIcd10: true }))).toBe(true);
  });

  test('returns false for a Medical Condition (Condition tagged `medical-condition`) even when it carries an ICD-10 code', () => {
    // This is the bug we are guarding against: Medical Conditions can carry ICD-10 codes (the UI lets users pick one),
    // and the previous discriminator (presence of ICD-10 code) would surface them as diagnoses incorrectly.
    expect(isDiagnosisCondition(taggedCondition('medical-condition', { withIcd10: true }))).toBe(false);
  });

  test('returns false for a Medical Condition without any ICD-10 code', () => {
    expect(isDiagnosisCondition(taggedCondition('medical-condition'))).toBe(false);
  });

  test('returns false for a Condition with no meta tag', () => {
    const cond: Condition = {
      resourceType: 'Condition',
      subject: { reference: 'Patient/p1' },
      code: { coding: [{ system: CODE_SYSTEM_ICD_10, code: 'J45.909' }] },
    };
    expect(isDiagnosisCondition(cond)).toBe(false);
  });

  test('returns false for non-Condition resources', () => {
    const obs: Observation = {
      resourceType: 'Observation',
      status: 'final',
      code: { coding: [] },
      meta: { tag: [{ system: chartDataTagSystem('diagnosis'), code: 'diagnosis' }] },
    };
    expect(isDiagnosisCondition(obs)).toBe(false);
  });

  test('returns false for undefined resource', () => {
    expect(isDiagnosisCondition(undefined)).toBe(false);
  });
});

describe('hasTemplateRelevantTag', () => {
  test.each([
    'chief-complaint',
    'mechanism-of-injury',
    'ros',
    'exam-observation-field',
    'ros-observation-field',
    'medical-decision',
    'patient-instruction',
    'cpt-code',
    'em-code',
    'diagnosis',
  ])('returns true for a resource tagged `%s`', (tagField) => {
    const resource: Observation = {
      resourceType: 'Observation',
      status: 'final',
      code: { coding: [] },
      meta: { tag: [{ system: chartDataTagSystem(tagField), code: tagField }] },
    };
    expect(hasTemplateRelevantTag(resource)).toBe(true);
  });

  test('returns false for a Medical Condition (the bug scenario)', () => {
    expect(hasTemplateRelevantTag(taggedCondition('medical-condition', { withIcd10: true }))).toBe(false);
    expect(hasTemplateRelevantTag(taggedCondition('medical-condition'))).toBe(false);
  });

  test('returns false for resources tagged with unrelated chart-data fields', () => {
    expect(hasTemplateRelevantTag(taggedCondition('known-allergy'))).toBe(false);
    expect(hasTemplateRelevantTag(taggedCondition('surgical-history'))).toBe(false);
    expect(hasTemplateRelevantTag(taggedCondition('hospitalization'))).toBe(false);
  });

  test('returns false for a resource with no meta tag', () => {
    const proc: Procedure = {
      resourceType: 'Procedure',
      status: 'completed',
      subject: { reference: 'Patient/p1' },
    };
    expect(hasTemplateRelevantTag(proc)).toBe(false);
  });

  test('returns false for undefined resource', () => {
    expect(hasTemplateRelevantTag(undefined)).toBe(false);
  });

  test('returns true if any one tag matches (resource may carry multiple tags)', () => {
    const resource: Procedure = {
      resourceType: 'Procedure',
      status: 'completed',
      subject: { reference: 'Patient/p1' },
      meta: {
        tag: [
          { system: 'https://example.com/unrelated', code: 'foo' },
          { system: chartDataTagSystem('cpt-code'), code: 'cpt-code' },
        ],
      },
    };
    expect(hasTemplateRelevantTag(resource)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// assertTemplateNameAvailable — duplicate template name guard (HOST-1262)
// ---------------------------------------------------------------------------

describe('assertTemplateNameAvailable', () => {
  // Minimal Oystehr stand-in: the search params are exercised by the FHIR server, so the mock just
  // returns whatever candidate Lists we want the exact-title re-check to run against.
  const makeOystehr = (candidates: List[]): any => ({
    fhir: {
      search: async () => ({ unbundle: () => candidates }),
    },
  });

  const makeTemplateList = (id: string, title: string): List => ({
    resourceType: 'List',
    id,
    status: 'current',
    mode: 'working',
    title,
  });

  test('resolves when no existing template shares the name', async () => {
    await expect(assertTemplateNameAvailable(makeOystehr([]), 'ASTHMA')).resolves.toBeUndefined();
  });

  test('throws ALREADY_EXISTS when a template with the exact name exists', async () => {
    await expect(
      assertTemplateNameAvailable(makeOystehr([makeTemplateList('t-1', 'ASTHMA')]), 'ASTHMA')
    ).rejects.toMatchObject({ code: APIErrorCode.ALREADY_EXISTS });
  });

  test('matches case-insensitively and ignores surrounding whitespace', async () => {
    await expect(
      assertTemplateNameAvailable(makeOystehr([makeTemplateList('t-1', 'Asthma')]), '  asthma  ')
    ).rejects.toMatchObject({ code: APIErrorCode.ALREADY_EXISTS });
  });

  test('does not throw when the FHIR prefix search over-matches a different name', async () => {
    // The default FHIR string search matches from the start of the string, so a search for "Asthma"
    // can return "Asthma Exacerbation"; the exact-title re-check must let that distinct name through.
    await expect(
      assertTemplateNameAvailable(makeOystehr([makeTemplateList('t-1', 'Asthma Exacerbation')]), 'Asthma')
    ).resolves.toBeUndefined();
  });

  test('ignores the template being renamed (excludeTemplateId) so a case-only rename is allowed', async () => {
    // Renaming "asthma" -> "ASTHMA" returns the same List from the case-insensitive search; excluding
    // it by id must let the rename through instead of treating the template as a conflict with itself.
    await expect(
      assertTemplateNameAvailable(makeOystehr([makeTemplateList('t-1', 'asthma')]), 'ASTHMA', {
        excludeTemplateId: 't-1',
      })
    ).resolves.toBeUndefined();
  });

  test('still throws when a DIFFERENT template holds the name during a rename', async () => {
    await expect(
      assertTemplateNameAvailable(
        makeOystehr([makeTemplateList('t-1', 'ASTHMA'), makeTemplateList('t-2', 'ASTHMA')]),
        'ASTHMA',
        { excludeTemplateId: 't-1' }
      )
    ).rejects.toMatchObject({ code: APIErrorCode.ALREADY_EXISTS });
  });
});
