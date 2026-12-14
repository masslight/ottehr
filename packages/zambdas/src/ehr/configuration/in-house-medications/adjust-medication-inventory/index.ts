import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Medication } from 'fhir/r4b';
import { DateTime } from 'luxon';
import {
  getCatalogMedicationType,
  parseInventoryLot,
  parseInventoryStockEntry,
} from 'utils/lib/fhir/medication-inventory';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import {
  AdjustMedicationInventoryInput,
  AdjustMedicationInventoryInputSchema,
  AdjustMedicationInventoryResponse,
  InventoryLot,
} from 'utils/lib/types/api/config/in-house-medications';
import { INVENTORY_STAFF_ROLES } from 'utils/lib/types/api/user.types';
import { VACCINE_FUNDING_SOURCE_LABELS } from 'utils/lib/types/data/immunization/vaccine-funding-source';
import { FHIR_RESOURCE_NOT_FOUND, INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken, getUserToken, requireUserWithRole } from '../../../../shared/auth';
import { createClinicalOystehrClient } from '../../../../shared/helpers';
import {
  findFundingSourceConflict,
  findInventoryLotsByNumber,
  StockEntryWrite,
  writeInventoryStockEntry,
} from '../../../../shared/medication-inventory';
import { wrapHandler } from '../../../../shared/sentry';
import { ZambdaInput } from '../../../../shared/types/common';
import { validateWithSchema } from '../../../../shared/validation';

let m2mToken: string;

export const index = wrapHandler(
  'admin-adjust-medication-inventory',
  async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
    const { secrets, ...params } = validateWithSchema(AdjustMedicationInventoryInputSchema, input);

    const user = await requireUserWithRole(getUserToken(input), secrets, INVENTORY_STAFF_ROLES);
    const practitionerId = getIdFromReference(user.profile, 'Practitioner');
    if (!practitionerId) throw new Error("Can't receive practitioner resource id attached to current user");

    m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);

    const oystehr = createClinicalOystehrClient(m2mToken, secrets);

    const response = await performEffect(oystehr, params, `Practitioner/${practitionerId}`);
    return {
      statusCode: 200,
      body: JSON.stringify(response),
    };
  }
);

export const stockEntryForAction = (
  params: AdjustMedicationInventoryInput,
  lot: InventoryLot,
  performerReference: string,
  effectiveDateTime: string
): StockEntryWrite => {
  const base = { locationId: lot.locationId, unit: lot.unit, performerReference, effectiveDateTime };
  if (params.action === 'adjust') {
    return {
      ...base,
      type: 'adjustment',
      reason: params.reason,
      quantity: params.direction === 'remove' ? -params.quantity : params.quantity,
      ...(params.note ? { note: params.note } : {}),
    };
  }
  const difference = params.counted - lot.onHand;
  return {
    ...base,
    type: 'count',
    reason: difference === 0 ? 'no-difference' : 'count-adjustment',
    quantity: difference,
    components: [{ code: 'counted', value: params.counted, unit: lot.unit }],
  };
};

const guardVaccineStockIncrease = async (
  oystehr: Oystehr,
  lotResource: Medication,
  { before, after }: { before: number; after: number }
): Promise<Medication | undefined> => {
  if (after <= Math.max(before, 0)) return undefined;
  const lot = parseInventoryLot(lotResource);
  if (!lot) throw FHIR_RESOURCE_NOT_FOUND('Medication');
  const catalog = await oystehr.fhir.get<Medication>({ resourceType: 'Medication', id: lot.catalogMedicationId });
  if (getCatalogMedicationType(catalog) !== 'vaccine') return undefined;

  const { lotNumber, fundingSource } = lot;
  if (!fundingSource) {
    throw INVALID_INPUT_ERROR(
      `Lot ${lotNumber} at this location has no funding source recorded, so stock cannot be added to it. Adjust it to zero if it holds stock, then receive the doses as a shipment to record their funding source.`
    );
  }
  const sameNumber = await findInventoryLotsByNumber(oystehr, {
    catalogMedicationId: lot.catalogMedicationId,
    locationId: lot.locationId,
    lotNumber,
  });
  const held = findFundingSourceConflict(
    sameNumber.filter((other) => other.id !== lot.id),
    fundingSource
  );
  if (!held) return catalog;
  if (!held.fundingSource) {
    throw INVALID_INPUT_ERROR(
      `Lot ${lotNumber} at this location has ${held.onHand} on hand with no funding source recorded, so ${VACCINE_FUNDING_SOURCE_LABELS[fundingSource]} stock cannot be added to it. Adjust that stock to zero first.`
    );
  }
  const heldLabel = VACCINE_FUNDING_SOURCE_LABELS[held.fundingSource];
  const way =
    before === 0 && held.onHand > 0
      ? `Add the stock to the ${heldLabel} lot, or adjust that lot to zero first.`
      : 'Adjust that lot to zero first.';
  throw INVALID_INPUT_ERROR(
    `Lot ${lotNumber} at this location is ${heldLabel} stock with ${held.onHand} on hand, so ${VACCINE_FUNDING_SOURCE_LABELS[fundingSource]} stock cannot be added to it. ${way}`
  );
};

export const performEffect = async (
  oystehr: Oystehr,
  params: AdjustMedicationInventoryInput,
  performerReference: string
): Promise<AdjustMedicationInventoryResponse> => {
  const lotResource = await oystehr.fhir.get<Medication>({ resourceType: 'Medication', id: params.lotId });
  const lot = parseInventoryLot(lotResource);
  if (!lot) throw FHIR_RESOURCE_NOT_FOUND('Medication');

  const written = await writeInventoryStockEntry(
    oystehr,
    lotResource,
    (onHand) => stockEntryForAction(params, { ...lot, onHand }, performerReference, DateTime.now().toUTC().toISO()),
    { guardChange: (current, onHand) => guardVaccineStockIncrease(oystehr, current, onHand) }
  );

  const parsedLot = parseInventoryLot(written.lot);
  const parsedEntry = written.entry && parseInventoryStockEntry(written.entry);
  if (!parsedLot || !parsedEntry) throw new Error('Stock entry was written but could not be read back');
  return { lot: parsedLot, entry: parsedEntry };
};
