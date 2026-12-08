import { DateTime } from 'luxon';

// Vaccines for Children (VFC): the age the program covers, which is also the age the counseling administration
// codes (90460/90461) are billed to, and the products that are given like a vaccine but billed differently.

/** VFC covers children through age 18. */
export const VFC_MAX_AGE_YEARS = 18;

/** Through 18: before the 19th birthday on `on`, the age VFC covers (and 90460/90461 are billed to). */
export const isThrough18 = (birthDate: string | undefined, on: DateTime = DateTime.now()): boolean => {
  const born = birthDate ? DateTime.fromISO(birthDate) : undefined;
  return !!born?.isValid && on < born.plus({ years: VFC_MAX_AGE_YEARS + 1 }).startOf('day');
};

/**
 * RSV monoclonal antibodies (nirsevimab CVX 306 and 307, clesrovimab 332): given and recorded like a vaccine, but
 * their administration is 96380 (with counseling) or 96381, never 90460/90461 or 90471/90472, which are for vaccine
 * and toxoid products only (AAP, Coding and payment for RSV immunizations).
 */
export const RSV_MONOCLONAL_ANTIBODY_CVX_CODES = new Set(['306', '307', '332']);
