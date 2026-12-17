import { DateTime } from 'luxon';
import { create } from 'zustand';
import { CoverageKey } from './billing.store';

export const VISIT_TYPE_LABELS = {
  'pre-employment': 'Pre-Employment',
  periodic: 'Periodic',
  random: 'Random',
  'reasonable-suspicion': 'Reasonable Suspicion',
  'workers-comp': 'Workers Compensation',
  'post-injury': 'Post-Injury',
  'medical-clearance': 'Medical Clearance',
  other: 'Other',
} as const;

export type VisitType = keyof typeof VISIT_TYPE_LABELS;

// The service category each visit type belongs to; a visit type can only be requested
// while the organization provides its category (Billing settings).
export const VISIT_TYPE_COVERAGE: Record<VisitType, CoverageKey> = {
  'pre-employment': 'occMedCoverage',
  periodic: 'occMedCoverage',
  random: 'occMedCoverage',
  'reasonable-suspicion': 'occMedCoverage',
  'workers-comp': 'workersCompCoverage',
  'post-injury': 'occMedCoverage',
  'medical-clearance': 'medicalClearanceCoverage',
  other: 'otherCoverage',
};

export const REQUEST_STATUS_LABELS = {
  draft: 'Draft',
  requested: 'Requested',
  scheduled: 'Scheduled',
  completed: 'Completed',
  expired: 'Expired',
  cancelled: 'Cancelled',
} as const;

export type RequestStatus = keyof typeof REQUEST_STATUS_LABELS;

export interface RequestDocument {
  id: string;
  name: string;
}

export interface VisitRequest {
  id: string;
  employeeName: string;
  employeeDob: string; // ISO date
  employeeNumber: string; // optional
  phone: string; // textable mobile number
  email: string;
  visitType: VisitType | '';
  locationId: string;
  requestDate: string; // ISO date; shown once the request leaves draft
  dueDate: string; // ISO date
  status: RequestStatus;
  // Appointment date for scheduled requests; completion date for completed ones.
  statusDate?: string; // ISO date
  protocolIds: string[];
  serviceIds: string[];
  notes: string;
  documents: RequestDocument[];
  // Set once the visit happened.
  visitId?: string;
}

const daysFromNow = (days: number): string => DateTime.now().plus({ days }).toISODate();

// Mock visit requests until the prototype talks to the backend; dates are relative
// to today so the status mix stays demo-ready.
const DEFAULT_REQUESTS: VisitRequest[] = [
  {
    id: 'req-1013',
    employeeName: 'Ruth Castillo',
    employeeDob: '1989-04-11',
    employeeNumber: 'HH-1031',
    phone: '(512) 555-0226',
    email: 'ruth.castillo@hornsandhooves.com',
    visitType: 'medical-clearance',
    locationId: 'austin-north',
    requestDate: daysFromNow(-1),
    dueDate: daysFromNow(14),
    status: 'requested',
    protocolIds: [],
    serviceIds: ['respirator-fit-test', 'spirometry'],
    notes: 'Needs medical clearance before respirator use.',
    documents: [],
  },
  {
    id: 'req-1012',
    employeeName: 'Tess Hollings',
    employeeDob: '1993-02-18',
    employeeNumber: 'HH-1042',
    phone: '(512) 555-0231',
    email: 'tess.hollings@hornsandhooves.com',
    visitType: 'pre-employment',
    locationId: 'austin-north',
    requestDate: daysFromNow(-1),
    dueDate: daysFromNow(13),
    status: 'draft',
    protocolIds: ['pre-employment-physical-testing'],
    serviceIds: [],
    notes: 'New ranch hand starting in two weeks.',
    documents: [],
  },
  {
    id: 'req-1011',
    employeeName: 'Marcus Lee',
    employeeDob: '1988-07-02',
    employeeNumber: 'HH-1017',
    phone: '(512) 555-0244',
    email: 'marcus.lee@hornsandhooves.com',
    visitType: 'random',
    locationId: 'round-rock',
    requestDate: daysFromNow(-2),
    dueDate: daysFromNow(5),
    status: 'requested',
    protocolIds: [],
    serviceIds: ['rapid-10-panel-drug-screen', 'breath-alcohol'],
    notes: '',
    documents: [],
  },
  {
    id: 'req-1010',
    employeeName: 'Lena Fox',
    employeeDob: '1991-11-30',
    employeeNumber: 'HH-1029',
    phone: '(512) 555-0219',
    email: 'lena.fox@hornsandhooves.com',
    visitType: 'periodic',
    locationId: 'austin-north',
    requestDate: daysFromNow(-4),
    dueDate: daysFromNow(10),
    status: 'scheduled',
    statusDate: daysFromNow(6),
    protocolIds: ['pre-employment-fitness-physical-testing'],
    serviceIds: [],
    notes: '',
    documents: [],
  },
  {
    id: 'req-1009',
    employeeName: 'Colt Barrett',
    employeeDob: '1985-05-14',
    employeeNumber: 'HH-1003',
    phone: '(737) 555-0205',
    email: 'colt.barrett@hornsandhooves.com',
    visitType: 'workers-comp',
    locationId: 'south-lamar',
    requestDate: daysFromNow(-8),
    dueDate: daysFromNow(2),
    status: 'scheduled',
    statusDate: daysFromNow(1),
    protocolIds: [],
    serviceIds: ['non-dot-physical', 'xray-chest-2-views'],
    notes: 'Follow-up after forklift incident claim #WC-2291.',
    documents: [{ id: 'doc-1', name: 'wc-claim-2291.pdf' }],
  },
  {
    id: 'req-1008',
    employeeName: 'Priya Patel',
    employeeDob: '1996-09-09',
    employeeNumber: 'HH-1036',
    phone: '(512) 555-0263',
    email: 'priya.patel@hornsandhooves.com',
    visitType: 'reasonable-suspicion',
    locationId: 'south-lamar',
    requestDate: daysFromNow(-10),
    dueDate: daysFromNow(-3),
    status: 'expired',
    protocolIds: [],
    serviceIds: ['rapid-10-panel-drug-screen', 'breath-alcohol'],
    notes: '',
    documents: [],
  },
  {
    id: 'req-1007',
    employeeName: 'Sam Whitaker',
    employeeDob: '1990-01-25',
    employeeNumber: 'HH-1021',
    phone: '(737) 555-0288',
    email: 'sam.whitaker@hornsandhooves.com',
    visitType: 'post-injury',
    locationId: 'round-rock',
    requestDate: daysFromNow(-15),
    dueDate: daysFromNow(-2),
    status: 'completed',
    statusDate: daysFromNow(-5),
    protocolIds: [],
    serviceIds: ['non-dot-physical'],
    notes: '',
    documents: [{ id: 'doc-3', name: 'injury-report.pdf' }],
    visitId: 'visit-7731',
  },
  {
    id: 'req-1006',
    employeeName: 'Maria Gonzales',
    employeeDob: '1994-03-07',
    employeeNumber: 'HH-1034',
    phone: '(512) 555-0252',
    email: 'maria.gonzales@hornsandhooves.com',
    visitType: 'pre-employment',
    locationId: 'round-rock',
    requestDate: daysFromNow(-22),
    dueDate: daysFromNow(-8),
    status: 'completed',
    statusDate: daysFromNow(-10),
    protocolIds: ['pre-employment-physical-testing'],
    serviceIds: [],
    notes: '',
    documents: [],
    visitId: 'visit-7718',
  },
  {
    id: 'req-1005',
    employeeName: 'Omar Haddad',
    employeeDob: '1987-12-12',
    employeeNumber: 'HH-1011',
    phone: '(512) 555-0277',
    email: 'omar.haddad@hornsandhooves.com',
    visitType: 'random',
    locationId: 'austin-north',
    requestDate: daysFromNow(-28),
    dueDate: daysFromNow(-14),
    status: 'completed',
    statusDate: daysFromNow(-16),
    protocolIds: [],
    serviceIds: ['rapid-10-panel-drug-screen', 'breath-alcohol'],
    notes: '',
    documents: [],
    visitId: 'visit-7694',
  },
  {
    id: 'req-1004',
    employeeName: 'Dana Brooks',
    employeeDob: '1992-06-21',
    employeeNumber: 'HH-1026',
    phone: '(512) 555-0296',
    email: 'dana.brooks@hornsandhooves.com',
    visitType: 'periodic',
    locationId: 'austin-north',
    requestDate: daysFromNow(-30),
    dueDate: daysFromNow(-16),
    status: 'expired',
    protocolIds: ['pre-employment-fitness-physical-testing'],
    serviceIds: [],
    notes: '',
    documents: [],
  },
  {
    id: 'req-1003',
    employeeName: 'Jake Morrison',
    employeeDob: '1983-08-16',
    employeeNumber: 'HH-1008',
    phone: '(737) 555-0214',
    email: 'jake.morrison@hornsandhooves.com',
    visitType: 'post-injury',
    locationId: 'south-lamar',
    requestDate: daysFromNow(-3),
    dueDate: daysFromNow(7),
    status: 'requested',
    protocolIds: [],
    serviceIds: ['non-dot-physical'],
    notes: 'Cleared by ER, needs return-to-work evaluation.',
    documents: [{ id: 'doc-2', name: 'er-discharge-summary.pdf' }],
  },
  {
    id: 'req-1002',
    employeeName: 'Nina Alvarez',
    employeeDob: '1995-10-05',
    employeeNumber: 'HH-1038',
    phone: '(512) 555-0239',
    email: 'nina.alvarez@hornsandhooves.com',
    visitType: 'periodic',
    locationId: 'south-lamar',
    requestDate: daysFromNow(-12),
    dueDate: daysFromNow(4),
    status: 'cancelled',
    protocolIds: ['pre-employment-fitness-physical-testing'],
    serviceIds: [],
    notes: 'Employee on leave; request withdrawn.',
    documents: [],
  },
];

export const formatRequestDate = (isoDate: string): string => DateTime.fromISO(isoDate).toFormat('MM/dd/yyyy');

interface RequestsState {
  requests: VisitRequest[];
  addRequest: (request: Omit<VisitRequest, 'id'>) => string;
  updateRequest: (id: string, updates: Partial<Omit<VisitRequest, 'id'>>) => void;
}

// Prototype-only store: seeded with mock data, edits live for the session.
export const useRequestsStore = create<RequestsState>()((set) => ({
  requests: DEFAULT_REQUESTS,
  addRequest: (request) => {
    const id = crypto.randomUUID();
    set((state) => ({ requests: [{ ...request, id }, ...state.requests] }));
    return id;
  },
  updateRequest: (id, updates) =>
    set((state) => ({
      requests: state.requests.map((request) => (request.id === id ? { ...request, ...updates } : request)),
    })),
}));
