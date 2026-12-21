import { DateTime } from 'luxon';
import { normalizeNdcTo11Digits } from './billing.constants';

const CLAIM_FILTER_DATE_FORMAT = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

export const isClaimFilterDate = (value: string): boolean =>
  CLAIM_FILTER_DATE_FORMAT.test(value) && DateTime.fromISO(value, { setZone: true }).isValid;

export const claimFilterDay = (value: string | undefined): string | null =>
  value ? DateTime.fromISO(value, { setZone: true }).toISODate() : null;

export const normalizeClaimCode = (code: string | undefined): string => (code ?? '').trim().toUpperCase();
export const normalizeDiagnosisCode = (code: string | undefined): string =>
  normalizeClaimCode(code).replace(/[.\s]/g, '');
export const normalizeNdc = (code: string | undefined): string =>
  normalizeNdcTo11Digits((code ?? '').trim()).replace(/\D/g, '');
