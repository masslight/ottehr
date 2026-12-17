import { DateTime } from 'luxon';
import { create } from 'zustand';
import { VisitType } from './requests.store';

export interface VisitDocument {
  id: string;
  name: string;
}

export interface Visit {
  id: string;
  requestId?: string;
  employeeName: string;
  employeeDob: string; // ISO date
  employeeNumber: string;
  phone: string;
  email: string;
  visitType: VisitType;
  locationId: string;
  visitDate: string; // ISO date
  postVisitDocuments: VisitDocument[];
  providerNotes: string;
  archived: boolean;
}

const daysFromNow = (days: number): string => DateTime.now().plus({ days }).toISODate();

// Mock visits until the prototype talks to the backend; dates are relative to today.
const DEFAULT_VISITS: Visit[] = [
  {
    id: 'visit-7731',
    requestId: 'req-1007',
    employeeName: 'Sam Whitaker',
    employeeDob: '1990-01-25',
    employeeNumber: 'HH-1021',
    phone: '(737) 555-0288',
    email: 'sam.whitaker@hornsandhooves.com',
    visitType: 'post-injury',
    locationId: 'round-rock',
    visitDate: daysFromNow(-5),
    postVisitDocuments: [
      { id: 'pvd-1', name: 'return-to-work-clearance.pdf' },
      { id: 'pvd-2', name: 'visit-summary.pdf' },
    ],
    providerNotes:
      'Examined post-injury per organization request. Range of motion fully restored; no residual tenderness. Cleared for full duty effective immediately.',
    archived: false,
  },
  {
    id: 'visit-7718',
    requestId: 'req-1006',
    employeeName: 'Maria Gonzales',
    employeeDob: '1994-03-07',
    employeeNumber: 'HH-1034',
    phone: '(512) 555-0252',
    email: 'maria.gonzales@hornsandhooves.com',
    visitType: 'pre-employment',
    locationId: 'round-rock',
    visitDate: daysFromNow(-10),
    postVisitDocuments: [{ id: 'pvd-3', name: 'pre-employment-results.pdf' }],
    providerNotes: 'All pre-employment screenings within normal limits. Cleared to start work.',
    archived: false,
  },
  {
    id: 'visit-7694',
    requestId: 'req-1005',
    employeeName: 'Omar Haddad',
    employeeDob: '1987-12-12',
    employeeNumber: 'HH-1011',
    phone: '(512) 555-0277',
    email: 'omar.haddad@hornsandhooves.com',
    visitType: 'random',
    locationId: 'austin-north',
    visitDate: daysFromNow(-16),
    postVisitDocuments: [{ id: 'pvd-4', name: 'drug-screen-results.pdf' }],
    providerNotes: '10-panel drug screen and breath alcohol both negative.',
    archived: false,
  },
  {
    id: 'visit-7512',
    employeeName: 'Walt Mason',
    employeeDob: '1981-04-02',
    employeeNumber: 'HH-1002',
    phone: '(512) 555-0204',
    email: 'walt.mason@hornsandhooves.com',
    visitType: 'pre-employment',
    locationId: 'austin-north',
    visitDate: daysFromNow(-100),
    postVisitDocuments: [{ id: 'pvd-5', name: 'pre-employment-results.pdf' }],
    providerNotes: 'Pre-employment physical and 5-panel screen unremarkable. Cleared to start work.',
    archived: true,
  },
  {
    id: 'visit-7488',
    employeeName: 'Greg Olsen',
    employeeDob: '1979-09-17',
    employeeNumber: 'HH-1001',
    phone: '(512) 555-0202',
    email: 'greg.olsen@hornsandhooves.com',
    visitType: 'periodic',
    locationId: 'south-lamar',
    visitDate: daysFromNow(-110),
    postVisitDocuments: [
      { id: 'pvd-6', name: 'audiogram-results.pdf' },
      { id: 'pvd-7', name: 'visit-summary.pdf' },
    ],
    providerNotes: 'Annual surveillance exam. Mild threshold shift on audiogram; recheck in 12 months.',
    archived: true,
  },
];

export const formatVisitDate = (isoDate: string): string => DateTime.fromISO(isoDate).toFormat('MM/dd/yyyy');

interface VisitsState {
  visits: Visit[];
  setArchived: (id: string, archived: boolean) => void;
}

// Prototype-only store: seeded with mock data, edits live for the session.
export const useVisitsStore = create<VisitsState>()((set) => ({
  visits: DEFAULT_VISITS,
  setArchived: (id, archived) =>
    set((state) => ({
      visits: state.visits.map((visit) => (visit.id === id ? { ...visit, archived } : visit)),
    })),
}));
