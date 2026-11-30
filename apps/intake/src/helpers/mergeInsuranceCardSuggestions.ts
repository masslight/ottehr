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
