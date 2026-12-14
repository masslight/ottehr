export const REFERRAL_ID_PARAM = 'referralId';

const withReferral = (path: string, referralId: string | undefined): string =>
  referralId ? `${path}${path.includes('?') ? '&' : '?'}${REFERRAL_ID_PARAM}=${encodeURIComponent(referralId)}` : path;

/**
 * Where a referral is worked, for everything that links to one (the Tasks queue action, the notification
 * bell), so these routes stay in one place alongside the `<Route path>` and patient-page tab they must agree with.
 */
export const patientReferralsPath = (patientId: string, referralId?: string): string =>
  withReferral(`/patient/${patientId}?tab=referrals`, referralId);

export const visitPlanPath = (appointmentId: string, referralId?: string): string =>
  withReferral(`/in-person/${appointmentId}/plan`, referralId);

export const referralElementId = (referralId: string): string => `referral-${referralId}`;
