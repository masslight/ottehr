import Oystehr, { BatchInputRequest } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import {
  FhirResource,
  Medication,
  MedicationAdministration,
  MedicationStatement,
  Organization,
  Practitioner,
  Procedure,
  Reference,
  RelatedPerson,
} from 'fhir/r4b';
import { getEmergencyContactSummary, isEmergencyContactRelatedPerson } from 'utils/lib/fhir/emergency-contact';
import { createReference } from 'utils/lib/fhir/helpers';
import {
  getMedicationName,
  mapFhirToOrderStatus,
  mapOrderStatusToFhir,
} from 'utils/lib/fhir/medication-administration';
import { getFullName } from 'utils/lib/fhir/patient';
import {
  MEDICATION_ADMINISTRATION_PERFORMER_TYPE_SYSTEM,
  MEDICATION_ADMINISTRATION_REASON_CODE,
  MEDICATION_DISPENSABLE_DRUG_ID,
  PRACTITIONER_ADMINISTERED_MEDICATION_CODE,
} from 'utils/lib/types/api/medication-administration.constants';
import { EMERGENCY_CONTACT_RELATIONSHIPS } from 'utils/lib/types/api/medication-administration.types';
import {
  AdministerImmunizationOrderRequest,
  AdministerImmunizationOrderResponse,
  ImmunizationEmergencyContact,
} from 'utils/lib/types/data/immunization/types';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../../shared/auth';
import { createClinicalOystehrClient, fillMeta, validateJsonBody } from '../../../shared/helpers';
import { administrationLotKey } from '../../../shared/medication-inventory';
import { getMyPractitionerId } from '../../../shared/practitioners';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import {
  CONTAINED_EMERGENCY_CONTACT_ID,
  CONTAINED_MANUFACTURER_ORG_ID,
  CONTAINED_MEDICATION_ID,
  getContainedMedication,
  getOrderVaccineCvx,
  updateOrderDetails,
  updateVaccineMedicationDetails,
  validateAdministrationDetailsValues,
  validateOrderDetails,
} from '../common';
import { syncVaccineStock } from '../vaccine-stock';

let m2mToken: string;

const ZAMBDA_NAME = 'administer-immunization-order';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const validatedParameters = validateRequestParameters(input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, validatedParameters.secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, validatedParameters.secrets);
  const userToken = input.headers.Authorization.replace('Bearer ', '');
  const validatedInput = await complexValidation(oystehr, validatedParameters, userToken);
  const response = await administerImmunizationOrder(oystehr, validatedParameters, validatedInput);
  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});

export interface AdministerImmunizationOrderValidationOutput {
  userPractitioner: Practitioner;
  medicationAdministration: MedicationAdministration;
}

async function complexValidation(
  oystehr: Oystehr,
  input: AdministerImmunizationOrderRequest & Pick<ZambdaInput, 'secrets'>,
  userToken: string
): Promise<AdministerImmunizationOrderValidationOutput> {
  const [userPractitionerResult, medicationAdministrationResult] = await Promise.allSettled([
    getMyPractitionerId(userToken, input.secrets).then((userPractitionerId) =>
      oystehr.fhir.get<Practitioner>({
        resourceType: 'Practitioner',
        id: userPractitionerId,
      })
    ),
    oystehr.fhir.get<MedicationAdministration>({
      resourceType: 'MedicationAdministration',
      id: input.orderId,
    }),
  ]);
  return {
    userPractitioner: settledValueOrThrow(userPractitionerResult),
    medicationAdministration: settledValueOrThrow(medicationAdministrationResult),
  };
}

export async function administerImmunizationOrder(
  oystehr: Oystehr,
  input: AdministerImmunizationOrderRequest,
  { userPractitioner, medicationAdministration }: AdministerImmunizationOrderValidationOutput
): Promise<AdministerImmunizationOrderResponse> {
  const { orderId, type, reason, details, administrationDetails } = input;

  const allowedStatuses = ['in-progress', 'completed', 'on-hold', 'not-done'];
  if (!allowedStatuses.includes(medicationAdministration.status)) {
    const currentStatus = mapFhirToOrderStatus(medicationAdministration);
    throw new Error(`Can't administer order in "${currentStatus}" status`);
  }

  const wasGiven = ['administered', 'administered-partly'].includes(
    mapFhirToOrderStatus(medicationAdministration) ?? ''
  );
  const recordedEmergencyContact = medicationAdministration.contained?.find(
    (resource): resource is RelatedPerson =>
      resource.resourceType === 'RelatedPerson' && resource.id === CONTAINED_EMERGENCY_CONTACT_ID
  );

  const previousLotKey = administrationLotKey(medicationAdministration);
  await updateOrderDetails(medicationAdministration, details, oystehr);

  medicationAdministration.status = mapOrderStatusToFhir(type);
  if (administrationDetails.administeredDateTime) {
    medicationAdministration.effectiveDateTime = administrationDetails.administeredDateTime;
  }

  if (reason) {
    medicationAdministration.note = [
      {
        authorString: MEDICATION_ADMINISTRATION_REASON_CODE,
        text: reason,
      },
    ];
  }

  medicationAdministration.performer?.push({
    actor: {
      reference: `Practitioner/${userPractitioner.id}`,
      display: getFullName(userPractitioner),
    },
    function: {
      coding: [
        {
          system: MEDICATION_ADMINISTRATION_PERFORMER_TYPE_SYSTEM,
          code: PRACTITIONER_ADMINISTERED_MEDICATION_CODE,
        },
      ],
    },
  });

  const isGiven = ['administered', 'administered-partly'].includes(type);
  const emergencyContactRelatedPerson = isGiven
    ? (administrationDetails.emergencyContact &&
        createEmergencyContactRelatedPerson(
          medicationAdministration.subject,
          administrationDetails.emergencyContact
        )) ||
      (wasGiven
        ? recordedEmergencyContact
        : await findPatientEmergencyContact(oystehr, medicationAdministration.subject))
    : undefined;
  medicationAdministration.contained = [
    ...(medicationAdministration.contained ?? []).filter((resource) => resource.id !== CONTAINED_EMERGENCY_CONTACT_ID),
    ...(emergencyContactRelatedPerson ? [emergencyContactRelatedPerson] : []),
  ];
  medicationAdministration.supportingInformation = emergencyContactRelatedPerson
    ? [{ reference: '#' + CONTAINED_EMERGENCY_CONTACT_ID }]
    : undefined;

  const medication = getContainedMedication(medicationAdministration);
  if (!medication) {
    throw new Error('Contained Medication is missing');
  }

  updateVaccineMedicationDetails(medication, administrationDetails);
  // A given dose is recorded with its vaccine's CVX code. Only a vaccine ordered before the vaccine list can lack one.
  if (isGiven && !getOrderVaccineCvx(medication)) {
    throw INVALID_INPUT_ERROR(
      `Vaccine "${getMedicationName(medication) ?? ''}" has no CVX code. Pick the immunization from the vaccine list.`
    );
  }

  const transactionRequests: BatchInputRequest<FhirResource>[] = [
    {
      method: 'PUT',
      url: `/MedicationAdministration/${medicationAdministration.id}`,
      resource: medicationAdministration,
    },
  ];

  if (['administered', 'administered-partly'].includes(input.type)) {
    transactionRequests.push({
      method: 'POST',
      url: `/MedicationStatement`,
      resource: createMedicationStatement(
        medicationAdministration,
        medication,
        administrationDetails.administeredDateTime,
        userPractitioner,
        medicationAdministration.contained?.find((r) => r.id === CONTAINED_MANUFACTURER_ORG_ID) as
          | Organization
          | undefined
      ),
    });
  }

  console.log('Transaction requests: ', JSON.stringify(transactionRequests));
  const transactionResult = await oystehr.fhir.transaction({ requests: transactionRequests });
  console.log('Transaction result: ', JSON.stringify(transactionResult));

  const [stockWarningsResult, cptCodesResult] = await Promise.allSettled([
    syncVaccineStock(oystehr, orderId, `Practitioner/${userPractitioner.id}`, previousLotKey),
    (async () => {
      // Add CPT codes to chart data (assessment) on administration
      if (['administered', 'administered-partly'].includes(input.type)) {
        const cptCodesToAdd = administrationDetails.cptCodes ?? [];
        if (cptCodesToAdd.length > 0) {
          const encounterId = medicationAdministration.context?.reference?.replace('Encounter/', '');
          const patientId = medicationAdministration.subject?.reference?.replace('Patient/', '');
          if (encounterId && patientId) {
            try {
              // Search for existing CPT code Procedures on this encounter
              const existingProcedures = (
                await oystehr.fhir.search<Procedure>({
                  resourceType: 'Procedure',
                  params: [
                    { name: 'encounter', value: `Encounter/${encounterId}` },
                    { name: '_tag', value: 'cpt-code' },
                  ],
                })
              ).unbundle();
              const existingCodes = existingProcedures.map((p) => p.code?.coding?.[0]?.code).filter(Boolean);
              const newCodes = cptCodesToAdd.filter((c) => !existingCodes.includes(c.code));

              for (const cptCode of newCodes) {
                await oystehr.fhir.create<Procedure>({
                  resourceType: 'Procedure',
                  subject: { reference: `Patient/${patientId}` },
                  encounter: { reference: `Encounter/${encounterId}` },
                  partOf: [createReference(medicationAdministration)],
                  status: 'completed',
                  code: {
                    coding: [
                      { code: cptCode.code, display: cptCode.display, system: 'http://www.ama-assn.org/go/cpt' },
                    ],
                  },
                  meta: {
                    tag: [{ code: 'cpt-code', system: 'https://fhir.zapehr.com/r4/StructureDefinitions/cpt-code' }],
                  },
                });
              }
              if (newCodes.length > 0) {
                console.log('Added CPT codes to chart data:', newCodes.map((c) => c.code).join(', '));
              }
            } catch (e) {
              console.error('Failed to add CPT codes to chart data:', e);
            }
          }
        }
      }
    })(),
  ]);
  const stockWarnings = settledValueOrThrow(stockWarningsResult);
  settledValueOrThrow(cptCodesResult);

  return {
    orderId: medicationAdministration.id!,
    ...stockWarnings,
  };
}

export function validateRequestParameters(
  input: ZambdaInput
): AdministerImmunizationOrderRequest & Pick<ZambdaInput, 'secrets'> {
  const { orderId, type, reason: rawReason, details, administrationDetails } = validateJsonBody(input);
  const reason: string | undefined = rawReason?.trim() || undefined;
  validateAdministrationDetailsValues(administrationDetails);

  const missingFields: string[] = [];
  if (!orderId) missingFields.push('orderId');
  if (!type) missingFields.push('type');
  if (!reason && ['administered-partly', 'administered-not'].includes(type)) {
    missingFields.push('reason');
  }

  missingFields.push(...validateOrderDetails(details));

  if (['administered', 'administered-partly'].includes(type)) {
    if (!administrationDetails?.mvx) missingFields.push('administrationDetails.mvx');
    if (!administrationDetails?.ndc) missingFields.push('administrationDetails.ndc');
    if (!administrationDetails?.lot) missingFields.push('administrationDetails.lot');
    if (!administrationDetails?.expDate) missingFields.push('administrationDetails.expDate');
    if (!administrationDetails?.administeredDateTime) missingFields.push('administrationDetails.administeredDateTime');
    if (!administrationDetails?.visGivenDate) {
      missingFields.push('administrationDetails.visGivenDate');
    }
  }

  if (missingFields.length > 0) throw INVALID_INPUT_ERROR(`Missing required fields [${missingFields.join(', ')}]`);

  // Emergency contact is optional as a whole, but if any field is provided - all three are required.
  // A partially-filled contact would violates FHIR constraint ele-1.
  const emergencyContact = administrationDetails?.emergencyContact;

  if (emergencyContact) {
    const isFilled = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;

    const providedCount = [emergencyContact.relationship, emergencyContact.fullName, emergencyContact.mobile].filter(
      isFilled
    ).length;

    if (providedCount > 0 && providedCount < 3) {
      const missing: string[] = [];
      if (!isFilled(emergencyContact.relationship)) missing.push('relationship');
      if (!isFilled(emergencyContact.fullName)) missing.push('fullName');
      if (!isFilled(emergencyContact.mobile)) missing.push('mobile');

      throw INVALID_INPUT_ERROR(
        `Emergency contact is incomplete. Provide all fields (relationship, full name, mobile) or none. Missing: ${missing.join(
          ', '
        )}.`
      );
    }
  }

  return {
    orderId,
    type,
    reason,
    details,
    administrationDetails,
    secrets: input.secrets,
  };
}

function createMedicationStatement(
  medicationAdministration: MedicationAdministration,
  medication: Medication,
  administeredDateTime: string,
  userPractitioner: Practitioner,
  manufacturer?: Organization
): MedicationStatement {
  const drugIdCoding = medication.code?.coding?.find((code) => code.system === MEDICATION_DISPENSABLE_DRUG_ID);
  const containedResources = drugIdCoding ? undefined : [...[medication], ...(manufacturer ? [manufacturer] : [])];
  return {
    resourceType: 'MedicationStatement',
    status: 'active',
    partOf: [createReference(medicationAdministration)],
    medicationReference: drugIdCoding ? undefined : { reference: '#' + CONTAINED_MEDICATION_ID },
    medicationCodeableConcept: drugIdCoding
      ? {
          coding: [{ ...drugIdCoding, display: getMedicationName(medication) }],
        }
      : undefined,
    dosage: [
      {
        text: medicationAdministration.dosage?.text,
        doseAndRate: [
          {
            doseQuantity: medicationAdministration.dosage?.dose,
          },
        ],
        route: medicationAdministration.dosage?.route,
        site: medicationAdministration.dosage?.site,
      },
    ],
    subject: medicationAdministration.subject,
    informationSource: {
      ...createReference(userPractitioner),
      display: getFullName(userPractitioner),
    },
    effectiveDateTime: administeredDateTime,
    meta: fillMeta('immunization', 'immunization'),
    contained: containedResources,
  };
}

async function findPatientEmergencyContact(
  oystehr: Oystehr,
  patientReference: Reference
): Promise<RelatedPerson | undefined> {
  if (!patientReference.reference) return undefined;
  try {
    const relatedPerson = (
      await oystehr.fhir.search<RelatedPerson>({
        resourceType: 'RelatedPerson',
        params: [{ name: 'patient', value: patientReference.reference }],
      })
    )
      .unbundle()
      .find(isEmergencyContactRelatedPerson);
    if (!relatedPerson) return undefined;
    const { relationship, fullName, phone } = getEmergencyContactSummary(relatedPerson);
    return createEmergencyContactRelatedPerson(patientReference, { relationship, fullName, mobile: phone });
  } catch (error) {
    console.error('Could not read the patient emergency contact', error);
    return undefined;
  }
}

function createEmergencyContactRelatedPerson(
  patientReference: Reference,
  emergencyContact: ImmunizationEmergencyContact
): RelatedPerson | undefined {
  const fullName = emergencyContact.fullName?.trim();
  const mobile = emergencyContact.mobile?.trim();

  const relationshipValue = emergencyContact.relationship?.trim();
  const relationshipCoding = EMERGENCY_CONTACT_RELATIONSHIPS.find(
    (relationship) => relationship.code === relationshipValue || relationship.display === relationshipValue
  );

  const name: RelatedPerson['name'] = fullName ? [{ text: fullName }] : undefined;
  const telecom: RelatedPerson['telecom'] = mobile ? [{ system: 'phone', use: 'mobile', value: mobile }] : undefined;

  const relationship: RelatedPerson['relationship'] = relationshipCoding
    ? [
        {
          coding: [
            {
              system: relationshipCoding.system,
              code: relationshipCoding.code,
              display: relationshipCoding.display,
            },
          ],
        },
      ]
    : relationshipValue
    ? [{ text: relationshipValue }]
    : undefined;

  if (!name && !telecom && !relationship) {
    return undefined;
  }

  return {
    resourceType: 'RelatedPerson',
    id: CONTAINED_EMERGENCY_CONTACT_ID,
    patient: patientReference,
    name,
    telecom,
    relationship,
  };
}
