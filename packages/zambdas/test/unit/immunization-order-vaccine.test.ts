import Oystehr from '@oystehr/sdk';
import { Medication, MedicationAdministration, Practitioner } from 'fhir/r4b';
import {
  INVENTORY_MEDICATION_TYPE_CODE,
  MEDICATION_CATALOG_ID_IDENTIFIER_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { InputImmunizationOrderDetails } from 'utils/lib/types/data/immunization/types';
import { findCvxVaccine } from 'utils/lib/types/data/immunization/vaccine-lookup';
import { APIErrorCode } from 'utils/lib/types/errors';
import { describe, expect, it, vi } from 'vitest';
import {
  CONTAINED_MEDICATION_ID,
  IMMUNIZATION_ORDER_MEDICATION_ID_EXTENSION_URL,
  makeVaccineMedication,
  updateOrderDetails,
} from '../../src/ehr/immunization/common';
import { makeCatalogVaccine, readCatalogEntry } from '../helpers/vaccine-catalog';

const practitioner: Practitioner = { resourceType: 'Practitioner', id: 'pr-1', name: [{ family: 'Lee' }] };

const LEGACY_VACCINE: Medication = {
  resourceType: 'Medication',
  id: CONTAINED_MEDICATION_ID,
  identifier: [
    { system: 'virtual-medication-type', value: 'virtual-vaccine-inventory' },
    { system: 'virtual-medication-identifier-name-system', value: 'Tdap (Adacel/Boostrix)' },
  ],
  extension: [{ url: IMMUNIZATION_ORDER_MEDICATION_ID_EXTENSION_URL, valueString: 'config-medication-tdap' }],
};

const TDAP = { id: '115', name: 'Tdap', catalogId: 'catalog-115' };
const MMR = { id: '03', name: 'MMR', catalogId: 'catalog-03' };

const CATALOG: Medication[] = [
  makeCatalogVaccine('115'),
  makeCatalogVaccine('03'),
  makeCatalogVaccine('21', { status: 'inactive' }),
  { ...makeCatalogVaccine('20'), status: undefined },
  {
    ...makeCatalogVaccine('62', { id: 'catalog-drug' }),
    identifier: [{ system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_MEDICATION_TYPE_CODE }],
  },
];

const newOrder = (): MedicationAdministration => ({
  resourceType: 'MedicationAdministration',
  status: 'in-progress',
  subject: { reference: 'Patient/p1' },
  effectiveDateTime: '2026-11-25T10:00:00Z',
});

const orderWith = (medication: Medication): MedicationAdministration => ({
  ...newOrder(),
  id: 'order-1',
  medicationReference: { reference: '#' + CONTAINED_MEDICATION_ID },
  contained: [medication],
});

const legacyOrder = (): MedicationAdministration => orderWith(structuredClone(LEGACY_VACCINE));

const unlinkedOrder = (): MedicationAdministration =>
  orderWith({
    ...makeVaccineMedication(findCvxVaccine('115')!),
    batch: { lotNumber: 'L-42', expirationDate: '2027-01-31' },
  });

const details = (medication: InputImmunizationOrderDetails['medication']): InputImmunizationOrderDetails => ({
  medication,
  dose: '0.5',
  units: 'mL',
  orderedProvider: { id: 'pr-1', name: 'Ann Lee' },
});

const mockOystehr = (catalog: Medication[] = CATALOG): { oystehr: Oystehr; get: ReturnType<typeof vi.fn> } => {
  const get = vi.fn(async ({ resourceType, id }: { resourceType: string; id: string }) =>
    resourceType === 'Medication' ? readCatalogEntry(catalog, id) : practitioner
  );
  return { oystehr: { fhir: { get } } as unknown as Oystehr, get };
};

const orderVaccine = (order: MedicationAdministration): Medication | undefined =>
  order.contained?.find((resource) => resource.id === CONTAINED_MEDICATION_ID) as Medication | undefined;

const catalogLinks = (order: MedicationAdministration): (string | undefined)[] =>
  (orderVaccine(order)?.identifier ?? [])
    .filter((identifier) => identifier.system === MEDICATION_CATALOG_ID_IDENTIFIER_SYSTEM)
    .map((identifier) => identifier.value);

const catalogReads = (get: ReturnType<typeof vi.fn>): unknown[] =>
  get.mock.calls.filter(([{ resourceType }]) => resourceType === 'Medication');

describe('immunization updateOrderDetails - vaccine', () => {
  it('orders a vaccine by its CVX code and links the order to the catalog entry that was picked', async () => {
    const order = newOrder();
    const { oystehr, get } = mockOystehr();

    await updateOrderDetails(order, details(TDAP), oystehr);

    expect(order.medicationReference).toEqual({ reference: '#' + CONTAINED_MEDICATION_ID });
    expect(orderVaccine(order)).toEqual({
      resourceType: 'Medication',
      id: CONTAINED_MEDICATION_ID,
      identifier: [
        { system: 'virtual-medication-type', value: 'virtual-vaccine-inventory' },
        { system: 'virtual-medication-identifier-name-system', value: 'Tdap' },
        { system: MEDICATION_CATALOG_ID_IDENTIFIER_SYSTEM, value: 'catalog-115' },
      ],
      code: {
        coding: [
          {
            system: 'http://hl7.org/fhir/sid/cvx',
            code: '115',
            display: 'tetanus toxoid, reduced diphtheria toxoid, and acellular pertussis vaccine, adsorbed',
          },
        ],
      },
      extension: [{ url: IMMUNIZATION_ORDER_MEDICATION_ID_EXTENSION_URL, valueString: '115' }],
    });
    expect(catalogReads(get)).toEqual([[{ resourceType: 'Medication', id: 'catalog-115' }]]);
  });

  it('rejects a new order for a vaccine that is not in the CVX list', async () => {
    const order = newOrder();

    await expect(
      updateOrderDetails(
        order,
        details({ id: 'config-medication-tdap', name: 'Tdap (Adacel/Boostrix)' }),
        mockOystehr().oystehr
      )
    ).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
      message: expect.stringContaining('"Tdap (Adacel/Boostrix)" is not in the vaccine list'),
    });
    expect(order.contained).toBeUndefined();
  });

  it.each([
    ['names a catalog entry that was removed', { id: '21', name: 'varicella', catalogId: 'catalog-21' }],
    ['names the catalog entry of another vaccine', { id: '115', name: 'Tdap', catalogId: 'catalog-03' }],
    ['names a catalog medication', { id: '62', name: 'HPV, quadrivalent', catalogId: 'catalog-drug' }],
    ['names a catalog entry that does not exist', { id: '115', name: 'Tdap', catalogId: 'catalog-gone' }],
  ])('rejects a new order whose vaccine %s', async (_why, medication) => {
    const order = newOrder();

    await expect(updateOrderDetails(order, details(medication), mockOystehr().oystehr)).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
      message: expect.stringContaining('is not in the vaccine catalog'),
    });
    expect(order.contained).toBeUndefined();
  });

  it('asks to select the vaccine again when a new order names no catalog entry, without reading the catalog', async () => {
    const order = newOrder();
    const { oystehr, get } = mockOystehr();

    await expect(updateOrderDetails(order, details({ id: '115', name: 'Tdap' }), oystehr)).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
      message: '"Tdap" is not linked to the vaccine catalog. Select the vaccine again from the catalog.',
    });
    expect(order.contained).toBeUndefined();
    expect(catalogReads(get)).toEqual([]);
  });

  it('takes a catalog entry with no status as active, as the catalog page does', async () => {
    const order = newOrder();

    await updateOrderDetails(
      order,
      details({ id: '20', name: 'DTaP', catalogId: 'catalog-20' }),
      mockOystehr().oystehr
    );

    expect(catalogLinks(order)).toEqual(['catalog-20']);
  });

  it('passes on a catalog read that fails for another reason than a missing entry', async () => {
    const order = newOrder();
    const { oystehr, get } = mockOystehr();
    get.mockRejectedValueOnce(new Error('FHIR unavailable')).mockResolvedValue(practitioner);

    await expect(updateOrderDetails(order, details(TDAP), oystehr)).rejects.toThrow('FHIR unavailable');
  });

  it('moves the link with the vaccine when the order is changed to another one', async () => {
    const order = newOrder();
    await updateOrderDetails(order, details(TDAP), mockOystehr().oystehr);

    await updateOrderDetails(order, details(MMR), mockOystehr().oystehr);

    expect(orderVaccine(order)?.code?.coding?.[0]?.code).toBe('03');
    expect(catalogLinks(order)).toEqual(['catalog-03']);
  });

  it('keeps an order working after its catalog entry was removed: it is saved with its link, unread', async () => {
    const order = newOrder();
    await updateOrderDetails(order, details(TDAP), mockOystehr().oystehr);
    const removed = mockOystehr([makeCatalogVaccine('115', { status: 'inactive' })]);

    await updateOrderDetails(order, details(TDAP), removed.oystehr);

    expect(catalogLinks(order)).toEqual(['catalog-115']);
    expect(catalogReads(removed.get)).toEqual([]);
  });

  it('keeps the vaccine an order was placed with before the CVX list', async () => {
    const order = legacyOrder();

    await updateOrderDetails(
      order,
      details({ id: 'config-medication-tdap', name: 'Tdap (Adacel/Boostrix)' }),
      mockOystehr().oystehr
    );

    expect(orderVaccine(order)).toEqual(LEGACY_VACCINE);
  });

  it('replaces the old vaccine of such an order once a catalog vaccine is picked, and links it', async () => {
    const order = legacyOrder();

    await updateOrderDetails(order, details(MMR), mockOystehr().oystehr);

    expect(orderVaccine(order)?.identifier?.[1]?.value).toBe('MMR');
    expect(orderVaccine(order)?.code?.coding?.[0]?.code).toBe('03');
    expect(orderVaccine(order)?.extension).toEqual([
      { url: IMMUNIZATION_ORDER_MEDICATION_ID_EXTENSION_URL, valueString: '03' },
    ]);
    expect(catalogLinks(order)).toEqual(['catalog-03']);
  });

  describe('an order placed before the catalog, with a CVX vaccine and no link', () => {
    it('stays unlinked when it is saved as it is, without reading the catalog', async () => {
      const order = unlinkedOrder();
      const { oystehr, get } = mockOystehr([]);

      await updateOrderDetails(order, details({ id: '115', name: 'Tdap' }), oystehr);

      expect(catalogLinks(order)).toEqual([]);
      expect(catalogReads(get)).toEqual([]);
    });

    it('is linked once its vaccine is picked again from the catalog, keeping what it recorded', async () => {
      const order = unlinkedOrder();

      await updateOrderDetails(order, details(TDAP), mockOystehr().oystehr);

      expect(catalogLinks(order)).toEqual(['catalog-115']);
      expect(orderVaccine(order)?.batch).toEqual({ lotNumber: 'L-42', expirationDate: '2027-01-31' });
    });

    it('is refused and stays unlinked when the entry picked is no longer active', async () => {
      const order = unlinkedOrder();

      await expect(
        updateOrderDetails(
          order,
          details(TDAP),
          mockOystehr([makeCatalogVaccine('115', { status: 'inactive' })]).oystehr
        )
      ).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT });
      expect(catalogLinks(order)).toEqual([]);
    });
  });
});
