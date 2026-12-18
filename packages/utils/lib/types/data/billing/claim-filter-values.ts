import { DateTime } from 'luxon';

// An ISO date, or a timestamp, as the FHIR date search takes it. Luxon alone reads more (20260701, 2026-W27).
const CLAIM_FILTER_DATE_FORMAT = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

export const isClaimFilterDate = (value: string): boolean =>
  CLAIM_FILTER_DATE_FORMAT.test(value) && DateTime.fromISO(value, { setZone: true }).isValid;

// The calendar day of a date or timestamp, in its own zone.
export const claimFilterDay = (value: string | undefined): string | null =>
  value ? DateTime.fromISO(value, { setZone: true }).toISODate() : null;

export const normalizeClaimCode = (code: string | undefined): string => (code ?? '').trim().toUpperCase();
// ICD-10 codes are stored without the dot.
export const normalizeDiagnosisCode = (code: string | undefined): string =>
  normalizeClaimCode(code).replace(/[.\s]/g, '');
// NDCs are stored as 11 plain digits.
export const normalizeNdc = (code: string | undefined): string => (code ?? '').replace(/\D/g, '');
