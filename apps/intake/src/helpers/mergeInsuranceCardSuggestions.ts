import { GetInsuranceCardSuggestionsResponse } from 'utils/lib/types/api/get-insurance-card-suggestions.types';

/**
 * Combines the OCR suggestions of an insurance card's front and back image field-wise, with front
 * precedence (the same rule the EHR applies in useInsuranceCardExtraction): the back only fills
 * fields the front left empty — e.g. a TRICARE card's Benefits Number, which is printed on the
 * back only. A face that is missing or not a card contributes nothing; when neither face has
 * usable fields the front's (else the back's) response is returned as-is.
 */
export const mergeInsuranceCardSuggestions = (
  front: GetInsuranceCardSuggestionsResponse | undefined,
  back: GetInsuranceCardSuggestionsResponse | undefined
): GetInsuranceCardSuggestionsResponse | undefined => {
  const frontFields = front && !front.notACard ? front.fields : null;
  const backFields = back && !back.notACard ? back.fields : null;
  if (!frontFields || !backFields) {
    return (frontFields ? front : backFields ? back : front ?? back) ?? undefined;
  }
  const fields = { ...backFields };
  (Object.keys(frontFields) as (keyof typeof frontFields)[]).forEach((key) => {
    if (frontFields[key] != null) fields[key] = frontFields[key];
  });
  return { isInsuranceCard: true, readable: front?.readable ?? back?.readable ?? null, fields };
};

/**
 * What the observed `['insurance-card-suggestions', appointmentID, ordinal]` cache entry holds:
 * the merged suggestions the paperwork fields read (`GetInsuranceCardSuggestionsResponse`) plus the
 * raw per-face responses it was merged from. Keeping the faces INSIDE the observed entry ties
 * their lifetime to the displayed suggestions — a separate, observer-less cache entry would be
 * garbage-collected after React Query's gcTime while the merged one stays alive, and a later
 * upload of the other face would then replace the suggestions with that face alone.
 */
export interface InsuranceCardSuggestionsCacheEntry extends GetInsuranceCardSuggestionsResponse {
  faces: { front?: GetInsuranceCardSuggestionsResponse; back?: GetInsuranceCardSuggestionsResponse };
}

/** Records one face's fresh response in the cache entry and re-merges; pass `existing` straight from the cache. */
export const addFaceToInsuranceCardSuggestions = (
  existing: InsuranceCardSuggestionsCacheEntry | undefined,
  face: 'front' | 'back',
  response: GetInsuranceCardSuggestionsResponse
): InsuranceCardSuggestionsCacheEntry => {
  const faces = { ...existing?.faces, [face]: response };
  return { ...(mergeInsuranceCardSuggestions(faces.front, faces.back) ?? response), faces };
};

const NO_SUGGESTIONS: GetInsuranceCardSuggestionsResponse = {
  isInsuranceCard: false,
  notACard: true,
  readable: null,
  fields: null,
};

/**
 * Drops one face's response from the cache entry (its image was removed by the patient) and
 * re-merges what is left, so a removed image's fields can never leak into later suggestions.
 * Returns undefined when there is no entry to change. When no face remains, the entry becomes an
 * empty "no suggestions" one rather than being deleted: the suggestion fields observe this exact
 * entry and a removed query would never notify them.
 */
export const removeFaceFromInsuranceCardSuggestions = (
  existing: InsuranceCardSuggestionsCacheEntry | undefined,
  face: 'front' | 'back'
): InsuranceCardSuggestionsCacheEntry | undefined => {
  if (!existing) return undefined;
  const faces = { ...existing.faces };
  delete faces[face];
  return { ...(mergeInsuranceCardSuggestions(faces.front, faces.back) ?? NO_SUGGESTIONS), faces };
};
