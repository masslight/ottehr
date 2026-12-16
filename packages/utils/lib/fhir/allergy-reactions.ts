import { AllergyIntoleranceReaction, CodeableConcept, Coding } from 'fhir/r4b';
import { SNOMED_CODE_SYSTEM } from '../types/data/labs/labs.constants';

/** The reaction list on the Allergies screen. The server codes reactions from this list only: it never
 * takes a code or code system from the client. */
export interface AllergyReactionOption {
  label: string;
  /** Its SNOMED CT code. */
  code: Coding;
  /** Can mean a life-threatening reaction: shown red on the Allergies screen. */
  dangerous?: boolean;
}

const snomed = (code: string, display: string): Coding => ({ system: SNOMED_CODE_SYSTEM, code, display });

/** Alphabetical: this is the order reactions are listed and saved in everywhere. */
export const ALLERGY_REACTIONS: readonly AllergyReactionOption[] = [
  { label: 'anaphylaxis', code: snomed('39579001', 'Anaphylaxis'), dangerous: true },
  { label: 'diarrhea', code: snomed('62315008', 'Diarrhea') },
  { label: 'hives', code: snomed('247472004', 'Hives') },
  { label: 'itching', code: snomed('418363000', 'Itching of skin') },
  { label: 'nausea / vomiting', code: snomed('16932000', 'Nausea and vomiting') },
  { label: 'rash', code: snomed('271807003', 'Rash') },
  { label: 'runny nose', code: snomed('64531003', 'Nasal discharge') },
  { label: 'shortness of breath', code: snomed('267036007', 'Shortness of breath'), dangerous: true },
  { label: 'sneezing', code: snomed('76067001', 'Sneezing') },
  { label: 'swelling', code: snomed('65124004', 'Swelling') },
  { label: 'swelling (angioedema)', code: snomed('41291007', 'Angioedema'), dangerous: true },
  { label: 'upset stomach', code: snomed('162059005', 'Upset stomach') },
  { label: 'wheezing', code: snomed('56018004', 'Wheezing'), dangerous: true },
];

/** Asked, and the patient didn't know. Saved as DataAbsentReason "unknown", never with a SNOMED code. */
export const ALLERGY_REACTION_UNKNOWN = 'unknown / patient unsure';

const UNKNOWN_CODING: Coding = {
  system: 'http://terminology.hl7.org/CodeSystem/data-absent-reason',
  code: 'unknown',
  display: 'Unknown',
};

/** The same words, ignoring capitals and spaces around them. */
export const sameText = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

export const findAllergyReaction = (name: string): AllergyReactionOption | undefined =>
  ALLERGY_REACTIONS.find((reaction) => sameText(reaction.label, name));

export const isUnknownAllergyReaction = (name: string): boolean => sameText(name, ALLERGY_REACTION_UNKNOWN);

/** The reaction search on the Allergies screen: the name contains the typed text; `exact` asks for the
 * whole name (capitals don't count). */
export const allergyReactionMatchesSearch = (name: string, search: string, exact = false): boolean =>
  exact ? sameText(name, search) : name.toLowerCase().includes(search.trim().toLowerCase());

export const isDangerousAllergyReaction = (name: string): boolean => Boolean(findAllergyReaction(name)?.dangerous);

/** The one order used everywhere: listed reactions in list order, then typed ones in the order added.
 * Names matching a listed reaction (capitals don't count) become that reaction; duplicates go. "unknown"
 * stands alone: any other reaction replaces it. */
export const normalizeAllergyReactions = (names: readonly string[] | undefined): string[] => {
  const cleaned = (names ?? []).map((name) => name.trim()).filter(Boolean);
  const listed = ALLERGY_REACTIONS.filter((reaction) => cleaned.some((name) => sameText(name, reaction.label))).map(
    (reaction) => reaction.label
  );
  const typed: string[] = [];
  for (const name of cleaned) {
    if (findAllergyReaction(name) || isUnknownAllergyReaction(name)) continue;
    if (!typed.some((other) => sameText(other, name))) typed.push(name);
  }
  const known = [...listed, ...typed];
  if (known.length) return known;
  return cleaned.some(isUnknownAllergyReaction) ? [ALLERGY_REACTION_UNKNOWN] : [];
};

/** One reaction entry, one manifestation per reaction; a typed reaction is a text-only manifestation. */
export const allergyReactionsToFhir = (
  names: readonly string[] | undefined
): AllergyIntoleranceReaction[] | undefined => {
  const reactions = normalizeAllergyReactions(names);
  if (!reactions.length) return undefined;
  const manifestation = reactions.flatMap((name): CodeableConcept[] => {
    if (isUnknownAllergyReaction(name)) return [{ coding: [UNKNOWN_CODING] }];
    const listed = findAllergyReaction(name);
    return [listed ? { coding: [{ ...listed.code }] } : { text: name }];
  });
  return [{ manifestation }];
};

export const allergyReactionsFromFhir = (reactions: readonly AllergyIntoleranceReaction[] | undefined): string[] => {
  const names: string[] = [];
  for (const manifestation of (reactions ?? []).flatMap((reaction) => reaction.manifestation ?? [])) {
    const codings = manifestation.coding ?? [];
    const listed = ALLERGY_REACTIONS.find((reaction) =>
      codings.some((coding) => coding.system === reaction.code.system && coding.code === reaction.code.code)
    );
    if (listed) names.push(listed.label);
    else if (codings.some((coding) => coding.system === UNKNOWN_CODING.system && coding.code === UNKNOWN_CODING.code))
      names.push(ALLERGY_REACTION_UNKNOWN);
    else {
      const text = manifestation.text ?? codings.find((coding) => coding.display)?.display;
      if (text) names.push(text);
    }
  }
  return normalizeAllergyReactions(names);
};

/** AI suggestions (AutoChart, Oystehr AI): only reactions on the list, by their list name, in list order.
 * Anything else the model returns is dropped, and "unknown / patient unsure" is never suggested. */
export const suggestedAllergyReactions = (raw: unknown): string[] =>
  Array.isArray(raw)
    ? ALLERGY_REACTIONS.filter((reaction) =>
        raw.some((name) => typeof name === 'string' && sameText(name, reaction.label))
      ).map((reaction) => reaction.label)
    : [];

/** A suggestion added to an allergy keeps the reactions it has; a new reaction clears "unknown". */
export const mergeAllergyReactions = (current: readonly string[] | undefined, added: readonly string[]): string[] =>
  normalizeAllergyReactions([...(current ?? []), ...added]);

/** Whether adding these reactions changes the allergy's list (a suggestion with nothing new saves nothing). */
export const addsAllergyReactions = (current: readonly string[] | undefined, added: readonly string[]): boolean =>
  mergeAllergyReactions(current, added).join('\n') !== normalizeAllergyReactions(current).join('\n');

/** The current allergy a suggestion is for (AutoChart, Oystehr AI): the same eRx allergen id when both
 * have one, otherwise the same name. An inactive allergy never matches, so a new one is added. */
export const findCurrentAllergy = <T extends { id?: string; name?: string; current?: boolean }>(
  allergies: readonly T[] | undefined,
  target: { id?: string; name?: string }
): T | undefined =>
  allergies?.find(
    (allergy) =>
      allergy.current &&
      (allergy.id && target.id
        ? allergy.id === target.id
        : Boolean(target.name?.trim()) && sameText(allergy.name ?? '', target.name ?? ''))
  );

/** Review & Sign and the PDFs: "Aspirin (hives, itching)", "Aspirin (reaction unknown)", or the name only. */
export const formatAllergyWithReactions = (name: string, reactions: readonly string[] | undefined): string => {
  const list = normalizeAllergyReactions(reactions);
  if (!list.length) return name;
  if (list.length === 1 && isUnknownAllergyReaction(list[0])) return `${name} (reaction unknown)`;
  return `${name} (${list.join(', ')})`;
};
