import { create } from 'zustand';

export type PayerKind = 'employer' | 'insurance' | 'tpa';
export type DeliveryMethod = 'electronic' | 'fax' | 'mail';

export interface CoverageConfig {
  payerKind: PayerKind;
  insuranceId: string; // when payerKind === 'insurance'
  tpaId: string; // when payerKind === 'tpa'
  // Employer coverage always delivers electronically (configured in Invoice Delivery).
  deliveryMethod: DeliveryMethod;
  deliveryContact: string; // email / fax number / mailing address for non-employer payers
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

export interface TpaOrganization {
  id: string;
  name: string;
}

// Mock of the localized non-insurance organizations usable as TPAs (excludes the employer).
export const TPA_ORGANIZATIONS: TpaOrganization[] = [
  { id: 'tpa-corvel', name: 'CorVel Corporation' },
  { id: 'tpa-sedgwick', name: 'Sedgwick Claims Management Services' },
  { id: 'tpa-gallagher', name: 'Gallagher Bassett Services' },
];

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

export interface BillingSettings {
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
  // Who pays for each service category and how they receive invoices.
  workersCompCoverage: CoverageConfig;
  occMedCoverage: CoverageConfig;
  otherCoverage: CoverageConfig;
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
    payerKind: 'insurance',
    insuranceId: 'ins-texas-mutual',
    tpaId: '',
    // Insurance coverage submits claims — no invoicing; delivery fields are unused.
    deliveryMethod: 'electronic',
    deliveryContact: '',
  },
  occMedCoverage: {
    payerKind: 'employer',
    insuranceId: '',
    tpaId: '',
    deliveryMethod: 'electronic',
    deliveryContact: '',
  },
  otherCoverage: {
    payerKind: 'employer',
    insuranceId: '',
    tpaId: '',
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
