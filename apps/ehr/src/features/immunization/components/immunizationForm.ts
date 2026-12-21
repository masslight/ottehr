import { Medication } from 'fhir/r4b';
import { DateTime } from 'luxon';
import type { BlankOption } from 'src/features/visits/in-person/components/procedures/narrative/InlineBlanks';
import { cleanupProperties } from 'src/helpers/misc.helper';
import { getMedicationName } from 'utils/lib/fhir/medication-administration';
import { getMedicationCvx, isVaccineCatalogMedication } from 'utils/lib/fhir/medication-inventory';
import { InventoryLot } from 'utils/lib/types/api/config/in-house-medications';
import { ImmunizationQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { MVX_MANUFACTURERS } from 'utils/lib/types/data/immunization/mvx-manufacturers.generated';
import {
  CreateUpdateImmunizationOrderRequest,
  ImmunizationOrder,
  InputImmunizationOrderAdministrationDetails,
  InputImmunizationOrderDetails,
} from 'utils/lib/types/data/immunization/types';
import { findCvxVaccine, getMvxManufacturer } from 'utils/lib/types/data/immunization/vaccine-lookup';

export type DateBlank = 'givenDate' | 'givenTime' | 'expDate' | 'visGivenDate';

export interface ImmunizationFormValues {
  details: Partial<InputImmunizationOrderDetails>;
  administrationDetails: InputImmunizationOrderAdministrationDetails;
  /** What a date or time blank shows while it is still being typed; the saved value stays as it was. */
  unfinishedDates?: Partial<Record<DateBlank, DateTime>>;
  lotDetailsFor?: string;
  typedNdc?: { ndc: string };
  manufacturerSource?: 'ndc' | 'hand';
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

type OrderVaccine = InputImmunizationOrderDetails['medication'];

export const catalogOrderVaccines = (catalog: Medication[]): OrderVaccine[] =>
  catalog
    .flatMap((medication) => {
      const cvx = getMedicationCvx(medication);
      const name = getMedicationName(medication);
      const active = (medication.status ?? 'active') === 'active';
      return medication.id && cvx && name && active && isVaccineCatalogMedication(medication)
        ? [{ id: cvx, name, catalogId: medication.id }]
        : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));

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
    lotDetailsFor: order.administrationDetails?.lot?.trim() || undefined,
  };
};

export const applyImmunizationQuickPick = (
  values: ImmunizationFormValues,
  quickPick: ImmunizationQuickPickData,
  applyOrderDetails: boolean,
  catalog?: OrderVaccine[]
): ImmunizationFormValues => {
  // A quick pick for a vaccine the catalog does not have leaves the vaccine for the user to pick.
  const medication = catalog?.find((vaccine) => vaccine.id === quickPick.vaccine?.id);
  const replacesVaccine =
    applyOrderDetails && Boolean(values.details.medication) && values.details.medication?.id !== medication?.id;
  return {
    ...values,
    details: {
      ...values.details,
      ...(applyOrderDetails && {
        medication,
        dose: quickPick.dose,
        units: quickPick.units,
        route: quickPick.route,
        location: quickPick.location,
        instructions: quickPick.instructions,
      }),
      ...(replacesVaccine && { manufacturer: '' }),
    },
    administrationDetails: {
      ...values.administrationDetails,
      ...(replacesVaccine && { lot: '', expDate: '', ndc: '', mvx: '' }),
      cptCodes: quickPick.cptCodes ?? [],
    },
    ...(replacesVaccine && {
      unfinishedDates: withoutBlanks(values.unfinishedDates, ['expDate']),
      lotDetailsFor: undefined,
    }),
  };
};

export const immunizationQuickPickFrom = (
  { details, administrationDetails }: ImmunizationFormValues,
  name: string
): Omit<ImmunizationQuickPickData, 'id'> => ({
  name,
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

export const isPickedLot = ({ administrationDetails }: ImmunizationFormValues, lot: InventoryLot): boolean =>
  lot.lotNumber === administrationDetails.lot &&
  lot.expirationDate === (administrationDetails.expDate ?? '').slice(0, 10);

export const pickLot = (values: ImmunizationFormValues, lot: InventoryLot): ImmunizationFormValues => {
  const listed = getMvxManufacturer(lot.mvx);
  return {
    ...values,
    details: { ...values.details, manufacturer: listed?.name ?? lot.manufacturer ?? '' },
    administrationDetails: {
      ...values.administrationDetails,
      lot: lot.lotNumber,
      expDate: lot.expirationDate,
      ndc: lot.ndc ?? '',
      mvx: listed?.mvx ?? '',
    },
    unfinishedDates: withoutBlanks(values.unfinishedDates, ['expDate']),
    lotDetailsFor: lot.lotNumber,
  };
};

export const typeLot = (values: ImmunizationFormValues, lot: string, lots: InventoryLot[]): ImmunizationFormValues => {
  const detailsFor = values.lotDetailsFor ?? lots.find((listed) => isPickedLot(values, listed))?.lotNumber;
  if (detailsFor === undefined || lot.trim() === detailsFor.trim()) {
    return { ...values, administrationDetails: { ...values.administrationDetails, lot } };
  }
  return {
    ...values,
    details: { ...values.details, manufacturer: '' },
    administrationDetails: { ...values.administrationDetails, expDate: '', ndc: '', mvx: '', lot },
    unfinishedDates: withoutBlanks(values.unfinishedDates, ['expDate']),
    lotDetailsFor: undefined,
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
