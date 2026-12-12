import { create } from 'zustand';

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
  // Both payment methods can be entered; the selected one is the default.
  defaultPaymentMethod: 'card' | 'ach';
  cardName: string;
  cardNumber: string;
  cardExp: string;
  cardCvc: string;
  achAccountHolder: string;
  achRouting: string;
  achAccount: string;
}

interface BillingState extends BillingSettings {
  updateSettings: (settings: BillingSettings) => void;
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
  defaultPaymentMethod: 'card',
  cardName: 'Horns & Hooves LLC',
  cardNumber: '4242 4242 4242 4242',
  cardExp: '12/27',
  cardCvc: '123',
  achAccountHolder: 'Horns & Hooves LLC',
  achRouting: '',
  achAccount: '',
  updateSettings: (settings) => set(settings),
}));
