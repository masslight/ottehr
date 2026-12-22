import {
  Address,
  CodeableConcept,
  Location,
  Organization,
  Practitioner,
  QuestionnaireResponseItem,
  Reference,
} from 'fhir/r4b';
import { CoverageCheckWithDetails } from '../../api/patient-account';
import { InsuranceEligibilityCheckStatus } from '../paperwork/paperwork.types';

export interface GetEligibilityInsuranceData {
  insuranceId: string;
  memberId: string;
  additionalInfo?: string;
}

export interface GetEligibilityPolicyHolder {
  isPatient: boolean;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  dob?: string;
  sex?: string;
  // addressSameAsPatient: boolean;
  address?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  zip?: string;
  relationship?: string;
}

export type BillingProviderResource = Location | Practitioner | Organization;

export interface BillingProviderData {
  resourceType: BillingProviderResource['resourceType'];
  id: string;
  npi: string;
  taxId: string;
  address: Address;
}
export interface BillingProviderResourceReference extends Omit<Reference, 'type'> {
  type: BillingProviderResource['resourceType'];
}
export interface InsuranceEligibilityPrevalidationInput {
  responseItems: QuestionnaireResponseItem[];
  primaryInsuranceData?: GetEligibilityInsuranceData;
  primaryPolicyHolder?: GetEligibilityPolicyHolder;
  secondaryInsuranceData?: GetEligibilityInsuranceData;
  secondaryPolicyHolder?: GetEligibilityPolicyHolder;
}
export interface GetEligibilityParameters {
  patientId: string;
  appointmentId?: string;
  coveragePrevalidationInput?: InsuranceEligibilityPrevalidationInput;
  billingProvider?: string;
  coverageToCheck?: 'primary' | 'secondary';
  /** Date of service (yyyy-MM-dd) to check benefits for; defaults to the appointment's date, else today. */
  servicedDate?: string;
}

/*
1 Active Coverage
2 Active - Full Risk Capitation
3 Active - Services Capitated
4 Active - Services Capitated to Primary Care Physician
5 Active - Pending Investigation
6 Inactive
7 Inactive - Pending Eligibility Update
8 Inactive - Pending Investigation

A Co-Insurance
B Co-Payment
C Deductible
CB Coverage Basis
D Benefit Description
E Exclusions
F Limitations
G Out of Pocket (Stop Loss)
H Unlimited
I Non-Covered
J Cost Containment
K Reserve
L Primary Care Provider
M Pre-Existing Condition
MC Managed Care Coordinator
N Services Restricted to Following Provider
O Not Deemed a Medical Necessity
P Benefit Disclaimer
Q Second Surgical Opinion Required
R Other or Additional Payor
S Prior Year(s) History
T Card(s) Reported Lost/Stolen
U Contact Following Entity for Eligibility or Benefit Information
V Cannot Process
W Other Source of Data
X Health Care Facility
Y Spend Down
*/

// it would be nice if the Oystehr service exposed this type via the SDK
type BenefitCoverageCodes =
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | 'A'
  | 'B'
  | 'C'
  | 'CB'
  | 'D'
  | 'E'
  | 'F'
  | 'G'
  | 'H'
  | 'I'
  | 'J'
  | 'K'
  | 'L'
  | 'M'
  | 'MC'
  | 'N'
  | 'O'
  | 'P'
  | 'Q'
  | 'R'
  | 'S'
  | 'T'
  | 'U'
  | 'V'
  | 'W'
  | 'X'
  | 'Y';

export const CoverageCodeToDescriptionMap: Record<BenefitCoverageCodes, string> = {
  '1': 'Active Coverage',
  '2': 'Active - Full Risk Capitation',
  '3': 'Active - Services Capitated',
  '4': 'Active - Services Capitated to Primary Care Physician',
  '5': 'Active - Pending Investigation',
  '6': 'Inactive',
  '7': 'Inactive - Pending Eligibility Update',
  '8': 'Inactive - Pending Investigation',
  A: 'Co-Insurance',
  B: 'Co-Payment',
  C: 'Deductible',
  CB: 'Coverage Basis',
  D: 'Benefit Description',
  E: 'Exclusions',
  F: 'Limitations',
  G: 'Out of Pocket (Stop Loss)',
  H: 'Unlimited',
  I: 'Non-Covered',
  J: 'Cost Containment',
  K: 'Reserve',
  L: 'Primary Care Provider',
  M: 'Pre-Existing Condition',
  MC: 'Managed Care Coordinator',
  N: 'Services Restricted to Following Provider',
  O: 'Not Deemed a Medical Necessity',
  P: 'Benefit Disclaimer',
  Q: 'Second Surgical Opinion Required',
  R: 'Other or Additional Payor',
  S: 'Prior Year(s) History',
  T: 'Card(s) Reported Lost/Stolen',
  U: 'Contact Following Entity for Eligibility or Benefit Information',
  V: 'Cannot Process',
  W: 'Other Source of Data',
  X: 'Health Care Facility',
  Y: 'Spend Down',
};
export interface CoverageBenefitInfo {
  amountInUSD: number;
  description: string;
  code: string;
  percentage: number;

  coverageDescription: string;
  coverageCode: string;

  periodDescription: string;
  periodCode: string;

  policyNumber?: string;
  insuranceCode?: string;
  insuranceDescription?: string;
  benefitNotes?: string;
  insurancePlan?: string;
  payerName?: string;
  payerID?: string;
  payerAddress?: string;
  payerWebsite?: string;
  payerPhone?: string;
  payerFax?: string;
  entityType?: string;

  levelDescription: string;
  levelCode: string;

  inNetwork: boolean;
  // Raw X12 in-plan-network indicator (EB12): 'Y' in-network, 'N' out-of-network, 'W' not applicable, 'U' unknown.
  inPlanNetworkCode?: string;
}

export interface CoverageBenefit extends CoverageBenefitInfo {
  coverageCode: '1';
}
export interface OutOfPocketMax extends CoverageBenefitInfo {
  coverageCode: 'G';
}

export interface CoinsuranceBenefit extends CoverageBenefitInfo {
  coverageCode: 'A';
}
export interface CopayBenefit extends CoverageBenefitInfo {
  coverageCode: 'B';
}
export interface DeductibleBenefit extends CoverageBenefitInfo {
  coverageCode: 'C';
}
export type PatientPaymentBenefit =
  | CoverageBenefit
  | OutOfPocketMax
  | CopayBenefit
  | CoinsuranceBenefit
  | DeductibleBenefit;

export interface InsuranceDetails {
  patient?: {
    firstName?: string | undefined;
    middleName?: string | undefined;
    lastName?: string | undefined;
    dateOfBirth?: string | undefined;
  };
  subscriber?: {
    firstName?: string | undefined;
    middleName?: string | undefined;
    lastName?: string | undefined;
    dateOfBirth?: string | undefined;
    memberID?: string | undefined;
    address?: string | undefined;
  };
  insurance?: {
    planNumber?: string | undefined;
    policyNumber?: string | undefined;
    insuranceCode?: string | undefined;
    insuranceDescription?: string | undefined;
  };
  payer?: {
    name?: string | undefined;
    payerID?: string | undefined;
    address?: string | undefined;
    website?: string | undefined;
    phone?: string | undefined;
    fax?: string | undefined;
  };
  // One entry per active-coverage line returned by the eligibility check. For Medicaid members this
  // surfaces both the fee-for-service plan and any managed care organization (MCO) the member is
  // enrolled in, along with the MCO entity (name/phone/id) reported on that line.
  plans?: Array<{
    planName?: string | undefined;
    entityName?: string | undefined;
    entityType?: string | undefined;
    phone?: string | undefined;
    payerID?: string | undefined;
    insuranceCode?: string | undefined;
    insuranceDescription?: string | undefined;
  }>;
  // Entries derived from benefit lines marked as "Other or Additional Payor"
  // (coverage code R), including sponsor/network identifiers when present.
  additionalPayers?: Array<{
    benefitRange?: string | undefined;
    planSponsor?: string | undefined;
    planNetworkId?: string | undefined;
    payerName?: string | undefined;
    payerID?: string | undefined;
    payerRole?: string | undefined;
    insuranceCode?: string | undefined;
    insuranceDescription?: string | undefined;
    notes?: string | undefined;
  }>;
}

export interface FinancialDetails {
  name: string;
  paid: number | undefined;
  total: number | undefined;
  remaining: number | undefined;
}

export interface InsuranceCheckStatusWithDate {
  responseId?: string;
  status: InsuranceEligibilityCheckStatus;
  dateISO: string;
  /** The date of service (yyyy-MM-dd) the check was run for; absent on checks made before it was recorded. */
  servicedDate?: string;
  coverageDetails?: InsuranceDetails;
  financialDetails?: FinancialDetails[];
  copay?: PatientPaymentBenefit[];
  deductible?: PatientPaymentBenefit[];
  errors?: { code: CodeableConcept }[];
}

export type GetEligibilityResponse = {
  primary?: InsuranceCheckStatusWithDate;
  secondary?: InsuranceCheckStatusWithDate;
};

export type EligibilityCheckSimpleStatus = 'ELIGIBLE' | 'NOT ELIGIBLE' | 'UNKNOWN';

export const mapEligibilityCheckResultToSimpleStatus = (
  result: InsuranceCheckStatusWithDate
): {
  status: EligibilityCheckSimpleStatus;
  dateISO: string;
  servicedDate?: string;
  copay?: PatientPaymentBenefit[];
  coverageDetails?: InsuranceDetails;
} => {
  switch (result.status) {
    case InsuranceEligibilityCheckStatus.eligibilityConfirmed:
      return {
        status: 'ELIGIBLE',
        dateISO: result.dateISO,
        servicedDate: result.servicedDate,
        copay: result.copay,
        coverageDetails: result.coverageDetails,
      };
    case InsuranceEligibilityCheckStatus.eligibilityNotConfirmed:
      return { status: 'NOT ELIGIBLE', dateISO: result.dateISO, servicedDate: result.servicedDate };
    default:
      return { status: 'UNKNOWN', dateISO: result.dateISO, servicedDate: result.servicedDate };
  }
};

export function getErrorDetailsFromCoverageResponse(
  eligibilityCheck?: CoverageCheckWithDetails
): Array<{ code: string; text: string }> | undefined {
  if (!eligibilityCheck) return undefined;

  // First, try to extract errors from the errors field if available
  if (eligibilityCheck.errors && eligibilityCheck.errors.length > 0) {
    return eligibilityCheck.errors.map((error) => {
      // Extract code and text from FHIR CodeableConcept
      const code = error.code?.coding?.[0]?.code || error.code?.text || 'UNKNOWN';
      const text = error.code?.text || 'No error details available';
      return { code, text };
    });
  }

  return undefined;
}
