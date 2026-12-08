import { z } from 'zod';
import { isEligibilityServiceTypeCode } from '../../data/telemed/eligibility-service-types';
import { ADMIN_TIER_ROLES, ALL_EHR_STAFF_ROLES, RoleType } from '../user.types';

export const MAX_ELIGIBILITY_SHORT_LIST_CODES = 3;

export interface EligibilityConfig {
  shortListCodes: string[];
  primaryCode: string;
}

export const EligibilityConfigSchema = z
  .object({
    shortListCodes: z
      .array(
        z.string().refine(isEligibilityServiceTypeCode, (code) => ({ message: `Unknown service type code "${code}"` }))
      )
      .min(1, 'Select at least one service type')
      .max(
        MAX_ELIGIBILITY_SHORT_LIST_CODES,
        `No more than ${MAX_ELIGIBILITY_SHORT_LIST_CODES} service types may be selected`
      )
      .refine((codes) => new Set(codes).size === codes.length, 'Service types must be unique'),
    primaryCode: z.string(),
  })
  .refine((config) => config.shortListCodes.includes(config.primaryCode), {
    message: 'The primary service type must be one of the selected service types',
    path: ['primaryCode'],
  });

export type GetEligibilityConfigInput = Record<string, never>;
export type GetEligibilityConfigOutput = EligibilityConfig;

export const UpdateEligibilityConfigInputSchema = EligibilityConfigSchema;
export type UpdateEligibilityConfigInput = EligibilityConfig;

export const ELIGIBILITY_CONFIG_VIEW_ROLES: RoleType[] = [...ALL_EHR_STAFF_ROLES, RoleType.BillingAdmin];
export const ELIGIBILITY_CONFIG_EDIT_ROLES: RoleType[] = ADMIN_TIER_ROLES;
