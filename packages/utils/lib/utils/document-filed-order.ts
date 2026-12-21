/** When a document was filed, in epoch ms; a missing or unparseable date counts as later than every real one. */
const filedAtMs = (date: string | undefined): number => {
  const time = date ? Date.parse(date) : NaN;
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
};

/**
 * Orders documents by the date they were filed, oldest first, with undated documents last. Dates are compared
 * as instants, so two dates written with different UTC offsets still sort chronologically. Equal dates compare
 * equal, so a stable sort keeps them in the order they were given. The Docs dialog and the server that builds
 * the packet both use it, so the files are sent in the order the dialog lists them.
 */
export const compareDocumentFiledDates = (a: string | undefined, b: string | undefined): number => {
  const first = filedAtMs(a);
  const second = filedAtMs(b);
  return first === second ? 0 : first < second ? -1 : 1;
};
