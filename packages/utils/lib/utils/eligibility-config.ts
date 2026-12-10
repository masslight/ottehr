import { EligibilityConfig, EligibilityConfigSchema } from '../types/api/eligibility-config/eligibility-config.types';
import { PatientPaymentBenefit } from '../types/data/telemed/eligibility.types';
import { getEligibilityServiceTypeDescription } from '../types/data/telemed/eligibility-service-types';

export const ELIGIBILITY_CONFIG_BASIC_TAG = {
  system: 'eligibility-config',
  code: 'eligibility-config',
};

export const ELIGIBILITY_CONFIG_JSON_EXTENSION_URL = 'https://fhir.ottehr.com/Extension/eligibility-config-json';

export const DEFAULT_ELIGIBILITY_CONFIG: EligibilityConfig = {
  shortListCodes: ['UC'],
  primaryCode: 'UC',
};

export const parseEligibilityConfigOrDefault = (raw: string | undefined): EligibilityConfig => {
  if (!raw) return DEFAULT_ELIGIBILITY_CONFIG;
  try {
    const parsed = EligibilityConfigSchema.safeParse(JSON.parse(raw));
    if (parsed.success) {
      return parsed.data;
    }
    console.error('Stored eligibility config failed validation; falling back to defaults', parsed.error.issues);
  } catch (error) {
    console.error('Stored eligibility config is not valid JSON; falling back to defaults', error);
  }
  return DEFAULT_ELIGIBILITY_CONFIG;
};

export const selectShortListBenefits = <T extends Pick<PatientPaymentBenefit, 'code'>>(
  benefits: T[],
  config: EligibilityConfig
): T[] => {
  const displayOrder = [config.primaryCode, ...config.shortListCodes.filter((code) => code !== config.primaryCode)];
  return benefits
    .filter((benefit) => displayOrder.includes(benefit.code))
    .sort((a, b) => displayOrder.indexOf(a.code) - displayOrder.indexOf(b.code));
};

export const getBenefitServiceTypeLabel = (benefit: Pick<PatientPaymentBenefit, 'code' | 'description'>): string =>
  getEligibilityServiceTypeDescription(benefit.code) ?? benefit.description;
