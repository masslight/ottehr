import { APIError, SLOT_UNAVAILABLE_ERROR } from 'utils/lib/types/errors';

/**
 * When the server refuses an open time that staff made longer than its service (it now runs into another visit
 * or past the provider's hours), the "Check before booking" warning to confirm with "Book anyway" (L2).
 */
export const lengthRefusalWarning = (error: unknown, lengthMinutes: number, slotMinutes: number): string | undefined =>
  lengthMinutes > slotMinutes && (error as APIError)?.code === SLOT_UNAVAILABLE_ERROR.code
    ? `At ${lengthMinutes} min, this visit runs into another visit or past the provider's hours.`
    : undefined;
