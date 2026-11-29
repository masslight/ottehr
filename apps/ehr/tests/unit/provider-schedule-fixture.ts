import {
  GetProviderScheduleViewResponse,
  ProviderScheduleGroup,
  ProviderScheduleItem,
  ProviderScheduleVisit,
} from 'utils/lib/types/api/schedules/provider-schedule';

/** Made-up Schedule page data for Thu, Nov 19 2026 at two offices (America/Chicago, CST = -06:00). */
export const FIXTURE_DATE = '2026-11-19';
export const NORTHSIDE = '11111111-1111-4111-8111-111111111111';
export const RIVERSIDE = '22222222-2222-4222-8222-222222222222';
export const LIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const NAIR = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const ORTEGA = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const WHITAKER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
export const SICK_SERVICE = { id: 'svc-sick', name: 'Sick visit', abbreviation: 'SV' };
export const WELL_SERVICE = { id: 'svc-well', name: 'Well visit', abbreviation: 'WV' };

const at = (time: string): string => `${FIXTURE_DATE}T${time}:00-06:00`;

export const visit = (
  id: string,
  patientName: string,
  time: string,
  lengthMinutes: number,
  extra: Partial<ProviderScheduleVisit> = {}
): ProviderScheduleVisit => ({
  appointmentId: id,
  patientId: `patient-${id}`,
  patientName,
  start: at(time),
  lengthMinutes,
  status: 'pending',
  serviceCategoryCode: 'sick-visit',
  serviceAbbreviation: 'SV',
  ...extra,
});

const normalWeek = (ranges: { start: string; end: string }[]): ProviderScheduleItem['normalWeek'] => ({
  monday: ranges,
  tuesday: ranges,
  wednesday: ranges,
  thursday: ranges,
  friday: ranges,
  saturday: [],
  sunday: [],
});

const schedule = (
  scheduleId: string,
  locationId: string,
  ranges: { start: string; end: string }[],
  extra: Partial<ProviderScheduleItem> = {},
  dayExtra: Partial<ProviderScheduleItem['days'][number]> = {}
): ProviderScheduleItem => ({
  scheduleId,
  practitionerRoleId: `role-${scheduleId}`,
  locationId,
  locationName: locationId === NORTHSIDE ? 'Northside' : 'Riverside',
  allServices: true,
  services: [],
  timezone: 'America/Chicago',
  normalWeek: normalWeek(ranges),
  days: [{ date: FIXTURE_DATE, ranges, changed: false, visits: [], ...dayExtra }],
  ...extra,
});

export const LIN_HOURS = [
  { start: '08:30', end: '12:00' },
  { start: '13:50', end: '16:30' },
];

export const fixtureResponse = (): GetProviderScheduleViewResponse => ({
  providers: [
    {
      practitionerId: LIN,
      name: 'Avery Lin',
      schedules: [
        schedule(
          '11111111-0000-4000-8000-000000000001',
          NORTHSIDE,
          LIN_HOURS,
          {},
          {
            visits: [
              visit('v1', 'Noah Diaz', '09:40', 10, { reasonForVisit: 'Ear pain', status: 'arrived' }),
              visit('v2', 'Leo Park', '09:40', 10, { reasonForVisit: 'Cough' }),
              visit('v3', 'Mia Chen', '10:00', 20, { reasonForVisit: 'Fever' }),
            ],
          }
        ),
      ],
    },
    {
      practitionerId: NAIR,
      name: 'Priya Nair',
      schedules: [
        schedule('11111111-0000-4000-8000-000000000002', NORTHSIDE, [{ start: '08:00', end: '12:00' }], {
          displayName: 'Sick + follow-up',
          allServices: false,
          services: [SICK_SERVICE],
        }),
        schedule(
          '11111111-0000-4000-8000-000000000003',
          NORTHSIDE,
          [
            { start: '08:00', end: '12:00' },
            { start: '13:00', end: '17:00' },
          ],
          { displayName: 'Well', allServices: false, services: [WELL_SERVICE] }
        ),
      ],
    },
    {
      practitionerId: ORTEGA,
      name: 'Marcus Ortega',
      schedules: [
        schedule(
          '11111111-0000-4000-8000-000000000004',
          NORTHSIDE,
          [{ start: '08:30', end: '12:00' }],
          {},
          { changed: true }
        ),
        schedule('11111111-0000-4000-8000-000000000005', RIVERSIDE, [{ start: '13:00', end: '17:00' }]),
      ],
    },
    {
      practitionerId: WHITAKER,
      name: 'Sam Whitaker',
      schedules: [schedule('11111111-0000-4000-8000-000000000006', NORTHSIDE, [], {}, { closed: 'closed-date' })],
    },
  ],
  groups: [],
});

export const LAB_GROUP = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
export const PEDS_GROUP = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
export const LAB_SERVICE = { id: 'svc-lab', name: 'Lab draw', abbreviation: 'LB' };

/** "Lab" owns a schedule that takes 2 visits at a time; "Pediatrics group" pools Lin and Nair. */
export const fixtureGroups = (): ProviderScheduleGroup[] => [
  {
    groupId: LAB_GROUP,
    name: 'Lab',
    strategy: 'owns',
    schedules: [
      {
        ...schedule(
          '11111111-0000-4000-8000-000000000007',
          NORTHSIDE,
          [{ start: '08:00', end: '12:00' }],
          { allServices: false, services: [LAB_SERVICE] },
          {
            capacity: [{ start: '08:00', end: '12:00', count: 2 }],
            visits: [
              visit('l1', 'Ava Brooks', '09:00', 10, { serviceCategoryCode: 'lab-draw', serviceAbbreviation: 'LB' }),
              visit('l2', 'Eli Stone', '09:00', 10, { serviceCategoryCode: 'lab-draw', serviceAbbreviation: 'LB' }),
              visit('l3', 'Zoe Kim', '09:00', 10, { serviceCategoryCode: 'lab-draw', serviceAbbreviation: 'LB' }),
            ],
          }
        ),
        practitionerRoleId: undefined,
      },
    ],
    memberPractitionerIds: [],
  },
  {
    groupId: PEDS_GROUP,
    name: 'Pediatrics group',
    strategy: 'pools-providers',
    schedules: [],
    memberPractitionerIds: [LIN, NAIR],
  },
];
