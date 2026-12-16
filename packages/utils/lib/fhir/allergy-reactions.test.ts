import { describe, expect, it } from 'vitest';
import {
  addsAllergyReactions,
  ALLERGY_REACTION_UNKNOWN,
  ALLERGY_REACTIONS,
  allergyReactionMatchesSearch,
  allergyReactionsFromFhir,
  allergyReactionsToFhir,
  findCurrentAllergy,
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
      'runny nose',
      'shortness of breath',
      'sneezing',
      'swelling',
      'swelling (angioedema)',
      'upset stomach',
      'wheezing',
    ]);
    expect(Object.fromEntries(ALLERGY_REACTIONS.map((r) => [r.label, r.code.code]))).toEqual({
      anaphylaxis: '39579001',
      diarrhea: '62315008',
      hives: '247472004',
      itching: '418363000',
      'nausea / vomiting': '16932000',
      rash: '271807003',
      'runny nose': '64531003',
      'shortness of breath': '267036007',
      sneezing: '76067001',
      swelling: '65124004',
      'swelling (angioedema)': '41291007',
      'upset stomach': '162059005',
      wheezing: '56018004',
    });
    expect(ALLERGY_REACTIONS.every((r) => r.code.system === SNOMED)).toBe(true);
  });

  it('marks the 4 life-threatening reactions', () => {
    expect(ALLERGY_REACTIONS.filter((r) => isDangerousAllergyReaction(r.label)).map((r) => r.label)).toEqual([
      'anaphylaxis',
      'shortness of breath',
      'swelling (angioedema)',
      'wheezing',
    ]);
  });
});

describe('reaction search', () => {
  it('matches the name anywhere in it, ignoring capitals', () => {
    expect(allergyReactionMatchesSearch('hives', 'HIV')).toBe(true);
    expect(allergyReactionMatchesSearch('swelling (angioedema)', 'angio')).toBe(true);
    expect(allergyReactionMatchesSearch('hives', 'urticaria')).toBe(false);
    expect(allergyReactionMatchesSearch('swollen lips', 'lips')).toBe(true);
    expect(allergyReactionMatchesSearch('rash', '')).toBe(true);
  });

  it('exact asks for the whole name', () => {
    expect(allergyReactionMatchesSearch('hives', ' HIVES ', true)).toBe(true);
    expect(allergyReactionMatchesSearch('hives', 'hive', true)).toBe(false);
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
  it('saves one reaction entry with one manifestation per reaction, typed reactions as text only', () => {
    const fhir = allergyReactionsToFhir(['swollen lips', 'sneezing', 'runny nose', 'hives']);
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
    expect(allergyReactionsFromFhir(fhir)).toEqual(['hives', 'runny nose', 'sneezing', 'swollen lips']);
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

  it('codes "swelling", "swelling (angioedema)" and "upset stomach" apart and reads each back', () => {
    const fhir = allergyReactionsToFhir(['Upset stomach', 'swelling (angioedema)', 'SWELLING']);
    expect(fhir).toEqual([
      {
        manifestation: [
          { coding: [{ system: SNOMED, code: '65124004', display: 'Swelling' }] },
          { coding: [{ system: SNOMED, code: '41291007', display: 'Angioedema' }] },
          { coding: [{ system: SNOMED, code: '162059005', display: 'Upset stomach' }] },
        ],
      },
    ]);
    expect(allergyReactionsFromFhir(fhir)).toEqual(['swelling', 'swelling (angioedema)', 'upset stomach']);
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

  it('addsAllergyReactions is true only when the merge changes the list', () => {
    expect(addsAllergyReactions(['hives'], ['Hives'])).toBe(false);
    expect(addsAllergyReactions(['hives'], [])).toBe(false);
    expect(addsAllergyReactions(['hives'], ['rash'])).toBe(true);
    expect(addsAllergyReactions([ALLERGY_REACTION_UNKNOWN], ['hives'])).toBe(true);
    expect(addsAllergyReactions(undefined, ['hives'])).toBe(true);
  });
});

describe('findCurrentAllergy', () => {
  const allergies = [
    { resourceId: 'a', name: 'Penicillin (Pen VK)', id: '777', current: true },
    { resourceId: 'b', name: 'Latex', current: true },
    { resourceId: 'c', name: 'Aspirin', id: '12', current: false },
  ];

  it('matches on the allergen id when both have one, whatever the names', () => {
    expect(findCurrentAllergy(allergies, { id: '777', name: 'Penicillins' })?.resourceId).toBe('a');
    expect(findCurrentAllergy(allergies, { id: '999', name: 'Penicillin (Pen VK)' })).toBeUndefined();
  });

  it('falls back to the name, ignoring capitals and spaces, when either side has no id', () => {
    expect(findCurrentAllergy(allergies, { name: ' penicillin (pen vk) ' })?.resourceId).toBe('a');
    expect(findCurrentAllergy(allergies, { id: '5', name: 'LATEX' })?.resourceId).toBe('b');
    expect(findCurrentAllergy(allergies, { name: '' })).toBeUndefined();
  });

  it('never matches an inactive allergy', () => {
    expect(findCurrentAllergy(allergies, { id: '12', name: 'Aspirin' })).toBeUndefined();
  });
});
