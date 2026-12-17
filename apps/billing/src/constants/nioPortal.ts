import { BillingPayerOption } from 'utils/lib/types/data/billing/billing.types';
import {
  CreateNonInsuranceOrgInput,
  NioCoverageCategory,
} from 'utils/lib/types/data/billing/non-insurance-org.schemas';
import { NonInsuranceOrganizationItem } from 'utils/lib/types/data/billing/non-insurance-org.types';
import {
  emptyNioCoverageForm,
  NioAddressForm,
  NioCoverageForm,
  nioFormToInput,
  nioItemToFormValues,
  NioSubmissionForm,
} from './nonInsuranceOrg';

// What an organization sees and may do in the Medical Requests Portal, as managed from billing.

export interface NioProfile {
  phone: string;
  fax: string;
  email: string;
  website: string;
  industry: string;
  employeeCount: string;
  logoUrl: string;
  iconUrl: string;
}

export const EMPTY_NIO_PROFILE: NioProfile = {
  phone: '',
  fax: '',
  email: '',
  website: '',
  industry: '',
  employeeCount: '',
  logoUrl: '',
  iconUrl: '',
};

export const NIO_USER_PERMISSION_LABELS = {
  manageOrg: 'Manage Organization',
  manageUsers: 'Manage Users',
  manageServices: 'Manage Services',
  payInvoices: 'Pay Invoices',
  reviewVisits: 'Review Employee Visits',
  requestVisits: 'Request / Authorize Visits',
} as const;

export type NioUserPermission = keyof typeof NIO_USER_PERMISSION_LABELS;

export const NIO_USER_PERMISSIONS = Object.keys(NIO_USER_PERMISSION_LABELS) as NioUserPermission[];

export interface NioPortalUser {
  id: string;
  name: string;
  title: string;
  email: string;
  phone: string;
  permissions: NioUserPermission[];
  active: boolean;
}

export const NIO_REQUEST_TYPE_LABELS = {
  'pre-employment': 'Pre-Employment',
  periodic: 'Periodic',
  random: 'Random',
  'reasonable-suspicion': 'Reasonable Suspicion',
  'workers-comp': 'Workers Compensation',
  'post-injury': 'Post-Injury',
  'medical-clearance': 'Medical Clearance',
  other: 'Other',
} as const;

export type NioRequestType = keyof typeof NIO_REQUEST_TYPE_LABELS;

export const NIO_REQUEST_TYPES = Object.keys(NIO_REQUEST_TYPE_LABELS) as NioRequestType[];

// --- Billing: who pays for each category of services ---

export type NioPayerKind = 'organization' | 'tpa' | 'insurance' | 'patient';

export const NIO_PAYER_KIND_LABELS: Record<NioPayerKind, string> = {
  organization: 'Organization Itself',
  tpa: 'Third Party Administrator',
  insurance: 'Insurance',
  patient: 'Patient',
};

export type NioServiceCategory = NioCoverageCategory | 'medical-clearance';

export const NIO_SERVICE_CATEGORIES: { key: NioServiceCategory; title: string; payerKinds: NioPayerKind[] }[] = [
  { key: 'workers-comp', title: 'Workers Compensation Services', payerKinds: ['organization', 'tpa', 'insurance'] },
  { key: 'occupational-medicine', title: 'Occupational Medicine Services', payerKinds: ['organization', 'tpa'] },
  {
    key: 'medical-clearance',
    title: 'Medical Clearance Services',
    payerKinds: ['organization', 'tpa', 'insurance', 'patient'],
  },
  { key: 'other', title: 'Other Services', payerKinds: ['organization', 'tpa', 'patient'] },
];

export type NioInvoiceDeliveryMethod = 'electronic' | 'fax' | 'mail';

export const NIO_INVOICE_DELIVERY_LABELS: Record<NioInvoiceDeliveryMethod, string> = {
  electronic: 'Electronic Invoice',
  fax: 'Fax',
  mail: 'Mail',
};

export const NIO_INVOICE_CONTACT_LABELS: Record<NioInvoiceDeliveryMethod, string> = {
  electronic: 'Delivery Email',
  fax: 'Fax Number',
  mail: 'Mailing Address',
};

export interface NioServiceBilling {
  offered: boolean;
  payerKind: NioPayerKind;
  payerId: string;
  payerOption: BillingPayerOption | null;
  tpaNotListed: boolean;
  tpaId: string;
  tpaName: string;
  tpaContactName: string;
  tpaPhone: string;
  tpaAddress: string;
  // How a TPA is invoiced; the organization itself always gets electronic invoices.
  deliveryMethod: NioInvoiceDeliveryMethod;
  deliveryContact: string;
  // Stored on the organization record but not shown here; carried along so saving keeps them.
  sameAsOrgAddress: boolean;
  name: string;
  submission: NioSubmissionForm;
}

export type NioBillingForm = Record<NioServiceCategory, NioServiceBilling>;

export interface NioInvoicing {
  autoPay: boolean;
  electronicRecipient: string;
  electronicEmail: string;
  faxEnabled: boolean;
  faxRecipient: string;
  faxNumber: string;
  mailEnabled: boolean;
  mailAttention: string;
  mailAddress: NioAddressForm;
}

export const nioDefaultInvoicing = (item: NonInsuranceOrganizationItem, profile: NioProfile): NioInvoicing => ({
  autoPay: false,
  electronicRecipient: item.name,
  electronicEmail: profile.email,
  faxEnabled: false,
  faxRecipient: item.name,
  faxNumber: profile.fax,
  mailEnabled: false,
  mailAttention: 'ATTN: Accounts Payable',
  mailAddress: nioItemToFormValues(item).address,
});

export type NioBillingTabForm = NioBillingForm & { invoicing: NioInvoicing };

export interface NioPaymentMethod {
  id: string;
  kind: 'card' | 'ach';
  holder: string;
  lastFour: string;
  expiration: string; // cards only
}

function coverageToServiceBilling(coverage: NioCoverageForm): NioServiceBilling {
  return {
    offered: coverage.enabled,
    payerKind: coverage.enabled && coverage.billingMode === 'insurance' ? 'insurance' : 'organization',
    payerId: coverage.payerId,
    payerOption: coverage.payerOption,
    tpaNotListed: false,
    tpaId: '',
    tpaName: '',
    tpaContactName: '',
    tpaPhone: '',
    tpaAddress: '',
    deliveryMethod: 'electronic',
    deliveryContact: '',
    sameAsOrgAddress: coverage.sameAsOrgAddress,
    name: coverage.name,
    submission: coverage.submission,
  };
}

// The organization record can only hold categories the organization covers itself or, for workers
// comp, through insurance. Everything else is kept by the prototype store.
const isStorable = (category: NioServiceCategory, billing: NioServiceBilling): boolean =>
  category !== 'medical-clearance' &&
  (!billing.offered || billing.payerKind === 'organization' || billing.payerKind === 'insurance');

export function nioBillingFormValues(
  item: NonInsuranceOrganizationItem,
  unstored: Partial<NioBillingForm>
): NioBillingForm {
  const { covers } = nioItemToFormValues(item);
  return {
    'workers-comp': coverageToServiceBilling(covers['workers-comp']),
    'occupational-medicine': coverageToServiceBilling(covers['occupational-medicine']),
    'medical-clearance': coverageToServiceBilling(emptyNioCoverageForm()),
    other: coverageToServiceBilling(covers.other),
    ...unstored,
  };
}

/**
 * Splits the billing form into the organization record's input and the part the record can't hold.
 * A category whose new payer can't be stored keeps its stored coverage untouched.
 */
export function splitNioBillingForm(
  item: NonInsuranceOrganizationItem,
  form: NioBillingForm
): { input: CreateNonInsuranceOrgInput; unstored: Partial<NioBillingForm> } {
  const record = nioItemToFormValues(item);
  const unstored: Partial<NioBillingForm> = {};
  for (const { key } of NIO_SERVICE_CATEGORIES) {
    const billing = form[key];
    if (key === 'medical-clearance' || !isStorable(key, billing)) {
      unstored[key] = billing;
      continue;
    }
    record.covers[key] = {
      enabled: billing.offered,
      billingMode: billing.payerKind === 'insurance' ? 'insurance' : 'direct',
      payerId: billing.payerId,
      payerOption: billing.payerOption,
      sameAsOrgAddress: billing.sameAsOrgAddress,
      name: billing.name,
      submission: billing.submission,
    };
  }
  return { input: nioFormToInput(record), unstored };
}
