import { AVAILABLE_EMPLOYEE_ROLES, RoleType } from './user.types';

export const AD_HOC_REPORT_VIEW_ROLES: RoleType[] = [RoleType.Administrator];

export const AD_HOC_REPORT_EDIT_ROLES: RoleType[] = [RoleType.Administrator];

export const AD_HOC_REPORT_MODEL_PICKER_ROLES: RoleType[] = [RoleType.CustomerSupport];

export const SAVED_AD_HOC_REPORT_ROLES: RoleType[] = AVAILABLE_EMPLOYEE_ROLES.map(({ value }) => value).filter(
  (role) => role !== RoleType.CustomerSupport
);
