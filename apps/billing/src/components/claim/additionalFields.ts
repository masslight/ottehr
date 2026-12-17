import { create } from 'zustand';

export type AdditionalFieldKey = 'priorAuthorizationNumber';

export interface AdditionalFieldDefinition {
  key: AdditionalFieldKey;
  label: string;
  maxLength: number;
  helperText?: string;
  /** Cleans the value up as it is typed. */
  normalize?: (value: string) => string;
  /** A problem worth pointing out that doesn't block saving. */
  warning?: (value: string) => string | undefined;
}

// CMS-1500 box 23 fits 29 characters and takes no hyphens or spaces (NUCC instruction manual)
const CMS1500_PRIOR_AUTH_MAX_LENGTH = 29;

const PRIOR_AUTHORIZATION_NUMBER: AdditionalFieldDefinition = {
  key: 'priorAuthorizationNumber',
  label: 'Prior Authorization Number',
  maxLength: 50,
  helperText: 'Alphanumeric characters only',
  normalize: (value) => value.replace(/[^a-z0-9]/gi, ''),
  warning: (value) =>
    value.length > CMS1500_PRIOR_AUTH_MAX_LENGTH
      ? `${value.length} characters: only ${CMS1500_PRIOR_AUTH_MAX_LENGTH} fit on a paper CMS-1500 (box 23)`
      : undefined,
};

/** Fields offered behind a service line's "+" icon. Add an entry here to offer another one. */
export const SERVICE_LINE_ADDITIONAL_FIELDS: AdditionalFieldDefinition[] = [PRIOR_AUTHORIZATION_NUMBER];

/** Fields in the claim's own "Additional fields" box. Add an entry here to offer another one. */
export const CLAIM_ADDITIONAL_FIELDS: AdditionalFieldDefinition[] = [PRIOR_AUTHORIZATION_NUMBER];

/** Additional field values of a service line or a claim; a field without a value is left out. */
export type AdditionalFieldValues = Partial<Record<AdditionalFieldKey, string>>;

/** A service line's fields that have a value, in display order. */
export const filledAdditionalFields = (
  values: AdditionalFieldValues
): { key: AdditionalFieldKey; label: string; value: string }[] =>
  SERVICE_LINE_ADDITIONAL_FIELDS.flatMap(({ key, label }) => {
    const value = values[key];
    return value ? [{ key, label, value }] : [];
  });

/** Trims the values and leaves out the empty ones. */
export const trimAdditionalFields = (values: AdditionalFieldValues): AdditionalFieldValues =>
  Object.fromEntries(
    Object.entries(values)
      .map(([key, value]) => [key, value.trim()])
      .filter(([, value]) => value)
  );

interface AdditionalFieldsState {
  // claim id -> one entry per service line, in line order
  linesByClaim: Record<string, AdditionalFieldValues[]>;
  // claim id -> the claim's own fields
  claimFields: Record<string, AdditionalFieldValues>;
  setClaimLines: (claimId: string, lines: AdditionalFieldValues[]) => void;
  setClaimFields: (claimId: string, fields: AdditionalFieldValues) => void;
}

// Prototype-only store: values live in memory, are lost on page reload and are never sent to the backend.
export const useAdditionalFieldsStore = create<AdditionalFieldsState>()((set) => ({
  linesByClaim: {},
  claimFields: {},
  setClaimLines: (claimId, lines) => set((state) => ({ linesByClaim: { ...state.linesByClaim, [claimId]: lines } })),
  setClaimFields: (claimId, fields) => set((state) => ({ claimFields: { ...state.claimFields, [claimId]: fields } })),
}));
