import Oystehr, { BatchInputPostRequest } from '@oystehr/sdk';
import {
  Account,
  Appointment,
  Basic,
  Claim,
  Condition,
  Coverage,
  CoverageEligibilityRequest,
  CoverageEligibilityResponse,
  Encounter,
  Location,
  Organization,
  Patient,
  Person,
  Practitioner,
  Procedure,
  RelatedPerson,
} from 'fhir/r4b';
import { getDefaultClaimSubmissionExtensions } from 'utils/lib/fhir/billing';
import {
  ACCOUNT_TYPE_CODE_SYSTEM,
  BILLING_RESOURCE_TAG,
  ENCOUNTER_PAYMENT_VARIANT_EXTENSION_URL,
  FHIR_EXTENSION,
  FHIR_IDENTIFIER_NPI,
  FRIENDLY_PATIENT_ID_SYSTEM_BASE,
  PARTICIPATION_CODE_SYSTEM,
  SERVICE_CATEGORY_SYSTEM,
} from 'utils/lib/fhir/constants';
import { getEncounterVisitOccupationalMedicineEmployerExtension, PaymentVariant } from 'utils/lib/fhir/encounter';
import { codeableConcept } from 'utils/lib/fhir/helpers';
import { CANDID_PLAN_TYPE_SYSTEM } from 'utils/lib/fhir/insurance';
import { MEDICATION_CPT_CODES_EXTENSION_URL } from 'utils/lib/fhir/medication-administration';
import { ottehrIdentifierSystem } from 'utils/lib/fhir/systemUrls';
import { getNioReferenceUrl } from 'utils/lib/helpers/helpers';
import {
  CODE_SYSTEM_CLAIM_INFORMATION_CATEGORY,
  CODE_SYSTEM_CLAIM_TYPE,
  CODE_SYSTEM_CLAIM_TYPE_CODES,
  CODE_SYSTEM_CMS_PLACE_OF_SERVICE,
  CODE_SYSTEM_CPT,
  CODE_SYSTEM_CPT_MODIFIER,
  CODE_SYSTEM_HL7_HCPCS,
  CODE_SYSTEM_ICD_10,
  CODE_SYSTEM_NDC,
  CODE_SYSTEM_OYSTEHR_CLAIM_DATE_TYPE,
  CODE_SYSTEM_PROCESS_PRIORITY,
  CODE_SYSTEM_SERVICE_CATEGORY_CODES,
  CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM,
  EXTENSION_CLAIM_AUTO_ACCIDENT,
  EXTENSION_CLAIM_AUTO_ACCIDENT_STATE,
  EXTENSION_CLAIM_EMPLOYMENT_ACCIDENT,
  EXTENSION_CLAIM_INSURANCE_TYPE,
  EXTENSION_URL_CPT_MODIFIER,
} from 'utils/lib/helpers/rcm/constants';
import {
  MEDICATION_ADMINISTRATION_IN_PERSON_RESOURCE_CODE,
  MEDICATION_ADMINISTRATION_IN_PERSON_RESOURCE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { CLAIM_TAG_SYSTEM } from 'utils/lib/types/data/billing/billing.constants';
import { CreateBillingClaimFromEncounterInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { AR_STAGE, CLAIM_STATUS_TAG_SYSTEMS } from 'utils/lib/types/data/billing/claim-status';
import {
  CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL,
  CLAIM_NON_INSURANCE_PAYER_TAG_SYSTEM,
} from 'utils/lib/types/data/billing/non-insurance-org.types';
import { AUTO_ACCIDENT_TAG_NAME } from 'utils/lib/types/data/billing/system-tags';
import {
  APIError,
  FHIR_RESOURCE_NOT_FOUND,
  INVALID_INPUT_ERROR,
  MISSING_REQUEST_BODY,
  MISSING_REQUEST_SECRETS,
} from 'utils/lib/types/errors';
import { Mock, vi } from 'vitest';
import {
  complexValidation,
  ComplexValidationOutput,
  copyAccount,
  copyCoverageAndSubscriber,
  copyCoverageAndSubscriberForAccount,
  CreateClaimFromEncounterRequests,
  findMainBillingPatient,
  getClaimCoveragesForEncounter,
  performEffect,
  resolveNonInsurancePayer,
} from '../../../src/billing/create-billing-claim-from-encounter/handler';
import {
  BILLING_WORKING_COPY_TAG,
  buildClaimItemDrugDetail,
  buildNoCoverageStub,
  clinicalPatientIdentifier,
  CURRENT_STATUS_TAG_SYSTEM,
  EXCLUDE_WORKING_COPIES_PARAMS,
  readClaimItemDrug,
  SOURCE_FRIENDLY_PATIENT_ID_EXTENSION,
  SOURCE_FRIENDLY_PATIENT_ID_SYSTEM,
  SOURCE_IDENTIFIER_SYSTEM,
} from '../../../src/billing/shared';
import { createAccidentCondition } from '../../../src/shared/chart-data';
import { validateWithSchema } from '../../../src/shared/validation';

// Local const so that DEPRECATED system doesn't get imported from utils
const CODE_SYSTEM_HCPCS = 'http://www.cms.gov/Medicare/Coding/HCPCSReleaseCodeSets'; // formerly used by Ottehr clinical in-house meds

const clinicalResources: {
  encounter: Encounter;
  patient: Patient;
  appointment: Appointment;
  location: Location;
  practitioner: Practitioner;
  account: Account;
  coverage: Coverage;
  conditions: Condition[];
  procedure: Procedure;
  billingProvider: Organization;
  eligibilityRequest: CoverageEligibilityRequest;
  eligibilityResponse: CoverageEligibilityResponse;
} = {
  encounter: {
    resourceType: 'Encounter',
    id: 'encounter-123',
    class: {},
    status: 'finished',
    subject: {
      reference: 'Patient/patient-123',
    },
    appointment: [
      {
        reference: 'Appointment/appointment-123',
      },
    ],
    location: [
      {
        location: {
          reference: 'Location/location-123',
        },
      },
    ],
    participant: [
      {
        individual: {
          reference: 'Practitioner/practitioner-123',
        },
        type: [
          {
            coding: [
              {
                system: PARTICIPATION_CODE_SYSTEM,
                code: 'ATND',
              },
            ],
          },
        ],
      },
    ],
    diagnosis: [
      {
        condition: {
          reference: 'Condition/condition-123',
        },
        rank: 1,
      },
      {
        condition: {
          reference: 'Condition/other-condition-456',
        },
      },
    ],
    extension: [
      {
        url: ENCOUNTER_PAYMENT_VARIANT_EXTENSION_URL,
        valueString: PaymentVariant.insurance,
      },
    ],
    statusHistory: [
      {
        status: 'arrived',
        period: { start: '2026-01-01T08:00:00.000Z' },
        extension: [{ url: FHIR_EXTENSION.EncounterStatusHistory.ottehrVisitStatus.url, valueCode: 'arrived' }],
      },
    ],
  },
  patient: {
    resourceType: 'Patient',
    id: 'patient-123',
    address: [{ line: ['123 Main St'], city: 'Boston', state: 'MA', postalCode: '02101' }],
  },
  appointment: {
    resourceType: 'Appointment',
    id: 'appointment-123',
    status: 'fulfilled',
    participant: [],
    serviceCategory: [{ coding: [{ system: SERVICE_CATEGORY_SYSTEM, code: 'urgent-care' }] }],
    start: '2026-01-01',
  },
  location: {
    resourceType: 'Location',
    id: 'location-123',
    name: 'Test Clinic',
  },
  practitioner: {
    resourceType: 'Practitioner',
    id: 'practitioner-123',
    identifier: [{ system: FHIR_IDENTIFIER_NPI, value: '11111111111' }],
  },
  account: {
    resourceType: 'Account',
    id: 'account-123',
    status: 'active',
    type: {
      coding: [
        {
          system: ACCOUNT_TYPE_CODE_SYSTEM,
          code: 'PBILLACCT',
        },
      ],
    },
    coverage: [{ coverage: { reference: 'Coverage/coverage-123' }, priority: 1 }],
    subject: [{ reference: 'Patient/patient-123' }],
  },
  coverage: {
    resourceType: 'Coverage',
    id: 'coverage-123',
    payor: [{ reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' }],
    status: 'active',
    beneficiary: { reference: 'Patient/patient-123' },
    subscriber: {
      reference: '#subscriber',
    },
    subscriberId: '123',
    contained: [
      {
        resourceType: 'RelatedPerson',
        id: 'subscriber',
        patient: { reference: 'Patient/patient-123' },
      },
    ],
  },
  conditions: [
    {
      resourceType: 'Condition',
      id: 'other-condition-456',
      subject: {
        reference: 'Patient/patient-123',
      },
      code: {
        coding: [
          {
            system: CODE_SYSTEM_ICD_10,
            code: 'E08.10',
            display: 'Diabetes mellitus due to underlying condition with ketoacidosis without coma',
          },
        ],
      },
    },
    {
      resourceType: 'Condition',
      id: 'condition-123',
      subject: {
        reference: 'Patient/patient-123',
      },
      code: {
        coding: [
          {
            system: CODE_SYSTEM_ICD_10,
            code: 'S06.1XAS',
            display: 'Traumatic cerebral edema with loss of consciousness status unknown, sequela',
          },
        ],
      },
    },
  ],
  procedure: {
    resourceType: 'Procedure',
    id: 'procedure-123',
    status: 'completed',
    subject: {
      reference: 'Patient/patient-123',
    },
    code: {
      coding: [
        {
          system: CODE_SYSTEM_CPT,
          code: '12345',
          extension: [
            {
              url: EXTENSION_URL_CPT_MODIFIER,
              valueCodeableConcept: {
                coding: [
                  {
                    system: CODE_SYSTEM_CPT_MODIFIER,
                    code: '25',
                  },
                ],
              },
            },
          ],
        },
      ],
    },
    meta: {
      tag: [
        {
          system: 'https://fhir.zapehr.com/r4/StructureDefinitions/cpt-code',
          code: 'cpt-code',
        },
      ],
    },
  },
  billingProvider: {
    resourceType: 'Organization',
    id: 'organization-123',
    identifier: [{ system: FHIR_IDENTIFIER_NPI, value: '2222222222' }],
  },
  eligibilityRequest: {
    resourceType: 'CoverageEligibilityRequest',
    id: 'eligibility-request-1',
    created: '2026-01-01',
    insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
    patient: { reference: 'Patient/patient-123' },
    purpose: ['benefits'],
    status: 'active',
    insurance: [
      {
        coverage: { reference: 'Coverage/coverage-123' },
      },
    ],
  },
  eligibilityResponse: {
    resourceType: 'CoverageEligibilityResponse',
    id: 'eligibility-response-1',
    created: '2026-01-01',
    outcome: 'complete',
    request: { reference: 'CoverageEligibilityRequest/eligibility-request-1' },
    insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
    patient: { reference: 'Patient/patient-123' },
    purpose: ['benefits'],
    status: 'active',
    insurance: [
      {
        coverage: { reference: 'Coverage/coverage-123' },
      },
    ],
  },
};

const billingResources: {
  person: Person;
  patient: Patient;
  account: Account;
  coverage: Coverage;
  relatedPerson: RelatedPerson;
  location: Location;
  practitioner: Practitioner;
  billingProvider: Organization;
  billingService: Basic;
  eligibilityRequest: CoverageEligibilityRequest;
  eligibilityResponse: CoverageEligibilityResponse;
} = {
  person: {
    resourceType: 'Person',
    id: 'billing-person-123',
    link: [
      {
        target: {
          reference: 'Patient/billing-patient-123',
        },
      },
    ],
    meta: {
      tag: [BILLING_RESOURCE_TAG],
      versionId: '3',
    },
  },
  patient: {
    resourceType: 'Patient',
    id: 'billing-patient-123',
    address: clinicalResources.patient.address,
    extension: [
      { url: 'https://fhir.ottehr.com/billing/source-resource', valueReference: { reference: 'Patient/patient-123' } },
    ],
    meta: {
      tag: [BILLING_RESOURCE_TAG],
      versionId: '7',
    },
  },
  account: {
    resourceType: 'Account',
    id: 'billing-account-123',
    status: 'active',
    type: {
      coding: [
        {
          system: ACCOUNT_TYPE_CODE_SYSTEM,
          code: 'PBILLACCT',
        },
      ],
    },
    coverage: [{ coverage: { reference: 'Coverage/billing-coverage-123' }, priority: 1 }],
    subject: [{ reference: 'Patient/billing-patient-123' }],
    extension: [
      { url: 'https://fhir.ottehr.com/billing/source-resource', valueReference: { reference: 'Account/account-123' } },
    ],
  },
  coverage: {
    resourceType: 'Coverage',
    id: 'billing-coverage-123',
    payor: [{ reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' }],
    status: 'active',
    beneficiary: { reference: 'Patient/billing-patient-123' },
    subscriber: { reference: 'RelatedPerson/billing-related-person-123' },
    subscriberId: '123',
    extension: [
      {
        url: 'https://fhir.ottehr.com/billing/source-resource',
        valueReference: { reference: 'Coverage/coverage-123' },
      },
    ],
  },
  relatedPerson: {
    resourceType: 'RelatedPerson',
    id: 'billing-related-person-123',
    patient: { reference: 'Patient/billing-patient-123' },
  },
  location: {
    resourceType: 'Location',
    id: 'billing-location-123',
    name: 'Test Clinic',
    extension: [
      {
        url: CODE_SYSTEM_CMS_PLACE_OF_SERVICE,
        valueString: '20',
      },
    ],
  },
  practitioner: {
    resourceType: 'Practitioner',
    id: 'billing-practitioner-123',
    identifier: [{ system: FHIR_IDENTIFIER_NPI, value: '11111111111' }],
  },
  billingProvider: {
    resourceType: 'Organization',
    id: 'billing-organization-123',
    identifier: clinicalResources.billingProvider.identifier,
  },
  billingService: {
    resourceType: 'Basic',
    code: { text: 'urgent-care', coding: [{ system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, code: 'urgent-care' }] },
  },
  eligibilityRequest: {
    resourceType: 'CoverageEligibilityRequest',
    id: 'billing-eligibility-request-1',
    created: '2026-01-01',
    insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
    patient: { reference: 'Patient/billing-patient-123' },
    purpose: ['benefits'],
    status: 'active',
    insurance: [
      {
        coverage: { reference: 'Coverage/coverage-123' },
      },
    ],
  },
  eligibilityResponse: {
    resourceType: 'CoverageEligibilityResponse',
    id: 'billing-eligibility-response-1',
    created: '2026-01-01',
    outcome: 'complete',
    request: { reference: 'CoverageEligibilityRequest/billing-eligibility-request-1' },
    insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
    patient: { reference: 'Patient/billing-patient-123' },
    purpose: ['benefits'],
    status: 'active',
    insurance: [
      {
        coverage: { reference: 'Coverage/billing-coverage-123' },
      },
    ],
  },
};

const oystehrResources: { payor: Organization } = {
  payor: { resourceType: 'Organization', id: 'payer-123' },
};

const autoAccident = { resourceId: 'accident-123', type: ['AA'], date: '2026-01-01', state: 'MA' };
const emptyAccount = { ...structuredClone(clinicalResources.account), coverage: [] };

describe('create-billing-claim-from-encounter', () => {
  describe('validation', () => {
    it('throws validation error on empty body', async () => {
      expect(() =>
        validateWithSchema(CreateBillingClaimFromEncounterInputSchema, { headers: null, body: null, secrets: null })
      ).toThrow(expect.objectContaining(MISSING_REQUEST_BODY));
    });
    it('throws validation error on empty secrets', async () => {
      expect(() =>
        validateWithSchema(CreateBillingClaimFromEncounterInputSchema, { headers: null, body: '{}', secrets: null })
      ).toThrow(expect.objectContaining(MISSING_REQUEST_SECRETS));
    });
    it('throws validation error on non-json body', async () => {
      expect(() =>
        validateWithSchema(CreateBillingClaimFromEncounterInputSchema, {
          headers: null,
          body: 'some text',
          secrets: {},
        })
      ).toThrow(expect.objectContaining(INVALID_INPUT_ERROR('Invalid JSON in request body')));
    });
    it('throws validation error on missing encounter id', async () => {
      expect(() =>
        validateWithSchema(CreateBillingClaimFromEncounterInputSchema, { headers: null, body: '{}', secrets: {} })
      ).toThrow(expect.objectContaining(INVALID_INPUT_ERROR('Validation error: Required at "encounterId"')));
    });
    it('succeeds', async () => {
      const input = validateWithSchema(CreateBillingClaimFromEncounterInputSchema, {
        headers: null,
        body: '{"encounterId":"77e32d5e-bb84-4604-beb8-d755869f9715"}',
        secrets: {},
      });
      expect(input).toStrictEqual({ encounterId: '77e32d5e-bb84-4604-beb8-d755869f9715', secrets: {} });
    });
  });

  describe('complex validation', () => {
    const encounterId = '77e32d5e-bb84-4604-beb8-d755869f9715';
    const tt: {
      name: string;
      clinicalOystehrSearch: Mock;
      billingOystehrSearch: Mock;
      secrets?: Record<string, string>;
      expectedError: APIError | null;
      expectedResult?: ComplexValidationOutput | null;
    }[] = [
      {
        name: 'throws error when has existing claim',
        clinicalOystehrSearch: vi.fn(),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [
            {
              resourceType: 'Claim',
              id: 'claim-123',
              identifier: {
                system: ottehrIdentifierSystem('claim-encounter-id'),
                value: encounterId,
              },
            },
          ],
        }),
        expectedError: INVALID_INPUT_ERROR('Claim has already been created for this encounter'),
      },
      {
        name: 'throws error when missing encounter',
        clinicalOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        expectedError: FHIR_RESOURCE_NOT_FOUND('Encounter'),
      },
      {
        name: 'throws error when missing patient',
        clinicalOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [clinicalResources.encounter],
        }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        expectedError: FHIR_RESOURCE_NOT_FOUND('Patient'),
      },
      {
        name: 'throws error when patient does not match reference',
        clinicalOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [
            clinicalResources.encounter,
            {
              resourceType: 'Patient',
              id: 'patient-456',
            },
          ],
        }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        expectedError: FHIR_RESOURCE_NOT_FOUND('Patient'),
      },
      {
        name: 'throws error when patient address is missing',
        clinicalOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [clinicalResources.encounter, { ...clinicalResources.patient, address: undefined }],
        }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({ unbundle: () => [] }),
        expectedError: INVALID_INPUT_ERROR(
          'Patient address is required. Add street, city, state, and ZIP code in the clinical app, then retry.'
        ),
      },
      {
        name: 'throws error when appointment does not exist',
        clinicalOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [clinicalResources.encounter, clinicalResources.patient],
        }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        expectedError: FHIR_RESOURCE_NOT_FOUND('Appointment'),
      },
      {
        name: 'throws error when appointment does not match reference',
        clinicalOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [
            clinicalResources.encounter,
            clinicalResources.patient,
            {
              resourceType: 'Appointment',
              id: 'appointment-456',
            },
          ],
        }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        expectedError: FHIR_RESOURCE_NOT_FOUND('Appointment'),
      },
      {
        name: 'throws error when location does not exist',
        clinicalOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [clinicalResources.encounter, clinicalResources.patient, clinicalResources.appointment],
        }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        expectedError: FHIR_RESOURCE_NOT_FOUND('Location'),
      },
      {
        name: 'throws error when location does not match reference',
        clinicalOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [
            clinicalResources.encounter,
            clinicalResources.patient,
            clinicalResources.appointment,
            {
              resourceType: 'Location',
              id: 'location-456',
            },
          ],
        }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        expectedError: FHIR_RESOURCE_NOT_FOUND('Location'),
      },
      {
        name: 'throws error when practitioner does not exist',
        clinicalOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [
            clinicalResources.encounter,
            clinicalResources.patient,
            clinicalResources.appointment,
            clinicalResources.location,
          ],
        }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        expectedError: INVALID_INPUT_ERROR(
          'The encounter has no attending provider. Set the attending provider in the clinical app, then retry.'
        ),
      },
      {
        name: 'throws error when account does not exist',
        clinicalOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [
            clinicalResources.encounter,
            clinicalResources.patient,
            clinicalResources.appointment,
            clinicalResources.location,
            clinicalResources.practitioner,
          ],
        }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        expectedError: FHIR_RESOURCE_NOT_FOUND('Account'),
      },
      {
        name: 'throws error when diagnosis does not exist',
        clinicalOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [
            clinicalResources.encounter,
            clinicalResources.patient,
            clinicalResources.appointment,
            clinicalResources.location,
            clinicalResources.practitioner,
            clinicalResources.account,
          ],
        }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        expectedError: FHIR_RESOURCE_NOT_FOUND('Condition'),
      },
      {
        name: 'throws error when procedure does not exist',
        clinicalOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [
            clinicalResources.encounter,
            clinicalResources.patient,
            clinicalResources.appointment,
            clinicalResources.location,
            clinicalResources.practitioner,
            clinicalResources.account,
            ...clinicalResources.conditions,
          ],
        }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        expectedError: FHIR_RESOURCE_NOT_FOUND('Procedure'),
      },
      {
        name: 'throws error when coverage does not have payor',
        clinicalOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            unbundle: () => [
              clinicalResources.encounter,
              clinicalResources.patient,
              clinicalResources.appointment,
              clinicalResources.location,
              clinicalResources.practitioner,
              clinicalResources.account,
              ...clinicalResources.conditions,
              clinicalResources.procedure,
            ],
          })
          .mockResolvedValueOnce({
            unbundle: () => [
              {
                ...clinicalResources.coverage,
                payor: undefined,
              },
            ],
          }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        expectedError: FHIR_RESOURCE_NOT_FOUND('Organization'),
      },
      {
        name: 'throws error when billing provider not in secrets',
        clinicalOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            unbundle: () => [
              clinicalResources.encounter,
              clinicalResources.patient,
              clinicalResources.appointment,
              clinicalResources.location,
              clinicalResources.practitioner,
              clinicalResources.account,
              ...clinicalResources.conditions,
              clinicalResources.procedure,
            ],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.coverage],
          }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        expectedError: FHIR_RESOURCE_NOT_FOUND('Organization'),
      },
      {
        name: 'throws error when billing provider does not exist',
        clinicalOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            unbundle: () => [
              clinicalResources.encounter,
              clinicalResources.patient,
              clinicalResources.appointment,
              clinicalResources.location,
              clinicalResources.practitioner,
              clinicalResources.account,
              clinicalResources.coverage,
              ...clinicalResources.conditions,
              clinicalResources.procedure,
            ],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.coverage],
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        secrets: { DEFAULT_BILLING_RESOURCE: 'Organization/organization-123' },
        expectedError: FHIR_RESOURCE_NOT_FOUND('Organization'),
      },
      {
        name: 'fails when the billing facility name does not match exactly',
        clinicalOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            unbundle: () => [
              clinicalResources.encounter,
              clinicalResources.patient,
              clinicalResources.appointment,
              clinicalResources.location,
              clinicalResources.practitioner,
              clinicalResources.account,
              clinicalResources.coverage,
              ...clinicalResources.conditions,
              clinicalResources.procedure,
            ],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.coverage],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.billingProvider],
          })
          .mockResolvedValueOnce({
            unbundle: () => [], // eligibility info
          }),
        billingOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [{ ...billingResources.location, name: 'Test Clinic Annex' }],
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          }),
        secrets: { DEFAULT_BILLING_RESOURCE: 'Organization/organization-123' },
        expectedError: INVALID_INPUT_ERROR(
          'No active billing service facility named "Test Clinic". Add it in billing or fix the visit location, then retry.'
        ),
      },
      {
        name: 'filters out non-cpt-, non-em-code-tagged procedures',
        clinicalOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            unbundle: () => [
              clinicalResources.encounter,
              clinicalResources.patient,
              clinicalResources.appointment,
              clinicalResources.location,
              clinicalResources.practitioner,
              clinicalResources.account,
              clinicalResources.coverage,
              ...clinicalResources.conditions,
              clinicalResources.procedure,
              {
                resourceType: 'Procedure',
                id: 'procedure-123',
                status: 'completed',
                subject: {
                  reference: 'Patient/patient-123',
                },
                meta: {
                  tag: [
                    {
                      system: 'some-system',
                      code: 'some-code',
                    },
                  ],
                },
              },
            ],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.coverage],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.billingProvider],
          })
          .mockResolvedValueOnce({
            unbundle: () => [], // eligibility info
          }),
        billingOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.location],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.practitioner],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.billingProvider],
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          }),
        secrets: { DEFAULT_BILLING_RESOURCE: 'Organization/organization-123' },
        expectedError: null,
        expectedResult: {
          clinicalResources: {
            accounts: [clinicalResources.account],
            appointment: clinicalResources.appointment,
            billingProvider: clinicalResources.billingProvider,
            coverages: [clinicalResources.coverage],
            diagnoses: [clinicalResources.conditions[1], clinicalResources.conditions[0]],
            encounter: clinicalResources.encounter,
            location: clinicalResources.location,
            patient: clinicalResources.patient,
            payors: [oystehrResources.payor],
            practitioners: [clinicalResources.practitioner],
            procedures: [clinicalResources.procedure],
            eligibility: undefined,
          },
          billingResources: {
            accounts: [],
            billingProvider: billingResources.billingProvider,
            coverages: [],
            mainPatient: undefined,
            person: undefined,
            practitioners: [billingResources.practitioner],
            renderingProvider: billingResources.practitioner,
            serviceFacility: billingResources.location,
            subscribers: [],
            billingService: undefined,
            eligibility: undefined,
          },
        },
      },
      {
        name: 'filters out fake 00000 payer coverages',
        clinicalOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            unbundle: () => [
              clinicalResources.encounter,
              clinicalResources.patient,
              clinicalResources.appointment,
              clinicalResources.location,
              clinicalResources.practitioner,
              clinicalResources.account,
              ...clinicalResources.conditions,
              clinicalResources.procedure,
            ],
          })
          .mockResolvedValueOnce({
            unbundle: () => [
              {
                ...clinicalResources.coverage,
                payor: [{ reference: new Oystehr({}).rcm.constructPayerUrl({ id: '00000' }) }],
              },
            ],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.billingProvider],
          })
          .mockResolvedValueOnce({
            unbundle: () => [], // eligibility info
          }),
        billingOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.location],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.practitioner],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.billingProvider],
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          }),
        secrets: { DEFAULT_BILLING_RESOURCE: 'Organization/organization-123' },
        expectedError: null,
        expectedResult: {
          clinicalResources: {
            accounts: [clinicalResources.account],
            appointment: clinicalResources.appointment,
            billingProvider: clinicalResources.billingProvider,
            coverages: [],
            diagnoses: [clinicalResources.conditions[1], clinicalResources.conditions[0]],
            encounter: clinicalResources.encounter,
            location: clinicalResources.location,
            patient: clinicalResources.patient,
            payors: [],
            practitioners: [clinicalResources.practitioner],
            procedures: [clinicalResources.procedure],
            eligibility: undefined,
          },
          billingResources: {
            accounts: [],
            billingProvider: billingResources.billingProvider,
            coverages: [],
            mainPatient: undefined,
            person: undefined,
            practitioners: [billingResources.practitioner],
            renderingProvider: billingResources.practitioner,
            serviceFacility: billingResources.location,
            subscribers: [],
            billingService: undefined,
            eligibility: undefined,
          },
        },
      },
      ...['rendering', 'billing'].map((missingProvider) => ({
        name: `fails when no matching ${missingProvider} provider exists`,
        clinicalOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            unbundle: () => [
              clinicalResources.encounter,
              clinicalResources.patient,
              clinicalResources.appointment,
              clinicalResources.location,
              clinicalResources.practitioner,
              emptyAccount,
              ...clinicalResources.conditions,
              clinicalResources.procedure,
            ],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.billingProvider],
          })
          .mockResolvedValueOnce({
            unbundle: () => [], // eligibility info
          }),
        billingOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.location],
          })
          .mockResolvedValueOnce({
            unbundle: () => (missingProvider === 'rendering' ? [] : [billingResources.practitioner]),
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [],
          }),
        secrets: { DEFAULT_BILLING_RESOURCE: 'Organization/organization-123' },
        expectedError: INVALID_INPUT_ERROR(
          missingProvider === 'rendering'
            ? 'No billing rendering provider matches the attending provider NPI "11111111111". Add a rendering provider with that NPI in the billing app, then retry.'
            : 'No billing provider matches the clinical default provider NPI "2222222222". Add a billing provider with that NPI in the billing app, then retry.'
        ),
      })),
      {
        name: 'fails when the clinical default billing provider has no NPI',
        clinicalOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            unbundle: () => [
              clinicalResources.encounter,
              clinicalResources.patient,
              clinicalResources.appointment,
              clinicalResources.location,
              clinicalResources.practitioner,
              emptyAccount,
              ...clinicalResources.conditions,
              clinicalResources.procedure,
            ],
          })
          .mockResolvedValueOnce({
            unbundle: () => [{ ...clinicalResources.billingProvider, identifier: undefined }],
          })
          .mockResolvedValueOnce({
            unbundle: () => [], // eligibility info
          }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        secrets: { DEFAULT_BILLING_RESOURCE: 'Organization/organization-123' },
        expectedError: INVALID_INPUT_ERROR(
          'The clinical default billing provider has no NPI. Add its NPI, then retry.'
        ),
      },
      {
        name: 'fails when the clinical attending provider has no NPI',
        clinicalOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [
            clinicalResources.encounter,
            clinicalResources.patient,
            clinicalResources.appointment,
            clinicalResources.location,
            { ...clinicalResources.practitioner, identifier: undefined },
            emptyAccount,
            ...clinicalResources.conditions,
            clinicalResources.procedure,
          ],
        }),
        billingOystehrSearch: vi.fn().mockResolvedValueOnce({
          unbundle: () => [],
        }),
        secrets: { DEFAULT_BILLING_RESOURCE: 'Organization/organization-123' },
        expectedError: INVALID_INPUT_ERROR(
          'The clinical attending provider has no NPI. Add its NPI in the clinical app, then retry.'
        ),
      },
      {
        name: 'succeeds with required data and all found billing resources',
        clinicalOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            unbundle: () => [
              clinicalResources.encounter,
              clinicalResources.patient,
              clinicalResources.appointment,
              clinicalResources.location,
              clinicalResources.practitioner,
              clinicalResources.account,
              clinicalResources.coverage,
              ...clinicalResources.conditions.concat(clinicalResources.conditions),
              createAccidentCondition(autoAccident, 'encounter-123', 'patient-123').resource,
              clinicalResources.procedure,
            ],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.coverage],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.billingProvider],
          })
          .mockResolvedValueOnce({
            unbundle: () => [], // eligibility info
          }),
        billingOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            // Existing claim
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.patient],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.person, billingResources.patient, billingResources.account],
          })
          .mockResolvedValueOnce({
            // eligibility
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.coverage, billingResources.relatedPerson],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.location],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.practitioner],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.billingProvider],
          })
          .mockResolvedValueOnce({
            // Billing service
            unbundle: () => [billingResources.billingService],
          }),
        secrets: { DEFAULT_BILLING_RESOURCE: 'Organization/organization-123' },
        expectedError: null,
        expectedResult: {
          clinicalResources: {
            accident: autoAccident,
            accounts: [clinicalResources.account],
            appointment: clinicalResources.appointment,
            billingProvider: clinicalResources.billingProvider,
            coverages: [clinicalResources.coverage],
            diagnoses: [clinicalResources.conditions[1], clinicalResources.conditions[0]],
            encounter: clinicalResources.encounter,
            location: clinicalResources.location,
            patient: clinicalResources.patient,
            payors: [oystehrResources.payor],
            practitioners: [clinicalResources.practitioner],
            procedures: [clinicalResources.procedure],
            eligibility: undefined,
          },
          billingResources: {
            accounts: [billingResources.account],
            billingProvider: billingResources.billingProvider,
            coverages: [billingResources.coverage],
            mainPatient: billingResources.patient,
            person: billingResources.person,
            practitioners: [billingResources.practitioner],
            renderingProvider: billingResources.practitioner,
            serviceFacility: billingResources.location,
            subscribers: [billingResources.relatedPerson],
            billingService: billingResources.billingService,
            eligibility: undefined,
          },
        },
      },
      {
        name: 'finds billing and clinical eligibility',
        clinicalOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            unbundle: () => [
              clinicalResources.encounter,
              clinicalResources.patient,
              clinicalResources.appointment,
              clinicalResources.location,
              clinicalResources.practitioner,
              clinicalResources.account,
              clinicalResources.coverage,
              ...clinicalResources.conditions.concat(clinicalResources.conditions),
              createAccidentCondition(autoAccident, 'encounter-123', 'patient-123').resource,
              clinicalResources.procedure,
            ],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.coverage],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.billingProvider],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.eligibilityResponse, clinicalResources.eligibilityRequest], // eligibility info, intentionally misordered
          }),
        billingOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            // Existing claim
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.patient],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.person, billingResources.patient, billingResources.account],
          })
          .mockResolvedValueOnce({
            // eligibility
            unbundle: () => [billingResources.eligibilityRequest, billingResources.eligibilityResponse],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.coverage, billingResources.relatedPerson],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.location],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.practitioner],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.billingProvider],
          })
          .mockResolvedValueOnce({
            // Billing service
            unbundle: () => [billingResources.billingService],
          }),
        secrets: { DEFAULT_BILLING_RESOURCE: 'Organization/organization-123' },
        expectedError: null,
        expectedResult: {
          clinicalResources: {
            accident: autoAccident,
            accounts: [clinicalResources.account],
            appointment: clinicalResources.appointment,
            billingProvider: clinicalResources.billingProvider,
            coverages: [clinicalResources.coverage],
            diagnoses: [clinicalResources.conditions[1], clinicalResources.conditions[0]],
            encounter: clinicalResources.encounter,
            location: clinicalResources.location,
            patient: clinicalResources.patient,
            payors: [oystehrResources.payor],
            practitioners: [clinicalResources.practitioner],
            procedures: [clinicalResources.procedure],
            eligibility: {
              request: clinicalResources.eligibilityRequest,
              response: clinicalResources.eligibilityResponse,
            },
          },
          billingResources: {
            accounts: [billingResources.account],
            billingProvider: billingResources.billingProvider,
            coverages: [billingResources.coverage],
            mainPatient: billingResources.patient,
            person: billingResources.person,
            practitioners: [billingResources.practitioner],
            renderingProvider: billingResources.practitioner,
            serviceFacility: billingResources.location,
            subscribers: [billingResources.relatedPerson],
            billingService: billingResources.billingService,
            eligibility: {
              request: billingResources.eligibilityRequest,
              response: billingResources.eligibilityResponse,
            },
          },
        },
      },
      {
        name: 'eligibility request without response is skipped',
        clinicalOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            unbundle: () => [
              clinicalResources.encounter,
              clinicalResources.patient,
              clinicalResources.appointment,
              clinicalResources.location,
              clinicalResources.practitioner,
              clinicalResources.account,
              clinicalResources.coverage,
              ...clinicalResources.conditions.concat(clinicalResources.conditions),
              createAccidentCondition(autoAccident, 'encounter-123', 'patient-123').resource,
              clinicalResources.procedure,
            ],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.coverage],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.billingProvider],
          })
          .mockResolvedValueOnce({
            unbundle: () => [clinicalResources.eligibilityResponse, clinicalResources.eligibilityRequest], // eligibility info, intentionally misordered
          }),
        billingOystehrSearch: vi
          .fn()
          .mockResolvedValueOnce({
            // Existing claim
            unbundle: () => [],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.patient],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.person, billingResources.patient, billingResources.account],
          })
          .mockResolvedValueOnce({
            // eligibility
            unbundle: () => [billingResources.eligibilityRequest], // only request
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.coverage, billingResources.relatedPerson],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.location],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.practitioner],
          })
          .mockResolvedValueOnce({
            unbundle: () => [billingResources.billingProvider],
          })
          .mockResolvedValueOnce({
            // Billing service
            unbundle: () => [billingResources.billingService],
          }),
        secrets: { DEFAULT_BILLING_RESOURCE: 'Organization/organization-123' },
        expectedError: null,
        expectedResult: {
          clinicalResources: {
            accident: autoAccident,
            accounts: [clinicalResources.account],
            appointment: clinicalResources.appointment,
            billingProvider: clinicalResources.billingProvider,
            coverages: [clinicalResources.coverage],
            diagnoses: [clinicalResources.conditions[1], clinicalResources.conditions[0]],
            encounter: clinicalResources.encounter,
            location: clinicalResources.location,
            patient: clinicalResources.patient,
            payors: [oystehrResources.payor],
            practitioners: [clinicalResources.practitioner],
            procedures: [clinicalResources.procedure],
            eligibility: {
              request: clinicalResources.eligibilityRequest,
              response: clinicalResources.eligibilityResponse,
            },
          },
          billingResources: {
            accounts: [billingResources.account],
            billingProvider: billingResources.billingProvider,
            coverages: [billingResources.coverage],
            mainPatient: billingResources.patient,
            person: billingResources.person,
            practitioners: [billingResources.practitioner],
            renderingProvider: billingResources.practitioner,
            serviceFacility: billingResources.location,
            subscribers: [billingResources.relatedPerson],
            billingService: billingResources.billingService,
            eligibility: undefined,
          },
        },
      },
    ];
    it.each(tt)('$name', async (tc) => {
      const expectPromise = expect(
        complexValidation(
          {
            fhir: { search: tc.clinicalOystehrSearch },
            rcm: {
              config: {},
              getPayerByUrl: vi.fn().mockResolvedValue(oystehrResources.payor),
              constructPayerUrl: new Oystehr({}).rcm.constructPayerUrl,
            },
          } as unknown as Oystehr,
          { fhir: { search: tc.billingOystehrSearch } } as unknown as Oystehr,
          { encounterId, secrets: tc.secrets ?? {} }
        )
      );
      if (tc.expectedError) await expectPromise.rejects.toThrow(expect.objectContaining(tc.expectedError));
      else {
        await expectPromise.resolves.toStrictEqual(tc.expectedResult);
        const facilitySearch = tc.billingOystehrSearch.mock.calls.find(
          ([search]) => search.resourceType === 'Location'
        );
        expect(facilitySearch?.[0].params).toContainEqual({ name: 'name:exact', value: 'Test Clinic' });
        expect(facilitySearch?.[0].params).toEqual(expect.arrayContaining(EXCLUDE_WORKING_COPIES_PARAMS));
        const providerSearch = tc.billingOystehrSearch.mock.calls.find(
          ([search]) => search.resourceType === 'Practitioner'
        );
        expect(providerSearch?.[0].params).toContainEqual({
          name: 'identifier',
          value: `${FHIR_IDENTIFIER_NPI}|11111111111`,
        });
        expect(providerSearch?.[0].params).toEqual(expect.arrayContaining(EXCLUDE_WORKING_COPIES_PARAMS));
        const billingProviderSearch = tc.billingOystehrSearch.mock.calls.find(
          ([search]) => search.resourceType === 'Organization'
        );
        expect(billingProviderSearch?.[0].params).toContainEqual({
          name: 'identifier',
          value: `${FHIR_IDENTIFIER_NPI}|2222222222`,
        });
        expect(tc.billingOystehrSearch).toHaveBeenCalledWith(
          expect.objectContaining({
            resourceType: 'Patient',
            params: expect.arrayContaining([...EXCLUDE_WORKING_COPIES_PARAMS]),
          })
        );
      }
    });
  });

  describe('copyCoverageAndSubscriber', () => {
    it('copies coverage tree for new account', () => {
      const billingOystehr = {
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const [ops] = copyCoverageAndSubscriberForAccount(
        billingOystehr,
        [clinicalResources.coverage],
        clinicalResources.account,
        'urn:uuid:patient',
        [oystehrResources.payor]
      );
      expect(ops).toMatchInlineSnapshot(`
        [
          {
            "fullUrl": "urn:uuid:billing-coverage-rp-coverage-123",
            "method": "POST",
            "resource": {
              "extension": [],
              "id": "urn:uuid:billing-coverage-rp-coverage-123",
              "patient": {
                "reference": "urn:uuid:patient",
              },
              "resourceType": "RelatedPerson",
            },
            "url": "/RelatedPerson",
          },
          {
            "fullUrl": "urn:uuid:billing-coverage-coverage-123",
            "method": "POST",
            "resource": {
              "beneficiary": {
                "reference": "urn:uuid:patient",
              },
              "extension": [
                {
                  "url": "https://fhir.ottehr.com/billing/source-resource",
                  "valueReference": {
                    "reference": "Coverage/coverage-123",
                  },
                },
              ],
              "id": "urn:uuid:billing-coverage-coverage-123",
              "payor": [
                {
                  "reference": "https://rcm-api.zapehr.com/v1/payer/payer-123",
                },
              ],
              "resourceType": "Coverage",
              "status": "active",
              "subscriber": {
                "reference": "urn:uuid:billing-coverage-rp-coverage-123",
              },
              "subscriberId": "123",
            },
            "url": "/Coverage",
          },
        ]
      `);

      const [claimOps] = copyCoverageAndSubscriber(
        billingOystehr,
        ops.find((o): o is BatchInputPostRequest<Coverage> => o.url === '/Coverage')!.resource,
        'urn:uuid:claim-patient',
        [oystehrResources.payor],
        ops.find((o): o is BatchInputPostRequest<RelatedPerson> => o.url === '/RelatedPerson')!.resource,
        true
      );

      expect(claimOps).toMatchInlineSnapshot(`
        [
          {
            "fullUrl": "urn:uuid:claim-coverage-rp-billing-coverage-coverage-123",
            "method": "POST",
            "resource": {
              "extension": [
                {
                  "url": "https://fhir.ottehr.com/billing/source-resource",
                  "valueReference": {
                    "reference": "urn:uuid:billing-coverage-rp-coverage-123",
                  },
                },
              ],
              "id": "urn:uuid:claim-coverage-rp-billing-coverage-coverage-123",
              "meta": {
                "tag": [
                  {
                    "code": "billing-working-copy",
                    "system": "https://fhir.ottehr.com/billing/resource-type",
                  },
                ],
              },
              "patient": {
                "reference": "urn:uuid:patient",
              },
              "resourceType": "RelatedPerson",
            },
            "url": "/RelatedPerson",
          },
          {
            "fullUrl": "urn:uuid:claim-coverage-billing-coverage-coverage-123",
            "method": "POST",
            "resource": {
              "beneficiary": {
                "reference": "urn:uuid:claim-patient",
              },
              "extension": [
                {
                  "url": "https://fhir.ottehr.com/billing/source-resource",
                  "valueReference": {
                    "reference": "urn:uuid:billing-coverage-coverage-123",
                  },
                },
              ],
              "id": "urn:uuid:claim-coverage-billing-coverage-coverage-123",
              "meta": {
                "tag": [
                  {
                    "code": "billing-working-copy",
                    "system": "https://fhir.ottehr.com/billing/resource-type",
                  },
                ],
              },
              "payor": [
                {
                  "reference": "https://rcm-api.zapehr.com/v1/payer/payer-123",
                },
              ],
              "resourceType": "Coverage",
              "status": "active",
              "subscriber": {
                "reference": "urn:uuid:claim-coverage-rp-billing-coverage-coverage-123",
              },
              "subscriberId": "123",
            },
            "url": "/Coverage",
          },
        ]
      `);
    });
    it('copies coverages for existing account', () => {
      const billingOystehr = {
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const [claimOps] = copyCoverageAndSubscriber(
        billingOystehr,
        billingResources.coverage,
        billingResources.patient.id!,
        [oystehrResources.payor],
        billingResources.relatedPerson,
        true
      );
      expect(claimOps).toMatchInlineSnapshot(`
        [
          {
            "fullUrl": "urn:uuid:claim-coverage-rp-billing-coverage-123",
            "method": "POST",
            "resource": {
              "extension": [
                {
                  "url": "https://fhir.ottehr.com/billing/source-resource",
                  "valueReference": {
                    "reference": "RelatedPerson/billing-related-person-123",
                  },
                },
              ],
              "id": "urn:uuid:claim-coverage-rp-billing-coverage-123",
              "meta": {
                "tag": [
                  {
                    "code": "billing-working-copy",
                    "system": "https://fhir.ottehr.com/billing/resource-type",
                  },
                ],
              },
              "patient": {
                "reference": "Patient/billing-patient-123",
              },
              "resourceType": "RelatedPerson",
            },
            "url": "/RelatedPerson",
          },
          {
            "fullUrl": "urn:uuid:claim-coverage-billing-coverage-123",
            "method": "POST",
            "resource": {
              "beneficiary": {
                "reference": "Patient/billing-patient-123",
              },
              "extension": [
                {
                  "url": "https://fhir.ottehr.com/billing/source-resource",
                  "valueReference": {
                    "reference": "Coverage/billing-coverage-123",
                  },
                },
              ],
              "id": "urn:uuid:claim-coverage-billing-coverage-123",
              "meta": {
                "tag": [
                  {
                    "code": "billing-working-copy",
                    "system": "https://fhir.ottehr.com/billing/resource-type",
                  },
                ],
              },
              "payor": [
                {
                  "reference": "https://rcm-api.zapehr.com/v1/payer/payer-123",
                },
              ],
              "resourceType": "Coverage",
              "status": "active",
              "subscriber": {
                "reference": "urn:uuid:claim-coverage-rp-billing-coverage-123",
              },
              "subscriberId": "123",
            },
            "url": "/Coverage",
          },
        ]
      `);
    });
  });

  describe('insurance type', () => {
    const billingOystehr = {
      rcm: {
        constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123'),
      },
    } as unknown as Oystehr;

    const copiedCoverage = (coverage: Coverage): Coverage => {
      const [ops] = copyCoverageAndSubscriber(billingOystehr, coverage, 'urn:uuid:patient', [oystehrResources.payor]);
      return ops.find((o): o is BatchInputPostRequest<Coverage> => o.method === 'POST' && o.url === '/Coverage')!
        .resource;
    };

    it('mirrors the candid plan type from the source coverage onto the copy extension and type', () => {
      const result = copiedCoverage({
        ...clinicalResources.coverage,
        type: {
          coding: [
            {
              system: CANDID_PLAN_TYPE_SYSTEM,
              code: '12',
            },
          ],
        },
      });

      expect(result.extension).toContainEqual({
        url: EXTENSION_CLAIM_INSURANCE_TYPE,
        valueString: '12',
      });
      expect(result.type?.coding).toContainEqual({
        system: CANDID_PLAN_TYPE_SYSTEM,
        code: '12',
      });
    });

    it('adds no insurance type when the source coverage has no candid plan type', () => {
      const result = copiedCoverage(clinicalResources.coverage);
      expect(result.extension?.some((e) => e.url === EXTENSION_CLAIM_INSURANCE_TYPE)).toBe(false);
      expect(result.type?.coding?.some((c) => c.system === CANDID_PLAN_TYPE_SYSTEM)).toBeFalsy();
    });
  });

  describe('getClaimCoveragesForEncounter', () => {
    it('properly finds coverages for existing billing resources for urgent care', () => {
      const billingOystehr = {
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const [claimOps] = copyCoverageAndSubscriber(
        billingOystehr,
        billingResources.coverage,
        billingResources.patient.id!,
        [oystehrResources.payor],
        billingResources.relatedPerson,
        true
      );
      const coverages = claimOps
        .filter((o): o is BatchInputPostRequest<Coverage> => o.method === 'POST' && o.url === '/Coverage')
        .map((o) => o.resource);
      const coverageRefs = getClaimCoveragesForEncounter(
        CODE_SYSTEM_SERVICE_CATEGORY_CODES['urgent-care'],
        [billingResources.account],
        coverages
      );
      expect(coverageRefs).toHaveLength(1);
      expect(coverageRefs[0].coverageRef.reference).toEqual(coverages[0].id);
      expect(coverageRefs[0].payorRef).toEqual(coverages[0].payor[0]);
    });
    it('properly finds coverages for new billing resources for urgent care', () => {
      const billingOystehr = {
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const [ops] = copyCoverageAndSubscriberForAccount(
        billingOystehr,
        [clinicalResources.coverage],
        clinicalResources.account,
        'urn:uuid:patient',
        [oystehrResources.payor]
      );
      const billingCoverages = ops
        .filter((o): o is BatchInputPostRequest<Coverage> => o.method === 'POST' && o.url === '/Coverage')
        .map((o) => o.resource);
      const accountCopy = copyAccount(clinicalResources.account, 'urn:uuid:patient', billingCoverages);
      const [claimOps] = copyCoverageAndSubscriber(
        billingOystehr,
        ops.find((o): o is BatchInputPostRequest<Coverage> => o.url === '/Coverage')!.resource,
        'urn:uuid:claim-patient',
        [oystehrResources.payor],
        ops.find((o): o is BatchInputPostRequest<RelatedPerson> => o.url === '/RelatedPerson')!.resource,
        true
      );
      const claimCoverages = claimOps
        .filter((o): o is BatchInputPostRequest<Coverage> => o.method === 'POST' && o.url === '/Coverage')
        .map((o) => o.resource);
      const coverageRefs = getClaimCoveragesForEncounter(
        CODE_SYSTEM_SERVICE_CATEGORY_CODES['urgent-care'],
        [accountCopy],
        claimCoverages
      );
      expect(coverageRefs).toHaveLength(1);
      expect(coverageRefs[0].coverageRef.reference).toEqual(claimCoverages[0].id);
      expect(coverageRefs[0].payorRef).toEqual(claimCoverages[0].payor[0]);
    });
  });

  const TEST_PROVENANCE_AGENT = { who: { reference: 'Practitioner/test-user' } };

  describe('resolveNonInsurancePayer', () => {
    const NIO_ID = '5b0261af-71c6-4f7e-9a51-e0d16a468980';
    const nioToken = getNioReferenceUrl(NIO_ID);
    const baseEncounter: Encounter = { resourceType: 'Encounter', id: 'encounter-123', class: {}, status: 'finished' };
    const occMedAccount = (owner: { reference: string; display?: string }): Account => ({
      resourceType: 'Account',
      id: 'occ-med-account-123',
      status: 'active',
      type: { coding: [{ system: ACCOUNT_TYPE_CODE_SYSTEM, code: 'OCCUPATIONALMEDICINEACCT' }] },
      subject: [{ reference: 'Patient/patient-123' }],
      owner,
    });
    const billingOystehrWithGet = (get: Mock): Oystehr => ({ fhir: { get } }) as unknown as Oystehr;

    it('stamps the occ-med Account owner NIO token as a native billing Organization reference', async () => {
      const get = vi.fn();
      const result = await resolveNonInsurancePayer(billingOystehrWithGet(get), {
        encounter: baseEncounter,
        occupationalMedicineAccount: occMedAccount({ reference: nioToken, display: 'FedEx' }),
      });
      expect(result).toEqual({ reference: `Organization/${NIO_ID}`, display: 'FedEx' });
      expect(get).not.toHaveBeenCalled();
    });

    it('prefers the visit-level employer on the Encounter over the Account owner', async () => {
      const visitNioId = 'e59b1a63-2a89-4a0e-bb08-32ff03bfb4b8';
      const encounter: Encounter = {
        ...baseEncounter,
        extension: [
          getEncounterVisitOccupationalMedicineEmployerExtension({
            reference: getNioReferenceUrl(visitNioId),
            display: 'Visit Employer',
          }),
        ],
      };
      const result = await resolveNonInsurancePayer(billingOystehrWithGet(vi.fn()), {
        encounter,
        occupationalMedicineAccount: occMedAccount({ reference: nioToken, display: 'FedEx' }),
      });
      expect(result).toEqual({ reference: `Organization/${visitNioId}`, display: 'Visit Employer' });
    });

    it('leaves legacy clinical employer Organizations unstamped', async () => {
      const result = await resolveNonInsurancePayer(billingOystehrWithGet(vi.fn()), {
        encounter: baseEncounter,
        occupationalMedicineAccount: occMedAccount({ reference: 'Organization/legacy-employer-1', display: 'Legacy' }),
      });
      expect(result).toBeUndefined();
    });

    it('resolves nothing when the visit has no employer', async () => {
      const result = await resolveNonInsurancePayer(billingOystehrWithGet(vi.fn()), { encounter: baseEncounter });
      expect(result).toBeUndefined();
    });

    it('backfills a missing display from the billing-side NIO', async () => {
      const get = vi.fn().mockResolvedValue({ resourceType: 'Organization', id: NIO_ID, name: 'FedEx' });
      const result = await resolveNonInsurancePayer(billingOystehrWithGet(get), {
        encounter: baseEncounter,
        occupationalMedicineAccount: occMedAccount({ reference: nioToken }),
      });
      expect(get).toHaveBeenCalledWith({ resourceType: 'Organization', id: NIO_ID });
      expect(result).toEqual({ reference: `Organization/${NIO_ID}`, display: 'FedEx' });
    });

    it('still stamps the reference when the display backfill fails', async () => {
      const get = vi.fn().mockRejectedValue(new Error('boom'));
      const result = await resolveNonInsurancePayer(billingOystehrWithGet(get), {
        encounter: baseEncounter,
        occupationalMedicineAccount: occMedAccount({ reference: nioToken }),
      });
      expect(result).toEqual({ reference: `Organization/${NIO_ID}` });
    });
  });

  describe('performEffect, occupational-medicine visit with an NIO employer', () => {
    it('stamps the claim with the non-insurance payer and lands it in non-insurance payer AR', async () => {
      const NIO_ID = '5b0261af-71c6-4f7e-9a51-e0d16a468980';
      const txFn = vi.fn().mockResolvedValueOnce({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;

      const occMedAppointment = structuredClone(clinicalResources.appointment);
      occMedAppointment.serviceCategory![0].coding![0].code = 'occupational-medicine';
      const occMedEncounter = structuredClone(clinicalResources.encounter);
      // No payment selection: the occ-med appointment drives the AR stage.
      delete occMedEncounter.extension;
      const occMedAccount: Account = {
        resourceType: 'Account',
        id: 'occ-med-account-123',
        status: 'active',
        type: { coding: [{ system: ACCOUNT_TYPE_CODE_SYSTEM, code: 'OCCUPATIONALMEDICINEACCT' }] },
        subject: [{ reference: 'Patient/patient-123' }],
        owner: { reference: getNioReferenceUrl(NIO_ID), display: 'FedEx' },
      };

      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [occMedAccount],
          appointment: occMedAppointment,
          billingProvider: clinicalResources.billingProvider,
          coverages: [],
          diagnoses: [...clinicalResources.conditions],
          encounter: occMedEncounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
          occupationalMedicineAccount: occMedAccount,
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
        },
      };

      const result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');

      const claimRequest = txFn.mock.calls[0][0].requests.find(
        (r: { url: string }) => r.url === '/Claim'
      ) as BatchInputPostRequest<Claim>;
      expect(claimRequest.resource.extension).toContainEqual({
        url: CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL,
        valueReference: { reference: `Organization/${NIO_ID}`, display: 'FedEx' },
      });
      expect(claimRequest.resource.meta?.tag).toContainEqual({
        system: CLAIM_STATUS_TAG_SYSTEMS.arStage,
        code: AR_STAGE.nonInsurancePayer,
      });
      // The searchable meta.tag mirror of the extension.
      expect(claimRequest.resource.meta?.tag).toContainEqual({
        system: CLAIM_NON_INSURANCE_PAYER_TAG_SYSTEM,
        code: NIO_ID,
      });
      // Occ-med claims carry no insurance payer; the NIO extension is the payer.
      expect(claimRequest.resource.insurer).toBeUndefined();
    });
  });

  describe('performEffect', () => {
    it('creates all billing resources and claim when none exist yet', async () => {
      const txFn = vi.fn().mockResolvedValueOnce({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [clinicalResources.account],
          appointment: clinicalResources.appointment,
          billingProvider: clinicalResources.billingProvider,
          coverages: [clinicalResources.coverage],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
        },
      };
      const result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');
      expect(txFn).toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/Claim',
            fullUrl: 'urn:uuid:claim',
            resource: {
              resourceType: 'Claim',
              identifier: [
                { system: ottehrIdentifierSystem('claim-encounter-id'), value: 'encounter-123' },
                { system: ottehrIdentifierSystem('claim-appointment-id'), value: 'appointment-123' },
              ],
              status: 'draft',
              meta: {
                tag: [
                  { system: CURRENT_STATUS_TAG_SYSTEM, code: 'open' },
                  { system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional },
                  { system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, code: 'urgent-care' },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.arStage, code: AR_STAGE.insurancePayer },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.insuranceArStatus, code: 'created' },
                ],
              },
              type: { coding: [{ system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional }] },
              use: 'claim',
              created: expect.any(String),
              extension: getDefaultClaimSubmissionExtensions(),
              patient: {
                reference: 'urn:uuid:claim-patient',
              },
              provider: { display: 'Unknown' },
              facility: undefined,
              insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
              insurance: [
                {
                  sequence: 1,
                  focal: true,
                  coverage: { reference: 'urn:uuid:claim-coverage-billing-coverage-coverage-123' },
                },
              ],
              careTeam: undefined,
              diagnosis: [
                { sequence: 1, diagnosisCodeableConcept: clinicalResources.conditions[0].code },
                { sequence: 2, diagnosisCodeableConcept: clinicalResources.conditions[1].code },
              ],
              priority: { coding: [{ system: CODE_SYSTEM_PROCESS_PRIORITY, code: 'normal' }] },
              total: {
                currency: 'USD',
                value: 0,
              },
              billablePeriod: {
                start: expect.any(String),
                end: undefined,
              },
              item: [
                {
                  sequence: 1,
                  careTeamSequence: undefined,
                  diagnosisSequence: [1],
                  productOrService: clinicalResources.procedure.code,
                  modifier: [
                    {
                      coding: [
                        {
                          code: '25',
                          system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier',
                        },
                      ],
                    },
                  ],
                  servicedPeriod: {
                    start: expect.any(String),
                    end: undefined,
                  },
                  locationCodeableConcept: undefined,
                  net: {
                    currency: 'USD',
                    value: 0,
                  },
                  quantity: { value: 1, unit: 'UN' },
                },
              ],
            },
          },
        ]),
      });
    });
    it('creates multiple claim-level coverages when patient billing account has multiple coverages', async () => {
      const txFn = vi.fn().mockResolvedValueOnce({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'other-billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'other-billing-coverage' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'RelatedPerson', id: 'other-claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'other-claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const wcAcct = structuredClone({ ...clinicalResources.account });
      wcAcct.type!.coding![0].code = 'WCOMPACCT';
      delete wcAcct.coverage![0].priority;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [
            {
              ...clinicalResources.account,
              coverage: [
                { coverage: { reference: 'Coverage/coverage-123' }, priority: 1 },
                { coverage: { reference: 'Coverage/coverage-456' }, priority: 3 }, // intentionally out of order
                { coverage: { reference: 'Coverage/coverage-789' }, priority: 2 },
              ],
            },
          ],
          appointment: clinicalResources.appointment,
          billingProvider: clinicalResources.billingProvider,
          coverages: [
            clinicalResources.coverage,
            {
              ...clinicalResources.coverage,
              id: 'coverage-456',
              payor: [{ reference: 'https://rcm-api.zapehr.com/v1/payer/payer-456' }],
            },
            {
              ...clinicalResources.coverage,
              id: 'coverage-789',
              payor: [{ reference: 'https://rcm-api.zapehr.com/v1/payer/payer-789' }],
            },
          ],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
        },
      };
      const result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');
      // Expect coverage pointed at by both accounts to be copied twice
      expect(txFn).toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/Claim',
            fullUrl: 'urn:uuid:claim',
            resource: {
              resourceType: 'Claim',
              identifier: [
                { system: ottehrIdentifierSystem('claim-encounter-id'), value: 'encounter-123' },
                { system: ottehrIdentifierSystem('claim-appointment-id'), value: 'appointment-123' },
              ],
              status: 'draft',
              meta: {
                tag: [
                  { system: CURRENT_STATUS_TAG_SYSTEM, code: 'open' },
                  { system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional },
                  { system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, code: 'urgent-care' },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.arStage, code: AR_STAGE.insurancePayer },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.insuranceArStatus, code: 'created' },
                ],
              },
              type: { coding: [{ system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional }] },
              use: 'claim',
              created: expect.any(String),
              extension: getDefaultClaimSubmissionExtensions(),
              patient: {
                reference: 'urn:uuid:claim-patient',
              },
              provider: { display: 'Unknown' },
              facility: undefined,
              insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
              insurance: [
                {
                  sequence: 1,
                  focal: true,
                  coverage: { reference: 'urn:uuid:claim-coverage-billing-coverage-coverage-123' },
                },
                {
                  sequence: 2,
                  focal: false,
                  coverage: { reference: 'urn:uuid:claim-coverage-billing-coverage-coverage-789' },
                },
                {
                  sequence: 3,
                  focal: false,
                  coverage: { reference: 'urn:uuid:claim-coverage-billing-coverage-coverage-456' },
                },
              ],
              careTeam: undefined,
              diagnosis: [
                { sequence: 1, diagnosisCodeableConcept: clinicalResources.conditions[0].code },
                { sequence: 2, diagnosisCodeableConcept: clinicalResources.conditions[1].code },
              ],
              priority: { coding: [{ system: CODE_SYSTEM_PROCESS_PRIORITY, code: 'normal' }] },
              total: {
                currency: 'USD',
                value: 0,
              },
              billablePeriod: {
                start: expect.any(String),
                end: undefined,
              },
              item: [
                {
                  sequence: 1,
                  careTeamSequence: undefined,
                  diagnosisSequence: [1],
                  productOrService: clinicalResources.procedure.code,
                  modifier: [
                    {
                      coding: [
                        {
                          code: '25',
                          system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier',
                        },
                      ],
                    },
                  ],
                  servicedPeriod: {
                    start: expect.any(String),
                    end: undefined,
                  },
                  net: {
                    currency: 'USD',
                    value: 0,
                  },
                  quantity: { value: 1, unit: 'UN' },
                },
              ],
            },
          },
          {
            method: 'POST',
            url: '/Coverage',
            resource: {
              resourceType: 'Coverage',
              status: 'active',
              subscriber: {
                reference: 'urn:uuid:claim-coverage-rp-billing-coverage-coverage-123',
              },
              beneficiary: {
                reference: 'urn:uuid:claim-patient',
              },
              payor: [{ reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' }],
              subscriberId: '123',
              extension: [
                {
                  url: 'https://fhir.ottehr.com/billing/source-resource',
                  valueReference: {
                    reference: 'urn:uuid:billing-coverage-coverage-123',
                  },
                },
              ],
              meta: {
                tag: [
                  {
                    system: 'https://fhir.ottehr.com/billing/resource-type',
                    code: 'billing-working-copy',
                  },
                ],
              },
            },
            fullUrl: 'urn:uuid:claim-coverage-billing-coverage-coverage-123',
          },
          {
            method: 'POST',
            url: '/Coverage',
            resource: {
              resourceType: 'Coverage',
              status: 'active',
              subscriber: {
                reference: 'urn:uuid:claim-coverage-rp-billing-coverage-coverage-456',
              },
              beneficiary: {
                reference: 'urn:uuid:claim-patient',
              },
              payor: [{ reference: 'https://rcm-api.zapehr.com/v1/payer/payer-456' }],
              subscriberId: '123',
              extension: [
                {
                  url: 'https://fhir.ottehr.com/billing/source-resource',
                  valueReference: {
                    reference: 'urn:uuid:billing-coverage-coverage-456',
                  },
                },
              ],
              meta: {
                tag: [
                  {
                    system: 'https://fhir.ottehr.com/billing/resource-type',
                    code: 'billing-working-copy',
                  },
                ],
              },
            },
            fullUrl: 'urn:uuid:claim-coverage-billing-coverage-coverage-456',
          },
          {
            method: 'POST',
            url: '/Coverage',
            resource: {
              resourceType: 'Coverage',
              status: 'active',
              subscriber: {
                reference: 'urn:uuid:claim-coverage-rp-billing-coverage-coverage-789',
              },
              beneficiary: {
                reference: 'urn:uuid:claim-patient',
              },
              payor: [{ reference: 'https://rcm-api.zapehr.com/v1/payer/payer-789' }],
              subscriberId: '123',
              extension: [
                {
                  url: 'https://fhir.ottehr.com/billing/source-resource',
                  valueReference: {
                    reference: 'urn:uuid:billing-coverage-coverage-789',
                  },
                },
              ],
              meta: {
                tag: [
                  {
                    system: 'https://fhir.ottehr.com/billing/resource-type',
                    code: 'billing-working-copy',
                  },
                ],
              },
            },
            fullUrl: 'urn:uuid:claim-coverage-billing-coverage-coverage-789',
          },
        ]),
      });
    });
    it('creates multiple claim-level coverages when patient has multiple accounts', async () => {
      const txFn = vi.fn().mockResolvedValueOnce({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'other-billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'other-billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'other-billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'RelatedPerson', id: 'other-claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'other-claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const wcAcct = structuredClone({ ...clinicalResources.account });
      wcAcct.type!.coding![0].code = 'WCOMPACCT';
      delete wcAcct.coverage![0].priority;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [clinicalResources.account, wcAcct],
          appointment: clinicalResources.appointment,
          billingProvider: clinicalResources.billingProvider,
          coverages: [clinicalResources.coverage],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
        },
      };
      const result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');
      // Expect coverage pointed at by both accounts to be copied twice
      expect(txFn).toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/Coverage',
            resource: {
              resourceType: 'Coverage',
              status: 'active',
              subscriber: {
                reference: 'urn:uuid:claim-coverage-rp-billing-coverage-coverage-123',
              },
              beneficiary: {
                reference: 'urn:uuid:claim-patient',
              },
              payor: [{ reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' }],
              subscriberId: '123',
              extension: [
                {
                  url: 'https://fhir.ottehr.com/billing/source-resource',
                  valueReference: {
                    reference: 'urn:uuid:billing-coverage-coverage-123',
                  },
                },
              ],
              meta: {
                tag: [
                  {
                    system: 'https://fhir.ottehr.com/billing/resource-type',
                    code: 'billing-working-copy',
                  },
                ],
              },
            },
            fullUrl: 'urn:uuid:claim-coverage-billing-coverage-coverage-123',
          },
          {
            method: 'POST',
            url: '/Coverage',
            resource: {
              resourceType: 'Coverage',
              status: 'active',
              subscriber: {
                reference: 'urn:uuid:claim-coverage-rp-billing-coverage-coverage-123',
              },
              beneficiary: {
                reference: 'urn:uuid:claim-patient',
              },
              payor: [{ reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' }],
              subscriberId: '123',
              extension: [
                {
                  url: 'https://fhir.ottehr.com/billing/source-resource',
                  valueReference: {
                    reference: 'urn:uuid:billing-coverage-coverage-123',
                  },
                },
              ],
              meta: {
                tag: [
                  {
                    system: 'https://fhir.ottehr.com/billing/resource-type',
                    code: 'billing-working-copy',
                  },
                ],
              },
            },
            fullUrl: 'urn:uuid:claim-coverage-billing-coverage-coverage-123',
          },
        ]),
      });
    });
    it('creates no coverages when patient has empty account', async () => {
      const txFn = vi.fn().mockResolvedValueOnce({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [emptyAccount],
          appointment: clinicalResources.appointment,
          billingProvider: clinicalResources.billingProvider,
          coverages: [],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
        },
      };
      const result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');
      expect(txFn).toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/Claim',
            fullUrl: 'urn:uuid:claim',
            resource: {
              resourceType: 'Claim',
              identifier: [
                { system: ottehrIdentifierSystem('claim-encounter-id'), value: 'encounter-123' },
                { system: ottehrIdentifierSystem('claim-appointment-id'), value: 'appointment-123' },
              ],
              status: 'draft',
              meta: {
                tag: [
                  { system: CURRENT_STATUS_TAG_SYSTEM, code: 'open' },
                  { system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional },
                  { system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, code: 'urgent-care' },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.arStage, code: AR_STAGE.insurancePayer },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.insuranceArStatus, code: 'created' },
                ],
              },
              type: { coding: [{ system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional }] },
              use: 'claim',
              created: expect.any(String),
              extension: getDefaultClaimSubmissionExtensions(),
              patient: {
                reference: 'urn:uuid:claim-patient',
              },
              provider: { display: 'Unknown' },
              facility: undefined,
              insurer: undefined,
              insurance: [
                {
                  coverage: {
                    display: 'No insurance coverage',
                    identifier: {
                      system: 'https://fhir.ottehr.com/billing/no-coverage',
                      value: 'no-coverage',
                    },
                  },
                  focal: true,
                  sequence: 1,
                },
              ],
              careTeam: undefined,
              diagnosis: [
                { sequence: 1, diagnosisCodeableConcept: clinicalResources.conditions[0].code },
                { sequence: 2, diagnosisCodeableConcept: clinicalResources.conditions[1].code },
              ],
              priority: { coding: [{ system: CODE_SYSTEM_PROCESS_PRIORITY, code: 'normal' }] },
              total: {
                currency: 'USD',
                value: 0,
              },
              billablePeriod: {
                start: expect.any(String),
                end: undefined,
              },
              item: [
                {
                  sequence: 1,
                  careTeamSequence: undefined,
                  diagnosisSequence: [1],
                  productOrService: clinicalResources.procedure.code,
                  modifier: [
                    {
                      coding: [
                        {
                          code: '25',
                          system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier',
                        },
                      ],
                    },
                  ],
                  servicedPeriod: {
                    start: expect.any(String),
                    end: undefined,
                  },
                  locationCodeableConcept: undefined,
                  net: {
                    currency: 'USD',
                    value: 0,
                  },
                  quantity: { value: 1, unit: 'UN' },
                },
              ],
            },
          },
        ]),
      });
    });
    it('creates appropriate billing resources and claim when all exist', async () => {
      const txFn = vi.fn().mockResolvedValueOnce({
        entry: [
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Practitioner', id: 'claim-rendering-provider' } },
          { resource: { resourceType: 'Organization', id: 'claim-billing-provider' } },
          { resource: { resourceType: 'Location', id: 'claim-service-facility' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [clinicalResources.account],
          appointment: clinicalResources.appointment,
          billingProvider: clinicalResources.billingProvider,
          coverages: [clinicalResources.coverage],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
        },
        billingResources: {
          accounts: [billingResources.account],
          billingProvider: billingResources.billingProvider,
          coverages: [billingResources.coverage],
          mainPatient: billingResources.patient,
          person: billingResources.person,
          practitioners: [billingResources.practitioner],
          renderingProvider: billingResources.practitioner,
          serviceFacility: billingResources.location,
          subscribers: [billingResources.relatedPerson],
          billingService: billingResources.billingService,
        },
      };
      const result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');
      expect(txFn).toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/Claim',
            fullUrl: 'urn:uuid:claim',
            resource: {
              resourceType: 'Claim',
              identifier: [
                { system: ottehrIdentifierSystem('claim-encounter-id'), value: 'encounter-123' },
                { system: ottehrIdentifierSystem('claim-appointment-id'), value: 'appointment-123' },
              ],
              status: 'draft',
              meta: {
                tag: [
                  { system: CURRENT_STATUS_TAG_SYSTEM, code: 'open' },
                  { system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional },
                  { system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, code: 'urgent-care' },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.arStage, code: AR_STAGE.insurancePayer },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.insuranceArStatus, code: 'created' },
                ],
              },
              type: { coding: [{ system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional }] },
              use: 'claim',
              created: expect.any(String),
              extension: getDefaultClaimSubmissionExtensions(),
              patient: {
                reference: 'urn:uuid:claim-patient',
              },
              // The claim references its own per-claim working copies, never the shared billing
              // provider/facility/practitioner originals.
              provider: { reference: 'urn:uuid:claim-billing-provider' },
              facility: {
                reference: 'urn:uuid:claim-service-facility',
                display: 'Test Clinic',
              },
              insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
              insurance: [
                {
                  sequence: 1,
                  focal: true,
                  coverage: { reference: 'urn:uuid:claim-coverage-billing-coverage-123' },
                },
              ],
              careTeam: [
                {
                  provider: { reference: 'urn:uuid:claim-rendering-provider' },
                  role: {
                    coding: [
                      {
                        code: '82',
                        system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-referring-provider-type',
                      },
                    ],
                  },
                  sequence: 1,
                },
                {
                  provider: { reference: 'urn:uuid:claim-rendering-provider' },
                  role: {
                    coding: [
                      {
                        code: '71',
                        system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-referring-provider-type',
                      },
                    ],
                  },
                  sequence: 2,
                },
              ],
              diagnosis: [
                { sequence: 1, diagnosisCodeableConcept: clinicalResources.conditions[0].code },
                { sequence: 2, diagnosisCodeableConcept: clinicalResources.conditions[1].code },
              ],
              priority: { coding: [{ system: CODE_SYSTEM_PROCESS_PRIORITY, code: 'normal' }] },
              total: {
                currency: 'USD',
                value: 0,
              },
              billablePeriod: {
                start: expect.any(String),
                end: undefined,
              },
              item: [
                {
                  sequence: 1,
                  careTeamSequence: [1],
                  diagnosisSequence: [1],
                  productOrService: clinicalResources.procedure.code,
                  modifier: [
                    {
                      coding: [
                        {
                          code: '25',
                          system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier',
                        },
                      ],
                    },
                  ],
                  servicedPeriod: {
                    start: expect.any(String),
                    end: undefined,
                  },
                  locationCodeableConcept: {
                    coding: [
                      {
                        code: '20',
                        system:
                          'http://www.cms.gov/Medicare/Coding/place-of-service-codes/Place_of_Service_Code_Set.html',
                      },
                    ],
                  },
                  net: {
                    currency: 'USD',
                    value: 0,
                  },
                  quantity: { value: 1, unit: 'UN' },
                },
              ],
            },
          },
        ]),
      });
    });
    it('reuses the existing person and account instead of duplicating them on a repeat visit', async () => {
      const txFn = vi.fn().mockResolvedValueOnce({
        entry: [
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person-123' } },
          { resource: { resourceType: 'Practitioner', id: 'claim-rendering-provider' } },
          { resource: { resourceType: 'Organization', id: 'claim-billing-provider' } },
          { resource: { resourceType: 'Location', id: 'claim-service-facility' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const patchFn = vi.fn().mockResolvedValue({});
      const billingOystehr = {
        fhir: { transaction: txFn, patch: patchFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [clinicalResources.account],
          appointment: clinicalResources.appointment,
          billingProvider: clinicalResources.billingProvider,
          coverages: [clinicalResources.coverage],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
        },
        billingResources: {
          accounts: [billingResources.account],
          billingProvider: billingResources.billingProvider,
          coverages: [billingResources.coverage],
          mainPatient: billingResources.patient,
          person: billingResources.person,
          practitioners: [billingResources.practitioner],
          renderingProvider: billingResources.practitioner,
          serviceFacility: billingResources.location,
          subscribers: [billingResources.relatedPerson],
          billingService: billingResources.billingService,
        },
      };
      await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);

      const requests = txFn.mock.calls[0][0].requests as CreateClaimFromEncounterRequests;
      expect(requests.filter((r) => r.method === 'POST' && r.url === '/Person')).toHaveLength(0);
      expect(requests.filter((r) => r.method === 'POST' && r.url === '/Account')).toHaveLength(0);

      expect(requests.filter((r) => r.method === 'PUT' && r.url.startsWith('/Patient/'))).toHaveLength(0);
      expect(requests.filter((r) => r.method === 'PUT' && r.url.startsWith('/Account/'))).toHaveLength(0);
      const coverageCopyPosts = requests.filter(
        (r): r is BatchInputPostRequest<Coverage | RelatedPerson> =>
          r.method === 'POST' && (r.url === '/Coverage' || r.url === '/RelatedPerson')
      );
      expect(coverageCopyPosts).toHaveLength(2);
      coverageCopyPosts.forEach((r) => expect(r.resource.meta?.tag).toContainEqual(BILLING_WORKING_COPY_TAG));

      const patientPosts = requests.filter(
        (r): r is BatchInputPostRequest<Patient> => r.method === 'POST' && r.url === '/Patient'
      );
      expect(patientPosts).toHaveLength(1);
      expect(patientPosts[0].resource.meta?.tag).toContainEqual(BILLING_WORKING_COPY_TAG);

      const personUpdate = requests.find((r) => r.url === `/Person/${billingResources.person.id}`);
      expect(personUpdate).toMatchObject({
        method: 'PATCH',
        ifMatch: 'W/"3"',
        operations: [
          {
            op: 'replace',
            path: '/link',
            value: [
              {
                target: {
                  reference: 'Patient/billing-patient-123',
                },
              },
              {
                target: {
                  reference: 'urn:uuid:claim-patient',
                },
              },
            ],
          },
        ],
      });
    });
    it('copies each coverage once when the patient has more than one unchanged account', async () => {
      const clinicalWorkersCompAccount: Account = {
        resourceType: 'Account',
        id: 'account-456',
        status: 'active',
        type: {
          coding: [
            {
              system: ACCOUNT_TYPE_CODE_SYSTEM,
              code: 'WCOMPACCT',
            },
          ],
        },
        coverage: [
          {
            coverage: {
              reference: 'Coverage/coverage-456',
            },
            priority: 1,
          },
        ],
        subject: [
          {
            reference: 'Patient/patient-123',
          },
        ],
      };
      const billingWorkersCompAccount: Account = {
        resourceType: 'Account',
        id: 'billing-account-456',
        status: 'active',
        type: {
          coding: [
            {
              system: ACCOUNT_TYPE_CODE_SYSTEM,
              code: 'WCOMPACCT',
            },
          ],
        },
        coverage: [
          {
            coverage: {
              reference: 'Coverage/billing-coverage-456',
            },
            priority: 1,
          },
        ],
        subject: [
          {
            reference: 'Patient/billing-patient-123',
          },
        ],
        extension: [
          {
            url: SOURCE_IDENTIFIER_SYSTEM,
            valueReference: {
              reference: 'Account/account-456',
            },
          },
        ],
      };
      const billingWorkersCompCoverage: Coverage = {
        resourceType: 'Coverage',
        id: 'billing-coverage-456',
        payor: [
          {
            reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123',
          },
        ],
        status: 'active',
        beneficiary: {
          reference: 'Patient/billing-patient-123',
        },
        subscriber: {
          reference: 'RelatedPerson/billing-related-person-456',
        },
        subscriberId: '456',
        extension: [
          {
            url: SOURCE_IDENTIFIER_SYSTEM,
            valueReference: {
              reference: 'Coverage/coverage-456',
            },
          },
        ],
      };
      const billingWorkersCompRelatedPerson: RelatedPerson = {
        resourceType: 'RelatedPerson',
        id: 'billing-related-person-456',
        patient: {
          reference: 'Patient/billing-patient-123',
        },
      };
      const txFn = vi.fn().mockResolvedValueOnce({
        entry: [
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-wc-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-wc-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person-123' } },
          { resource: { resourceType: 'Practitioner', id: 'claim-rendering-provider' } },
          { resource: { resourceType: 'Organization', id: 'claim-billing-provider' } },
          { resource: { resourceType: 'Location', id: 'claim-service-facility' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: {
          transaction: txFn,
          patch: vi.fn().mockResolvedValue({}),
        },
        rcm: {
          constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123'),
        },
      } as unknown as Oystehr;

      await performEffect(
        billingOystehr,
        {
          clinicalResources: {
            accounts: [clinicalResources.account, clinicalWorkersCompAccount],
            appointment: clinicalResources.appointment,
            billingProvider: clinicalResources.billingProvider,
            coverages: [clinicalResources.coverage],
            diagnoses: [...clinicalResources.conditions],
            encounter: clinicalResources.encounter,
            location: clinicalResources.location,
            patient: clinicalResources.patient,
            payors: [oystehrResources.payor],
            practitioners: [clinicalResources.practitioner],
            procedures: [clinicalResources.procedure],
          },
          billingResources: {
            accounts: [billingResources.account, billingWorkersCompAccount],
            billingProvider: billingResources.billingProvider,
            coverages: [billingResources.coverage, billingWorkersCompCoverage],
            mainPatient: billingResources.patient,
            person: billingResources.person,
            practitioners: [billingResources.practitioner],
            renderingProvider: billingResources.practitioner,
            serviceFacility: billingResources.location,
            subscribers: [billingResources.relatedPerson, billingWorkersCompRelatedPerson],
            billingService: billingResources.billingService,
          },
        },
        TEST_PROVENANCE_AGENT
      );

      const requests = txFn.mock.calls[0][0].requests as CreateClaimFromEncounterRequests;
      const coveragePosts = requests.filter(
        (r): r is BatchInputPostRequest<Coverage> => r.method === 'POST' && r.url === '/Coverage'
      );
      expect(coveragePosts.map((r) => r.fullUrl)).toEqual([
        'urn:uuid:claim-coverage-billing-coverage-123',
        'urn:uuid:claim-coverage-billing-coverage-456',
      ]);
      const subscriberPosts = requests.filter(
        (r): r is BatchInputPostRequest<RelatedPerson> => r.method === 'POST' && r.url === '/RelatedPerson'
      );
      expect(subscriberPosts.map((r) => r.fullUrl)).toEqual([
        'urn:uuid:claim-coverage-rp-billing-coverage-123',
        'urn:uuid:claim-coverage-rp-billing-coverage-456',
      ]);
      expect(requests.filter((r) => r.method === 'DELETE')).toHaveLength(0);
    });
    it('creates claim with correct billing service', async () => {
      const txFn = vi.fn().mockResolvedValue({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [clinicalResources.account],
          appointment: {
            ...clinicalResources.appointment,
            serviceCategory: [{ coding: [{ system: SERVICE_CATEGORY_SYSTEM, code: 'urgent-care' }] }],
          },
          billingProvider: clinicalResources.billingProvider,
          coverages: [clinicalResources.coverage],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
        },
      };
      let result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');
      expect(txFn).toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/Claim',
            fullUrl: 'urn:uuid:claim',
            resource: {
              resourceType: 'Claim',
              identifier: [
                { system: ottehrIdentifierSystem('claim-encounter-id'), value: 'encounter-123' },
                { system: ottehrIdentifierSystem('claim-appointment-id'), value: 'appointment-123' },
              ],
              status: 'draft',
              meta: {
                tag: [
                  { system: CURRENT_STATUS_TAG_SYSTEM, code: 'open' },
                  { system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional },
                  { system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, code: 'urgent-care' },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.arStage, code: AR_STAGE.insurancePayer },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.insuranceArStatus, code: 'created' },
                ],
              },
              type: { coding: [{ system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional }] },
              use: 'claim',
              created: expect.any(String),
              extension: getDefaultClaimSubmissionExtensions(),
              patient: {
                reference: 'urn:uuid:claim-patient',
              },
              provider: { display: 'Unknown' },
              facility: undefined,
              insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
              insurance: [
                {
                  sequence: 1,
                  focal: true,
                  coverage: { reference: 'urn:uuid:claim-coverage-billing-coverage-coverage-123' },
                },
              ],
              careTeam: undefined,
              diagnosis: [
                { sequence: 1, diagnosisCodeableConcept: clinicalResources.conditions[0].code },
                { sequence: 2, diagnosisCodeableConcept: clinicalResources.conditions[1].code },
              ],
              priority: { coding: [{ system: CODE_SYSTEM_PROCESS_PRIORITY, code: 'normal' }] },
              total: {
                currency: 'USD',
                value: 0,
              },
              billablePeriod: {
                start: expect.any(String),
                end: undefined,
              },
              item: [
                {
                  sequence: 1,
                  careTeamSequence: undefined,
                  diagnosisSequence: [1],
                  productOrService: clinicalResources.procedure.code,
                  modifier: [
                    {
                      coding: [
                        {
                          code: '25',
                          system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier',
                        },
                      ],
                    },
                  ],
                  servicedPeriod: {
                    start: expect.any(String),
                    end: undefined,
                  },
                  locationCodeableConcept: undefined,
                  net: {
                    currency: 'USD',
                    value: 0,
                  },
                  quantity: { value: 1, unit: 'UN' },
                },
              ],
            },
          },
        ]),
      });

      let updatedAppointment = structuredClone(clinicalResources.appointment);
      updatedAppointment.serviceCategory![0].coding![0].code = 'workers-comp';
      let updatedAccount = structuredClone(clinicalResources.account);
      updatedAccount.type!.coding![0].code = 'WCOMPACCT';
      delete updatedAccount.coverage![0].priority;
      let updatedEncounter = structuredClone(clinicalResources.encounter);
      updatedEncounter.extension = [
        {
          url: ENCOUNTER_PAYMENT_VARIANT_EXTENSION_URL,
          valueString: PaymentVariant.employer,
        },
      ];
      result = await performEffect(
        billingOystehr,
        {
          clinicalResources: {
            ...cvo.clinicalResources,
            appointment: updatedAppointment,
            accounts: [updatedAccount],
            encounter: updatedEncounter,
          },
          billingResources: cvo.billingResources,
        },
        TEST_PROVENANCE_AGENT
      );
      expect(txFn).toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/Claim',
            fullUrl: 'urn:uuid:claim',
            resource: {
              resourceType: 'Claim',
              identifier: [
                { system: ottehrIdentifierSystem('claim-encounter-id'), value: 'encounter-123' },
                { system: ottehrIdentifierSystem('claim-appointment-id'), value: 'appointment-123' },
              ],
              status: 'draft',
              meta: {
                tag: [
                  { system: CURRENT_STATUS_TAG_SYSTEM, code: 'open' },
                  { system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional },
                  { system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, code: 'workers-comp' },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.arStage, code: AR_STAGE.nonInsurancePayer },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.nonInsuranceArStatus, code: 'created' },
                ],
              },
              type: { coding: [{ system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional }] },
              use: 'claim',
              created: expect.any(String),
              extension: getDefaultClaimSubmissionExtensions(),
              patient: {
                reference: 'urn:uuid:claim-patient',
              },
              provider: { display: 'Unknown' },
              facility: undefined,
              insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
              insurance: [
                {
                  sequence: 1,
                  focal: true,
                  coverage: { reference: 'urn:uuid:claim-coverage-billing-coverage-coverage-123' },
                },
              ],
              careTeam: undefined,
              diagnosis: [
                { sequence: 1, diagnosisCodeableConcept: clinicalResources.conditions[0].code },
                { sequence: 2, diagnosisCodeableConcept: clinicalResources.conditions[1].code },
              ],
              priority: { coding: [{ system: CODE_SYSTEM_PROCESS_PRIORITY, code: 'normal' }] },
              total: {
                currency: 'USD',
                value: 0,
              },
              billablePeriod: {
                start: expect.any(String),
                end: undefined,
              },
              item: [
                {
                  sequence: 1,
                  careTeamSequence: undefined,
                  diagnosisSequence: [1],
                  productOrService: clinicalResources.procedure.code,
                  modifier: [
                    {
                      coding: [
                        {
                          code: '25',
                          system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier',
                        },
                      ],
                    },
                  ],
                  servicedPeriod: {
                    start: expect.any(String),
                    end: undefined,
                  },
                  locationCodeableConcept: undefined,
                  net: {
                    currency: 'USD',
                    value: 0,
                  },
                  quantity: { value: 1, unit: 'UN' },
                },
              ],
            },
          },
        ]),
      });

      updatedAppointment = structuredClone(clinicalResources.appointment);
      updatedAppointment.serviceCategory![0].coding![0].code = 'occupational-medicine';
      updatedAccount = structuredClone(clinicalResources.account);
      updatedAccount.type!.coding![0].code = 'OCCUPATIONALMEDICINEACCT';
      updatedEncounter = structuredClone(clinicalResources.encounter);
      updatedEncounter.extension = [
        {
          url: ENCOUNTER_PAYMENT_VARIANT_EXTENSION_URL,
          valueString: PaymentVariant.employer,
        },
      ];
      result = await performEffect(
        billingOystehr,
        {
          clinicalResources: {
            ...cvo.clinicalResources,
            appointment: updatedAppointment,
            accounts: [updatedAccount],
            encounter: updatedEncounter,
          },
          billingResources: cvo.billingResources,
        },
        TEST_PROVENANCE_AGENT
      );
      expect(txFn).toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/Claim',
            fullUrl: 'urn:uuid:claim',
            resource: {
              resourceType: 'Claim',
              identifier: [
                { system: ottehrIdentifierSystem('claim-encounter-id'), value: 'encounter-123' },
                { system: ottehrIdentifierSystem('claim-appointment-id'), value: 'appointment-123' },
              ],
              status: 'draft',
              meta: {
                tag: [
                  { system: CURRENT_STATUS_TAG_SYSTEM, code: 'open' },
                  { system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional },
                  { system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, code: 'occupational-medicine' },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.arStage, code: AR_STAGE.nonInsurancePayer },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.nonInsuranceArStatus, code: 'created' },
                ],
              },
              type: { coding: [{ system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional }] },
              use: 'claim',
              created: expect.any(String),
              extension: getDefaultClaimSubmissionExtensions(),
              patient: {
                reference: 'urn:uuid:claim-patient',
              },
              provider: { display: 'Unknown' },
              facility: undefined,
              insurer: undefined,
              insurance: [buildNoCoverageStub()],
              careTeam: undefined,
              diagnosis: [
                { sequence: 1, diagnosisCodeableConcept: clinicalResources.conditions[0].code },
                { sequence: 2, diagnosisCodeableConcept: clinicalResources.conditions[1].code },
              ],
              priority: { coding: [{ system: CODE_SYSTEM_PROCESS_PRIORITY, code: 'normal' }] },
              total: {
                currency: 'USD',
                value: 0,
              },
              billablePeriod: {
                start: expect.any(String),
                end: undefined,
              },
              item: [
                {
                  sequence: 1,
                  careTeamSequence: undefined,
                  diagnosisSequence: [1],
                  productOrService: clinicalResources.procedure.code,
                  modifier: [
                    {
                      coding: [
                        {
                          code: '25',
                          system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier',
                        },
                      ],
                    },
                  ],
                  servicedPeriod: {
                    start: expect.any(String),
                    end: undefined,
                  },
                  locationCodeableConcept: undefined,
                  net: {
                    currency: 'USD',
                    value: 0,
                  },
                  quantity: { value: 1, unit: 'UN' },
                },
              ],
            },
          },
        ]),
      });
    });
    it('creates claim with "non-system" billing service', async () => {
      const txFn = vi.fn().mockResolvedValue({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [clinicalResources.account],
          appointment: {
            ...clinicalResources.appointment,
            serviceCategory: [{ coding: [{ system: SERVICE_CATEGORY_SYSTEM, code: 'shiatsu' }] }],
          },
          billingProvider: clinicalResources.billingProvider,
          coverages: [clinicalResources.coverage],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
        },
      };
      const result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');
      expect(txFn).toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/Claim',
            fullUrl: 'urn:uuid:claim',
            resource: {
              resourceType: 'Claim',
              identifier: [
                { system: ottehrIdentifierSystem('claim-encounter-id'), value: 'encounter-123' },
                { system: ottehrIdentifierSystem('claim-appointment-id'), value: 'appointment-123' },
              ],
              status: 'draft',
              meta: {
                tag: [
                  { system: CURRENT_STATUS_TAG_SYSTEM, code: 'open' },
                  { system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional },
                  { system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, code: 'shiatsu' },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.arStage, code: AR_STAGE.insurancePayer },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.insuranceArStatus, code: 'created' },
                ],
              },
              type: { coding: [{ system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional }] },
              use: 'claim',
              created: expect.any(String),
              extension: getDefaultClaimSubmissionExtensions(),
              patient: {
                reference: 'urn:uuid:claim-patient',
              },
              provider: { display: 'Unknown' },
              facility: undefined,
              insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
              insurance: [
                {
                  sequence: 1,
                  focal: true,
                  coverage: { reference: 'urn:uuid:claim-coverage-billing-coverage-coverage-123' },
                },
              ],
              careTeam: undefined,
              diagnosis: [
                { sequence: 1, diagnosisCodeableConcept: clinicalResources.conditions[0].code },
                { sequence: 2, diagnosisCodeableConcept: clinicalResources.conditions[1].code },
              ],
              priority: { coding: [{ system: CODE_SYSTEM_PROCESS_PRIORITY, code: 'normal' }] },
              total: {
                currency: 'USD',
                value: 0,
              },
              billablePeriod: {
                start: expect.any(String),
                end: undefined,
              },
              item: [
                {
                  sequence: 1,
                  careTeamSequence: undefined,
                  diagnosisSequence: [1],
                  productOrService: clinicalResources.procedure.code,
                  modifier: [
                    {
                      coding: [
                        {
                          code: '25',
                          system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier',
                        },
                      ],
                    },
                  ],
                  servicedPeriod: {
                    start: expect.any(String),
                    end: undefined,
                  },
                  locationCodeableConcept: undefined,
                  net: {
                    currency: 'USD',
                    value: 0,
                  },
                  quantity: { value: 1, unit: 'UN' },
                },
              ],
            },
          },
        ]),
      });
    });
    it('copies progress-note auto accident data onto the claim', async () => {
      const txFn = vi.fn().mockResolvedValue({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const searchFn = vi.fn().mockRejectedValue(new Error('FHIR is down'));
      const createFn = vi.fn().mockImplementation(async (resource: Basic) => resource);
      const billingOystehr = {
        fhir: { transaction: txFn, search: searchFn, create: createFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [clinicalResources.account],
          appointment: clinicalResources.appointment,
          accident: { ...autoAccident, type: [...autoAccident.type, 'EM'] },
          billingProvider: clinicalResources.billingProvider,
          coverages: [clinicalResources.coverage],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
        },
      };
      const result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');
      // The tag is applied to the claim from the code list; no Basic definition is seeded for it.
      expect(createFn).not.toHaveBeenCalled();
      expect(txFn).toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/Claim',
            fullUrl: 'urn:uuid:claim',
            resource: {
              resourceType: 'Claim',
              identifier: [
                { system: ottehrIdentifierSystem('claim-encounter-id'), value: 'encounter-123' },
                { system: ottehrIdentifierSystem('claim-appointment-id'), value: 'appointment-123' },
              ],
              status: 'draft',
              meta: {
                tag: [
                  { system: CURRENT_STATUS_TAG_SYSTEM, code: 'open' },
                  { system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional },
                  { system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, code: 'urgent-care' },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.arStage, code: AR_STAGE.insurancePayer },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.insuranceArStatus, code: 'created' },
                ],
              },
              type: { coding: [{ system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional }] },
              use: 'claim',
              created: expect.any(String),
              supportingInfo: [
                expect.objectContaining({
                  category: codeableConcept('info', CODE_SYSTEM_CLAIM_INFORMATION_CATEGORY),
                  code: codeableConcept('439', CODE_SYSTEM_OYSTEHR_CLAIM_DATE_TYPE),
                  timingDate: autoAccident.date,
                }),
              ],
              extension: expect.arrayContaining([
                { url: EXTENSION_CLAIM_AUTO_ACCIDENT, valueBoolean: true },
                { url: EXTENSION_CLAIM_EMPLOYMENT_ACCIDENT, valueBoolean: true },
                { url: EXTENSION_CLAIM_AUTO_ACCIDENT_STATE, valueString: autoAccident.state },
              ]),
              patient: {
                reference: 'urn:uuid:claim-patient',
              },
              provider: { display: 'Unknown' },
              facility: undefined,
              insurance: [
                {
                  coverage: { reference: 'urn:uuid:claim-coverage-billing-coverage-coverage-123' },
                  focal: true,
                  sequence: 1,
                },
              ],
              insurer: {
                reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123',
              },
              careTeam: undefined,
              diagnosis: [
                { sequence: 1, diagnosisCodeableConcept: clinicalResources.conditions[0].code },
                { sequence: 2, diagnosisCodeableConcept: clinicalResources.conditions[1].code },
              ],
              priority: { coding: [{ system: CODE_SYSTEM_PROCESS_PRIORITY, code: 'normal' }] },
              total: {
                currency: 'USD',
                value: 0,
              },
              billablePeriod: {
                start: expect.any(String),
                end: undefined,
              },
              item: [
                {
                  sequence: 1,
                  careTeamSequence: undefined,
                  diagnosisSequence: [1],
                  productOrService: clinicalResources.procedure.code,
                  modifier: [
                    {
                      coding: [
                        {
                          code: '25',
                          system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier',
                        },
                      ],
                    },
                  ],
                  servicedPeriod: {
                    start: expect.any(String),
                    end: undefined,
                  },
                  locationCodeableConcept: undefined,
                  net: {
                    currency: 'USD',
                    value: 0,
                  },
                  quantity: { value: 1, unit: 'UN' },
                },
              ],
            },
          },
        ]),
      });
    });
    it('does not treat the reason for visit as auto accident data', async () => {
      const txFn = vi.fn().mockResolvedValue({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: {
          transaction: txFn,
          search: vi.fn().mockRejectedValue(new Error('FHIR is down')),
          create: vi.fn(),
        },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [clinicalResources.account],
          appointment: {
            ...clinicalResources.appointment,
            description: 'Auto accident',
          },
          billingProvider: clinicalResources.billingProvider,
          coverages: [clinicalResources.coverage],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
        },
      };
      const result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');
      const claimRequest = txFn.mock.calls[0][0].requests.find(
        (r: { url: string }) => r.url === '/Claim'
      ) as BatchInputPostRequest<Claim>;
      expect(claimRequest.resource.accident).toBeUndefined();
      expect(claimRequest.resource.meta?.tag).not.toContainEqual({
        system: CLAIM_TAG_SYSTEM,
        code: AUTO_ACCIDENT_TAG_NAME,
      });
    });
    it('swaps Oystehr-invalid HCPCS system URL for HL7 system URL', async () => {
      const txFn = vi.fn().mockResolvedValue({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [clinicalResources.account],
          appointment: clinicalResources.appointment,
          billingProvider: clinicalResources.billingProvider,
          coverages: [clinicalResources.coverage],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [
            {
              ...clinicalResources.procedure,
              code: {
                coding: [
                  {
                    system: CODE_SYSTEM_HCPCS,
                    code: '12345',
                  },
                ],
              },
            },
          ],
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
          billingService: undefined,
        },
      };
      const result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');
      expect(txFn).toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/Claim',
            fullUrl: 'urn:uuid:claim',
            resource: {
              resourceType: 'Claim',
              identifier: [
                { system: ottehrIdentifierSystem('claim-encounter-id'), value: 'encounter-123' },
                { system: ottehrIdentifierSystem('claim-appointment-id'), value: 'appointment-123' },
              ],
              status: 'draft',
              meta: {
                tag: [
                  { system: CURRENT_STATUS_TAG_SYSTEM, code: 'open' },
                  { system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional },
                  { system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, code: 'urgent-care' },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.arStage, code: AR_STAGE.insurancePayer },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.insuranceArStatus, code: 'created' },
                ],
              },
              type: { coding: [{ system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional }] },
              use: 'claim',
              created: expect.any(String),
              extension: getDefaultClaimSubmissionExtensions(),
              patient: {
                reference: 'urn:uuid:claim-patient',
              },
              provider: { display: 'Unknown' },
              facility: undefined,
              insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
              insurance: [
                {
                  sequence: 1,
                  focal: true,
                  coverage: { reference: 'urn:uuid:claim-coverage-billing-coverage-coverage-123' },
                },
              ],
              careTeam: undefined,
              diagnosis: [
                { sequence: 1, diagnosisCodeableConcept: clinicalResources.conditions[0].code },
                { sequence: 2, diagnosisCodeableConcept: clinicalResources.conditions[1].code },
              ],
              priority: { coding: [{ system: CODE_SYSTEM_PROCESS_PRIORITY, code: 'normal' }] },
              total: {
                currency: 'USD',
                value: 0,
              },
              billablePeriod: {
                start: expect.any(String),
                end: undefined,
              },
              item: [
                {
                  sequence: 1,
                  careTeamSequence: undefined,
                  diagnosisSequence: [1],
                  productOrService: {
                    coding: [
                      {
                        // It has been swapped
                        system: CODE_SYSTEM_HL7_HCPCS,
                        code: '12345',
                      },
                    ],
                  },
                  modifier: undefined,
                  servicedPeriod: {
                    start: expect.any(String),
                    end: undefined,
                  },
                  locationCodeableConcept: undefined,
                  net: {
                    currency: 'USD',
                    value: 0,
                  },
                  quantity: { value: 1, unit: 'UN' },
                },
              ],
            },
          },
        ]),
      });
    });
    it("puts an in-house medication's NDC and dose on its line as item.detail, like a manual entry", async () => {
      const txFn = vi.fn().mockResolvedValue({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const medicationProcedure = (code: string): Procedure => ({
        ...clinicalResources.procedure,
        code: { coding: [{ system: CODE_SYSTEM_CPT, code }] },
        partOf: [{ reference: 'MedicationAdministration/ma-1' }],
      });
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [clinicalResources.account],
          appointment: clinicalResources.appointment,
          billingProvider: clinicalResources.billingProvider,
          coverages: [clinicalResources.coverage],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [medicationProcedure('96372'), medicationProcedure('J1100')],
          medicationAdministrations: [
            {
              resourceType: 'MedicationAdministration',
              id: 'ma-1',
              meta: {
                tag: [
                  {
                    system: MEDICATION_ADMINISTRATION_IN_PERSON_RESOURCE_SYSTEM,
                    code: MEDICATION_ADMINISTRATION_IN_PERSON_RESOURCE_CODE,
                  },
                ],
              },
              status: 'completed',
              subject: { reference: 'Patient/patient-123' },
              effectiveDateTime: '2026-10-01T10:00:00Z',
              medicationReference: { reference: '#medicationId' },
              contained: [
                {
                  resourceType: 'Medication',
                  id: 'medicationId',
                  code: { coding: [{ system: CODE_SYSTEM_NDC, code: '0409-4888-02' }] },
                },
              ],
              dosage: { dose: { value: 2.5, unit: 'ml' } },
              extension: [
                {
                  url: MEDICATION_CPT_CODES_EXTENSION_URL,
                  valueString: JSON.stringify([
                    { code: '96372', display: 'Injection' },
                    { code: 'J1100', display: 'Dexamethasone', isMedication: true },
                  ]),
                },
              ],
            },
          ],
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
          billingService: undefined,
        },
      };
      await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      const claim = (txFn.mock.calls[0][0].requests as BatchInputPostRequest<Claim>[]).find(
        (r) => r.url === '/Claim'
      )!.resource;
      expect(claim.item?.[0].detail).toBeUndefined();
      expect(claim.item?.[1].detail).toEqual(
        buildClaimItemDrugDetail({ ndc: '00409488802', quantity: 2.5, units: 'ML' })
      );
      expect(readClaimItemDrug(claim.item![1])).toEqual({ ndc: '00409488802', quantity: 2.5, units: 'ML' });
    });
    it('swaps incorrect ICD-10 system URL for correct ICD-10 system URL', async () => {
      const txFn = vi.fn().mockResolvedValue({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [clinicalResources.account],
          appointment: clinicalResources.appointment,
          billingProvider: clinicalResources.billingProvider,
          coverages: [clinicalResources.coverage],
          diagnoses: [
            clinicalResources.conditions[0],
            {
              ...clinicalResources.conditions[1],
              code: {
                coding: [
                  {
                    // Incorrect system
                    system: CODE_SYSTEM_ICD_10,
                    code: 'S06.1XAS',
                    display: 'Traumatic cerebral edema with loss of consciousness status unknown, sequela',
                  },
                ],
              },
            },
          ],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
          billingService: undefined,
        },
      };
      const result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');
      expect(txFn).toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/Claim',
            fullUrl: 'urn:uuid:claim',
            resource: {
              resourceType: 'Claim',
              identifier: [
                { system: ottehrIdentifierSystem('claim-encounter-id'), value: 'encounter-123' },
                { system: ottehrIdentifierSystem('claim-appointment-id'), value: 'appointment-123' },
              ],
              status: 'draft',
              meta: {
                tag: [
                  { system: CURRENT_STATUS_TAG_SYSTEM, code: 'open' },
                  { system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional },
                  { system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, code: 'urgent-care' },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.arStage, code: AR_STAGE.insurancePayer },
                  { system: CLAIM_STATUS_TAG_SYSTEMS.insuranceArStatus, code: 'created' },
                ],
              },
              type: { coding: [{ system: CODE_SYSTEM_CLAIM_TYPE, code: CODE_SYSTEM_CLAIM_TYPE_CODES.professional }] },
              use: 'claim',
              created: expect.any(String),
              extension: getDefaultClaimSubmissionExtensions(),
              patient: {
                reference: 'urn:uuid:claim-patient',
              },
              provider: { display: 'Unknown' },
              facility: undefined,
              insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
              insurance: [
                {
                  sequence: 1,
                  focal: true,
                  coverage: { reference: 'urn:uuid:claim-coverage-billing-coverage-coverage-123' },
                },
              ],
              careTeam: undefined,
              diagnosis: [
                { sequence: 1, diagnosisCodeableConcept: clinicalResources.conditions[0].code },
                // Corrected system
                { sequence: 2, diagnosisCodeableConcept: clinicalResources.conditions[1].code },
              ],
              priority: { coding: [{ system: CODE_SYSTEM_PROCESS_PRIORITY, code: 'normal' }] },
              total: {
                currency: 'USD',
                value: 0,
              },
              billablePeriod: {
                start: expect.any(String),
                end: undefined,
              },
              item: [
                {
                  sequence: 1,
                  careTeamSequence: undefined,
                  diagnosisSequence: [1],
                  productOrService: {
                    coding: [
                      {
                        system: CODE_SYSTEM_CPT,
                        code: '12345',
                        extension: [
                          {
                            url: 'https://fhir.ottehr.com/Extension/cpt-code-modifier',
                            valueCodeableConcept: {
                              coding: [
                                {
                                  code: '25',
                                  system: 'https://fhir.ottehr.com/CodeSystem/cpt-code-modifier',
                                },
                              ],
                            },
                          },
                        ],
                      },
                    ],
                  },
                  modifier: [
                    {
                      coding: [
                        {
                          code: '25',
                          system: 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-procedure-modifier',
                        },
                      ],
                    },
                  ],
                  servicedPeriod: {
                    start: expect.any(String),
                    end: undefined,
                  },
                  locationCodeableConcept: undefined,
                  net: {
                    currency: 'USD',
                    value: 0,
                  },
                  quantity: { value: 1, unit: 'UN' },
                },
              ],
            },
          },
        ]),
      });
    });
    it('includes patient friendly id on copied patients', async () => {
      const txFn = vi.fn().mockResolvedValueOnce({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [clinicalResources.account],
          appointment: clinicalResources.appointment,
          billingProvider: clinicalResources.billingProvider,
          coverages: [clinicalResources.coverage],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: {
            ...clinicalResources.patient,
            identifier: [{ system: `${FRIENDLY_PATIENT_ID_SYSTEM_BASE}/project-id-123`, value: '123456' }],
          },
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
        },
      };
      const result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');
      expect(txFn).toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/Patient',
            fullUrl: 'urn:uuid:main-patient',
            resource: {
              resourceType: 'Patient',
              address: clinicalResources.patient.address,
              extension: [
                { url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: 'Patient/patient-123' } },
                { url: SOURCE_FRIENDLY_PATIENT_ID_EXTENSION, valueString: '123456' },
              ],
              identifier: [
                { system: SOURCE_IDENTIFIER_SYSTEM, value: 'patient-123' },
                { system: SOURCE_FRIENDLY_PATIENT_ID_SYSTEM, value: '123456' },
              ],
            },
          },
          {
            method: 'POST',
            url: '/Patient',
            fullUrl: 'urn:uuid:claim-patient',
            resource: {
              resourceType: 'Patient',
              address: clinicalResources.patient.address,
              extension: [
                { url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: 'urn:uuid:main-patient' } },
                { url: SOURCE_FRIENDLY_PATIENT_ID_EXTENSION, valueString: '123456' },
              ],
              identifier: [
                { system: SOURCE_IDENTIFIER_SYSTEM, value: 'patient-123' },
                { system: SOURCE_FRIENDLY_PATIENT_ID_SYSTEM, value: '123456' },
              ],
              meta: {
                tag: [BILLING_WORKING_COPY_TAG],
              },
            },
          },
        ]),
      });
    });
    it('copies eligibility check info when missing in billing', async () => {
      const txFn = vi.fn().mockResolvedValueOnce({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'CoverageEligibilityRequest', id: 'billing-eligibility-request' } },
          { resource: { resourceType: 'CoverageEligibilityResponse', id: 'billing-eligibility-response' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [clinicalResources.account],
          appointment: clinicalResources.appointment,
          billingProvider: clinicalResources.billingProvider,
          coverages: [clinicalResources.coverage],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
          eligibility: {
            request: clinicalResources.eligibilityRequest,
            response: clinicalResources.eligibilityResponse,
          },
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
          eligibility: undefined,
        },
      };
      const result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');
      expect(txFn).toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/CoverageEligibilityRequest',
            fullUrl: 'urn:uuid:patient-eligibility-request',
            resource: {
              resourceType: 'CoverageEligibilityRequest',
              created: '2026-01-01',
              insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
              patient: { reference: 'urn:uuid:main-patient' },
              purpose: ['benefits'],
              status: 'active',
              insurance: [
                {
                  coverage: { reference: 'urn:uuid:billing-coverage-coverage-123' },
                },
              ],
              extension: [
                {
                  url: SOURCE_IDENTIFIER_SYSTEM,
                  valueReference: { reference: 'CoverageEligibilityRequest/eligibility-request-1' },
                },
              ],
            },
          },
          {
            method: 'POST',
            url: '/CoverageEligibilityResponse',
            fullUrl: 'urn:uuid:patient-eligibility-response',
            resource: {
              resourceType: 'CoverageEligibilityResponse',
              created: '2026-01-01',
              outcome: 'complete',
              request: { reference: 'urn:uuid:patient-eligibility-request' },
              insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
              patient: { reference: 'urn:uuid:main-patient' },
              purpose: ['benefits'],
              status: 'active',
              insurance: [
                {
                  coverage: { reference: 'urn:uuid:billing-coverage-coverage-123' },
                },
              ],
              extension: [
                {
                  url: SOURCE_IDENTIFIER_SYSTEM,
                  valueReference: { reference: 'CoverageEligibilityResponse/eligibility-response-1' },
                },
              ],
            },
          },
        ]),
      });
    });
    it('copies eligibility check info when newer than the info in billing', async () => {
      const txFn = vi.fn().mockResolvedValueOnce({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'CoverageEligibilityRequest', id: 'billing-eligibility-request' } },
          { resource: { resourceType: 'CoverageEligibilityResponse', id: 'billing-eligibility-response' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [clinicalResources.account],
          appointment: clinicalResources.appointment,
          billingProvider: clinicalResources.billingProvider,
          coverages: [clinicalResources.coverage],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
          eligibility: {
            request: { ...clinicalResources.eligibilityRequest, created: '2027-01-01' },
            response: { ...clinicalResources.eligibilityResponse, created: '2027-01-01' },
          },
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
          eligibility: {
            request: billingResources.eligibilityRequest,
            response: billingResources.eligibilityResponse,
          },
        },
      };
      const result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');
      expect(txFn).toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/CoverageEligibilityRequest',
            fullUrl: 'urn:uuid:patient-eligibility-request',
            resource: {
              resourceType: 'CoverageEligibilityRequest',
              created: '2027-01-01',
              insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
              patient: { reference: 'urn:uuid:main-patient' },
              purpose: ['benefits'],
              status: 'active',
              insurance: [
                {
                  coverage: { reference: 'urn:uuid:billing-coverage-coverage-123' },
                },
              ],
              extension: [
                {
                  url: SOURCE_IDENTIFIER_SYSTEM,
                  valueReference: { reference: 'CoverageEligibilityRequest/eligibility-request-1' },
                },
              ],
            },
          },
          {
            method: 'POST',
            url: '/CoverageEligibilityResponse',
            fullUrl: 'urn:uuid:patient-eligibility-response',
            resource: {
              resourceType: 'CoverageEligibilityResponse',
              created: '2027-01-01',
              outcome: 'complete',
              request: { reference: 'urn:uuid:patient-eligibility-request' },
              insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
              patient: { reference: 'urn:uuid:main-patient' },
              purpose: ['benefits'],
              status: 'active',
              insurance: [
                {
                  coverage: { reference: 'urn:uuid:billing-coverage-coverage-123' },
                },
              ],
              extension: [
                {
                  url: SOURCE_IDENTIFIER_SYSTEM,
                  valueReference: { reference: 'CoverageEligibilityResponse/eligibility-response-1' },
                },
              ],
            },
          },
        ]),
      });
    });
    it('does not copy eligibility check info when older than the info in billing', async () => {
      const txFn = vi.fn().mockResolvedValueOnce({
        entry: [
          { resource: { resourceType: 'Patient', id: 'billing-patient' } },
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person' } },
          { resource: { resourceType: 'Basic', id: 'billing-service-basic' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;
      const cvo: ComplexValidationOutput = {
        clinicalResources: {
          accounts: [clinicalResources.account],
          appointment: clinicalResources.appointment,
          billingProvider: clinicalResources.billingProvider,
          coverages: [clinicalResources.coverage],
          diagnoses: [...clinicalResources.conditions],
          encounter: clinicalResources.encounter,
          location: clinicalResources.location,
          patient: clinicalResources.patient,
          payors: [oystehrResources.payor],
          practitioners: [clinicalResources.practitioner],
          procedures: [clinicalResources.procedure],
          eligibility: {
            request: clinicalResources.eligibilityRequest,
            response: clinicalResources.eligibilityResponse,
          },
        },
        billingResources: {
          accounts: [],
          billingProvider: undefined,
          coverages: [],
          mainPatient: undefined,
          person: undefined,
          practitioners: [],
          renderingProvider: undefined,
          serviceFacility: undefined,
          subscribers: [],
          eligibility: {
            request: { ...billingResources.eligibilityRequest, created: '2027-01-01' },
            response: { ...billingResources.eligibilityResponse, created: '2027-01-01' },
          },
        },
      };
      const result = await performEffect(billingOystehr, cvo, TEST_PROVENANCE_AGENT);
      expect(result.claimId).toEqual('claim');
      expect(txFn).not.toHaveBeenCalledWith({
        requests: expect.arrayContaining([
          {
            method: 'POST',
            url: '/CoverageEligibilityRequest',
            fullUrl: 'urn:uuid:patient-eligibility-request',
            resource: {
              resourceType: 'CoverageEligibilityRequest',
              created: '2026-01-01',
              insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
              patient: { reference: 'urn:uuid:main-patient' },
              purpose: ['benefits'],
              status: 'active',
              insurance: [
                {
                  coverage: { reference: 'urn:uuid:billing-coverage-coverage-123' },
                },
              ],
              extension: [
                {
                  url: SOURCE_IDENTIFIER_SYSTEM,
                  valueReference: { reference: 'CoverageEligibilityRequest/eligibility-request-1' },
                },
              ],
            },
          },
          {
            method: 'POST',
            url: '/CoverageEligibilityResponse',
            fullUrl: 'urn:uuid:patient-eligibility-response',
            resource: {
              resourceType: 'CoverageEligibilityResponse',
              created: '2026-01-01',
              outcome: 'complete',
              request: { reference: 'urn:uuid:patient-eligibility-request' },
              insurer: { reference: 'https://rcm-api.zapehr.com/v1/payer/payer-123' },
              patient: { reference: 'urn:uuid:main-patient' },
              purpose: ['benefits'],
              status: 'active',
              insurance: [
                {
                  coverage: { reference: 'urn:uuid:billing-coverage-coverage-123' },
                },
              ],
              extension: [
                {
                  url: SOURCE_IDENTIFIER_SYSTEM,
                  valueReference: { reference: 'CoverageEligibilityResponse/eligibility-response-1' },
                },
              ],
            },
          },
        ]),
      });
    });
  });

  describe('performEffect, transaction entries without a resource', () => {
    it('still resolves the claim when an entry carries no resource', async () => {
      const txFn = vi.fn().mockResolvedValueOnce({
        entry: [
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { response: { status: '200' } },
          { resource: { resourceType: 'Practitioner', id: 'claim-rendering-provider' } },
          { resource: { resourceType: 'Organization', id: 'claim-billing-provider' } },
          { resource: { resourceType: 'Location', id: 'claim-service-facility' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn, patch: vi.fn().mockResolvedValue({}) },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;

      const result = await performEffect(
        billingOystehr,
        {
          clinicalResources: {
            accounts: [clinicalResources.account],
            appointment: clinicalResources.appointment,
            billingProvider: clinicalResources.billingProvider,
            coverages: [clinicalResources.coverage],
            diagnoses: [...clinicalResources.conditions],
            encounter: clinicalResources.encounter,
            location: clinicalResources.location,
            patient: clinicalResources.patient,
            payors: [oystehrResources.payor],
            practitioners: [clinicalResources.practitioner],
            procedures: [clinicalResources.procedure],
          },
          billingResources: {
            accounts: [billingResources.account],
            billingProvider: billingResources.billingProvider,
            coverages: [billingResources.coverage],
            mainPatient: billingResources.patient,
            person: billingResources.person,
            practitioners: [billingResources.practitioner],
            renderingProvider: billingResources.practitioner,
            serviceFacility: billingResources.location,
            subscribers: [billingResources.relatedPerson],
            billingService: billingResources.billingService,
          },
        },
        TEST_PROVENANCE_AGENT
      );

      expect(result.claimId).toEqual('claim');
    });
  });

  describe('performEffect, billing account not on this encounter', () => {
    it('leaves a billing account alone when no clinical account on this encounter matches it', async () => {
      const unrelatedAccount = {
        ...billingResources.account,
        id: 'billing-account-other',
        extension: [
          {
            url: SOURCE_IDENTIFIER_SYSTEM,
            valueReference: {
              reference: 'Account/account-from-another-visit',
            },
          },
        ],
      };
      const txFn = vi.fn().mockResolvedValueOnce({
        entry: [
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'billing-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'billing-coverage' } },
          { resource: { resourceType: 'Account', id: 'billing-account' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person-123' } },
          { resource: { resourceType: 'Practitioner', id: 'claim-rendering-provider' } },
          { resource: { resourceType: 'Organization', id: 'claim-billing-provider' } },
          { resource: { resourceType: 'Location', id: 'claim-service-facility' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const billingOystehr = {
        fhir: { transaction: txFn, patch: vi.fn().mockResolvedValue({}) },
        rcm: { constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123') },
      } as unknown as Oystehr;

      await performEffect(
        billingOystehr,
        {
          clinicalResources: {
            accounts: [clinicalResources.account],
            appointment: clinicalResources.appointment,
            billingProvider: clinicalResources.billingProvider,
            coverages: [clinicalResources.coverage],
            diagnoses: [...clinicalResources.conditions],
            encounter: clinicalResources.encounter,
            location: clinicalResources.location,
            patient: clinicalResources.patient,
            payors: [oystehrResources.payor],
            practitioners: [clinicalResources.practitioner],
            procedures: [clinicalResources.procedure],
          },
          billingResources: {
            accounts: [unrelatedAccount],
            billingProvider: billingResources.billingProvider,
            coverages: [billingResources.coverage],
            mainPatient: billingResources.patient,
            person: billingResources.person,
            practitioners: [billingResources.practitioner],
            renderingProvider: billingResources.practitioner,
            serviceFacility: billingResources.location,
            subscribers: [billingResources.relatedPerson],
            billingService: billingResources.billingService,
          },
        },
        TEST_PROVENANCE_AGENT
      );

      const requests = txFn.mock.calls[0][0].requests as CreateClaimFromEncounterRequests;
      expect(requests.filter((r) => r.method === 'DELETE')).toHaveLength(0);
    });
  });

  describe('performEffect, identifier already present', () => {
    it('neither rewrites nor re-adds the identifier when the patient already carries it', async () => {
      const patientWithIdentifier = {
        ...billingResources.patient,
        identifier: [clinicalPatientIdentifier('patient-123')],
      };
      const txFn = vi.fn().mockResolvedValueOnce({
        entry: [
          { resource: { resourceType: 'Patient', id: 'claim-patient' } },
          { resource: { resourceType: 'RelatedPerson', id: 'claim-subscriber' } },
          { resource: { resourceType: 'Coverage', id: 'claim-coverage' } },
          { resource: { resourceType: 'Person', id: 'billing-person-123' } },
          { resource: { resourceType: 'Practitioner', id: 'claim-rendering-provider' } },
          { resource: { resourceType: 'Organization', id: 'claim-billing-provider' } },
          { resource: { resourceType: 'Location', id: 'claim-service-facility' } },
          { resource: { resourceType: 'Claim', id: 'claim' } },
          { resource: { resourceType: 'Provenance', id: 'provenance' } },
        ],
      });
      const patchFn = vi.fn().mockResolvedValue({});
      const billingOystehr = {
        fhir: {
          transaction: txFn,
          patch: patchFn,
        },
        rcm: {
          constructPayerUrl: vi.fn().mockReturnValue('https://rcm-api.zapehr.com/v1/payer/payer-123'),
        },
      } as unknown as Oystehr;

      await performEffect(
        billingOystehr,
        {
          clinicalResources: {
            accounts: [clinicalResources.account],
            appointment: clinicalResources.appointment,
            billingProvider: clinicalResources.billingProvider,
            coverages: [clinicalResources.coverage],
            diagnoses: [...clinicalResources.conditions],
            encounter: clinicalResources.encounter,
            location: clinicalResources.location,
            patient: clinicalResources.patient,
            payors: [oystehrResources.payor],
            practitioners: [clinicalResources.practitioner],
            procedures: [clinicalResources.procedure],
          },
          billingResources: {
            accounts: [billingResources.account],
            billingProvider: billingResources.billingProvider,
            coverages: [billingResources.coverage],
            mainPatient: patientWithIdentifier,
            person: billingResources.person,
            practitioners: [billingResources.practitioner],
            renderingProvider: billingResources.practitioner,
            serviceFacility: billingResources.location,
            subscribers: [billingResources.relatedPerson],
            billingService: billingResources.billingService,
          },
        },
        TEST_PROVENANCE_AGENT
      );

      const requests = txFn.mock.calls[0][0].requests as CreateClaimFromEncounterRequests;
      expect(requests.filter((r) => r.method === 'PUT' && r.url.startsWith('/Patient/'))).toHaveLength(0);
      expect(patchFn).not.toHaveBeenCalled();
    });
  });

  describe('findMainBillingPatient', () => {
    it('uses the indexed identifier search and does not scan when it hits', async () => {
      const search = vi.fn().mockResolvedValueOnce({ unbundle: () => [billingResources.patient] });
      const oystehr = {
        fhir: {
          search,
        },
      } as unknown as Oystehr;

      const result = await findMainBillingPatient(oystehr, 'patient-123');

      expect(result.patient?.id).toEqual('billing-patient-123');
      expect(result.total).toEqual(1);
      expect(search).toHaveBeenCalledTimes(1);
      expect(search).toHaveBeenCalledWith(
        expect.objectContaining({
          resourceType: 'Patient',
          params: expect.arrayContaining([
            {
              name: 'identifier',
              value: `${SOURCE_IDENTIFIER_SYSTEM}|patient-123`,
            },
            ...EXCLUDE_WORKING_COPIES_PARAMS,
          ]),
        })
      );
    });

    it('finds no patient and does not scan when nothing carries the identifier', async () => {
      const search = vi.fn().mockResolvedValueOnce({ unbundle: () => [] });
      const oystehr = {
        fhir: {
          search,
        },
      } as unknown as Oystehr;

      const result = await findMainBillingPatient(oystehr, 'patient-123');

      expect(result.patient).toBeUndefined();
      expect(result.total).toEqual(0);
      expect(search).toHaveBeenCalledTimes(1);
    });

    it('reports the duplicate count the guard keys off when the indexed search finds several', async () => {
      const search = vi.fn().mockResolvedValueOnce({ unbundle: () => [billingResources.patient], total: 2 });
      const oystehr = {
        fhir: {
          search,
        },
      } as unknown as Oystehr;

      expect((await findMainBillingPatient(oystehr, 'patient-123')).total).toEqual(2);
    });
  });
});
