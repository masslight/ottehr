import { useQuery } from '@tanstack/react-query';
import { Appointment } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { useApiClients } from 'src/hooks/useAppClients';
import {
  EXAMPLE_REQUEST_TAG_SYSTEM,
  EXAMPLE_REQUESTS,
  ExampleRequest,
  ExampleRequestId,
} from 'utils/lib/types/data/billing/example-requests';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type RequestedServiceKind = 'test' | 'medication' | 'procedure';

export interface RequestedService {
  id: ServiceId;
  /** Where the service goes on the chart when it has no mapping (Admin > Billing > Requests Mappings). */
  kind: RequestedServiceKind;
  code: string;
  display: string;
  amount: number;
}

/** The built-in example below, which the sample requests are priced from. */
export const EXAMPLE_CHARGE_MASTER = {
  id: 'example-horns-and-hooves',
  name: 'Horns & Hooves Charge Master (example)',
};

// Example of an employer's charge master (the portal prototype lists the same services and
// prices) until requests and prices come from the backend. The CPT codes are placeholders.
const CHARGE_MASTER = {
  'acoustic-reflex-testing': {
    kind: 'procedure',
    code: '92568',
    display: 'Acoustic reflex testing',
    amount: 55,
  },
  'audiogram-annual': { kind: 'procedure', code: '92552', display: 'Audiogram, annual', amount: 75 },
  'breath-alcohol': { kind: 'test', code: '82075', display: 'Breath alcohol', amount: 45 },
  'ekg-12-lead': { kind: 'procedure', code: '93000', display: 'EKG, 12 lead with interpretation', amount: 95 },
  'non-dot-physical': { kind: 'procedure', code: '99455', display: 'Non-DOT physical', amount: 125 },
  'rapid-10-panel-drug-screen': {
    kind: 'test',
    code: '80305',
    display: 'Rapid 10 panel in-house drug screen',
    amount: 65,
  },
  'rapid-5-panel-drug-screen': {
    kind: 'test',
    code: '80305',
    display: 'Rapid 5 panel in-house drug screen',
    amount: 50,
  },
  'respirator-fit-test': { kind: 'procedure', code: '94799', display: 'Respirator fit test', amount: 60 },
  spirometry: { kind: 'procedure', code: '94010', display: 'Spirometry', amount: 75 },
  'tb-skin-test-ppd': { kind: 'test', code: '86580', display: 'TB skin test (PPD)', amount: 35 },
  'tdap-vaccine': { kind: 'medication', code: '90715', display: 'Tetanus-diphtheria (Tdap) vaccine', amount: 55 },
  urinalysis: { kind: 'test', code: '81002', display: 'Urinalysis', amount: 25 },
  'visual-acuity-snellens-chart': {
    kind: 'procedure',
    code: '99173',
    display: "Visual acuity, Snellen's chart",
    amount: 20,
  },
  'xray-chest-2-views': { kind: 'test', code: '71046', display: 'X-ray, chest, 2 views', amount: 110 },
} as const satisfies Record<string, Omit<RequestedService, 'id'>>;

export type ServiceId = keyof typeof CHARGE_MASTER;

export const REQUESTABLE_SERVICES: RequestedService[] = Object.entries(CHARGE_MASTER).map(([id, service]) => ({
  id: id as ServiceId,
  ...service,
}));

export interface RequestedProtocol {
  name: string;
  serviceIds: ServiceId[];
}

interface RequestDetails {
  requestedDaysAgo: number;
  dueInDays: number;
  protocols: RequestedProtocol[];
  /** Services requested on top of the protocols. */
  serviceIds: ServiceId[];
  notes: string;
}

export type RequestedVisit = ExampleRequest & RequestDetails;

// Dates are relative to today.
const REQUEST_DETAILS: Record<ExampleRequestId, RequestDetails> = {
  'req-1012': {
    requestedDaysAgo: 1,
    dueInDays: 13,
    protocols: [
      {
        name: 'Pre-Employment Physical & Testing',
        serviceIds: ['non-dot-physical', 'visual-acuity-snellens-chart', 'rapid-5-panel-drug-screen', 'breath-alcohol'],
      },
    ],
    serviceIds: [],
    notes: 'New ranch hand starting in two weeks.',
  },
  'req-1011': {
    requestedDaysAgo: 2,
    dueInDays: 5,
    protocols: [],
    serviceIds: ['rapid-10-panel-drug-screen', 'breath-alcohol'],
    notes: '',
  },
  'req-1010': {
    requestedDaysAgo: 4,
    dueInDays: 10,
    protocols: [
      {
        name: 'Pre-Employment Fitness Physical & Testing',
        serviceIds: [
          'non-dot-physical',
          'acoustic-reflex-testing',
          'respirator-fit-test',
          'spirometry',
          'visual-acuity-snellens-chart',
          'rapid-10-panel-drug-screen',
          'urinalysis',
          'xray-chest-2-views',
        ],
      },
    ],
    serviceIds: ['audiogram-annual'],
    notes: 'Annual fitness exam.',
  },
  'req-1003': {
    requestedDaysAgo: 3,
    dueInDays: 7,
    protocols: [],
    serviceIds: ['non-dot-physical', 'tdap-vaccine'],
    notes: 'Cleared by ER, needs return-to-work evaluation.',
  },
};

const REQUESTED_VISITS: RequestedVisit[] = EXAMPLE_REQUESTS.map((request) => ({
  ...request,
  ...REQUEST_DETAILS[request.id],
}));

export const getRequestedVisit = (id: string | undefined): RequestedVisit | undefined =>
  REQUESTED_VISITS.find((request) => request.id === id);

export const getRequestedServices = (request: RequestedVisit): RequestedService[] =>
  [...new Set([...request.protocols.flatMap(({ serviceIds }) => serviceIds), ...request.serviceIds])].map((id) => ({
    id,
    ...CHARGE_MASTER[id],
  }));

export const getServiceName = (id: ServiceId): string => CHARGE_MASTER[id].display;

/** A date relative to today, as the sample requests keep theirs. */
export const formatDaysFromNow = (days: number): string => DateTime.now().plus({ days }).toFormat('MM/dd/yyyy');

export const formatServiceAmount = (amount: number): string =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);

/** A test or medication put on the visit, and the requested service it came from. */
export interface RequestedItem {
  name: string;
  serviceId: ServiceId;
}

interface Arrival {
  requestId: string;
  encounterId: string;
  arrivedOn: string; // ISO date
  /** Names as resolved on arrival, so later mapping changes don't alter a visit in progress. */
  tests: RequestedItem[];
  medications: RequestedItem[];
}

interface RequestedVisitsState {
  arrivals: Arrival[];
  addArrival: (arrival: Omit<Arrival, 'arrivedOn'>) => void;
}

// Prototype-only store: remembers, in this browser, which visit each request became. Holds no
// patient details.
export const useRequestedVisitsStore = create<RequestedVisitsState>()(
  persist(
    (set) => ({
      arrivals: [],
      addArrival: (arrival) =>
        set((state) => ({
          arrivals: [...state.arrivals, { ...arrival, arrivedOn: DateTime.now().toISODate() }],
        })),
    }),
    { name: 'prototype.requestedVisits' }
  )
);

/** The request an appointment was booked from in the patient portal. */
export const getRequestOfAppointment = (appointment: Appointment): RequestedVisit | undefined =>
  getRequestedVisit(appointment.meta?.tag?.find(({ system }) => system === EXAMPLE_REQUEST_TAG_SYSTEM)?.code);

/** Requests whose patients booked a visit, today or later, in the patient portal. */
const useBookedRequestIds = (): string[] => {
  const { oystehr } = useApiClients();
  const { data } = useQuery({
    queryKey: ['booked-requests'],
    queryFn: async () => {
      const appointments = (
        await oystehr!.fhir.search<Appointment>({
          resourceType: 'Appointment',
          params: [
            { name: '_tag', value: `${EXAMPLE_REQUEST_TAG_SYSTEM}|` },
            { name: 'date', value: `ge${DateTime.now().startOf('day').toUTC().toISO()}` },
            { name: 'status', value: 'proposed,pending,booked,arrived,checked-in,fulfilled' },
          ],
        })
      ).unbundle();
      return appointments.flatMap((appointment) => getRequestOfAppointment(appointment)?.id ?? []);
    },
    enabled: !!oystehr,
    refetchInterval: 30_000,
  });
  return data ?? [];
};

/** Requests still waiting for a visit. The samples come back the next day so the demo can be repeated. */
export const useRequestedVisits = (serviceCategories: string[]): RequestedVisit[] => {
  const arrivals = useRequestedVisitsStore((state) => state.arrivals);
  const bookedRequestIds = useBookedRequestIds();
  const today = DateTime.now().toISODate();
  return REQUESTED_VISITS.filter(
    (request) =>
      (serviceCategories.length === 0 || serviceCategories.includes(request.serviceCategory)) &&
      !bookedRequestIds.includes(request.id) &&
      !arrivals.some((arrival) => arrival.requestId === request.id && arrival.arrivedOn === today)
  );
};

export type VisitRequest = Pick<Arrival, 'tests' | 'medications'> & { request: RequestedVisit };

/** The request a visit came from, when it was started from the Requested tab or booked from a request. */
export const useVisitRequest = (encounterId: string | undefined): VisitRequest | undefined => {
  const arrival = useRequestedVisitsStore((state) => state.arrivals.find((item) => item.encounterId === encounterId));
  const request = getRequestedVisit(arrival?.requestId);
  return arrival && request ? { request, tests: arrival.tests, medications: arrival.medications } : undefined;
};
