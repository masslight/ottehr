import Oystehr from '@oystehr/sdk';
import { Medication, MedicationAdministration, Practitioner } from 'fhir/r4b';
import { getOrderCatalogMedicationId } from 'utils/lib/fhir/medication-inventory';
import { MEDICATION_CATALOG_ID_IDENTIFIER_SYSTEM } from 'utils/lib/types/api/medication-administration.constants';
import { InputImmunizationOrderDetails } from 'utils/lib/types/data/immunization/types';
import { APIErrorCode } from 'utils/lib/types/errors';
import { describe, expect, it, vi } from 'vitest';
import {
  CONTAINED_MEDICATION_ID,
  IMMUNIZATION_ORDER_MEDICATION_ID_EXTENSION_URL,
  updateOrderDetails,
} from '../../src/ehr/immunization/common';
import { makeCatalogVaccine, searchCatalogVaccines, searchPage } from '../helpers/vaccine-catalog';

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

const newOrder = (): MedicationAdministration => ({
  resourceType: 'MedicationAdministration',
  status: 'in-progress',
  subject: { reference: 'Patient/p1' },
  effectiveDateTime: '2026-11-25T10:00:00Z',
});

const legacyOrder = (): MedicationAdministration => ({
  ...newOrder(),
  id: 'order-1',
  medicationReference: { reference: '#' + CONTAINED_MEDICATION_ID },
  contained: [structuredClone(LEGACY_VACCINE)],
});

const details = (medication: InputImmunizationOrderDetails['medication']): InputImmunizationOrderDetails => ({
  medication,
  dose: '0.5',
  units: 'mL',
  orderedProvider: { id: 'pr-1', name: 'Ann Lee' },
});

// The practice's catalog: Tdap and MMR can be ordered, varicella was removed, and HPV was never added.
const CATALOG = [makeCatalogVaccine('115'), makeCatalogVaccine('03'), makeCatalogVaccine('21', { status: 'inactive' })];

const mockOystehr = (catalog: Medication[] = CATALOG): { oystehr: Oystehr; get: ReturnType<typeof vi.fn> } => {
  const get = vi.fn().mockResolvedValue(practitioner);
  const search = vi.fn(async ({ params }: { params: { name: string; value: string }[] }) =>
    searchPage(searchCatalogVaccines(catalog, params))
  );
  return { oystehr: { fhir: { get, search } } as unknown as Oystehr, get };
};

const orderVaccine = (order: MedicationAdministration): Medication | undefined =>
  order.contained?.find((resource) => resource.id === CONTAINED_MEDICATION_ID) as Medication | undefined;

describe('immunization updateOrderDetails - vaccine', () => {
  it('orders a catalog vaccine by its CVX code and says which catalog vaccine the order is for', async () => {
    const order = newOrder();
    const { oystehr, get } = mockOystehr();

    await updateOrderDetails(order, details({ id: '115', name: 'Tdap' }), oystehr);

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
    expect(get).not.toHaveBeenCalledWith(expect.objectContaining({ resourceType: 'Medication' }));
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

  it('keeps the vaccine an order was placed with before the CVX list', async () => {
    const order = legacyOrder();

    await updateOrderDetails(
      order,
      details({ id: 'config-medication-tdap', name: 'Tdap (Adacel/Boostrix)' }),
      mockOystehr().oystehr
    );

    expect(orderVaccine(order)).toEqual(LEGACY_VACCINE);
  });

  it('replaces the old vaccine of such an order once a vaccine from the list is picked', async () => {
    const order = legacyOrder();

    await updateOrderDetails(order, details({ id: '03', name: 'MMR' }), mockOystehr().oystehr);

    expect(orderVaccine(order)?.identifier?.[1]?.value).toBe('MMR');
    expect(orderVaccine(order)?.code?.coding?.[0]?.code).toBe('03');
    expect(orderVaccine(order)?.extension).toEqual([
      { url: IMMUNIZATION_ORDER_MEDICATION_ID_EXTENSION_URL, valueString: '03' },
    ]);
  });
});

describe('immunization updateOrderDetails - catalog vaccine', () => {
  it.each([
    ['is not in the catalog', { id: '62', name: 'HPV, quadrivalent' }],
    ['was removed from the catalog', { id: '21', name: 'Varicella' }],
  ])('refuses a new order for a vaccine that %s', async (_why, medication) => {
    const order = newOrder();

    await expect(updateOrderDetails(order, details(medication), mockOystehr().oystehr)).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
      message: expect.stringContaining('is not in the vaccine catalog'),
    });
  });

  it('refuses to move an order to a vaccine the catalog does not have', async () => {
    const order = newOrder();
    await updateOrderDetails(order, details({ id: '115', name: 'Tdap' }), mockOystehr().oystehr);

    await expect(
      updateOrderDetails(order, details({ id: '62', name: 'HPV, quadrivalent' }), mockOystehr().oystehr)
    ).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT });
  });

  it('links the order to the catalog vaccine with its CVX code, whatever catalog vaccine the request names', async () => {
    const order = newOrder();

    await updateOrderDetails(
      order,
      details({ id: '03', name: 'MMR', catalogId: 'catalog-115' }),
      mockOystehr().oystehr
    );

    expect(getOrderCatalogMedicationId(orderVaccine(order))).toBe('catalog-03');
  });

  it('follows the vaccine when the order is moved to another catalog vaccine', async () => {
    const order = newOrder();
    await updateOrderDetails(order, details({ id: '115', name: 'Tdap' }), mockOystehr().oystehr);

    await updateOrderDetails(order, details({ id: '03', name: 'MMR' }), mockOystehr().oystehr);

    expect(getOrderCatalogMedicationId(orderVaccine(order))).toBe('catalog-03');
    expect(
      orderVaccine(order)?.identifier?.filter((id) => id.system === MEDICATION_CATALOG_ID_IDENTIFIER_SYSTEM)
    ).toHaveLength(1);
  });

  it('keeps an order working after its vaccine is removed from the catalog', async () => {
    const order = newOrder();
    await updateOrderDetails(order, details({ id: '115', name: 'Tdap' }), mockOystehr().oystehr);
    const removed = mockOystehr([makeCatalogVaccine('115', { status: 'inactive' })]);

    await updateOrderDetails(order, details({ id: '115', name: 'Tdap', catalogId: 'catalog-115' }), removed.oystehr);

    expect(getOrderCatalogMedicationId(orderVaccine(order))).toBe('catalog-115');
    expect(orderVaccine(order)?.identifier?.[1]?.value).toBe('Tdap');
  });

  describe('an order placed before the order form used the catalog', () => {
    // Its vaccine is a list vaccine by CVX code, with no link to a catalog vaccine.
    const unlinkedOrder = async (): Promise<MedicationAdministration> => {
      const order = newOrder();
      await updateOrderDetails(order, details({ id: '115', name: 'Tdap' }), mockOystehr().oystehr);
      const vaccine = orderVaccine(order)!;
      vaccine.identifier = vaccine.identifier?.filter((id) => id.system !== MEDICATION_CATALOG_ID_IDENTIFIER_SYSTEM);
      return order;
    };

    it('stays without a link when it is saved again as it is', async () => {
      const order = await unlinkedOrder();

      await updateOrderDetails(order, details({ id: '115', name: 'Tdap' }), mockOystehr().oystehr);

      expect(getOrderCatalogMedicationId(orderVaccine(order))).toBeUndefined();
    });

    it('can still be saved when its vaccine is not in the catalog', async () => {
      const order = await unlinkedOrder();

      await updateOrderDetails(order, details({ id: '115', name: 'Tdap' }), mockOystehr([]).oystehr);

      expect(orderVaccine(order)?.identifier?.[1]?.value).toBe('Tdap');
    });

    it('is linked once the same vaccine is picked again from the catalog', async () => {
      const order = await unlinkedOrder();

      await updateOrderDetails(
        order,
        details({ id: '115', name: 'Tdap', catalogId: 'catalog-115' }),
        mockOystehr().oystehr
      );

      expect(getOrderCatalogMedicationId(orderVaccine(order))).toBe('catalog-115');
    });

    it('is refused when the vaccine picked again is no longer in the catalog', async () => {
      const order = await unlinkedOrder();

      await expect(
        updateOrderDetails(
          order,
          details({ id: '115', name: 'Tdap', catalogId: 'catalog-115' }),
          mockOystehr([]).oystehr
        )
      ).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT });
    });
  });
});
