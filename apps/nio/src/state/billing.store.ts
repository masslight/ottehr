import { EXAMPLE_TPAS } from 'utils/lib/types/data/billing/example-tpas';
import { create } from 'zustand';

export type PayerKind = 'organization' | 'insurance' | 'tpa' | 'patient';
export type DeliveryMethod = 'electronic' | 'fax' | 'mail';

// Marks a TPA that is not in the list and was entered by the organization.
export const CUSTOM_TPA_ID = 'custom';

export interface CustomTpa {
  name: string;
  contactName: string; // optional
  phone: string; // optional
  address: string; // optional
}

const EMPTY_CUSTOM_TPA: CustomTpa = { name: '', contactName: '', phone: '', address: '' };

export interface CoverageConfig {
  // Whether the organization provides this category of services at all.
  offered: boolean;
  payerKind: PayerKind;
  insuranceId: string; // when payerKind === 'insurance'
  tpaId: string; // when payerKind === 'tpa'; CUSTOM_TPA_ID when entered by hand
  customTpa: CustomTpa; // when tpaId === CUSTOM_TPA_ID
  // Organization coverage always delivers electronically (configured in Invoice Delivery).
  deliveryMethod: DeliveryMethod;
  deliveryContact: string; // email / fax number / mailing address for TPA payers
}

export interface InsurancePayer {
  id: string;
  name: string;
  payerId: string; // clearinghouse payer id, shown after the name like the billing app's payer search
}

// Mock of the Oystehr insurance payer list searched by the billing app's payer picker.
export const INSURANCE_PAYERS: InsurancePayer[] = [
  { id: 'ins-texas-mutual', name: 'Texas Mutual Insurance Company', payerId: 'TXMUT' },
  { id: 'ins-zenith', name: 'Zenith Insurance Company', payerId: 'ZNITH' },
  { id: 'ins-service-lloyds', name: 'Service Lloyds Insurance Company', payerId: 'SVLLD' },
  { id: 'ins-hartford', name: 'The Hartford', payerId: '19062' },
  { id: 'ins-travelers', name: 'Travelers Indemnity Company', payerId: '25666' },
  { id: 'ins-chubb', name: 'Chubb Limited', payerId: '43257' },
  { id: 'ins-liberty-mutual', name: 'Liberty Mutual Insurance', payerId: '33600' },
  { id: 'ins-aig', name: 'AIG Property Casualty', payerId: '26883' },
  { id: 'ins-berkshire', name: 'Berkshire Hathaway Homestate Companies', payerId: 'BHHC1' },
  { id: 'ins-state-fund', name: 'Texas State Workers Compensation Fund', payerId: 'TXSWC' },
  { id: 'ins-amtrust', name: 'AmTrust North America', payerId: 'AMTNA' },
  { id: 'ins-employers', name: 'EMPLOYERS Insurance Group', payerId: 'EIG01' },
];

// The same example TPAs the billing and clinical apps list.
export const TPA_ORGANIZATIONS = EXAMPLE_TPAS;

export interface CardPaymentMethod {
  id: string;
  kind: 'card';
  name: string;
  number: string;
  exp: string;
  cvc: string;
}

export interface AchPaymentMethod {
  id: string;
  kind: 'ach';
  accountHolder: string;
  routing: string;
  account: string;
}

export type PaymentMethod = CardPaymentMethod | AchPaymentMethod;

export const lastFour = (value: string): string => value.replace(/\D/g, '').slice(-4);

export const paymentMethodLabel = (method: PaymentMethod): string =>
  method.kind === 'card'
    ? `Card •••• ${lastFour(method.number)} (exp ${method.exp})`
    : `Bank account •••• ${lastFour(method.account)}`;

export type CoverageKey = 'workersCompCoverage' | 'occMedCoverage' | 'medicalClearanceCoverage' | 'otherCoverage';

// Who pays for each service category and how they receive invoices.
export interface BillingSettings extends Record<CoverageKey, CoverageConfig> {
  // Automatically pay invoices on their due date using the default payment method.
  autoPayEnabled: boolean;
  // Electronic delivery is mandatory.
  electronicRecipient: string;
  electronicEmail: string;
  faxEnabled: boolean;
  faxRecipient: string;
  faxNumber: string;
  mailEnabled: boolean;
  mailAttn: string;
  mailStreet: string;
  mailCity: string;
  mailState: string;
  mailZip: string;
}

interface BillingState extends BillingSettings {
  updateSettings: (settings: BillingSettings) => void;
  // Saved payment methods; any number of cards and bank accounts, one of them default.
  paymentMethods: PaymentMethod[];
  defaultPaymentMethodId: string;
  addPaymentMethod: (method: Omit<CardPaymentMethod, 'id'> | Omit<AchPaymentMethod, 'id'>) => void;
  removePaymentMethod: (id: string) => void;
  setDefaultPaymentMethod: (id: string) => void;
}

// Prototype-only store: seeded with mock data, edits live for the session.
export const useBillingStore = create<BillingState>()((set) => ({
  autoPayEnabled: false,
  electronicRecipient: 'Horns & Hooves — Accounts Payable',
  electronicEmail: 'ap@hornsandhooves.com',
  faxEnabled: false,
  faxRecipient: 'Horns & Hooves — Accounts Payable',
  faxNumber: '(512) 555-0148',
  mailEnabled: false,
  mailAttn: 'ATTN: Accounts Payable',
  mailStreet: '4215 Longhorn Trail, Suite 210',
  mailCity: 'Austin',
  mailState: 'TX',
  mailZip: '78745',
  workersCompCoverage: {
    offered: true,
    payerKind: 'insurance',
    insuranceId: 'ins-texas-mutual',
    tpaId: '',
    customTpa: EMPTY_CUSTOM_TPA,
    // Insurance coverage submits claims — no invoicing; delivery fields are unused.
    deliveryMethod: 'electronic',
    deliveryContact: '',
  },
  occMedCoverage: {
    offered: true,
    payerKind: 'organization',
    insuranceId: '',
    tpaId: '',
    customTpa: EMPTY_CUSTOM_TPA,
    deliveryMethod: 'electronic',
    deliveryContact: '',
  },
  medicalClearanceCoverage: {
    offered: true,
    payerKind: 'organization',
    insuranceId: '',
    tpaId: '',
    customTpa: EMPTY_CUSTOM_TPA,
    deliveryMethod: 'electronic',
    deliveryContact: '',
  },
  otherCoverage: {
    offered: true,
    payerKind: 'organization',
    insuranceId: '',
    tpaId: '',
    customTpa: EMPTY_CUSTOM_TPA,
    deliveryMethod: 'electronic',
    deliveryContact: '',
  },
  updateSettings: (settings) => set(settings),
  paymentMethods: [
    {
      id: 'pm-card-1',
      kind: 'card',
      name: 'Horns & Hooves LLC',
      number: '4242 4242 4242 4242',
      exp: '12/27',
      cvc: '123',
    },
    { id: 'pm-ach-1', kind: 'ach', accountHolder: 'Horns & Hooves LLC', routing: '111000025', account: '000123456789' },
  ],
  defaultPaymentMethodId: 'pm-card-1',
  addPaymentMethod: (method) =>
    set((state) => {
      const id = crypto.randomUUID();
      return {
        paymentMethods: [...state.paymentMethods, { ...method, id } as PaymentMethod],
        // The first method added becomes the default.
        defaultPaymentMethodId: state.defaultPaymentMethodId || id,
      };
    }),
  removePaymentMethod: (id) =>
    set((state) => {
      const paymentMethods = state.paymentMethods.filter((method) => method.id !== id);
      return {
        paymentMethods,
        defaultPaymentMethodId:
          state.defaultPaymentMethodId === id ? paymentMethods[0]?.id ?? '' : state.defaultPaymentMethodId,
      };
    }),
  setDefaultPaymentMethod: (id) => set({ defaultPaymentMethodId: id }),
}));
