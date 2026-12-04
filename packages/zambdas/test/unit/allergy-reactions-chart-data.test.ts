import { ALLERGY_REACTION_UNKNOWN } from 'utils/lib/fhir/allergy-reactions';
import { AllergyDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { describe, expect, it } from 'vitest';
import { validateRequestParameters } from '../../src/ehr/save-chart-data/validateRequestParameters';
import { makeAllergyDTO, makeAllergyResource, makeObservationDTO } from '../../src/shared/chart-data';
import { createMockZambdaInput } from './validate-request-parameters/helpers';

const roundTrip = (data: AllergyDTO): AllergyDTO =>
  makeAllergyDTO({ ...makeAllergyResource('enc-1', 'pat-1', data, 'known-allergy'), id: 'allergy-1' });

describe('allergy reactions: DTO <-> AllergyIntolerance', () => {
  it('saves picked reactions as SNOMED manifestations and reads them back in list order', () => {
    const resource = makeAllergyResource(
      'enc-1',
      'pat-1',
      { name: 'Aspirin', id: '123', current: true, reactions: ['itching', 'Hives'] },
      'known-allergy'
    );
    expect(resource.reaction).toEqual([
      {
        manifestation: [
          { coding: [{ system: 'http://snomed.info/sct', code: '247472004', display: 'Hives' }] },
          { coding: [{ system: 'http://snomed.info/sct', code: '418363000', display: 'Itching of skin' }] },
        ],
      },
    ]);
    expect(makeAllergyDTO({ ...resource, id: 'a1' }).reactions).toEqual(['hives', 'itching']);
  });

  it('keeps typed reactions as text, after the listed ones', () => {
    expect(roundTrip({ name: 'Amoxicillin', current: true, reactions: ['swollen lips', 'hives'] }).reactions).toEqual([
      'hives',
      'swollen lips',
    ]);
  });

  it('round-trips "unknown / patient unsure"', () => {
    expect(roundTrip({ name: 'Aspirin', current: false, note: 'n', reactions: [ALLERGY_REACTION_UNKNOWN] })).toEqual(
      expect.objectContaining({ current: false, note: 'n', reactions: [ALLERGY_REACTION_UNKNOWN] })
    );
  });

  it('writes no reaction and reads no reactions for an allergy without any', () => {
    const resource = makeAllergyResource('enc-1', 'pat-1', { name: 'Tree Nuts', current: true }, 'known-allergy');
    expect(resource.reaction).toBeUndefined();
    expect(makeAllergyDTO(resource).reactions).toBeUndefined();
  });
});

describe('save-chart-data validation: allergy reactions', () => {
  const body = (reactions: unknown): Record<string, unknown> => ({
    encounterId: '550e8400-e29b-41d4-a716-446655440000',
    allergies: [{ name: 'Aspirin', current: true, reactions }],
  });

  it('accepts reaction names', () => {
    expect(validateRequestParameters(createMockZambdaInput(body(['hives', 'typed']))).allergies?.[0].reactions).toEqual(
      ['hives', 'typed']
    );
  });

  it('rejects reactions that are not a list of names', () => {
    expect(() => validateRequestParameters(createMockZambdaInput(body([{ system: 'x', code: 'y' }])))).toThrow();
    expect(() => validateRequestParameters(createMockZambdaInput(body('hives')))).toThrow();
    expect(() => validateRequestParameters(createMockZambdaInput(body(['x'.repeat(201)])))).toThrow();
  });
});

describe('Oystehr AI allergy items: reactions', () => {
  it('reads back only reactions on the reaction list, never "unknown"', () => {
    const dto = makeObservationDTO({
      resourceType: 'Observation',
      id: 'obs-1',
      status: 'final',
      code: { text: 'ai-allergies' },
      meta: { tag: [{ code: 'ai-allergies' }] },
      valueString: 'Allergic to penicillin (hives).',
      component: [
        {
          code: { text: 'ai-allergies' },
          valueString: JSON.stringify({
            display: 'penicillin',
            searchTerms: ['penicillin'],
            reactions: ['Hives', 'swollen lips', ALLERGY_REACTION_UNKNOWN, { code: '39579001' }],
          }),
        },
        { code: { text: 'ai-allergies' }, valueString: JSON.stringify({ display: 'tree nuts', searchTerms: [] }) },
      ],
    });
    expect(dto && 'items' in dto ? dto.items : undefined).toEqual([
      { display: 'penicillin', searchTerms: ['penicillin'], reactions: ['hives'] },
      { display: 'tree nuts', searchTerms: [] },
    ]);
  });
});
