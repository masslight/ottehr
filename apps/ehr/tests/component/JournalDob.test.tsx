import { createTheme, ThemeProvider } from '@mui/material';
import { render as rtlRender, RenderResult, screen } from '@testing-library/react';
import { DateTime } from 'luxon';
import { ReactNode } from 'react';
import { GetProviderJournalResponse, JournalItem } from 'utils/lib/types/api/provider-journal.types';
import { describe, expect, it, vi } from 'vitest';
import { JournalSideColumn } from '../../src/features/journal/components/JournalSideColumn';
import { rowRef } from '../../src/features/journal/helpers/journalHelpers';

const ME = '11111111-1111-4111-8111-111111111111';

const callTask = (id: string, label: string): JournalItem => ({
  id,
  taskId: id,
  kind: 'task',
  label,
  when: 'assigned',
  since: new Date().toISOString(),
  patientId: 'pat-ida',
  isCallTask: true,
});

const journal: GetProviderJournalResponse = {
  kind: 'provider',
  comingUp: [],
  today: [],
  todayDone: [],
  seenTodayCount: 0,
  recent: [],
  past: [],
  notTied: [
    {
      patient: { patientId: 'pat-ida', name: 'Ida Notied', birthDate: '2015-01-01', phones: [] },
      visits: [],
      items: [
        callTask('t-mine', 'Call about culture results'),
        callTask('t-other', 'Call about x-ray'),
        callTask('t-none', 'Call about refill'),
      ],
    },
  ],
};

vi.mock('../../src/features/journal/hooks/useProviderJournal', () => ({
  useProviderJournal: () => ({ data: journal, isLoading: false, isError: false, refetch: vi.fn() }),
}));
vi.mock('../../src/features/journal/hooks/useJournalOwners', () => ({
  useJournalOwners: () => ({
    owners: [{ practitionerId: ME, name: 'Ana Rivera' }],
    myPractitionerId: ME,
    isLoading: false,
  }),
}));
vi.mock('src/api/api', () => ({}));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {}, oystehr: {} }) }));
vi.mock('../../src/hooks/useLocationSupportPhones', () => ({
  useSupportPhonesMap: () => ({ phonesByLocationName: {} }),
}));
vi.mock('src/features/visits/shared/hooks/useOystehrAPIClient', () => ({ useOystehrAPIClient: () => undefined }));
vi.mock('src/hooks/useEvolveUser', () => ({
  default: () => ({ userName: 'Ana Rivera', profile: `Practitioner/${ME}` }),
}));
vi.mock('../../src/layout/PageContainer', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../../src/features/chat/ChatModal', () => ({ default: () => null }));

// The tracking board's PatientDateOfBirth reads the app theme.
const render = (ui: ReactNode): RenderResult => rtlRender(<ThemeProvider theme={createTheme()}>{ui}</ThemeProvider>);

const DOB = /^DOB: 01\/01\/2015 \(.+\)$/;

describe('date of birth next to the name, as on the tracking board', () => {
  it('shows it in the side column', () => {
    render(
      <JournalSideColumn
        selected={rowRef('np', journal.notTied[0])}
        kind="provider"
        now={DateTime.now()}
        actions={[]}
        onOpenTask={() => {}}
      />
    );
    expect(screen.getByText(DOB)).toBeTruthy();
  });
});
