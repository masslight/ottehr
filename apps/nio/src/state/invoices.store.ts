import { DateTime } from 'luxon';
import { create } from 'zustand';
import { ChargeMasterService, getServiceById } from './services.store';

export interface ClinicLocation {
  id: string;
  name: string;
  address: string;
  phone: string;
  email: string;
}

export const CLINIC_LOCATIONS: Record<string, ClinicLocation> = {
  'austin-north': {
    id: 'austin-north',
    name: 'Random Docs — Austin North',
    address: '4801 Burnet Rd, Austin, TX 78756',
    phone: '(512) 555-0410',
    email: 'austin-north@randomdocs.com',
  },
  'south-lamar': {
    id: 'south-lamar',
    name: 'Random Docs — South Lamar',
    address: '2200 S Lamar Blvd, Austin, TX 78704',
    phone: '(512) 555-0420',
    email: 'south-lamar@randomdocs.com',
  },
  'round-rock': {
    id: 'round-rock',
    name: 'Random Docs — Round Rock',
    address: '110 N Interstate 35, Round Rock, TX 78681',
    phone: '(512) 555-0430',
    email: 'round-rock@randomdocs.com',
  },
};

export interface InvoiceVisit {
  id: string;
  patient: string;
  dateOfService: string; // ISO date
  serviceIds: string[]; // priced from the non-insurance charge master
}

export interface Invoice {
  id: string;
  number: string;
  issueDate: string; // ISO date
  dueDate: string; // ISO date
  status: 'paid' | 'unpaid';
  paidDate?: string; // ISO date, set when paid
  locationId: string;
  visits: InvoiceVisit[];
}

const daysFromNow = (days: number): string => DateTime.now().plus({ days }).toISODate();

const PRE_EMPLOYMENT = [
  'non-dot-physical',
  'rapid-5-panel-drug-screen',
  'visual-acuity-snellens-chart',
  'breath-alcohol',
];
const FITNESS = [
  'acoustic-reflex-testing',
  'non-dot-physical',
  'rapid-10-panel-drug-screen',
  'respirator-fit-test',
  'spirometry',
  'urinalysis',
  'visual-acuity-snellens-chart',
  'xray-chest-2-views',
];

// Mock invoices until the prototype talks to billing; dates are relative to today
// so the paid/unpaid/past-due mix stays demo-ready.
const DEFAULT_INVOICES: Invoice[] = [
  {
    id: 'inv-1044',
    number: 'INV-2026-1044',
    issueDate: daysFromNow(-6),
    dueDate: daysFromNow(24),
    status: 'unpaid',
    locationId: 'austin-north',
    visits: [
      {
        id: 'v-1044-1',
        patient: 'Lena Fox',
        dateOfService: daysFromNow(-9),
        serviceIds: ['respirator-fit-test', 'spirometry', 'urinalysis'],
      },
      {
        id: 'v-1044-2',
        patient: 'Marcus Lee',
        dateOfService: daysFromNow(-8),
        serviceIds: ['rapid-10-panel-drug-screen', 'non-dot-physical'],
      },
    ],
  },
  {
    id: 'inv-1043',
    number: 'INV-2026-1043',
    issueDate: daysFromNow(-20),
    dueDate: daysFromNow(10),
    status: 'unpaid',
    locationId: 'round-rock',
    visits: [
      { id: 'v-1043-1', patient: 'Colt Barrett', dateOfService: daysFromNow(-23), serviceIds: FITNESS },
      { id: 'v-1043-2', patient: 'Maria Gonzales', dateOfService: daysFromNow(-22), serviceIds: PRE_EMPLOYMENT },
      {
        id: 'v-1043-3',
        patient: 'Sam Whitaker',
        dateOfService: daysFromNow(-22),
        serviceIds: ['breath-alcohol', 'rapid-5-panel-drug-screen'],
      },
    ],
  },
  {
    id: 'inv-1042',
    number: 'INV-2026-1042',
    issueDate: daysFromNow(-35),
    dueDate: daysFromNow(-5),
    status: 'unpaid',
    locationId: 'south-lamar',
    visits: [
      { id: 'v-1042-1', patient: 'Priya Patel', dateOfService: daysFromNow(-37), serviceIds: PRE_EMPLOYMENT },
      {
        id: 'v-1042-2',
        patient: 'Jake Morrison',
        dateOfService: daysFromNow(-36),
        serviceIds: ['xray-chest-2-views', 'visual-acuity-snellens-chart'],
      },
    ],
  },
  {
    id: 'inv-1041',
    number: 'INV-2026-1041',
    issueDate: daysFromNow(-42),
    dueDate: daysFromNow(-12),
    status: 'unpaid',
    locationId: 'austin-north',
    visits: [{ id: 'v-1041-1', patient: 'Dana Brooks', dateOfService: daysFromNow(-44), serviceIds: FITNESS }],
  },
  {
    id: 'inv-1040',
    number: 'INV-2026-1040',
    issueDate: daysFromNow(-50),
    dueDate: daysFromNow(-20),
    status: 'paid',
    paidDate: daysFromNow(-24),
    locationId: 'round-rock',
    visits: [
      {
        id: 'v-1040-1',
        patient: 'Omar Haddad',
        dateOfService: daysFromNow(-52),
        serviceIds: ['rapid-10-panel-drug-screen', 'breath-alcohol'],
      },
      {
        id: 'v-1040-2',
        patient: 'Chris Young',
        dateOfService: daysFromNow(-51),
        serviceIds: ['non-dot-physical', 'visual-acuity-snellens-chart'],
      },
    ],
  },
  {
    id: 'inv-1039',
    number: 'INV-2026-1039',
    issueDate: daysFromNow(-65),
    dueDate: daysFromNow(-35),
    status: 'paid',
    paidDate: daysFromNow(-38),
    locationId: 'austin-north',
    visits: [{ id: 'v-1039-1', patient: 'Felicia Torres', dateOfService: daysFromNow(-67), serviceIds: FITNESS }],
  },
  {
    id: 'inv-1038',
    number: 'INV-2026-1038',
    issueDate: daysFromNow(-72),
    dueDate: daysFromNow(-42),
    status: 'paid',
    paidDate: daysFromNow(-40),
    locationId: 'south-lamar',
    visits: [
      {
        id: 'v-1038-1',
        patient: 'Greg Olsen',
        dateOfService: daysFromNow(-74),
        serviceIds: ['spirometry', 'acoustic-reflex-testing', 'urinalysis'],
      },
      { id: 'v-1038-2', patient: 'Nina Alvarez', dateOfService: daysFromNow(-73), serviceIds: PRE_EMPLOYMENT },
    ],
  },
  {
    id: 'inv-1037',
    number: 'INV-2026-1037',
    issueDate: daysFromNow(-100),
    dueDate: daysFromNow(-70),
    status: 'paid',
    paidDate: daysFromNow(-72),
    locationId: 'austin-north',
    visits: [
      {
        id: 'v-1037-1',
        patient: 'Walt Mason',
        dateOfService: daysFromNow(-102),
        serviceIds: ['non-dot-physical', 'rapid-5-panel-drug-screen'],
      },
    ],
  },
];

export const isPastDue = (invoice: Invoice): boolean =>
  invoice.status === 'unpaid' && DateTime.fromISO(invoice.dueDate) < DateTime.now().startOf('day');

export const formatInvoiceDate = (isoDate: string): string => DateTime.fromISO(isoDate).toFormat('MM/dd/yyyy');

export const formatInvoiceAmount = (amount: number): string =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);

export const visitServices = (visit: InvoiceVisit): ChargeMasterService[] =>
  visit.serviceIds.map(getServiceById).filter((service): service is ChargeMasterService => service !== undefined);

export const visitTotal = (visit: InvoiceVisit): number =>
  visitServices(visit).reduce((sum, service) => sum + service.amount, 0);

export const invoiceTotal = (invoice: Invoice): number =>
  invoice.visits.reduce((sum, visit) => sum + visitTotal(visit), 0);

export const invoiceLocation = (invoice: Invoice): ClinicLocation | undefined => CLINIC_LOCATIONS[invoice.locationId];

interface InvoicesState {
  invoices: Invoice[];
  markPaid: (id: string) => void;
}

// Prototype-only store: seeded with mock data.
export const useInvoicesStore = create<InvoicesState>()((set) => ({
  invoices: DEFAULT_INVOICES,
  markPaid: (id) =>
    set((state) => ({
      invoices: state.invoices.map((invoice) =>
        invoice.id === id ? { ...invoice, status: 'paid', paidDate: DateTime.now().toISODate() } : invoice
      ),
    })),
}));

export const useUnpaidInvoiceCount = (): number =>
  useInvoicesStore((state) => state.invoices.filter((invoice) => invoice.status === 'unpaid').length);
