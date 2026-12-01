import { describe, expect, it } from 'vitest';
import {
  ALLERGY_REACTION_UNKNOWN,
  ALLERGY_REACTIONS,
  allergyReactionsFromFhir,
  allergyReactionsToFhir,
  formatAllergyWithReactions,
  isDangerousAllergyReaction,
  mergeAllergyReactions,
  normalizeAllergyReactions,
  suggestedAllergyReactions,
} from './allergy-reactions';

const SNOMED = 'http://snomed.info/sct';
const DAR = 'http://terminology.hl7.org/CodeSystem/data-absent-reason';

describe('reaction list', () => {
  it('is alphabetical with the ticket codes', () => {
    expect(ALLERGY_REACTIONS.map((reaction) => reaction.label)).toEqual([
      'anaphylaxis',
      'diarrhea',
      'hives',
      'itching',
      'nausea / vomiting',
      'rash',
      'runny nose / sneezing',
      'shortness of breath / wheezing',
      'swelling (angioedema)',
    ]);
    expect(Object.fromEntries(ALLERGY_REACTIONS.map((r) => [r.label, r.codes.map((c) => c.code)]))).toEqual({
      anaphylaxis: ['39579001'],
      diarrhea: ['62315008'],
      hives: ['247472004'],
      itching: ['418363000'],
      'nausea / vomiting': ['16932000'],
      rash: ['271807003'],
      'runny nose / sneezing': ['64531003', '76067001'],
      'shortness of breath / wheezing': ['267036007', '56018004'],
      'swelling (angioedema)': ['41291007'],
    });
    expect(ALLERGY_REACTIONS.every((r) => r.codes.every((c) => c.system === SNOMED))).toBe(true);
  });

  it('marks the 3 life-threatening reactions', () => {
    expect(ALLERGY_REACTIONS.filter((r) => isDangerousAllergyReaction(r.label)).map((r) => r.label)).toEqual([
      'anaphylaxis',
      'shortness of breath / wheezing',
      'swelling (angioedema)',
    ]);
  });
});

describe('normalizeAllergyReactions', () => {
  it('orders listed reactions by the list, then typed ones as added, matching names without capitals', () => {
    expect(
      normalizeAllergyReactions(['swollen lips', 'Rash', 'hives', 'Lip tingling', 'HIVES', 'swollen LIPS'])
    ).toEqual(['hives', 'rash', 'swollen lips', 'Lip tingling']);
  });

  it('lets any other reaction replace "unknown"', () => {
    expect(normalizeAllergyReactions([ALLERGY_REACTION_UNKNOWN])).toEqual([ALLERGY_REACTION_UNKNOWN]);
    expect(normalizeAllergyReactions([ALLERGY_REACTION_UNKNOWN, 'rash'])).toEqual(['rash']);
    expect(normalizeAllergyReactions(['  ', ''])).toEqual([]);
  });
});

describe('FHIR round trip', () => {
  it('saves one reaction entry with one manifestation per code, typed reactions as text only', () => {
    const fhir = allergyReactionsToFhir(['swollen lips', 'runny nose / sneezing', 'hives']);
    expect(fhir).toEqual([
      {
        manifestation: [
          { coding: [{ system: SNOMED, code: '247472004', display: 'Hives' }] },
          { coding: [{ system: SNOMED, code: '64531003', display: 'Nasal discharge' }] },
          { coding: [{ system: SNOMED, code: '76067001', display: 'Sneezing' }] },
          { text: 'swollen lips' },
        ],
      },
    ]);
    expect(allergyReactionsFromFhir(fhir)).toEqual(['hives', 'runny nose / sneezing', 'swollen lips']);
  });

  it('saves "unknown / patient unsure" as DataAbsentReason unknown and reads it back', () => {
    const fhir = allergyReactionsToFhir([ALLERGY_REACTION_UNKNOWN]);
    expect(fhir).toEqual([{ manifestation: [{ coding: [{ system: DAR, code: 'unknown', display: 'Unknown' }] }] }]);
    expect(allergyReactionsFromFhir(fhir)).toEqual([ALLERGY_REACTION_UNKNOWN]);
  });

  it('codes a name only from its own list: a typed listed name gets the code, anything else stays text', () => {
    expect(allergyReactionsToFhir(['ANAPHYLAXIS', '<b>x</b>'])).toEqual([
      {
        manifestation: [
          { coding: [{ system: SNOMED, code: '39579001', display: 'Anaphylaxis' }] },
          { text: '<b>x</b>' },
        ],
      },
    ]);
  });

  it('writes nothing for no reactions and reads nothing from none', () => {
    expect(allergyReactionsToFhir([])).toBeUndefined();
    expect(allergyReactionsToFhir(undefined)).toBeUndefined();
    expect(allergyReactionsFromFhir(undefined)).toEqual([]);
  });

  it('reads a two-code item from either of its codes as one item', () => {
    expect(allergyReactionsFromFhir([{ manifestation: [{ coding: [{ system: SNOMED, code: '56018004' }] }] }])).toEqual(
      ['shortness of breath / wheezing']
    );
  });
});

describe('formatAllergyWithReactions', () => {
  it('formats the Review & Sign / PDF text', () => {
    expect(formatAllergyWithReactions('Aspirin', ['itching', 'hives'])).toBe('Aspirin (hives, itching)');
    expect(formatAllergyWithReactions('Amoxicillin', ['swollen lips', 'hives'])).toBe(
      'Amoxicillin (hives, swollen lips)'
    );
    expect(formatAllergyWithReactions('Aspirin', [ALLERGY_REACTION_UNKNOWN])).toBe('Aspirin (reaction unknown)');
    expect(formatAllergyWithReactions('Tree Nuts', [])).toBe('Tree Nuts');
    expect(formatAllergyWithReactions('Tree Nuts', undefined)).toBe('Tree Nuts');
  });
});

describe('AI suggestions', () => {
  it('suggestedAllergyReactions keeps list reactions only, in list order, never unknown', () => {
    expect(
      suggestedAllergyReactions(['Rash', 'swollen lips', ALLERGY_REACTION_UNKNOWN, 'hives', 7, { code: 'x' }])
    ).toEqual(['hives', 'rash']);
    expect(suggestedAllergyReactions('hives')).toEqual([]);
    expect(suggestedAllergyReactions(undefined)).toEqual([]);
  });

  it('mergeAllergyReactions keeps the existing reactions and clears unknown', () => {
    expect(mergeAllergyReactions(['swollen lips', 'rash'], ['hives'])).toEqual(['hives', 'rash', 'swollen lips']);
    expect(mergeAllergyReactions([ALLERGY_REACTION_UNKNOWN], ['hives'])).toEqual(['hives']);
    expect(mergeAllergyReactions(undefined, ['hives'])).toEqual(['hives']);
  });
});
