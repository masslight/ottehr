import Oystehr, { TerminologySearchCptResponse, TerminologySearchHcpcsResponse } from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { Medication, MedicationAdministration } from 'fhir/r4b';
import { getResourcesFromBatchInlineRequests, withVersionConflictRetries } from 'utils/lib/fhir/helpers';
import {
  getAllCptCodesFromInHouseMedication,
  getAllHcpcsCodesFromInHouseMedication,
  getDosageUnitsAndRouteOfMedication,
  getLocationFromMedicationAdministration,
  searchMedicationLocation,
  searchRouteByCode,
} from 'utils/lib/fhir/medication-administration';
import { CODE_SYSTEM_NDC } from 'utils/lib/helpers/rcm/constants';
import {
  INVENTORY_MEDICATION_TYPE_CODE,
  MEDICATION_CATALOG_ID_IDENTIFIER_SYSTEM,
  MEDICATION_ORDER_INVENTORY_LOT_IDENTIFIER_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import {
  inHouseMedicationsMedicationApplianceRoutes,
  isRouteRequiringAdministrationLocation,
  IV_ROUTE_CODES_REQUIRING_VITALS_RECHECK,
  MedicationData,
  MedicationOrderStatuses,
  MedicationOrderStatusesType,
  OrderPackage,
} from 'utils/lib/types/api/medication-administration.types';
import { CPTCodeOption } from 'utils/lib/types/common';
import { isDashed542Ndc, NDC_FORMAT_ERROR_MESSAGE } from 'utils/lib/types/data/billing/billing.constants';
import { FHIR_RESOURCE_NOT_FOUND_CUSTOM, INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { administrationStockChanged, reconcileAdministrationStock } from '../../shared/medication-inventory';
import { createMedicationAdministrationResource } from './fhir-resources-creation';

export function getPerformerId(medicationAdministration: MedicationAdministration): string | undefined {
  return medicationAdministration.performer?.find((perf) => perf.actor.reference)?.actor.reference;
}

export function createMedicationCopy(
  inventoryMedication: Medication,
  orderData: { lotNumber?: string; inventoryLotId?: string; ndc?: string; expDate?: string; manufacturer?: string },
  newStatus?: string
): Medication {
  const resourceCopy = { ...inventoryMedication };
  delete resourceCopy.id;
  delete resourceCopy.meta;
  // deleting identifier with code that indicates that this medication is inventory one
  const typeIdentifierArrId =
    resourceCopy.identifier?.findIndex((idn) => idn.value === INVENTORY_MEDICATION_TYPE_CODE) ?? -1;
  if (typeIdentifierArrId >= 0) {
    resourceCopy.identifier?.splice(typeIdentifierArrId, 1);
    // the copy keeps the catalog drug's id so inventory can find the drug without matching by name
    if (inventoryMedication.id) {
      resourceCopy.identifier = [
        ...(resourceCopy.identifier ?? []),
        { system: MEDICATION_CATALOG_ID_IDENTIFIER_SYSTEM, value: inventoryMedication.id },
      ];
    }
  }
  if (newStatus !== MedicationOrderStatuses['administered-not'] && (orderData.lotNumber || orderData.expDate)) {
    resourceCopy.batch = {
      lotNumber: orderData.lotNumber || undefined,
      expirationDate: orderData.expDate || undefined,
    };
    const identifiers = [
      ...(resourceCopy.identifier ?? []).filter(
        (idn) => idn.system !== MEDICATION_ORDER_INVENTORY_LOT_IDENTIFIER_SYSTEM
      ),
      ...(orderData.inventoryLotId
        ? [{ system: MEDICATION_ORDER_INVENTORY_LOT_IDENTIFIER_SYSTEM, value: orderData.inventoryLotId }]
        : []),
    ];
    if (identifiers.length > 0) resourceCopy.identifier = identifiers;
    else delete resourceCopy.identifier;
  }
  if (orderData.manufacturer) resourceCopy.manufacturer = { display: orderData.manufacturer };
  else if (orderData.manufacturer === '') delete resourceCopy.manufacturer;
  // Store user-entered NDC on the medication code
  if (orderData.ndc) {
    if (!resourceCopy.code) resourceCopy.code = {};
    if (!resourceCopy.code.coding) resourceCopy.code.coding = [];
    // Remove any existing NDC coding, then add the new one
    resourceCopy.code.coding = resourceCopy.code.coding.filter((c) => c.system !== CODE_SYSTEM_NDC);
    resourceCopy.code.coding.push({ system: CODE_SYSTEM_NDC, code: orderData.ndc });
  }
  return resourceCopy;
}

// The form resends the saved NDC with every edit, so one saved before NDCs were validated must not block other changes.
export function validateNdcFormat(ndc: string | undefined, savedNdc?: string): void {
  if (!ndc || ndc === savedNdc || isDashed542Ndc(ndc)) return;
  throw INVALID_INPUT_ERROR(NDC_FORMAT_ERROR_MESSAGE);
}

export async function getMedicationByName(oystehr: Oystehr, medicationName: string): Promise<Medication> {
  const medications = await getResourcesFromBatchInlineRequests(oystehr, [`Medication?identifier=${medicationName}`]);
  const medication = medications.find((res) => res.resourceType === 'Medication') as Medication;
  if (!medication) throw FHIR_RESOURCE_NOT_FOUND_CUSTOM(`No medication was found with this name: ${medicationName}`);
  return medication;
}

export async function getMedicationById(oystehr: Oystehr, medicationId: string): Promise<Medication> {
  const medication = await oystehr.fhir.get<Medication>({
    resourceType: 'Medication',
    id: medicationId,
  });
  if (!medication) throw FHIR_RESOURCE_NOT_FOUND_CUSTOM(`No medication was found for this id: ${medicationId}`);
  return medication;
}

export function validateProviderAccess(
  orderData: MedicationData,
  newStatus: string,
  orderPkg: OrderPackage,
  practitionerId: string
): void {
  // some strange logic. On 'MAR' screen only those providers that created order can edit and delete it,
  // but on the 'Medication Details' screen nurses and other stuff can change and move order to another status.
  // So when we receive only new data without status change, it means we are on 'MAR' tab.
  // When we receive new data and new status, it means that we are on 'Medication Details' screen so
  // we don't need provider validation because everybody can do it
  if (orderData && !newStatus && getPerformerId(orderPkg.medicationAdministration) !== practitionerId)
    throw INVALID_INPUT_ERROR(`You can't edit this order, because it was created by another provider`);
}

export function updateMedicationAdministrationData(data: {
  orderData: MedicationData;
  orderResources: OrderPackage;
  administeredProviderId?: string;
  orderedByProviderId?: string;
  medicationResource: Medication;
  newStatus?: MedicationOrderStatusesType;
}): MedicationAdministration {
  const { orderResources, administeredProviderId, orderedByProviderId, medicationResource, newStatus } = data;
  // a not/partly-administered reason doesn't apply once the order is administered
  const orderData: MedicationData =
    newStatus === 'administered' ? { ...data.orderData, reason: undefined, otherReason: undefined } : data.orderData;
  const routeCode = orderData.route
    ? orderData.route
    : getDosageUnitsAndRouteOfMedication(orderResources.medicationAdministration).route;
  const routeCoding = searchRouteByCode(routeCode!, inHouseMedicationsMedicationApplianceRoutes);
  if (orderData.route && !routeCoding)
    throw INVALID_INPUT_ERROR(`No route found with code provided: ${orderData.route}`);
  const locationCoding = orderData.location
    ? searchMedicationLocation(orderData.location.code, orderData.location.name)
    : undefined;
  if (orderData.location && !locationCoding)
    throw INVALID_INPUT_ERROR(
      `No location found with code/name provided: ${orderData.location.code} / ${orderData.location.name}`
    );

  if (!routeCoding) throw INVALID_INPUT_ERROR(`No medication appliance route was found for code: ${routeCode}`);
  const newMA = createMedicationAdministrationResource({
    orderData,
    status: orderResources.medicationAdministration.status,
    route: routeCoding,
    location: locationCoding,
    existedMA: orderResources.medicationAdministration,
    administeredProviderId,
    orderedByProviderId,
    medicationResource,
  });
  newMA.id = orderResources.medicationAdministration.id;
  return newMA;
}

/*
 * This function is filtering all CPT and HCPCS codes from in-house medication
 * and comparing it with billing codes from chart data.
 * If there are codes that are not in chart data, it returns code options ready to be saved in chart-data.
 * **/
export async function getCptHcpcsCodesToAddToChartData(
  oystehr: Oystehr,
  medication: Medication,
  chartDataCptCodes: string[]
): Promise<CPTCodeOption[]> {
  const cptMedicationCodes = getAllCptCodesFromInHouseMedication(medication);
  const hcpcsMedicationCodes = getAllHcpcsCodesFromInHouseMedication(medication);

  const filteredCptCodesToAdd = new Set(
    cptMedicationCodes?.filter((codeToAdd) => !chartDataCptCodes?.includes(codeToAdd))
  );
  const filteredHcpcsCodesToAdd = new Set(
    hcpcsMedicationCodes?.filter((codeToAdd) => !chartDataCptCodes?.includes(codeToAdd))
  );

  const cptTerminologyPromises: Promise<TerminologySearchCptResponse>[] = [];
  const hcpcsTerminologyPromises: Promise<TerminologySearchHcpcsResponse>[] = [];
  filteredCptCodesToAdd?.forEach((codeToAdd) => {
    cptTerminologyPromises.push(
      oystehr.terminology.searchCpt({ searchType: 'code', strictMatch: true, query: codeToAdd })
    );
  });
  filteredHcpcsCodesToAdd?.forEach((codeToAdd) => {
    hcpcsTerminologyPromises.push(
      oystehr.terminology.searchHcpcs({ searchType: 'code', strictMatch: true, query: codeToAdd })
    );
  });
  const cptTerminologyCodes = (await Promise.all(cptTerminologyPromises)).flatMap((terminology) => terminology.codes);
  const hcpcsTerminologyCodes = (await Promise.all(hcpcsTerminologyPromises)).flatMap(
    (terminology) => terminology.codes
  );
  const terminologyCodesMerged = [...cptTerminologyCodes, ...hcpcsTerminologyCodes];

  const codesOptionsToAdd: CPTCodeOption[] = [];

  [...filteredCptCodesToAdd, ...filteredHcpcsCodesToAdd].forEach((codeToAdd) => {
    const terminologyResponse = terminologyCodesMerged.find((terminology) => terminology.code === codeToAdd);
    if (terminologyResponse) codesOptionsToAdd.push({ code: codeToAdd, display: terminologyResponse.display });
  });

  return codesOptionsToAdd;
}

/**
 * Best-effort by design: administration is never blocked by inventory, so a failure here is logged and
 * reported, never thrown.
 */
export async function syncInventoryForOrder(
  oystehr: Oystehr,
  orderId: string,
  practitionerId: string,
  previous: MedicationAdministration
): Promise<void> {
  try {
    await withVersionConflictRetries(
      async () => {
        const medicationAdministration = await oystehr.fhir.get<MedicationAdministration>({
          resourceType: 'MedicationAdministration',
          id: orderId,
        });
        if (!administrationStockChanged(previous, medicationAdministration)) return;
        await reconcileAdministrationStock(
          oystehr,
          medicationAdministration,
          `Practitioner/${practitionerId}`,
          previous
        );
      },
      {
        onConflict: (attempt) =>
          console.log(
            `MedicationAdministration/${orderId} or its lot changed while writing its stock, re-reading the order and retrying (attempt ${attempt})`
          ),
      }
    );
  } catch (e) {
    console.log('Error in syncInventoryForOrder: ', e, JSON.stringify(e));
    captureException(e);
  }
}

export function getEncounterIdFromMA(medicationAdministration: MedicationAdministration): string | undefined {
  const maContext = medicationAdministration.context?.reference;
  if (maContext?.includes('Encounter/')) return maContext?.replace('Encounter/', '');
  return undefined;
}

// Partly administered counts too: IV medication still entered the patient, so vitals still need re-taking.
const STATUSES_REQUIRING_VITALS_RECHECK: MedicationOrderStatusesType[] = ['administered', 'administered-partly'];

/**
 * Whether this update should raise a nursing order prompting a vitals re-check — true when an order on an
 * IV route is being moved into an administered status.
 */
export function shouldCreateVitalsRecheckNursingOrder({
  previousStatus,
  newStatus,
  orderData,
  medicationAdministration,
}: {
  previousStatus: MedicationOrderStatusesType | undefined;
  newStatus: MedicationOrderStatusesType;
  orderData: MedicationData;
  medicationAdministration: MedicationAdministration;
}): boolean {
  if (!STATUSES_REQUIRING_VITALS_RECHECK.includes(newStatus)) return false;

  // Only on the transition into an administered status. Re-saving an already-administered order through
  // the completed-edit form sends the same status again, and must not raise a second re-check.
  if (previousStatus === newStatus) return false;

  // orderData carries the route the clinician just confirmed; fall back to the stored route, which is
  // what an update that left dose/units (and therefore dosage.route) untouched leaves in place.
  const routeCode = orderData.route || getDosageUnitsAndRouteOfMedication(medicationAdministration).route;
  return Boolean(routeCode && IV_ROUTE_CODES_REQUIRING_VITALS_RECHECK.includes(routeCode));
}

// Partly administered counts too: part of the medication still went in, so where it went in still needs recording.
const STATUSES_REQUIRING_ADMINISTRATION_LOCATION: MedicationOrderStatusesType[] = [
  'administered',
  'administered-partly',
];

/**
 * Rejects saving an injectable order as administered without a Location (administration site). It checks the
 * MedicationAdministration about to be written, so the route and site are the ones that will be stored, whether
 * the update carried them or left the saved ones in place. Updates that don't administer the order (MAR edits of a
 * pending order, not administered) are let through, which leaves existing orders without a location untouched.
 */
export function validateAdministrationLocation(
  newStatus: MedicationOrderStatusesType | undefined,
  medicationAdministration: MedicationAdministration
): void {
  if (!newStatus || !STATUSES_REQUIRING_ADMINISTRATION_LOCATION.includes(newStatus)) return;
  const { route } = getDosageUnitsAndRouteOfMedication(medicationAdministration);
  if (!isRouteRequiringAdministrationLocation(route)) return;
  if (getLocationFromMedicationAdministration(medicationAdministration)) return;
  throw INVALID_INPUT_ERROR('Location is required when an injectable medication is administered');
}
