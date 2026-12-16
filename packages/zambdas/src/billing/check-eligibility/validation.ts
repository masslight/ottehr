// cSpell:ignore olicy
import Oystehr from '@oystehr/sdk';
import { DateTime } from 'luxon';
import { BillingInsuranceType, CheckEligibilityInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { BillingCoverageOption } from 'utils/lib/types/data/billing/billing.types';
import { BILLING_PROVIDER_RESOURCE_NOT_FOUND, FHIR_RESOURCE_NOT_FOUND } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { ValidatedZambdaInput } from '../../shared/validation';
import { getPatientCoverages } from '../get-patient-coverages';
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
  const { billingProviderRef, coverageType, patientId } = input;

  const [billingProviderResult, coverageResourcesResult] = await Promise.allSettled([
    resolveBillingProviderReference(billingProviderRef, oystehr),
    getPatientCoverages(oystehr, { patientId, secrets: input.secrets }),
  ]);
  const billingProvider = settledValueOrThrow(billingProviderResult);
  const coverageResources = settledValueOrThrow(coverageResourcesResult);
  const coverageToUse = getCoverageToUse(coverageType, coverageResources.coverages);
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
  coverageType: BillingInsuranceType,
  coverages: BillingCoverageOption[]
): BillingCoverageOption | undefined {
  return coverages.find((opt) => opt.insuranceType === coverageType);
}
