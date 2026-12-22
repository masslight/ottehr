// cSpell:ignore olicy
import Oystehr from '@oystehr/sdk';
import { Coverage } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { BillingInsuranceType, CheckEligibilityInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { BillingCoverageOption } from 'utils/lib/types/data/billing/billing.types';
import { BILLING_PROVIDER_RESOURCE_NOT_FOUND, FHIR_RESOURCE_NOT_FOUND } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { ValidatedZambdaInput } from '../../shared/validation';
import { coverageToBillingCoverageOption, getPatientCoverages } from '../get-patient-coverages';
import { getAllBillingProviders, isDefaultBillingProvider } from '../shared';

export interface ComplexValidationOutput {
  patientId: string;
  billingProvider: string;
  coverage: BillingCoverageOption;
  servicedDate: string;
}

export const complexValidation = async (
  oystehr: Oystehr,
  input: ValidatedZambdaInput<typeof CheckEligibilityInputSchema>
): Promise<ComplexValidationOutput> => {
  const { billingProviderRef, coverageType, coverageId, patientId } = input;

  // Coverage input can either be the patient's (not claim's) account-based coverageType or a specific
  // coverageId. If the latter, we need to validate it is a coverage associated with the patient before
  // using it for eligibility checks.
  const [billingProviderResult, coverageResourcesResult, coveragesByPatientSearchResult] = await Promise.allSettled([
    resolveBillingProviderReference(billingProviderRef, oystehr),
    getPatientCoverages(oystehr, { patientId, secrets: input.secrets }),
    oystehr.fhir.search<Coverage>({
      resourceType: 'Coverage',
      params: [
        {
          name: 'patient',
          value: patientId,
        },
      ],
    }),
  ]);
  const billingProvider = settledValueOrThrow(billingProviderResult);
  const patientAccountCoverageResources = settledValueOrThrow(coverageResourcesResult);
  const coveragesByPatientIdResources = settledValueOrThrow(coveragesByPatientSearchResult).unbundle();
  let coverageToUse = getCoverageToUse(patientAccountCoverageResources.coverages, coverageType);
  if (!coverageToUse && coverageId) {
    const foundCoverage = coveragesByPatientIdResources.find((cov) => cov.id === coverageId);
    if (foundCoverage) {
      coverageToUse = await coverageToBillingCoverageOption(oystehr, foundCoverage);
    }
  }
  if (!coverageToUse) {
    throw FHIR_RESOURCE_NOT_FOUND('Coverage');
  }
  const servicedDate = input.servicedDate ?? DateTime.now().toISODate();

  return {
    patientId,
    billingProvider,
    coverage: coverageToUse,
    servicedDate,
  };
};

const resolveBillingProviderReference = async (
  providedProviderRef: string | undefined,
  oystehr: Oystehr
): Promise<string> => {
  if (providedProviderRef === undefined) {
    const billingProviders = await getAllBillingProviders(oystehr);
    if (!billingProviders.length) {
      throw BILLING_PROVIDER_RESOURCE_NOT_FOUND;
    }
    const defaultProvider = billingProviders.find((p) => isDefaultBillingProvider(p));
    const matchingProvider = defaultProvider ?? billingProviders[0];
    return `${matchingProvider.resourceType}/${matchingProvider.id}`;
  }
  return providedProviderRef;
};

function getCoverageToUse(
  coverages: BillingCoverageOption[],
  coverageType?: BillingInsuranceType
): BillingCoverageOption | undefined {
  if (!coverageType) return undefined;
  return coverages.find((opt) => opt.insuranceType === coverageType);
}
