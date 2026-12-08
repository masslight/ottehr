import { Medication } from 'fhir/r4b';
import {
  GetMedicationInventoryResponse,
  InHouseMedicationInventory,
  InventoryDrugRow,
  InventoryLotRow,
  LookupNdcResponse,
} from 'utils/lib/types/api/config/in-house-medications';
import { MEDICATION_IDENTIFIER_NAME_SYSTEM } from 'utils/lib/types/api/medication-administration.constants';
import type { PlayContext } from '../../harness/story';

export const locations = [
  { id: '3d2b9a4e-1f6c-4e8a-9b7d-5c0e2f1a6b31', name: 'Main Street Urgent Care' },
  { id: '8a7c6b5d-4e3f-4a2b-8c1d-0e9f8a7b6c52', name: 'Riverside Clinic' },
];

export const lot: InventoryLotRow = {
  id: 'b4c1e7a2-9d3f-4b6a-8e5c-1f2a3b4c5d61',
  catalogMedicationId: 'c9e8d7f6-5a4b-4c3d-9e2f-1a0b9c8d7e65',
  locationId: locations[0].id,
  lotNumber: 'K7392B',
  expirationDate: '2027-08-31',
  ndc: '0009-0090-04',
  manufacturer: 'Pfizer Laboratories',
  vendor: 'McKesson',
  onHand: 18,
  unit: 'vial',
  status: 'active',
  markers: [],
};

export const drug: InventoryDrugRow = {
  medicationId: lot.catalogMedicationId,
  name: 'Ceftriaxone 1 g injection',
  countedAs: 'vial',
  use: 'single-use',
  onHand: 18,
  earliestExpiration: lot.expirationDate,
  reorderLevel: 10,
  locationsBelowReorderLevel: 0,
  locationsWithReorderLevel: 1,
  markers: [],
  locations: [
    {
      locationId: locations[0].id,
      locationName: locations[0].name,
      onHand: 18,
      reorderLevel: 10,
      earliestExpiration: lot.expirationDate,
      markers: [],
    },
  ],
  lots: [lot],
};

export const medication: Medication & { id: string } = {
  resourceType: 'Medication',
  id: drug.medicationId,
  status: 'active',
  identifier: [{ system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: drug.name }],
  code: { text: drug.name },
};

export const inventory: InHouseMedicationInventory = {
  countedAs: 'vial',
  eachContains: { amount: 1, unit: 'g' } as InHouseMedicationInventory['eachContains'],
  use: 'single-use',
  reorderLevels: [{ locationId: locations[0].id, level: 10 }],
};

export const lastReceivedLot: GetMedicationInventoryResponse = {
  lastReceivedLot: {
    id: lot.id,
    locationId: lot.locationId,
    lotNumber: lot.lotNumber,
    ndc: lot.ndc,
    manufacturer: lot.manufacturer,
    vendor: lot.vendor,
  },
};

export const ndcMatch: LookupNdcResponse = {
  status: 'match',
  product: {
    packageNdc: '0009-0090-04',
    name: 'Ceftriaxone sodium',
    manufacturer: 'Pfizer Laboratories',
    packageDescription: '10 VIAL in 1 CARTON / 1 g in 1 VIAL',
    rxcuis: ['1665021'],
  },
};

export const ndcMismatch: LookupNdcResponse = {
  status: 'mismatch',
  product: {
    packageNdc: '0409-4888-02',
    name: 'Lidocaine hydrochloride 1% injection',
    manufacturer: 'Hospira, Inc.',
    packageDescription: '25 VIAL in 1 TRAY / 5 mL in 1 VIAL',
    rxcuis: ['1010671'],
  },
};

/** Fills the fields a receive needs (lot, expiration, quantity) the way a user types them. */
export const fillReceiveForm = async ({ user, screen }: Pick<PlayContext, 'user' | 'screen'>): Promise<void> => {
  await user.type(await screen.findByTestId('receive-shipment-lot-number-field'), 'K7392B');
  const expiration = await screen.findByLabelText(/Expiration Date/);
  await user.click(expiration);
  // The date field takes a pasted date when all of its sections are selected.
  await user.keyboard('{Control>}a{/Control}');
  await user.paste('09/30/2027');
  await user.type(await screen.findByTestId('receive-shipment-quantity-field'), '12');
};
