import { Medication } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { InventoryLot } from 'utils/lib/types/api/config/in-house-medications';
import {
  CVX_CODE_SYSTEM_URL,
  INVENTORY_MEDICATION_TYPE_CODE,
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { ImmunizationQuickPickData } from 'utils/lib/types/api/quick-picks.types';
import { MVX_MANUFACTURERS } from 'utils/lib/types/data/immunization/mvx-manufacturers.generated';
import { ImmunizationOrder } from 'utils/lib/types/data/immunization/types';
import { describe, expect, it } from 'vitest';
import {
  administrationErrors,
  administrationSummary,
  applyImmunizationQuickPick,
  catalogOrderVaccines,
  draftAdministrationDetails,
  emptyImmunizationForm,
  immunizationFormFromOrder,
  ImmunizationFormValues,
  immunizationOrderErrors,
  immunizationOrderRequest,
  immunizationQuickPickFrom,
  manufacturerBlank,
  mergeAdministeredDateTime,
  pickDate,
  pickLot,
  pickManufacturer,
  SAVED_MANUFACTURER,
  typeLot,
} from './immunizationForm';

const TDAP = { id: '115', name: 'Tdap' };
const CATALOG_TDAP = { ...TDAP, catalogId: 'catalog-115' };
const CATALOG = [CATALOG_TDAP, { id: '03', name: 'MMR', catalogId: 'catalog-03' }];
const LEGACY_VACCINE = { id: 'a3f1c2d4-0000-4000-8000-000000000001', name: 'Tdap (Adacel/Boostrix)' };
const PROVIDER = { id: 'prov-1', name: 'Dr. Test' };
const MERCK = MVX_MANUFACTURERS.find((manufacturer) => manufacturer.mvx === 'MSD')!;

const form = (
  details: ImmunizationFormValues['details'] = {},
  administrationDetails: ImmunizationFormValues['administrationDetails'] = {}
): ImmunizationFormValues => {
  const empty = emptyImmunizationForm();
  return {
    details: { ...empty.details, ...details },
    administrationDetails: { ...empty.administrationDetails, ...administrationDetails },
  };
};

const ORDERABLE = { medication: TDAP, dose: '0.5', units: 'ml', orderedProvider: PROVIDER };
const ADMINISTRABLE = {
  administeredDateTime: '2026-11-10T09:30:00.000-05:00',
  lot: 'L-42',
  expDate: '2027-01-31',
  ndc: '58160-0842-11',
  mvx: 'SKB',
  visGivenDate: '2026-11-10',
};

describe('immunizationFormFromOrder', () => {
  const order: ImmunizationOrder = {
    id: 'order-1',
    status: 'pending',
    encounterId: 'enc-1',
    details: { ...ORDERABLE, orderedDateTime: '2026-11-09T10:00:00Z', manufacturer: 'Merck' },
    administrationDetails: {
      lot: 'L-42',
      expDate: '2027-01-31',
      mvx: 'MSD',
      cvx: '115',
      ndc: '00006-4681-00',
      administeredProvider: { id: '', name: '' },
      administeredDateTime: '',
      emergencyContact: { relationship: 'parent', fullName: 'Martin Black', mobile: '+12025550178' },
    },
  };

  it('keeps what the form edits and leaves out what the server works out itself', () => {
    const values = immunizationFormFromOrder(order);

    expect(values.details).toEqual({ ...ORDERABLE, manufacturer: 'Merck' });
    expect(values.administrationDetails).toMatchObject({ lot: 'L-42', mvx: 'MSD', ndc: '00006-4681-00' });
    expect(values.administrationDetails).not.toHaveProperty('cvx');
    expect(values.administrationDetails).not.toHaveProperty('administeredProvider');
    expect(values.administrationDetails).not.toHaveProperty('emergencyContact');
  });

  it('gives an order without administration details empty ones', () => {
    expect(immunizationFormFromOrder({ ...order, administrationDetails: undefined }).administrationDetails).toEqual(
      emptyImmunizationForm().administrationDetails
    );
  });

  it('names a manufacturer saved by its MVX code alone as the list does, so the name it shows is saved', () => {
    // The old form had the name and the MVX code as two separate fields. The blank shows the list's name for a
    // code alone, which used to leave the order saved without a manufacturer.
    const byCodeAlone = { ...order, details: { ...order.details, manufacturer: undefined } };

    expect(immunizationFormFromOrder(byCodeAlone).details.manufacturer).toBe(MERCK.name);
    // a typed name stays as it was saved
    expect(immunizationFormFromOrder(order).details.manufacturer).toBe('Merck');
    // and a code the list does not have has no name to give
    const unlisted = { ...byCodeAlone, administrationDetails: { ...order.administrationDetails!, mvx: '1111fff' } };
    expect(immunizationFormFromOrder(unlisted).details.manufacturer).toBeUndefined();
  });
});

describe('applyImmunizationQuickPick', () => {
  const quickPick: ImmunizationQuickPickData = {
    name: 'Tdap adult',
    vaccine: TDAP,
    dose: '0.5',
    units: 'ml',
    route: '78421000',
    location: { code: '368208006', name: 'Left Deltoid' },
    manufacturer: 'GlaxoSmithKline',
    instructions: 'After consent',
    cvx: '999',
    mvx: 'SKB',
    cptCodes: [{ code: '90715', display: 'Tdap' }],
    ndc: '58160-0842-11',
    lot: 'L-42',
    expDate: '2027-01-31',
  };

  it('fills the order and the CPT codes on the order page, and none of the lot details the quick pick was saved with', () => {
    const start = form({ orderedProvider: PROVIDER });
    const values = applyImmunizationQuickPick(start, quickPick, true, CATALOG);

    expect(values.details).toEqual({
      orderedProvider: PROVIDER,
      medication: CATALOG_TDAP,
      dose: '0.5',
      units: 'ml',
      route: '78421000',
      location: { code: '368208006', name: 'Left Deltoid' },
      instructions: 'After consent',
    });
    expect(values.administrationDetails).toEqual({
      ...start.administrationDetails,
      cptCodes: [{ code: '90715', display: 'Tdap' }],
    });
  });

  it.each([
    ['its vaccine is not in the catalog', { id: '21', name: 'Varicella' }, CATALOG],
    ['it was saved against a vaccine that is not in the list', LEGACY_VACCINE, CATALOG],
    ['the catalog is empty', TDAP, []],
    ['the catalog is not loaded', TDAP, undefined],
  ])('fills the rest and leaves the vaccine to pick when %s', (_why, vaccine, catalog) => {
    const values = applyImmunizationQuickPick(form(), { ...quickPick, vaccine }, true, catalog);

    expect(values.details.medication).toBeUndefined();
    expect(values.details.dose).toBe('0.5');
    expect(values.administrationDetails.cptCodes).toEqual([{ code: '90715', display: 'Tdap' }]);
  });

  it('fills the catalog vaccine with the CVX code of the quick pick, named as the catalog names it', () => {
    const values = applyImmunizationQuickPick(
      form(),
      { ...quickPick, vaccine: { id: TDAP.id, name: 'MMR' } },
      true,
      CATALOG
    );

    expect(values.details.medication).toEqual(CATALOG_TDAP);
  });

  it('fills only the CPT codes on an order already placed, and keeps its lot details', () => {
    const placed = form(
      { ...ORDERABLE, dose: '1', instructions: 'Ordered instructions', manufacturer: MERCK.name },
      { lot: 'OLD', expDate: '2026-05-31', ndc: '00006-4681-00', mvx: MERCK.mvx }
    );

    const values = applyImmunizationQuickPick(placed, { ...quickPick, vaccine: { id: '03', name: 'MMR' } }, false);

    expect(values).toEqual({
      ...placed,
      administrationDetails: { ...placed.administrationDetails, cptCodes: [{ code: '90715', display: 'Tdap' }] },
    });
  });

  it('clears the CPT codes a quick pick does not have', () => {
    const values = applyImmunizationQuickPick(
      form(ORDERABLE, { lot: 'OLD', cptCodes: [{ code: '90471', display: 'admin' }] }),
      { name: 'Bare', vaccine: TDAP },
      true,
      CATALOG
    );

    expect(values.administrationDetails.lot).toBe('OLD');
    expect(values.administrationDetails.cptCodes).toEqual([]);
  });

  it.each([
    ['for another vaccine', { id: '03', name: 'MMR' }, CATALOG[1]],
    ['whose vaccine is not in the catalog', { id: '21', name: 'Varicella' }, undefined],
  ])("a quick pick %s clears the previous vaccine's lot details, and nothing else given", (_which, vaccine, picked) => {
    const typing = DateTime.invalid('a part is empty');
    const start = {
      ...form({ ...ORDERABLE, medication: CATALOG_TDAP, manufacturer: MERCK.name }, ADMINISTRABLE),
      unfinishedDates: { expDate: typing, visGivenDate: typing },
    };

    const values = applyImmunizationQuickPick(start, { ...quickPick, vaccine }, true, CATALOG);

    expect(values.details.medication).toEqual(picked);
    expect(values.details.manufacturer).toBe('');
    expect(values.administrationDetails).toEqual({
      ...start.administrationDetails,
      lot: '',
      expDate: '',
      ndc: '',
      mvx: '',
      cptCodes: quickPick.cptCodes,
    });
    expect(values.unfinishedDates).toEqual({ visGivenDate: typing });
  });

  it('keeps the lot details typed before any vaccine was picked', () => {
    const start = form({ manufacturer: MERCK.name }, ADMINISTRABLE);

    const values = applyImmunizationQuickPick(start, quickPick, true, CATALOG);

    expect(values.details).toMatchObject({ medication: CATALOG_TDAP, manufacturer: MERCK.name });
    expect(values.administrationDetails).toMatchObject(ADMINISTRABLE);
  });

  it('leaves the dates being typed as they are', () => {
    const typing = DateTime.invalid('a part is empty');
    const unfinishedDates = { expDate: typing, visGivenDate: typing };

    const values = applyImmunizationQuickPick({ ...form(ORDERABLE), unfinishedDates }, quickPick, false);

    expect(values.unfinishedDates).toEqual(unfinishedDates);
  });
});

describe('immunizationQuickPickFrom', () => {
  it('saves the order, the vaccine CVX code and the CPT codes, and none of the lot details', () => {
    const quickPick = immunizationQuickPickFrom(
      form(
        { ...ORDERABLE, manufacturer: MERCK.name },
        {
          mvx: MERCK.mvx,
          lot: 'L-42',
          expDate: '2027-01-31',
          ndc: '00006-4681-00',
          cptCodes: [{ code: '90715', display: 'Tdap' }],
        }
      ),
      'Tdap adult'
    );

    expect(quickPick).toEqual({
      name: 'Tdap adult',
      vaccine: TDAP,
      dose: '0.5',
      units: 'ml',
      route: undefined,
      location: undefined,
      instructions: undefined,
      cvx: '115',
      cptCodes: [{ code: '90715', display: 'Tdap' }],
    });
  });

  it('saves the vaccine by its CVX code and name, without its catalog entry', () => {
    const quickPick = immunizationQuickPickFrom(form({ ...ORDERABLE, medication: CATALOG_TDAP }), 'Tdap adult');

    expect(quickPick.vaccine).toEqual(TDAP);
    expect(quickPick.cvx).toBe('115');
  });

  it('saves no CVX code for a vaccine that is not in the list', () => {
    expect(immunizationQuickPickFrom(form({ medication: LEGACY_VACCINE }), 'Old').cvx).toBeUndefined();
  });
});

describe('catalogOrderVaccines', () => {
  const catalogEntry = (
    id: string | undefined,
    { cvx, name, type = INVENTORY_VACCINE_TYPE_CODE, status = 'active' }: Partial<Record<string, string>>
  ): Medication => ({
    resourceType: 'Medication',
    ...(id ? { id } : {}),
    ...(status === 'none' ? {} : { status: status as Medication['status'] }),
    identifier: [
      { system: MEDICATION_TYPE_SYSTEM, value: type },
      ...(name ? [{ system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: name }] : []),
    ],
    ...(cvx ? { code: { coding: [{ system: CVX_CODE_SYSTEM_URL, code: cvx }] } } : {}),
  });

  it('offers the active catalog vaccines by their CVX code and name, with their catalog entry, sorted by name', () => {
    expect(
      catalogOrderVaccines([
        catalogEntry('catalog-115', { cvx: '115', name: 'Tdap' }),
        catalogEntry('catalog-03', { cvx: '03', name: 'MMR' }),
        catalogEntry('catalog-20', { cvx: '20', name: 'DTaP', status: 'none' }),
      ])
    ).toEqual([
      { id: '20', name: 'DTaP', catalogId: 'catalog-20' },
      { id: '03', name: 'MMR', catalogId: 'catalog-03' },
      { id: '115', name: 'Tdap', catalogId: 'catalog-115' },
    ]);
  });

  it('leaves out inactive vaccines, medications and vaccine records without a CVX code, name or id', () => {
    expect(
      catalogOrderVaccines([
        catalogEntry('removed', { cvx: '21', name: 'Varicella', status: 'inactive' }),
        catalogEntry('drug', { name: 'Ibuprofen', type: INVENTORY_MEDICATION_TYPE_CODE }),
        catalogEntry('retired-config-vaccine', { name: 'DTaP (Infanrix/Daptacel)' }),
        catalogEntry('nameless', { cvx: '62' }),
        catalogEntry(undefined, { cvx: '03', name: 'MMR' }),
      ])
    ).toEqual([]);
  });
});

describe('immunizationOrderErrors', () => {
  it('asks for the immunization, the dose, the units and the ordering provider', () => {
    expect(immunizationOrderErrors(form())).toEqual([
      'Pick the immunization',
      'Enter the dose',
      'Pick the units',
      'Pick the ordering provider',
    ]);
  });

  it('accepts an order with those and nothing else', () => {
    expect(immunizationOrderErrors(form(ORDERABLE))).toEqual([]);
  });

  it.each(['0', '-1', 'abc'])('rejects the dose "%s"', (dose) => {
    expect(immunizationOrderErrors(form({ ...ORDERABLE, dose }))).toEqual(['Dose must be positive']);
  });

  it('asks to finish a date left half-typed, once for the date and time given', () => {
    // What a blank shows while it is being typed is not saved, so neither ordering nor administering may go on
    // while one shows anything but what will be saved.
    const typing = DateTime.invalid('a part is empty');

    expect(
      immunizationOrderErrors({
        ...form(ORDERABLE),
        unfinishedDates: { visGivenDate: typing, givenTime: typing, givenDate: typing, expDate: typing },
      })
    ).toEqual([
      'Finish entering the date and time given',
      'Finish entering the expiration date',
      'Finish entering the date the VIS was given',
    ]);
  });
});

describe('administrationErrors', () => {
  it('asks for when it was given, the lot, its expiry and NDC, the manufacturer and the VIS date', () => {
    expect(administrationErrors(form(ORDERABLE), undefined)).toEqual([
      'Enter the date and time given',
      'Enter the lot number',
      'Enter the expiration date',
      'Enter the NDC code',
      'Pick the manufacturer from the list',
      'Enter the date the VIS was given',
    ]);
  });

  it('asks for nothing more once those are filled: CPT codes are optional', () => {
    expect(administrationErrors(form(ORDERABLE, ADMINISTRABLE), undefined)).toEqual([]);
  });

  it('treats a whitespace-only lot or NDC as missing', () => {
    expect(administrationErrors(form(ORDERABLE, { ...ADMINISTRABLE, lot: '  ', ndc: ' ' }), undefined)).toEqual([
      'Enter the lot number',
      'Enter the NDC code',
    ]);
  });

  it('needs an MVX code: a manufacturer name typed before the list is not enough', () => {
    const typedName = form({ ...ORDERABLE, manufacturer: 'Some Pharma' }, { ...ADMINISTRABLE, mvx: '' });

    expect(administrationErrors(typedName, undefined)).toEqual(['Pick the manufacturer from the list']);
  });

  it('accepts an MVX code typed before the list', () => {
    expect(administrationErrors(form(ORDERABLE, { ...ADMINISTRABLE, mvx: '1111fff' }), undefined)).toEqual([]);
  });

  it('does not ask to enter a date that is being typed: ordering already asks to finish it', () => {
    const typing = DateTime.invalid('a part is empty');
    const values = {
      ...form(ORDERABLE, { ...ADMINISTRABLE, administeredDateTime: '', expDate: '', visGivenDate: undefined }),
      unfinishedDates: { givenTime: typing, expDate: typing, visGivenDate: typing },
    };

    expect(administrationErrors(values, undefined)).toEqual([]);
  });

  it('asks for a list vaccine when the order was placed before the list and has no CVX code', () => {
    const legacy = form({ ...ORDERABLE, medication: LEGACY_VACCINE }, ADMINISTRABLE);

    expect(administrationErrors(legacy, undefined)).toEqual([
      'Pick the immunization from the list: this one has no CVX code',
    ]);
    expect(administrationErrors(legacy, ' ')).toHaveLength(1);
    expect(administrationErrors(legacy, '140')).toEqual([]);
  });
});

describe('immunizationOrderRequest', () => {
  it('sends the filled values and leaves the empty ones out', () => {
    const request = immunizationOrderRequest(
      form({ ...ORDERABLE, route: '', instructions: '' }, { lot: 'L-42' }),
      'enc-1'
    );

    expect(request).toEqual({
      encounterId: 'enc-1',
      orderId: undefined,
      details: ORDERABLE,
      administrationDetails: { lot: 'L-42' },
    });
  });

  it('always sends administration details, so clearing them on an edit clears them on the order', () => {
    expect(immunizationOrderRequest(form(ORDERABLE), 'enc-1', 'order-1')).toMatchObject({
      orderId: 'order-1',
      administrationDetails: {},
    });
  });
});

describe('mergeAdministeredDateTime', () => {
  const now = DateTime.fromISO('2026-11-19T21:24:37.123');

  it('gives a date picked first the current time', () => {
    const merged = mergeAdministeredDateTime(undefined, DateTime.fromISO('2026-11-11T00:00:00'), 'date', now);

    expect(DateTime.fromISO(merged!).toFormat("yyyy-MM-dd'T'HH:mm:ss.SSS")).toBe('2026-11-11T21:24:00.000');
  });

  it('gives a time picked first the current date', () => {
    const merged = mergeAdministeredDateTime(undefined, DateTime.fromISO('2020-01-01T08:15:59'), 'time', now);

    expect(DateTime.fromISO(merged!).toFormat("yyyy-MM-dd'T'HH:mm:ss.SSS")).toBe('2026-11-19T08:15:00.000');
  });

  it('reads the picked date and time as they show, whatever zone the picker hands them in', () => {
    const pickedElsewhere = DateTime.fromISO('2026-11-11T00:00:00', { zone: 'Pacific/Auckland' });

    const merged = mergeAdministeredDateTime(undefined, pickedElsewhere, 'date', now);

    expect(DateTime.fromISO(merged!).toFormat("yyyy-MM-dd'T'HH:mm")).toBe('2026-11-11T21:24');
  });

  it('changes only the date when the date blank changes', () => {
    const merged = mergeAdministeredDateTime(
      DateTime.fromISO('2026-11-19T08:15:00').toISO()!,
      DateTime.fromISO('2026-11-11T00:00:00'),
      'date',
      now
    );

    expect(DateTime.fromISO(merged!).toFormat("yyyy-MM-dd'T'HH:mm")).toBe('2026-11-11T08:15');
  });

  it('changes only the time when the time blank changes', () => {
    const merged = mergeAdministeredDateTime(
      DateTime.fromISO('2026-11-11T08:15:00').toISO()!,
      DateTime.fromISO('2026-11-19T22:40:00'),
      'time',
      now
    );

    expect(DateTime.fromISO(merged!).toFormat("yyyy-MM-dd'T'HH:mm")).toBe('2026-11-11T22:40');
  });
});

describe('pickDate', () => {
  const now = DateTime.fromISO('2026-11-19T21:24:37.123');
  const givenEarlier = DateTime.fromISO('2026-11-10T09:30:00').toISO()!;
  // What the pickers hand over while a blank is being typed: an invalid date once a part of it is emptied, and a
  // real date for every digit of a year on its way to 2026 (0002, 0020, 0202).
  const typing = DateTime.invalid('a part is empty');
  const inYear = (year: number): DateTime => DateTime.fromObject({ year, month: 11, day: 11 });
  const given = (values: ImmunizationFormValues): string =>
    DateTime.fromISO(values.administrationDetails.administeredDateTime ?? '').toFormat('yyyy-MM-dd HH:mm');

  it('holds a part being typed in its blank, and keeps the date and time given as they were', () => {
    const values = pickDate(form(ORDERABLE, { administeredDateTime: givenEarlier }), 'givenTime', typing, now);

    expect(values.administrationDetails.administeredDateTime).toBe(givenEarlier);
    expect(values.unfinishedDates).toEqual({ givenTime: typing });
  });

  it('changes only the part typed again once it is whole: the other part is never taken from now', () => {
    // Saving nothing while the hour was typed again used to give the dose today's date, and the reverse for a day
    // typed again: the time of a dose given earlier became the current time.
    const typed = pickDate(form(ORDERABLE, { administeredDateTime: givenEarlier }), 'givenTime', typing, now);

    const values = pickDate(typed, 'givenTime', DateTime.fromISO('2026-11-19T10:45:00'), now);

    expect(given(values)).toBe('2026-11-10 10:45');
    expect(values.unfinishedDates).toEqual({});
  });

  it('saves a part made whole while the other is still being typed, and still holds the other', () => {
    const typed = pickDate(form(ORDERABLE, { administeredDateTime: givenEarlier }), 'givenDate', typing, now);

    const values = pickDate(typed, 'givenTime', DateTime.fromISO('2026-11-19T10:45:00'), now);

    expect(given(values)).toBe('2026-11-10 10:45');
    expect(values.unfinishedDates).toEqual({ givenDate: typing });
  });

  it.each([2, 20, 202])('holds the year %i in its blank: a year is saved once it is typed in full', (year) => {
    // Browsers give such years local-mean-time offsets with seconds (-04:56:02), which a saved ISO date-time
    // drops: saving every keystroke moved the time back a little, past midnight into the day before.
    const values = pickDate(form(ORDERABLE, { administeredDateTime: givenEarlier }), 'givenDate', inYear(year), now);

    expect(values.administrationDetails.administeredDateTime).toBe(givenEarlier);
    expect(values.unfinishedDates?.givenDate?.year).toBe(year);
    expect(given(pickDate(values, 'givenDate', inYear(2025), now))).toBe('2025-11-11 09:30');
  });

  it('clearing either blank clears the date and time given, and what was being typed in the other', () => {
    const typed = pickDate(form(ORDERABLE, { administeredDateTime: givenEarlier }), 'givenTime', typing, now);

    const cleared = pickDate(typed, 'givenDate', null, now);

    expect(cleared.administrationDetails.administeredDateTime).toBeUndefined();
    expect(cleared.unfinishedDates).toEqual({});
  });

  it('keeps a two-digit year out of the expiration date, and saves the date once its year is whole', () => {
    // "01/01/30" is the year 30: it used to be saved, and only the server turned it down
    const typed = pickDate(form(ORDERABLE, ADMINISTRABLE), 'expDate', DateTime.fromISO('0030-01-01'), now);

    expect(typed.administrationDetails.expDate).toBe(ADMINISTRABLE.expDate);
    expect(immunizationOrderErrors(typed)).toEqual(['Finish entering the expiration date']);

    const whole = pickDate(typed, 'expDate', DateTime.fromISO('2030-01-01'), now);
    expect(whole.administrationDetails.expDate).toBe('2030-01-01');
    expect(immunizationOrderErrors(whole)).toEqual([]);
  });

  it('records the VIS as given on its date, and not given once the date is cleared', () => {
    const recorded = pickDate(form(), 'visGivenDate', DateTime.fromISO('2026-11-10'), now);
    expect(recorded.administrationDetails).toMatchObject({ visGivenDate: '2026-11-10', visGiven: true });

    const cleared = pickDate(recorded, 'visGivenDate', null, now);
    expect(cleared.administrationDetails.visGivenDate).toBeUndefined();
    expect(cleared.administrationDetails.visGiven).toBe(false);
  });

  it('leaves the dates being typed empty in a draft, which cannot keep what their blanks show', () => {
    const typed = pickDate(
      pickDate(pickDate(form(ORDERABLE, ADMINISTRABLE), 'expDate', typing, now), 'givenTime', typing, now),
      'visGivenDate',
      typing,
      now
    );

    expect(draftAdministrationDetails(typed)).toEqual({
      ...emptyImmunizationForm().administrationDetails,
      ...ADMINISTRABLE,
      administeredDateTime: undefined,
      expDate: '',
      visGivenDate: undefined,
      visGiven: false,
    });
    expect(draftAdministrationDetails(form(ORDERABLE, ADMINISTRABLE))).toMatchObject(ADMINISTRABLE);
  });

  it('keeps the dates being typed when another blank changes', () => {
    const typed = pickDate(form(), 'visGivenDate', typing, now);

    expect(pickManufacturer(typed, 'MSD').unfinishedDates).toEqual({ visGivenDate: typing });
    expect(pickDate(typed, 'expDate', DateTime.fromISO('2027-01-31'), now).unfinishedDates).toEqual({
      visGivenDate: typing,
    });
  });
});

describe('manufacturerBlank', () => {
  const listOptions = MVX_MANUFACTURERS.map((manufacturer) => ({ value: manufacturer.mvx, label: manufacturer.name }));

  it('offers the MVX list, by manufacturer name', () => {
    expect(manufacturerBlank(form())).toEqual({ value: undefined, label: undefined, options: listOptions });
    expect(listOptions).toHaveLength(36);
  });

  it('shows a manufacturer picked from the list by its name', () => {
    const picked = { value: 'MSD', label: MERCK.name, options: listOptions };

    expect(manufacturerBlank(form({ manufacturer: MERCK.name }, { mvx: 'MSD' }))).toEqual(picked);
    // an MVX code alone, as a quick pick may hold it
    expect(manufacturerBlank(form({}, { mvx: 'MSD' }))).toEqual(picked);
  });

  it.each([
    ['a typed name without a code', { manufacturer: 'Some Pharma' }, { mvx: '' }, 'Some Pharma'],
    ['a typed code the list does not have', {}, { mvx: '1111fff' }, 'MVX 1111fff'],
    ['a typed name and code', { manufacturer: 'example' }, { mvx: '1111fff' }, 'example (MVX 1111fff)'],
    ['a typed name next to a code of the list', { manufacturer: 'Merck' }, { mvx: 'MSD' }, 'Merck (MVX MSD)'],
  ])('offers %s first, as it was saved, and keeps it picked', (_case, details, administrationDetails, label) => {
    const blank = manufacturerBlank(form(details, administrationDetails));

    expect(blank).toEqual({
      value: SAVED_MANUFACTURER,
      label,
      options: [{ value: SAVED_MANUFACTURER, label }, ...listOptions],
    });
  });
});

describe('pickManufacturer', () => {
  const typed = form({ manufacturer: 'example' }, { mvx: '1111fff', lot: 'L-42' });

  it('sets the name and the MVX code of the picked manufacturer together', () => {
    const picked = pickManufacturer(typed, 'MSD');

    expect(picked.details.manufacturer).toBe(MERCK.name);
    expect(picked.administrationDetails).toMatchObject({ mvx: 'MSD', lot: 'L-42' });
  });

  it('clears both', () => {
    const cleared = pickManufacturer(typed, undefined);

    expect(cleared.details.manufacturer).toBe('');
    expect(cleared.administrationDetails.mvx).toBe('');
  });

  it('leaves a manufacturer saved before the list as it is when it is picked again', () => {
    expect(pickManufacturer(typed, SAVED_MANUFACTURER)).toBe(typed);
  });
});

describe('administrationSummary', () => {
  it('is empty for a form with no administration details', () => {
    expect(administrationSummary(form(ORDERABLE))).toEqual([]);
  });

  it('lists what is filled, in the order of the sentences', () => {
    const values = form(
      { ...ORDERABLE, manufacturer: MERCK.name },
      {
        ...ADMINISTRABLE,
        mvx: 'MSD',
        cptCodes: [
          { code: '90715', display: 'Tdap' },
          { code: '90471', display: 'admin' },
        ],
      }
    );

    expect(administrationSummary(values)).toEqual([
      `Given ${DateTime.fromISO(ADMINISTRABLE.administeredDateTime).toLocaleString(DateTime.DATETIME_MED)}`,
      'Lot L-42',
      `expires ${DateTime.fromISO('2027-01-31').toLocaleString(DateTime.DATE_MED)}`,
      'NDC 58160-0842-11',
      MERCK.name,
      `VIS given ${DateTime.fromISO('2026-11-10').toLocaleString(DateTime.DATE_MED)}`,
      'CPT 90715, 90471',
    ]);
  });

  it('names a manufacturer saved before the list as it was saved', () => {
    expect(administrationSummary(form({ manufacturer: 'example' }, { mvx: '1111fff' }))).toEqual([
      'example (MVX 1111fff)',
    ]);
  });
});

describe('pickLot and typeLot', () => {
  const SKB = MVX_MANUFACTURERS.find((manufacturer) => manufacturer.mvx === 'SKB')!;
  const stockLot = (overrides: Partial<InventoryLot> = {}): InventoryLot => ({
    id: 'lot-a1',
    catalogMedicationId: 'catalog-115',
    locationId: 'loc-1',
    lotNumber: 'A1',
    expirationDate: '2027-07-31',
    ndc: '58160-0842-52',
    manufacturer: SKB.name,
    mvx: 'SKB',
    fundingSource: 'vfc',
    onHand: 4,
    unit: 'dose',
    status: 'active',
    ...overrides,
  });
  const typing = form(
    { ...ORDERABLE, medication: CATALOG_TDAP, manufacturer: MERCK.name },
    {
      lot: 'L-42',
      expDate: '2026-01-01',
      ndc: '00006-4047-41',
      mvx: 'MSD',
      cptCodes: [{ code: '90715', display: 'Tdap' }],
    }
  );

  it('a picked lot fills the lot number, its expiration date, NDC, MVX code and manufacturer name, and nothing else', () => {
    expect(pickLot(typing, stockLot({ manufacturer: 'GSK' }))).toEqual({
      details: { ...typing.details, manufacturer: SKB.name },
      administrationDetails: {
        ...typing.administrationDetails,
        lot: 'A1',
        expDate: '2027-07-31',
        ndc: '58160-0842-52',
        mvx: 'SKB',
      },
      unfinishedDates: {},
      lotDetailsFor: 'A1',
    });
  });

  it('drops an expiration date still being typed, and keeps the other dates being typed', () => {
    const given = DateTime.fromISO('0002-01-01');
    const picked = pickLot({ ...typing, unfinishedDates: { expDate: given, givenDate: given } }, stockLot());

    expect(picked.unfinishedDates).toEqual({ givenDate: given });
  });

  it("names the lot's manufacturer as the lot does, with no MVX code, when its MVX code is not in the list", () => {
    const picked = pickLot(typing, stockLot({ mvx: 'ZZZ', manufacturer: 'Old Maker' }));

    expect(picked.details.manufacturer).toBe('Old Maker');
    expect(picked.administrationDetails.mvx).toBe('');
  });

  it('leaves blank what the lot does not have', () => {
    const picked = pickLot(
      typing,
      stockLot({ expirationDate: '', ndc: undefined, mvx: undefined, manufacturer: undefined })
    );

    expect(picked.details.manufacturer).toBe('');
    expect(picked.administrationDetails).toMatchObject({ lot: 'A1', expDate: '', ndc: '', mvx: '' });
  });

  it('a lot typed over a picked one keeps only the typed number of the lot details', () => {
    const lots = [stockLot()];
    const typed = typeLot(pickLot(typing, lots[0]), 'Z9', lots);

    expect(typed.details).toEqual({ ...typing.details, manufacturer: '' });
    expect(typed.administrationDetails).toEqual({
      ...typing.administrationDetails,
      lot: 'Z9',
      expDate: '',
      ndc: '',
      mvx: '',
    });
  });

  describe("a saved order's lot", () => {
    const savedOrder: ImmunizationOrder = {
      id: 'order-1',
      status: 'pending',
      encounterId: 'enc-1',
      details: {
        ...ORDERABLE,
        medication: CATALOG_TDAP,
        orderedDateTime: '2026-11-09T10:00:00Z',
        manufacturer: SKB.name,
      },
      administrationDetails: {
        lot: 'A1',
        expDate: '2027-07-31',
        ndc: '58160-0842-52',
        mvx: 'SKB',
        cvx: '115',
        administeredProvider: { id: '', name: '' },
        administeredDateTime: '',
      },
    };
    const EXPIRATION = DateTime.fromISO('2028-02-29');

    it.each([
      ['still on hand', [stockLot()]],
      ['no longer on hand, while another lot is', [stockLot({ id: 'lot-b2', lotNumber: 'B2' })]],
      ['no longer on hand, and no lot is', []],
    ])('a lot typed over it drops its expiration date, NDC, MVX code and manufacturer when it is %s', (_case, lots) => {
      const typed = typeLot(immunizationFormFromOrder(savedOrder), 'Z9', lots);

      expect(typed.details.manufacturer).toBe('');
      expect(typed.administrationDetails).toMatchObject({ lot: 'Z9', expDate: '', ndc: '', mvx: '' });
    });

    it('drops them once: what is entered while the new lot is typed stays', () => {
      const started = typeLot(immunizationFormFromOrder(savedOrder), 'Z', []);
      const dated = pickDate(started, 'expDate', EXPIRATION);

      expect(typeLot(dated, 'Z9', []).administrationDetails).toMatchObject({ lot: 'Z9', expDate: '2028-02-29' });
    });

    it('keeps them when its number is typed again unchanged', () => {
      const saved = immunizationFormFromOrder(savedOrder);

      expect(typeLot(saved, 'A1', [])).toEqual(saved);
    });

    it('is not one a new lot drops details for once a quick pick for another vaccine has cleared it', () => {
      const saved = immunizationFormFromOrder(savedOrder);
      const replaced = applyImmunizationQuickPick(
        saved,
        { name: 'MMR', vaccine: { id: '03', name: 'MMR' } },
        true,
        CATALOG
      );
      const dated = pickDate(replaced, 'expDate', EXPIRATION);

      expect(typeLot(dated, 'M1', []).administrationDetails).toMatchObject({ lot: 'M1', expDate: '2028-02-29' });
    });
  });

  it('takes a lot saved with the time of its expiration date, as the earlier form saved it, as that listed lot', () => {
    const lots = [stockLot()];
    const saved = { ...pickLot(typing, lots[0]) };
    saved.administrationDetails = { ...saved.administrationDetails, expDate: '2027-07-31T00:00:00.000-04:00' };

    expect(typeLot(saved, 'Z9', lots).administrationDetails).toMatchObject({ lot: 'Z9', expDate: '', ndc: '' });
  });

  it.each([
    ['an empty lot', '', '2026-01-01'],
    ['a typed lot', 'L-42', '2026-01-01'],
    ['a listed lot number with another expiration date', 'A1', '2026-01-01'],
  ])('a lot typed over %s changes only the lot number', (_case, lot, expDate) => {
    const values = { ...typing, administrationDetails: { ...typing.administrationDetails, lot, expDate } };

    expect(typeLot(values, 'Z9', [stockLot()])).toEqual({
      ...values,
      administrationDetails: { ...values.administrationDetails, lot: 'Z9' },
    });
  });
});
