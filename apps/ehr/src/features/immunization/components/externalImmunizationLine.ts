import { DateTime } from 'luxon';
import { cleanupProperties } from 'src/helpers/misc.helper';
import { ImmunizationExternalSource, RecordExternalImmunizationRequest } from 'utils/lib/types/data/immunization/types';
import { findCvxVaccine } from 'utils/lib/types/data/immunization/vaccine-lookup';
import { emptyImmunizationForm, ImmunizationFormValues } from './immunizationForm';

/** The external line's own blanks: when, where and from what source the dose was given. */
export interface ExternalDoseValues {
  dateGiven?: string;
  place?: string;
  source?: ImmunizationExternalSource;
}

/** A dose administered externally on the order page. It holds its vaccine, lot and manufacturer where an order
 * holds them, so the same helpers read both; none of the order's other blanks are used. */
export interface ExternalImmunizationLine extends ImmunizationFormValues {
  key: number;
  external: ExternalDoseValues;
  /** What the date given blank shows while it is still being typed; the saved date stays as it was. */
  unfinishedDateGiven?: DateTime;
}

/** An external line as the draft keeps it: without its key and without a date that is still being typed. */
export type ExternalImmunizationLineDraft = Pick<
  ExternalImmunizationLine,
  'details' | 'administrationDetails' | 'external'
>;

let nextLineKey = 0;

export const emptyExternalLine = (): ExternalImmunizationLine => ({
  key: ++nextLineKey,
  ...emptyImmunizationForm(),
  external: {},
});

/** A line from the draft's saved values. */
export const externalLineFrom = (saved: ExternalImmunizationLineDraft): ExternalImmunizationLine => ({
  ...emptyExternalLine(),
  details: { ...saved.details },
  administrationDetails: { ...emptyImmunizationForm().administrationDetails, ...saved.administrationDetails },
  external: { ...saved.external },
});

export const externalLineDraft = ({
  details,
  administrationDetails,
  external,
}: ExternalImmunizationLine): ExternalImmunizationLineDraft => ({ details, administrationDetails, external });

/**
 * An order form nothing has been written in. With external lines on the page it is left out of the save, so the
 * page can record external doses without ordering anything. The ordering provider does not count: the page fills
 * it in for a provider.
 */
export const isUntouchedOrderForm = ({
  details,
  administrationDetails,
  unfinishedDates,
}: ImmunizationFormValues): boolean =>
  !details.medication &&
  !details.dose &&
  !details.units &&
  !details.route &&
  !details.location &&
  !details.instructions &&
  !details.associatedDx &&
  !details.manufacturer &&
  !administrationDetails.lot &&
  !administrationDetails.expDate &&
  !administrationDetails.ndc &&
  !administrationDetails.mvx &&
  !administrationDetails.administeredDateTime &&
  !administrationDetails.visGivenDate &&
  !administrationDetails.cptCodes?.length &&
  Object.keys(unfinishedDates ?? {}).length === 0;

/** The date given blank's change. A date still being typed (no year yet, or 0002, 0020, 0202) is only shown. */
export const pickExternalDateGiven = (
  line: ExternalImmunizationLine,
  next: DateTime | null
): ExternalImmunizationLine => {
  if (next && !(next.isValid && next.year >= 1900)) return { ...line, unfinishedDateGiven: next };
  return {
    ...line,
    external: { ...line.external, dateGiven: next?.toISODate() ?? undefined },
    unfinishedDateGiven: undefined,
  };
};

/** An external line needs only its vaccine; a date given cannot be in the future. */
export const externalLineErrors = (line: ExternalImmunizationLine): string[] => {
  const errors: string[] = [];
  if (!line.details.medication) errors.push('Pick the immunization');
  if (line.unfinishedDateGiven) errors.push('Finish entering the date given');
  const dateGiven = line.external?.dateGiven ? DateTime.fromISO(line.external.dateGiven) : undefined;
  if (dateGiven && dateGiven.startOf('day') > DateTime.now().startOf('day')) {
    errors.push('The date given cannot be in the future');
  }
  return errors;
};

/** The order page's save button: the orders and the external doses it will save, e.g. "Order Immunization · Record 2
 * External". */
export const orderButtonLabel = (lines: (ImmunizationFormValues & { external?: ExternalDoseValues })[]): string => {
  const external = lines.filter((line) => line.external).length;
  const orders = lines.length - external;
  return [
    orders === 1 ? 'Order Immunization' : orders ? `Order ${orders} Immunizations` : '',
    external ? `Record ${external} External` : '',
  ]
    .filter(Boolean)
    .join(' · ');
};

export const externalLineToRequest = (
  line: ExternalImmunizationLine,
  encounterId: string
): RecordExternalImmunizationRequest => ({
  encounterId,
  ...cleanupProperties({
    vaccine: line.details.medication,
    // the vaccine comes from the vaccine list, where its id is its CVX code
    cvx: findCvxVaccine(line.details.medication?.id)?.cvx,
    mvx: line.administrationDetails.mvx,
    manufacturer: line.details.manufacturer,
    lot: line.administrationDetails.lot,
    dateGiven: line.external?.dateGiven,
    place: line.external?.place,
    source: line.external?.source,
  }),
});
