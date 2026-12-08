import { DateTime } from 'luxon';
import type { BlankOption } from 'src/features/visits/in-person/components/procedures/narrative/InlineBlanks';
import { cleanupProperties } from 'src/helpers/misc.helper';
import { InventoryLot } from 'utils/lib/types/api/config/in-house-medications';
import { ImmunizationQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { MVX_MANUFACTURERS } from 'utils/lib/types/data/immunization/mvx-manufacturers.generated';
import {
  CreateUpdateImmunizationOrderRequest,
  ImmunizationOrder,
  InputImmunizationOrderAdministrationDetails,
  InputImmunizationOrderDetails,
  Vaccine,
} from 'utils/lib/types/data/immunization/types';
import { findCvxVaccine } from 'utils/lib/types/data/immunization/vaccine-lookup';
import { getMvxManufacturer } from 'utils/lib/types/data/immunization/vaccine-lookup';

export type DateBlank = 'givenDate' | 'givenTime' | 'expDate' | 'visGivenDate';

export interface ImmunizationFormValues {
  details: Partial<InputImmunizationOrderDetails>;
  administrationDetails: InputImmunizationOrderAdministrationDetails;
  /** What a date or time blank shows while it is still being typed; the saved value stays as it was. */
  unfinishedDates?: Partial<Record<DateBlank, DateTime>>;
}

export const EMPTY_ADMINISTRATION_DETAILS: InputImmunizationOrderAdministrationDetails = {
  lot: '',
  ndc: '',
  expDate: '',
  mvx: '',
  cptCodes: [],
  visGiven: false,
};

export const emptyImmunizationForm = (): ImmunizationFormValues => ({
  details: {},
  administrationDetails: { ...EMPTY_ADMINISTRATION_DETAILS },
});

const withoutBlanks = (
  unfinishedDates: ImmunizationFormValues['unfinishedDates'],
  blanks: DateBlank[]
): ImmunizationFormValues['unfinishedDates'] =>
  Object.fromEntries(Object.entries(unfinishedDates ?? {}).filter(([blank]) => !blanks.includes(blank as DateBlank)));

const manufacturerName = (name: string | undefined, mvx: string | undefined): string | undefined =>
  name?.trim() ? name : getMvxManufacturer(mvx?.trim())?.name ?? name;

/** A catalog vaccine as the form holds an order's vaccine: by its CVX code, with the catalog entry it is. */
export const orderVaccineFromCatalog = (vaccine: Vaccine): InputImmunizationOrderDetails['medication'] => ({
  id: vaccine.cvx,
  name: vaccine.name,
  catalogId: vaccine.id,
});

/** A quick pick points at an immunization by its CVX code: the catalog vaccine with that code, if there is one. */
const quickPickCatalogVaccine = (
  quickPick: ImmunizationQuickPickData,
  catalogVaccines: Vaccine[] | undefined
): InputImmunizationOrderDetails['medication'] | undefined => {
  const cvx = findCvxVaccine(quickPick.vaccine?.id)?.cvx;
  const vaccine = cvx ? catalogVaccines?.find((catalogVaccine) => catalogVaccine.cvx === cvx) : undefined;
  return vaccine && orderVaccineFromCatalog(vaccine);
};

/** The order's values less what the server works out itself. */
export const immunizationFormFromOrder = (order: ImmunizationOrder): ImmunizationFormValues => {
  const { orderedDateTime: _orderedDateTime, ...details } = order.details;
  const {
    administeredProvider: _administeredProvider,
    emergencyContact: _emergencyContact,
    cvx: _cvx,
    ...administrationDetails
  } = order.administrationDetails ?? {};
  return {
    details: { ...details, manufacturer: manufacturerName(details.manufacturer, order.administrationDetails?.mvx) },
    administrationDetails: { ...EMPTY_ADMINISTRATION_DETAILS, ...administrationDetails },
  };
};

/**
 * A quick pick fills the order part and the CPT codes. The lot, expiration date, NDC and manufacturer come from the
 * lot that is picked, so a quick pick saved with them does not fill them.
 */
export const applyImmunizationQuickPick = (
  values: ImmunizationFormValues,
  quickPick: ImmunizationQuickPickData,
  applyOrderDetails: boolean,
  catalogVaccines?: Vaccine[]
): ImmunizationFormValues => ({
  ...values,
  details: {
    ...values.details,
    ...(applyOrderDetails && {
      // A quick pick for a vaccine the catalog does not have leaves the vaccine for the user to pick.
      medication: quickPickCatalogVaccine(quickPick, catalogVaccines),
      dose: quickPick.dose,
      units: quickPick.units,
      route: quickPick.route,
      location: quickPick.location,
      instructions: quickPick.instructions,
    }),
  },
  administrationDetails: {
    ...values.administrationDetails,
    cptCodes: quickPick.cptCodes ?? [],
  },
});

/** A lot picked from stock fills what the box says: lot, expiration date, NDC and manufacturer. */
export const applyLotToForm = (values: ImmunizationFormValues, lot: InventoryLot): ImmunizationFormValues => ({
  ...values,
  details: { ...values.details, manufacturer: getMvxManufacturer(lot.mvx)?.name ?? lot.manufacturer ?? '' },
  administrationDetails: {
    ...values.administrationDetails,
    lot: lot.lotNumber,
    expDate: lot.expirationDate,
    ndc: lot.ndc ?? '',
    mvx: lot.mvx ?? '',
  },
  unfinishedDates: withoutBlanks(values.unfinishedDates, ['expDate']),
});

/**
 * A lot typed by hand is saved as typed. Typed over a lot that was picked from stock, it drops that lot's
 * expiration date, NDC and manufacturer for staff to enter.
 */
export const typeLotOnForm = (
  values: ImmunizationFormValues,
  typedLot: string | undefined,
  lots: InventoryLot[] | undefined
): ImmunizationFormValues => {
  const { lot } = values.administrationDetails;
  const replacesStockLot = !!lot && lot !== typedLot && !!lots?.some((stockLot) => stockLot.lotNumber === lot);
  return {
    ...values,
    details: replacesStockLot ? { ...values.details, manufacturer: '' } : values.details,
    administrationDetails: {
      ...values.administrationDetails,
      ...(replacesStockLot ? { expDate: '', ndc: '', mvx: '' } : {}),
      lot: typedLot,
    },
    unfinishedDates: replacesStockLot ? withoutBlanks(values.unfinishedDates, ['expDate']) : values.unfinishedDates,
  };
};

export const immunizationQuickPickFrom = (
  { details, administrationDetails }: ImmunizationFormValues,
  name: string
): Omit<ImmunizationQuickPickData, 'id'> => ({
  name,
  // by its CVX code, so a quick pick does not depend on one catalog entry
  vaccine: details.medication && { id: details.medication.id, name: details.medication.name },
  dose: details.dose,
  units: details.units,
  route: details.route,
  location: details.location,
  instructions: details.instructions,
  cvx: findCvxVaccine(details.medication?.id)?.cvx,
  cptCodes: administrationDetails.cptCodes,
});

export const UNFINISHED_DATE_ERRORS: Record<DateBlank, string> = {
  givenDate: 'Finish entering the date and time given',
  givenTime: 'Finish entering the date and time given',
  expDate: 'Finish entering the expiration date',
  visGivenDate: 'Finish entering the date the VIS was given',
};

export const immunizationOrderErrors = ({ details, unfinishedDates }: ImmunizationFormValues): string[] => {
  const errors: string[] = [];
  if (!details.medication?.id) errors.push('Pick the immunization');
  if (!(parseFloat(details.dose ?? '') > 0)) errors.push(details.dose ? 'Dose must be positive' : 'Enter the dose');
  if (!details.units) errors.push('Pick the units');
  if (!details.orderedProvider?.id) errors.push('Pick the ordering provider');
  const unfinished = (Object.keys(UNFINISHED_DATE_ERRORS) as DateBlank[]).filter((blank) => unfinishedDates?.[blank]);
  return [...errors, ...new Set(unfinished.map((blank) => UNFINISHED_DATE_ERRORS[blank]))];
};

/** `recordedCvx`: the CVX code saved with an order placed before the vaccine list, whose vaccine has none. */
export const administrationErrors = (
  { details, administrationDetails, unfinishedDates = {} }: ImmunizationFormValues,
  recordedCvx: string | undefined
): string[] => {
  const errors: string[] = [];
  if (details.medication?.id && !findCvxVaccine(details.medication.id) && !recordedCvx?.trim()) {
    errors.push('Pick the immunization from the list: this one has no CVX code');
  }
  if (!administrationDetails.administeredDateTime && !unfinishedDates.givenDate && !unfinishedDates.givenTime) {
    errors.push('Enter the date and time given');
  }
  if (!administrationDetails.lot?.trim()) errors.push('Enter the lot number');
  if (!administrationDetails.expDate && !unfinishedDates.expDate) errors.push('Enter the expiration date');
  if (!administrationDetails.ndc?.trim()) errors.push('Enter the NDC code');
  if (!administrationDetails.mvx?.trim()) errors.push('Pick the manufacturer from the list');
  if (!administrationDetails.visGivenDate && !unfinishedDates.visGivenDate) {
    errors.push('Enter the date the VIS was given');
  }
  return errors;
};

export const immunizationOrderRequest = (
  values: ImmunizationFormValues,
  encounterId: string,
  orderId?: string
): CreateUpdateImmunizationOrderRequest => {
  const { details, administrationDetails } = cleanupProperties(values) ?? {};
  return {
    encounterId,
    orderId,
    details,
    // always sent so that clearing every field on edit clears them on the order too
    administrationDetails: administrationDetails ?? {},
  };
};

export const mergeAdministeredDateTime = (
  current: string | undefined,
  next: DateTime,
  part: 'date' | 'time',
  now: DateTime = DateTime.now()
): string | undefined => {
  const saved = current ? DateTime.fromISO(current) : undefined;
  const base = saved?.isValid ? saved : now.set({ second: 0, millisecond: 0 });
  const merged =
    part === 'date'
      ? base.set({ year: next.year, month: next.month, day: next.day })
      : base.set({ hour: next.hour, minute: next.minute, second: 0, millisecond: 0 });
  return merged.toISO() ?? undefined;
};

const savedDate = (
  saved: InputImmunizationOrderAdministrationDetails,
  blank: DateBlank,
  next: DateTime | null,
  now: DateTime
): InputImmunizationOrderAdministrationDetails => {
  const date = next?.toISODate() ?? undefined;
  switch (blank) {
    case 'expDate':
      return { expDate: date ?? '' };
    case 'visGivenDate':
      return { visGivenDate: date, visGiven: Boolean(date) };
    default:
      return {
        administeredDateTime: next
          ? mergeAdministeredDateTime(saved.administeredDateTime, next, blank === 'givenDate' ? 'date' : 'time', now)
          : undefined,
      };
  }
};

export const pickDate = (
  values: ImmunizationFormValues,
  blank: DateBlank,
  next: DateTime | null,
  now: DateTime = DateTime.now()
): ImmunizationFormValues => {
  // a year before 1900 is one still being typed (0002, 0020, 0202)
  if (next && !(next.isValid && next.year >= 1900)) {
    return { ...values, unfinishedDates: { ...values.unfinishedDates, [blank]: next } };
  }
  const clearsGiven = !next && (blank === 'givenDate' || blank === 'givenTime');
  return {
    ...values,
    administrationDetails: {
      ...values.administrationDetails,
      ...savedDate(values.administrationDetails, blank, next, now),
    },
    unfinishedDates: withoutBlanks(values.unfinishedDates, clearsGiven ? ['givenDate', 'givenTime'] : [blank]),
  };
};

export const draftAdministrationDetails = (
  values: ImmunizationFormValues
): InputImmunizationOrderAdministrationDetails =>
  (Object.keys(values.unfinishedDates ?? {}) as DateBlank[]).reduce(
    (form, blank) => pickDate(form, blank, null),
    values
  ).administrationDetails;

const MVX_OPTIONS: BlankOption[] = MVX_MANUFACTURERS.map((manufacturer) => ({
  value: manufacturer.mvx,
  label: manufacturer.name,
}));

/** The manufacturer blank's option for a manufacturer saved before the list: none of the MVX codes. */
export const SAVED_MANUFACTURER = 'saved';

/** A manufacturer saved before the list is offered first, as it was saved, until one from the list replaces it. */
export const manufacturerBlank = ({
  details,
  administrationDetails,
}: ImmunizationFormValues): { value: string | undefined; label: string | undefined; options: BlankOption[] } => {
  const name = details.manufacturer?.trim();
  const mvx = administrationDetails.mvx?.trim();
  if (!name && !mvx) return { value: undefined, label: undefined, options: MVX_OPTIONS };
  const listed = getMvxManufacturer(mvx);
  if (listed && (!name || name === listed.name)) {
    return { value: listed.mvx, label: listed.name, options: MVX_OPTIONS };
  }
  const label = name && mvx ? `${name} (MVX ${mvx})` : name || `MVX ${mvx}`;
  return { value: SAVED_MANUFACTURER, label, options: [{ value: SAVED_MANUFACTURER, label }, ...MVX_OPTIONS] };
};

export const pickManufacturer = (values: ImmunizationFormValues, mvx: string | undefined): ImmunizationFormValues => {
  const manufacturer = getMvxManufacturer(mvx);
  // the saved manufacturer is not a new pick
  if (mvx && !manufacturer) return values;
  return {
    ...values,
    details: { ...values.details, manufacturer: manufacturer?.name ?? '' },
    administrationDetails: { ...values.administrationDetails, mvx: manufacturer?.mvx ?? '' },
  };
};

const formatDate = (isoDate: string): string => {
  const date = DateTime.fromISO(isoDate);
  return date.isValid ? date.toLocaleString(DateTime.DATE_MED) : isoDate;
};

export const administrationSummary = (values: ImmunizationFormValues): string[] => {
  const { administeredDateTime, lot, expDate, ndc, visGivenDate, cptCodes } = values.administrationDetails;
  const given = administeredDateTime ? DateTime.fromISO(administeredDateTime) : undefined;
  return [
    given?.isValid ? `Given ${given.toLocaleString(DateTime.DATETIME_MED)}` : '',
    lot ? `Lot ${lot}` : '',
    expDate ? `expires ${formatDate(expDate)}` : '',
    ndc ? `NDC ${ndc}` : '',
    manufacturerBlank(values).label ?? '',
    visGivenDate ? `VIS given ${formatDate(visGivenDate)}` : '',
    cptCodes?.length ? `CPT ${cptCodes.map((cptCode) => cptCode.code).join(', ')}` : '',
  ].filter(Boolean);
};
