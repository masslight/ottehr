import { arraysEqual } from 'src/features/visits/telemed/utils/auxiliary';
import {
  EligibilityConfig,
  MAX_ELIGIBILITY_SHORT_LIST_CODES,
} from 'utils/lib/types/api/eligibility-config/eligibility-config.types';
import { CopayBenefit } from 'utils/lib/types/data/telemed/eligibility.types';
import {
  ELIGIBILITY_SERVICE_TYPES,
  getEligibilityServiceTypeDescription,
} from 'utils/lib/types/data/telemed/eligibility-service-types';
import { selectShortListBenefits } from 'utils/lib/utils/eligibility-config';

export interface EligibilityConfigDraft {
  shortListCodes: string[];
  primaryCode: string | undefined;
}

export const PREVIEW_IN_NETWORK_COPAY_USD = 25;
export const PREVIEW_OUT_OF_NETWORK_COPAY_USD = 50;
export const PREVIEW_PERIOD_DESCRIPTION = 'Visit';

const SERVICE_TYPE_ORDER = new Map(ELIGIBILITY_SERVICE_TYPES.map(({ code }, index) => [code, index]));

const inServiceTypeOrder = (codes: string[]): string[] =>
  [...codes].sort((a, b) => (SERVICE_TYPE_ORDER.get(a) ?? Infinity) - (SERVICE_TYPE_ORDER.get(b) ?? Infinity));

export const toggleShortListCode = (draft: EligibilityConfigDraft, code: string): EligibilityConfigDraft => {
  if (draft.shortListCodes.includes(code)) {
    const shortListCodes = draft.shortListCodes.filter((selected) => selected !== code);
    return {
      shortListCodes,
      primaryCode: draft.primaryCode === code ? inServiceTypeOrder(shortListCodes)[0] : draft.primaryCode,
    };
  }
  if (draft.shortListCodes.length >= MAX_ELIGIBILITY_SHORT_LIST_CODES) {
    return draft;
  }
  return { shortListCodes: [...draft.shortListCodes, code], primaryCode: draft.primaryCode ?? code };
};

export const setPrimaryCode = (draft: EligibilityConfigDraft, code: string): EligibilityConfigDraft =>
  draft.shortListCodes.includes(code) ? { ...draft, primaryCode: code } : draft;

export const draftToConfig = (draft: EligibilityConfigDraft): EligibilityConfig | undefined =>
  draft.primaryCode && draft.shortListCodes.includes(draft.primaryCode)
    ? { shortListCodes: inServiceTypeOrder(draft.shortListCodes), primaryCode: draft.primaryCode }
    : undefined;

export const isDraftDirty = (draft: EligibilityConfigDraft, saved: EligibilityConfig): boolean =>
  draft.primaryCode !== saved.primaryCode || !arraysEqual(draft.shortListCodes, saved.shortListCodes);

const previewCopay = (code: string, inNetwork: boolean): CopayBenefit => ({
  code,
  description: getEligibilityServiceTypeDescription(code) ?? code,
  amountInUSD: inNetwork ? PREVIEW_IN_NETWORK_COPAY_USD : PREVIEW_OUT_OF_NETWORK_COPAY_USD,
  percentage: 0,
  coverageCode: 'B',
  coverageDescription: 'Co-Payment',
  periodCode: '27',
  periodDescription: PREVIEW_PERIOD_DESCRIPTION,
  levelCode: 'IND',
  levelDescription: 'Individual',
  inNetwork,
});

export const buildPreviewBenefits = (draft: EligibilityConfigDraft): CopayBenefit[] => {
  const config = draftToConfig(draft);
  if (!config) return [];
  return selectShortListBenefits(
    config.shortListCodes.flatMap((code) => [previewCopay(code, true), previewCopay(code, false)]),
    config
  );
};
