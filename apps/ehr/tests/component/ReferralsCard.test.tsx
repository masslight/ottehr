import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { dataTestIds } from 'src/constants/data-test-ids';
import { CHART_DIAGNOSES_ERROR } from 'src/features/referrals/referralForm.helpers';
import {
  PACKET_DOCUMENT_ORDER,
  PACKET_PATIENT_EDUCATION_IN_DISCHARGE_SUMMARY_REASON,
  PacketDocumentAvailability,
} from 'utils/lib/types/api/document-packet.types';
import { ReferralDTO } from 'utils/lib/types/api/referrals/referrals.types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const referrals: ReferralDTO[] = vi.hoisted(() => [
  {
    id: '11111111-1111-4111-8111-111111111111',
    patientId: 'patient-1',
    encounterId: 'encounter-1',
    appointmentId: 'appointment-1',
    specialty: 'Orthopedics',
    recipient: {
      contactId: 'c1',
      name: 'Riverside Orthopedic Associates',
      organizationName: 'Riverside Orthopedic Associates',
      fax: '+12125554321',
    },
    reason: 'Distal radius fracture, closed; evaluate for reduction vs cast',
    diagnoses: [{ code: 'S52.501A', display: 'Unspecified fracture of the lower end of right radius' }],
    urgency: 'urgent',
    whatIsAsked: 'evaluate-and-treat',
    whoSchedules: 'patient',
    priorAuthorizationNeeded: true,
    responseRequested: true,
    includeDocuments: ['progress-note', 'lab-results', 'radiology-results'],
    earlierDocuments: [
      {
        id: 'doc-xr',
        title: 'XR wrist 3 views.pdf',
        date: '2026-09-23T15:00:00.000Z',
        visitDate: '2026-09-22T15:00:00.000Z',
      },
      { id: 'doc-note', title: 'VisitNote.pdf', date: '2026-09-22T16:00:00.000Z' },
    ],
    notesToRecipient: 'Splint applied.',
    referringProvider: { id: 'p1', name: 'Jordan Rivera, MD' },
    status: 'not-sent',
    createdAt: '2026-11-01T15:00:00.000Z',
    responseDocumentReferenceIds: [],
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    patientId: 'patient-1',
    encounterId: 'encounter-1',
    specialty: 'ENT',
    reason: 'Recurrent otitis media',
    diagnoses: [],
    urgency: 'routine',
    whatIsAsked: 'evaluate-and-treat',
    whoSchedules: 'patient',
    responseRequested: false,
    includeDocuments: ['progress-note'],
    earlierDocuments: [],
    referringProvider: { id: 'p1', name: 'Jordan Rivera, MD' },
    status: 'given-to-patient',
    createdAt: '2026-11-01T15:00:00.000Z',
    responseDocumentReferenceIds: [],
  },
]);

const api = vi.hoisted(() => ({
  listReferrals: vi.fn(),
  saveReferral: vi.fn(),
  updateReferralStatus: vi.fn(),
  getReferralPdf: vi.fn(),
}));
const faxOpen = vi.hoisted(() => vi.fn());
const accessibility = vi.hoisted(() => ({ isAppointmentReadOnly: false }));
const packetPreview = vi.hoisted(() => ({
  current: undefined as { documents: PacketDocumentAvailability[] } | undefined,
  loading: false,
  calls: [] as { input: unknown; enabled: boolean }[],
}));
const progressNoteConfig = vi.hoisted(() => ({
  current: { data: undefined as { specialtyTransferOptions: string[] } | undefined, isLoading: false },
}));
const enqueueSnackbar = vi.hoisted(() => vi.fn());
type ChartDiagnosis = { code: string; display: string; isPrimary: boolean; resourceId?: string };
type ChartUpdater = (state: { chartData: { diagnosis: ChartDiagnosis[] } }) => {
  chartData?: { diagnosis?: ChartDiagnosis[] };
};
const chart = vi.hoisted(() => ({
  diagnosis: [] as ChartDiagnosis[],
  cache: undefined as ChartDiagnosis[] | undefined,
  save: vi.fn(),
}));
const icdSearch = vi.hoisted(() => ({ codes: [] as { code: string; display: string }[] }));
const flags = vi.hoisted(() => ({ sendgridEnabled: false }));

vi.mock('src/constants/feature-flags', async (importOriginal) => {
  const actual = await importOriginal<typeof import('src/constants/feature-flags')>();
  return {
    ...actual,
    FEATURE_FLAGS: {
      ...actual.FEATURE_FLAGS,
      get SENDGRID_ENABLED() {
        return flags.sendgridEnabled;
      },
    },
  };
});
vi.mock('src/features/referrals/referrals.api', () => api);
vi.mock('src/features/visits/shared/hooks/useChartData', () => ({
  useChartData: () => ({
    chartData: { diagnosis: chart.diagnosis },
    chartDataSetState: (updater: ChartUpdater) => {
      chart.cache = updater({ chartData: { diagnosis: chart.cache ?? chart.diagnosis } }).chartData?.diagnosis;
    },
  }),
}));
vi.mock('src/features/visits/shared/hooks/legacyChartData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('src/features/visits/shared/hooks/legacyChartData')>()),
  readLegacyChartData: () => ({ diagnosis: chart.cache ?? chart.diagnosis }),
}));
vi.mock('src/features/visits/shared/stores/appointment/appointment.queries', () => ({
  useICD10SearchNew: ({ search }: { search: string }) => ({
    data: search ? { codes: icdSearch.codes } : undefined,
    isFetching: false,
    isPlaceholderData: false,
  }),
}));
vi.mock('src/features/address-book/addressBook.api', () => ({
  searchAddressBook: vi.fn().mockResolvedValue({ contacts: [] }),
  createAddressBookContact: vi.fn(),
  updateAddressBookContact: vi.fn(),
  deleteAddressBookContact: vi.fn(),
}));
vi.mock('src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {} }) }));
vi.mock('notistack', () => ({ enqueueSnackbar }));
vi.mock('src/hooks/useProgressNoteConfig', () => ({ useProgressNoteConfig: () => progressNoteConfig.current }));
vi.mock('src/features/send-documents/hooks/useDocumentPacketPreview', () => ({
  useDocumentPacketPreview: (input: unknown, enabled: boolean) => {
    packetPreview.calls.push({ input, enabled });
    const runs = enabled && !!input;
    return { data: runs ? packetPreview.current : undefined, isPending: !runs || packetPreview.loading };
  },
}));
vi.mock('src/features/send-documents/hooks/useSendDocuments', () => ({
  useSendDocuments: () => ({ isOpen: false, open: faxOpen, close: vi.fn() }),
}));
vi.mock('src/features/send-documents/ui/SendDocumentsDialog', () => ({ SendDocumentsDialog: () => null }));
vi.mock('src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => accessibility,
}));
vi.mock('src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({
    appointment: { id: 'appointment-1' },
    encounter: { id: 'encounter-1' },
    resources: { patient: { id: 'patient-1' } },
  }),
  useSaveChartData: () => ({ mutateAsync: chart.save }),
}));

import { searchAddressBook } from 'src/features/address-book/addressBook.api';
import { PatientReferralsTab } from '../../src/features/referrals/PatientReferralsTab';
import { ReferralsCard } from '../../src/features/referrals/ReferralsCard';
import { useReferralDraftStore } from '../../src/state/draft-data.store';

const scrollIntoView = vi.fn();
Element.prototype.scrollIntoView = scrollIntoView;

const faxInput = (form: HTMLElement): HTMLInputElement =>
  within(form).getByTestId(dataTestIds.referrals.recipientFax).querySelector('input')!;

beforeEach(() => {
  useReferralDraftStore.setState({ draftsByEncounterId: {} });
});

const renderCard = (url = '/in-person/appointment-1/plan'): (() => void) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <ReferralsCard />
      </MemoryRouter>
    </QueryClientProvider>
  ).unmount;

describe('ReferralsCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    flags.sendgridEnabled = false;
    accessibility.isAppointmentReadOnly = false;
    packetPreview.current = undefined;
    packetPreview.calls = [];
    progressNoteConfig.current = { data: undefined, isLoading: false };
    chart.diagnosis = [];
    chart.cache = undefined;
    icdSearch.codes = [];
    api.listReferrals.mockResolvedValue({ referrals });
    api.saveReferral.mockImplementation(async (_oystehr: unknown, input: { reason: string }) => ({
      referral: { ...referrals[1], id: '33333333-3333-4333-8333-333333333333', reason: input.reason },
    }));
  });

  it('lists the visit referrals with recipient, urgency and status', async () => {
    renderCard();

    const first = await screen.findByTestId(dataTestIds.referrals.row(referrals[0].id));
    expect(first).toHaveTextContent('Orthopedics');
    expect(first).toHaveTextContent('Riverside Orthopedic Associates');
    expect(first).toHaveTextContent('URGENT');
    expect(first).toHaveTextContent('NOT SENT');

    const second = screen.getByTestId(dataTestIds.referrals.row(referrals[1].id));
    expect(second).toHaveTextContent('No recipient: patient chooses a provider their insurance covers');
    expect(second).toHaveTextContent('GIVEN TO PATIENT');
    expect(api.listReferrals).toHaveBeenCalledWith(expect.anything(), { encounterId: 'encounter-1' });
  });

  it("puts a new referral's form above the referrals already made", async () => {
    const user = userEvent.setup();
    renderCard();

    const firstRow = await screen.findByTestId(dataTestIds.referrals.row(referrals[0].id));
    await user.click(screen.getByTestId(dataTestIds.referrals.addButton));

    const form = screen.getByTestId(dataTestIds.referrals.form);
    expect(form.compareDocumentPosition(firstRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens the referral the link names, alone, and scrolls to it', async () => {
    renderCard(`/in-person/appointment-1/plan?referralId=${referrals[1].id}`);

    const linked = await screen.findByTestId(dataTestIds.referrals.row(referrals[1].id));
    expect(within(linked).getByTestId(dataTestIds.referrals.form)).toBeInTheDocument();
    expect(
      within(screen.getByTestId(dataTestIds.referrals.row(referrals[0].id))).queryByTestId(dataTestIds.referrals.form)
    ).not.toBeInTheDocument();
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(scrollIntoView.mock.contexts[0]).toBe(linked);
  });

  it('reopens the linked referral when its link is followed again, but not when the list refreshes', async () => {
    const link = `/in-person/appointment-1/plan?referralId=${referrals[1].id}`;
    const FollowLink = (): JSX.Element => {
      const navigate = useNavigate();
      return <button onClick={() => navigate(link)}>Follow the link again</button>;
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[link]}>
          <ReferralsCard />
          <FollowLink />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const toggle = await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[1].id));
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    api.listReferrals.mockResolvedValue({
      referrals: referrals.map((referral) =>
        referral.id === referrals[1].id ? { ...referral, status: 'sent' } : referral
      ),
    });
    await act(() => client.invalidateQueries());
    const row = screen.getByTestId(dataTestIds.referrals.row(referrals[1].id));
    expect(await within(row).findByText('SENT')).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await user.click(screen.getByRole('button', { name: 'Follow the link again' }));

    await waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'true'));
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it('expands a referral into its form, offering Send when the recipient has a fax number', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));

    const form = within(screen.getByTestId(dataTestIds.referrals.row(referrals[0].id))).getByTestId(
      dataTestIds.referrals.form
    );
    expect(within(form).getByTestId(dataTestIds.referrals.reason)).toHaveValue(referrals[0].reason);
    expect(within(form).getByTestId(dataTestIds.referrals.sendFaxButton)).toBeEnabled();
    expect(within(form).getByTestId(dataTestIds.referrals.sendFaxButton)).toHaveTextContent(/^Send$/);
    expect(within(form).getByTestId(dataTestIds.referrals.sendMenuButton)).toBeEnabled();
    expect(within(form).getByTestId(dataTestIds.referrals.responseRequested).querySelector('input')).toBeChecked();
    expect(form).toHaveTextContent('Created 11/01/2026 by Jordan Rivera, MD');
  });

  it('keeps a referral with a filed response read-only, offering only Close, Cancel and Print form', async () => {
    // The server refuses to edit, fax or hand over a referral once a response is filed, and every one of those
    // actions saves the form first, so offering them would only end in "Failed to save the referral".
    const answered: ReferralDTO = {
      ...referrals[0],
      status: 'response-received',
      responseDocumentReferenceIds: ['d1'],
    };
    api.listReferrals.mockResolvedValue({ referrals: [answered] });
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(answered.id)));

    const form = within(screen.getByTestId(dataTestIds.referrals.row(answered.id))).getByTestId(
      dataTestIds.referrals.form
    );
    expect(within(form).getByTestId(dataTestIds.referrals.reason)).toBeDisabled();
    expect(within(form).getByTestId(dataTestIds.referrals.closeButton)).toBeEnabled();
    expect(within(form).getByTestId(dataTestIds.referrals.cancelButton)).toBeEnabled();
    expect(within(form).getByTestId(dataTestIds.referrals.printLink)).toBeEnabled();
    for (const testId of [
      dataTestIds.referrals.saveButton,
      dataTestIds.referrals.previewButton,
      dataTestIds.referrals.sendFaxButton,
      dataTestIds.referrals.sendMenuButton,
      dataTestIds.referrals.addEarlierDocumentsButton,
    ]) {
      expect(within(form).queryByTestId(testId)).toBeNull();
    }
  });

  it('names who gave the referral to the patient and who closed it the way "Created by" names its author', async () => {
    const closed: ReferralDTO = {
      ...referrals[1],
      status: 'closed',
      givenToPatientAt: '2026-11-02T15:00:00.000Z',
      givenToPatientBy: { id: 'p2', name: 'Sam Staff, RN' },
      closedAt: '2026-11-20T15:00:00.000Z',
      closedBy: { id: 'p1', name: 'Jordan Rivera, MD' },
      closeReason: 'patient-seen',
    };
    api.listReferrals.mockResolvedValue({ referrals: [closed] });
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(closed.id)));

    const form = within(screen.getByTestId(dataTestIds.referrals.row(closed.id))).getByTestId(
      dataTestIds.referrals.form
    );
    expect(form).toHaveTextContent('Created 11/01/2026 by Jordan Rivera, MD');
    expect(form).toHaveTextContent('Given to patient 11/02/2026 by Sam Staff, RN');
    expect(form).toHaveTextContent('Closed 11/20/2026 by Jordan Rivera, MD: Patient seen');
  });

  it('says when and by whom the referral was faxed and emailed', async () => {
    const sent: ReferralDTO = {
      ...referrals[0],
      status: 'sent',
      lastFax: {
        attemptId: 'fax-1',
        status: 'sent',
        sentAt: '2026-11-02T15:00:00.000Z',
        sentBy: { id: 'p2', name: 'Sam Staff, RN' },
      },
      lastEmail: {
        attemptId: 'email-1',
        status: 'sent',
        sentAt: '2026-11-03T15:00:00.000Z',
        sentBy: { id: 'p1', name: 'Jordan Rivera, MD' },
      },
    };
    api.listReferrals.mockResolvedValue({ referrals: [sent] });
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(sent.id)));

    const form = screen.getByTestId(dataTestIds.referrals.form);
    expect(form).toHaveTextContent('Fax sent 11/02/2026 by Sam Staff, RN');
    expect(form).toHaveTextContent('Email sent 11/03/2026 by Jordan Rivera, MD');
  });

  it('disables Send as soon as the Fax field is emptied', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    const form = within(screen.getByTestId(dataTestIds.referrals.row(referrals[0].id))).getByTestId(
      dataTestIds.referrals.form
    );
    const fax = faxInput(form);
    expect(within(form).getByTestId(dataTestIds.referrals.sendFaxButton)).toBeEnabled();

    await user.clear(fax);

    expect(within(form).getByTestId(dataTestIds.referrals.sendFaxButton)).toBeDisabled();
  });

  it('hides "Response requested" and disables Send when there is no recipient', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[1].id)));

    const form = screen.getByTestId(dataTestIds.referrals.form);
    expect(within(form).queryByTestId(dataTestIds.referrals.responseRequested)).toBeNull();
    expect(within(form).getByTestId(dataTestIds.referrals.sendFaxButton)).toBeDisabled();
    expect(within(form).getByTestId(dataTestIds.referrals.printLink)).toBeInTheDocument();
    // Either action stays available whatever the status; the server decides what it changes.
    await user.click(within(form).getByTestId(dataTestIds.referrals.sendMenuButton));
    expect(await screen.findByTestId(dataTestIds.referrals.givenToPatientButton)).not.toHaveAttribute('aria-disabled');
  });

  it('opens the send dialog from the main part of the split button', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    await user.click(screen.getByTestId(dataTestIds.referrals.sendFaxButton));

    await waitFor(() => expect(faxOpen).toHaveBeenCalledTimes(1));
    expect(api.saveReferral).toHaveBeenCalledTimes(1);
    expect(api.updateReferralStatus).not.toHaveBeenCalled();
  });

  it('marks the referral given to patient from the split button menu', async () => {
    const user = userEvent.setup();
    api.updateReferralStatus.mockResolvedValue({ referral: referrals[1] });
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    await user.click(screen.getByTestId(dataTestIds.referrals.sendMenuButton));
    await user.click(await screen.findByTestId(dataTestIds.referrals.givenToPatientButton));

    await waitFor(() => expect(api.updateReferralStatus).toHaveBeenCalledTimes(1));
    expect(api.updateReferralStatus).toHaveBeenCalledWith(expect.anything(), {
      action: 'given-to-patient',
      referralId: '33333333-3333-4333-8333-333333333333',
    });
    expect(faxOpen).not.toHaveBeenCalled();
  });

  it('keeps Given to patient reachable when the recipient has no fax number', async () => {
    const user = userEvent.setup();
    const { fax: _fax, ...recipientWithoutFax } = referrals[0].recipient!;
    api.listReferrals.mockResolvedValue({ referrals: [{ ...referrals[0], recipient: recipientWithoutFax }] });
    api.updateReferralStatus.mockResolvedValue({ referral: referrals[1] });
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    expect(screen.getByTestId(dataTestIds.referrals.sendFaxButton)).toBeDisabled();
    expect(screen.getByTestId(dataTestIds.referrals.sendMenuButton)).toBeEnabled();

    await user.click(screen.getByTestId(dataTestIds.referrals.sendMenuButton));
    await user.click(await screen.findByTestId(dataTestIds.referrals.givenToPatientButton));

    await waitFor(() => expect(api.updateReferralStatus).toHaveBeenCalledTimes(1));
    expect(api.updateReferralStatus.mock.calls[0][1]).toMatchObject({ action: 'given-to-patient' });
  });

  it('offers Send to a recipient with an email and no fax number, opening the send dialog', async () => {
    flags.sendgridEnabled = true;
    const user = userEvent.setup();
    const { fax: _fax, ...recipientWithoutFax } = referrals[0].recipient!;
    const recipient = { ...recipientWithoutFax, email: 'referrals@riverside.example' };
    api.listReferrals.mockResolvedValue({ referrals: [{ ...referrals[0], recipient }] });
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    const form = screen.getByTestId(dataTestIds.referrals.form);
    expect(within(form).queryByTestId(dataTestIds.referrals.printLink)).toBeNull();
    await user.click(within(form).getByTestId(dataTestIds.referrals.sendFaxButton));

    await waitFor(() => expect(faxOpen).toHaveBeenCalledTimes(1));
    expect(api.saveReferral).toHaveBeenCalledTimes(1);
  });

  it('keeps Send off for a recipient with only an email while email sending is off', async () => {
    const user = userEvent.setup();
    const { fax: _fax, ...recipientWithoutFax } = referrals[0].recipient!;
    const recipient = { ...recipientWithoutFax, email: 'referrals@riverside.example' };
    api.listReferrals.mockResolvedValue({ referrals: [{ ...referrals[0], recipient }] });
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    const form = screen.getByTestId(dataTestIds.referrals.form);
    expect(within(form).getByTestId(dataTestIds.referrals.sendFaxButton)).toBeDisabled();
    expect(within(form).getByTestId(dataTestIds.referrals.printLink)).toBeInTheDocument();
  });

  it('offers Send once a directory contact with an email and no fax number is picked', async () => {
    flags.sendgridEnabled = true;
    vi.mocked(searchAddressBook).mockResolvedValueOnce({
      contacts: [
        { id: 'c-email', organizationName: 'Lakeside Dermatology', email: 'referrals@lakeside.example', tags: [] },
      ],
    });
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));
    const form = screen.getByTestId(dataTestIds.referrals.form);
    expect(within(form).getByTestId(dataTestIds.referrals.sendFaxButton)).toBeDisabled();

    await user.click(within(form).getByTestId(dataTestIds.referrals.recipient).querySelector('input')!);
    await user.click(await screen.findByRole('option', { name: /Lakeside Dermatology/ }));

    expect(within(form).getByTestId(dataTestIds.referrals.sendFaxButton)).toBeEnabled();
  });

  it('saves a fax typed for a recipient without one and offers Send once it is there', async () => {
    const user = userEvent.setup();
    const { fax: _fax, ...recipientWithoutFax } = referrals[0].recipient!;
    api.listReferrals.mockResolvedValue({ referrals: [{ ...referrals[0], recipient: recipientWithoutFax }] });
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    const form = screen.getByTestId(dataTestIds.referrals.form);
    const fax = faxInput(form);
    expect(fax).toHaveValue('');
    expect(fax).toHaveAccessibleDescription('None on file. The number here is the one this referral faxes to.');
    expect(within(form).getByTestId(dataTestIds.referrals.sendFaxButton)).toBeDisabled();

    await user.type(fax, '2125559876');
    expect(within(form).getByTestId(dataTestIds.referrals.sendFaxButton)).toBeEnabled();

    await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

    await waitFor(() => expect(api.saveReferral).toHaveBeenCalledTimes(1));
    expect(api.saveReferral.mock.calls[0][1]).toMatchObject({
      referralId: referrals[0].id,
      recipientContactId: 'c1',
      recipientFax: '(212) 555-9876',
    });
  });

  it('clearing the recipient drops its fax and disables Send', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    const form = screen.getByTestId(dataTestIds.referrals.form);
    expect(faxInput(form)).toHaveValue('(212) 555-4321');
    expect(within(form).getByTestId(dataTestIds.referrals.sendFaxButton)).toBeEnabled();

    await user.clear(within(form).getByTestId(dataTestIds.referrals.recipient).querySelector('input')!);

    // The Fax field goes with the recipient; what it held is not saved either.
    await waitFor(() => expect(within(form).queryByTestId(dataTestIds.referrals.recipientFax)).toBeNull());
    expect(within(form).getByTestId(dataTestIds.referrals.sendFaxButton)).toBeDisabled();

    await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

    await waitFor(() => expect(api.saveReferral).toHaveBeenCalledTimes(1));
    const input = api.saveReferral.mock.calls[0][1];
    expect(input.referralId).toBe(referrals[0].id);
    expect(input.recipientContactId).toBeUndefined();
    expect(input.recipientFax).toBeUndefined();
    expect(input.responseRequested).toBe(false);
  });

  it('requires a specialty and a reason before saving a new referral', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));
    await user.click(screen.getByTestId(dataTestIds.referrals.saveButton));

    expect(await screen.findByText('Specialty is required')).toBeInTheDocument();
    expect(screen.getByText('Reason for referral is required')).toBeInTheDocument();
    expect(api.saveReferral).not.toHaveBeenCalled();
  });

  it('saves a new referral with the defaults and the visit ids', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));
    const form = screen.getByTestId(dataTestIds.referrals.form);
    await user.click(within(within(form).getByTestId(dataTestIds.referrals.specialty)).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'ENT' }));
    await user.type(within(form).getByTestId(dataTestIds.referrals.reason), 'Recurrent otitis media');
    await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

    await waitFor(() => expect(api.saveReferral).toHaveBeenCalledTimes(1));
    expect(api.saveReferral).toHaveBeenCalledWith(expect.anything(), {
      referralId: undefined,
      patientId: 'patient-1',
      encounterId: 'encounter-1',
      specialty: 'ENT',
      recipientContactId: undefined,
      reason: 'Recurrent otitis media',
      diagnoses: [],
      urgency: 'routine',
      whatIsAsked: 'evaluate-and-treat',
      whoSchedules: 'patient',
      priorAuthorizationNeeded: undefined,
      responseRequested: false,
      includeDocuments: ['progress-note', 'lab-results', 'radiology-results'],
      earlierDocumentIds: [],
      notesToRecipient: undefined,
    });
    await waitFor(() => expect(screen.queryByTestId(dataTestIds.referrals.form)).toBeNull());
  });

  it("saves the prior authorization answer and a diagnosis picked from the visit's charted diagnoses", async () => {
    chart.diagnosis = [
      { code: 'H66.93', display: 'Otitis media, unspecified, bilateral', isPrimary: true, resourceId: 'cond-1' },
      { code: 'R50.9', display: 'Fever, unspecified', isPrimary: false, resourceId: 'cond-2' },
    ];
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));
    const form = screen.getByTestId(dataTestIds.referrals.form);
    await user.click(within(within(form).getByTestId(dataTestIds.referrals.specialty)).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'ENT' }));
    await user.type(within(form).getByTestId(dataTestIds.referrals.reason), 'Recurrent otitis media');
    await user.click(
      within(within(form).getByTestId(dataTestIds.referrals.priorAuthorizationNeeded)).getByRole('combobox')
    );
    await user.click(await screen.findByRole('option', { name: 'Yes' }));
    await user.click(within(within(form).getByTestId(dataTestIds.referrals.diagnoses)).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'H66.93 Otitis media, unspecified, bilateral' }));
    await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

    await waitFor(() => expect(api.saveReferral).toHaveBeenCalledTimes(1));
    const input = api.saveReferral.mock.calls[0][1];
    expect(input.priorAuthorizationNeeded).toBe(true);
    expect(input.diagnoses).toEqual([{ code: 'H66.93', display: 'Otitis media, unspecified, bilateral' }]);
  });

  it("shows a referral's diagnoses and prior authorization answer, and saves them cleared", async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    const form = screen.getByTestId(dataTestIds.referrals.form);
    const diagnoses = within(form).getByTestId(dataTestIds.referrals.diagnoses);
    const priorAuthorization = within(form).getByTestId(dataTestIds.referrals.priorAuthorizationNeeded);
    expect(diagnoses).toHaveTextContent('S52.501A Unspecified fracture of the lower end of right radius');
    expect(priorAuthorization).toHaveTextContent('Yes');

    await user.click(within(diagnoses).getByTestId('CancelIcon'));
    await user.click(within(priorAuthorization).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'Not specified' }));
    await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

    await waitFor(() => expect(api.saveReferral).toHaveBeenCalledTimes(1));
    const input = api.saveReferral.mock.calls[0][1];
    expect(input.diagnoses).toEqual([]);
    expect(input.priorAuthorizationNeeded).toBeUndefined();
  });

  it('keeps the diagnoses and prior authorization answer of a referral with a filed response read-only', async () => {
    api.listReferrals.mockResolvedValue({
      referrals: [{ ...referrals[0], status: 'response-received', responseDocumentReferenceIds: ['d1'] }],
    });
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    const form = screen.getByTestId(dataTestIds.referrals.form);

    expect(within(within(form).getByTestId(dataTestIds.referrals.diagnoses)).getByRole('combobox')).toBeDisabled();
    expect(within(within(form).getByTestId(dataTestIds.referrals.diagnoses)).queryByTestId('CancelIcon')).toBeNull();
    expect(
      within(within(form).getByTestId(dataTestIds.referrals.priorAuthorizationNeeded)).getByRole('combobox')
    ).toHaveAttribute('aria-disabled', 'true');
  });

  it('shows "Not specified" for prior authorization with the label above the field, not cut off inside it', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));
    const priorAuthorization = within(screen.getByTestId(dataTestIds.referrals.form)).getByTestId(
      dataTestIds.referrals.priorAuthorizationNeeded
    );

    expect(within(priorAuthorization).getByRole('combobox')).toHaveTextContent('Not specified');
    expect(within(priorAuthorization).getByText('Prior authorization needed', { selector: 'label' })).toHaveAttribute(
      'data-shrink',
      'true'
    );
  });

  describe("adding the referral's diagnoses to the visit's Assessment", () => {
    const OTITIS = { code: 'H66.93', display: 'Otitis media, unspecified, bilateral' };
    const KNEE = { code: 'M17.11', display: 'Unilateral primary osteoarthritis, right knee' };

    beforeEach(() => {
      icdSearch.codes = [KNEE];
      chart.save.mockResolvedValue({ chartData: { diagnosis: [{ ...KNEE, isPrimary: false, resourceId: 'cond-2' }] } });
      api.saveReferral.mockImplementation(
        async (_oystehr: unknown, input: { reason: string; diagnoses?: (typeof KNEE)[] }) => ({
          referral: {
            ...referrals[1],
            id: '33333333-3333-4333-8333-333333333333',
            reason: input.reason,
            diagnoses: input.diagnoses ?? [],
          },
        })
      );
    });

    const diagnosesField = (form: HTMLElement): HTMLElement =>
      within(within(form).getByTestId(dataTestIds.referrals.diagnoses)).getByRole('combobox');

    const startNewReferral = async (user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
      await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));
      const form = screen.getByTestId(dataTestIds.referrals.form);
      await user.click(within(within(form).getByTestId(dataTestIds.referrals.specialty)).getByRole('combobox'));
      await user.click(await screen.findByRole('option', { name: 'ENT' }));
      await user.type(within(form).getByTestId(dataTestIds.referrals.reason), 'Knee pain');
      return form;
    };

    const searchForKnee = async (user: ReturnType<typeof userEvent.setup>, form: HTMLElement): Promise<void> => {
      await user.type(diagnosesField(form), 'knee');
      await user.click(await screen.findByRole('option', { name: `${KNEE.code} ${KNEE.display}` }, { timeout: 3000 }));
    };

    const addNewReferralWithKnee = async (user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
      const form = await startNewReferral(user);
      await searchForKnee(user, form);
      return form;
    };

    it('adds a diagnosis new to the visit as secondary, leaving out one already there', async () => {
      chart.diagnosis = [{ ...OTITIS, isPrimary: true, resourceId: 'cond-1' }];
      const user = userEvent.setup();
      renderCard();

      const form = await startNewReferral(user);
      await user.click(diagnosesField(form));
      await user.click(await screen.findByRole('option', { name: `${OTITIS.code} ${OTITIS.display}` }));
      await searchForKnee(user, form);
      await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

      await waitFor(() =>
        expect(chart.cache).toEqual([chart.diagnosis[0], { ...KNEE, isPrimary: false, resourceId: 'cond-2' }])
      );
      expect(api.saveReferral.mock.calls[0][1].diagnoses).toEqual([OTITIS, KNEE]);
      expect(chart.save.mock.calls).toEqual([[{ diagnosis: [{ ...KNEE, isPrimary: false }] }]]);
    });

    it('does not add a diagnosis again that an earlier save put in the Assessment after the card last rendered', async () => {
      const user = userEvent.setup();
      renderCard();

      let form = await addNewReferralWithKnee(user);
      await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));
      await waitFor(() => expect(chart.cache).toEqual([{ ...KNEE, isPrimary: false, resourceId: 'cond-2' }]));
      await waitFor(() => expect(screen.queryByTestId(dataTestIds.referrals.form)).toBeNull());

      form = await addNewReferralWithKnee(user);
      await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));
      await waitFor(() => expect(screen.queryByTestId(dataTestIds.referrals.form)).toBeNull());

      expect(api.saveReferral).toHaveBeenCalledTimes(2);
      expect(chart.save).toHaveBeenCalledTimes(1);
    });

    it('adds the diagnosis to the Assessment as it is when the update returns, keeping one added meanwhile', async () => {
      const FEVER = { code: 'R50.9', display: 'Fever, unspecified', isPrimary: false, resourceId: 'cond-3' };
      chart.diagnosis = [{ ...OTITIS, isPrimary: true, resourceId: 'cond-1' }];
      let finishChartSave: (value: unknown) => void = () => undefined;
      chart.save.mockImplementation(() => new Promise((resolve) => (finishChartSave = resolve)));
      const user = userEvent.setup();
      renderCard();

      const form = await addNewReferralWithKnee(user);
      await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));
      await waitFor(() => expect(chart.save).toHaveBeenCalledTimes(1));
      chart.cache = [...chart.diagnosis, FEVER];
      finishChartSave({ chartData: { diagnosis: [{ ...KNEE, isPrimary: false, resourceId: 'cond-2' }] } });

      await waitFor(() =>
        expect(chart.cache).toEqual([chart.diagnosis[0], FEVER, { ...KNEE, isPrimary: false, resourceId: 'cond-2' }])
      );
    });

    it('adds only the diagnoses a save puts on the referral, not the ones it already had', async () => {
      api.saveReferral.mockImplementation(async (_oystehr: unknown, input: { diagnoses?: (typeof KNEE)[] }) => ({
        referral: { ...referrals[0], diagnoses: input.diagnoses ?? [] },
      }));
      const user = userEvent.setup();
      renderCard();

      await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
      const form = screen.getByTestId(dataTestIds.referrals.form);
      await searchForKnee(user, form);
      await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

      await waitFor(() => expect(chart.save).toHaveBeenCalledTimes(1));
      expect(chart.save.mock.calls).toEqual([[{ diagnosis: [{ ...KNEE, isPrimary: false }] }]]);
    });

    it('leaves a locked chart alone and still saves the referral', async () => {
      accessibility.isAppointmentReadOnly = true;
      const user = userEvent.setup();
      renderCard();

      const form = await addNewReferralWithKnee(user);
      await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

      await waitFor(() => expect(screen.queryByTestId(dataTestIds.referrals.form)).toBeNull());
      expect(api.saveReferral.mock.calls[0][1].diagnoses).toEqual([KNEE]);
      expect(chart.save).not.toHaveBeenCalled();
    });

    it('says so when the Assessment cannot be updated, keeping the referral saved', async () => {
      chart.save.mockRejectedValue(new Error('chart save failed'));
      const user = userEvent.setup();
      renderCard();

      const form = await addNewReferralWithKnee(user);
      await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

      await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalledWith(CHART_DIAGNOSES_ERROR, { variant: 'error' }));
      expect(enqueueSnackbar).toHaveBeenCalledTimes(1);
      expect(chart.cache).toBeUndefined();
    });
  });

  it('shows earlier-visit documents as chips dated by their visit, and saves without a removed one', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    const form = screen.getByTestId(dataTestIds.referrals.form);
    expect(form).toHaveTextContent('This visit');
    expect(form).toHaveTextContent('Earlier visits');
    expect(within(form).getByTestId(dataTestIds.referrals.earlierDocument('doc-xr'))).toHaveTextContent(
      '09/22/2026 · XR wrist 3 views.pdf'
    );
    // No visit: dated by when it was added.
    expect(within(form).getByTestId(dataTestIds.referrals.earlierDocument('doc-note'))).toHaveTextContent(
      '09/22/2026 · VisitNote.pdf'
    );
    expect(within(form).getByTestId(dataTestIds.referrals.addEarlierDocumentsButton)).toHaveTextContent(
      '+ Add from earlier visits'
    );

    await user.click(
      within(within(form).getByTestId(dataTestIds.referrals.earlierDocument('doc-xr'))).getByTestId('CancelIcon')
    );
    expect(within(form).queryByTestId(dataTestIds.referrals.earlierDocument('doc-xr'))).toBeNull();
    await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

    await waitFor(() => expect(api.saveReferral).toHaveBeenCalledTimes(1));
    expect(api.saveReferral.mock.calls[0][1]).toMatchObject({ earlierDocumentIds: ['doc-note'] });
  });

  it('sends the typed "Other" specialty as the specialty', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));
    const form = screen.getByTestId(dataTestIds.referrals.form);
    await user.click(within(within(form).getByTestId(dataTestIds.referrals.specialty)).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'Other' }));
    await user.type(within(form).getByTestId(dataTestIds.referrals.specialtyOther), 'Rheumatology');
    await user.type(within(form).getByTestId(dataTestIds.referrals.reason), 'Joint pain');
    await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

    await waitFor(() => expect(api.saveReferral).toHaveBeenCalledTimes(1));
    expect(api.saveReferral.mock.calls[0][1]).toMatchObject({ specialty: 'Rheumatology' });
  });

  it('shows a read-only form with the close reason for a closed referral', async () => {
    const user = userEvent.setup();
    api.listReferrals.mockResolvedValue({
      referrals: [
        {
          ...referrals[0],
          status: 'closed',
          closedAt: '2026-11-02T12:00:00.000Z',
          closeReason: 'patient-seen',
          outcome: 'Cast placed',
        },
      ],
    });
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));

    const form = screen.getByTestId(dataTestIds.referrals.form);
    expect(within(form).getByTestId(dataTestIds.referrals.reason)).toBeDisabled();
    expect(within(form).queryByTestId(dataTestIds.referrals.saveButton)).toBeNull();
    expect(form).toHaveTextContent('Closed 11/02/2026: Patient seen — Cast placed');
  });

  it('on a signed visit still offers Add and lets an existing referral be edited and faxed', async () => {
    const user = userEvent.setup();
    accessibility.isAppointmentReadOnly = true;
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));

    expect(screen.getByTestId(dataTestIds.referrals.addButton)).toBeEnabled();
    const form = screen.getByTestId(dataTestIds.referrals.form);
    const reason = within(form).getByTestId(dataTestIds.referrals.reason);
    expect(within(form).getByTestId(dataTestIds.referrals.recipient).querySelector('input')).toBeEnabled();
    expect(within(form).getByTestId(dataTestIds.referrals.saveButton)).toBeEnabled();
    // Fax saves the edit first, then opens the fax dialog.
    await user.type(reason, '; seen in ED');
    await user.click(within(form).getByTestId(dataTestIds.referrals.sendFaxButton));

    await waitFor(() => expect(faxOpen).toHaveBeenCalledTimes(1));
    expect(api.saveReferral.mock.calls[0][1]).toMatchObject({
      referralId: referrals[0].id,
      reason: `${referrals[0].reason}; seen in ED`,
    });
  });
});

describe('ReferralsCard: documents this visit does not have', () => {
  const noLabsOrImaging: PacketDocumentAvailability[] = [
    { kind: 'progress-note', available: true },
    { kind: 'discharge-summary', available: true },
    { kind: 'lab-results', available: false, unavailableReason: 'No reviewed lab results for this visit' },
    { kind: 'radiology-results', available: false, unavailableReason: 'No radiology results for this visit' },
    { kind: 'patient-education', available: true },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    accessibility.isAppointmentReadOnly = false;
    packetPreview.calls = [];
    packetPreview.loading = false;
    progressNoteConfig.current = { data: undefined, isLoading: false };
    api.listReferrals.mockResolvedValue({ referrals });
    api.saveReferral.mockImplementation(async (_oystehr: unknown, input: { reason: string }) => ({
      referral: { ...referrals[1], id: '33333333-3333-4333-8333-333333333333', reason: input.reason },
    }));
  });

  const addReferral = async (user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
    await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));
    const form = screen.getByTestId(dataTestIds.referrals.form);
    await user.click(within(within(form).getByTestId(dataTestIds.referrals.specialty)).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'ENT' }));
    await user.type(within(form).getByTestId(dataTestIds.referrals.reason), 'Recurrent otitis media');
    return form;
  };

  const includeBox = (form: HTMLElement, kind: string): HTMLInputElement =>
    within(form).getByTestId(dataTestIds.referrals.includeDocument(kind)).querySelector('input')!;

  it('asks the visit which documents it has, by its appointment', async () => {
    packetPreview.current = { documents: noLabsOrImaging };
    renderCard();

    await screen.findByTestId(dataTestIds.referrals.addButton);
    await userEvent.setup().click(screen.getByTestId(dataTestIds.referrals.addButton));

    expect(packetPreview.calls.at(-1)).toEqual({ input: { appointmentId: 'appointment-1' }, enabled: true });
  });

  it('greys out and leaves unticked a default kind the visit has none of, saying why on hover', async () => {
    packetPreview.current = { documents: noLabsOrImaging };
    const user = userEvent.setup();
    renderCard();

    const form = await addReferral(user);

    expect(includeBox(form, 'progress-note')).toBeChecked();
    expect(includeBox(form, 'lab-results')).toBeDisabled();
    expect(includeBox(form, 'lab-results')).not.toBeChecked();
    expect(includeBox(form, 'radiology-results')).toBeDisabled();
    expect(includeBox(form, 'discharge-summary')).toBeEnabled();

    await user.hover(within(form).getByText('Lab Results'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('No reviewed lab results for this visit');
  });

  it('does not send a kind the visit has none of, so the form cannot list it as included', async () => {
    packetPreview.current = { documents: noLabsOrImaging };
    const user = userEvent.setup();
    renderCard();

    const form = await addReferral(user);
    await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

    await waitFor(() => expect(api.saveReferral).toHaveBeenCalledTimes(1));
    expect(api.saveReferral.mock.calls[0][1].includeDocuments).toEqual(['progress-note']);
  });

  it('drops an unavailable kind an existing referral had saved', async () => {
    packetPreview.current = { documents: noLabsOrImaging };
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    await user.click(screen.getByTestId(dataTestIds.referrals.saveButton));

    await waitFor(() => expect(api.saveReferral).toHaveBeenCalledTimes(1));
    expect(api.saveReferral.mock.calls[0][1].includeDocuments).toEqual(['progress-note']);
  });

  describe('patient education the discharge summary contains', () => {
    const educationInSummary: PacketDocumentAvailability[] = [
      ...noLabsOrImaging.filter((document) => document.kind !== 'patient-education'),
      {
        kind: 'patient-education',
        available: false,
        count: 1,
        unavailableReason: PACKET_PATIENT_EDUCATION_IN_DISCHARGE_SUMMARY_REASON,
      },
    ];

    it('can be sent on its own while the discharge summary is unticked', async () => {
      packetPreview.current = { documents: educationInSummary };
      const user = userEvent.setup();
      renderCard();

      const form = await addReferral(user);
      expect(includeBox(form, 'discharge-summary')).not.toBeChecked();
      await user.click(includeBox(form, 'patient-education'));
      await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

      await waitFor(() => expect(api.saveReferral).toHaveBeenCalledTimes(1));
      expect(api.saveReferral.mock.calls[0][1].includeDocuments).toEqual(['progress-note', 'patient-education']);
    });

    it('is held as included once the discharge summary is ticked, saying why on hover', async () => {
      packetPreview.current = { documents: educationInSummary };
      const user = userEvent.setup();
      renderCard();

      const form = await addReferral(user);
      await user.click(includeBox(form, 'discharge-summary'));

      expect(includeBox(form, 'patient-education')).toBeDisabled();
      await user.hover(within(form).getByText('Patient Education'));
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        PACKET_PATIENT_EDUCATION_IN_DISCHARGE_SUMMARY_REASON
      );
    });
  });

  it('offers the visit documents, and saving, only once their availability has loaded', async () => {
    packetPreview.current = undefined;
    packetPreview.loading = true;
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));
    const form = screen.getByTestId(dataTestIds.referrals.form);
    expect(within(form).getByTestId(dataTestIds.referrals.includeDocumentsLoading)).toBeInTheDocument();
    PACKET_DOCUMENT_ORDER.forEach((kind) =>
      expect(within(form).queryByTestId(dataTestIds.referrals.includeDocument(kind))).not.toBeInTheDocument()
    );
    [
      dataTestIds.referrals.saveButton,
      dataTestIds.referrals.previewButton,
      dataTestIds.referrals.sendMenuButton,
    ].forEach((action) => expect(within(form).getByTestId(action)).toBeDisabled());

    packetPreview.current = { documents: noLabsOrImaging };
    packetPreview.loading = false;
    await user.click(within(within(form).getByTestId(dataTestIds.referrals.specialty)).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'ENT' }));

    expect(within(form).queryByTestId(dataTestIds.referrals.includeDocumentsLoading)).not.toBeInTheDocument();
    expect(includeBox(form, 'progress-note')).toBeChecked();
    expect(includeBox(form, 'progress-note')).toBeEnabled();
    expect(includeBox(form, 'lab-results')).toBeDisabled();
    expect(includeBox(form, 'lab-results')).not.toBeChecked();
    expect(within(form).getByTestId(dataTestIds.referrals.saveButton)).toBeEnabled();
  });

  it('keeps the chosen kinds as they are when availability cannot be loaded', async () => {
    packetPreview.current = undefined;
    const user = userEvent.setup();
    renderCard();

    const form = await addReferral(user);
    expect(includeBox(form, 'lab-results')).toBeEnabled();
    expect(includeBox(form, 'lab-results')).toBeChecked();
    await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

    await waitFor(() => expect(api.saveReferral).toHaveBeenCalledTimes(1));
    expect(api.saveReferral.mock.calls[0][1].includeDocuments).toEqual([
      'progress-note',
      'lab-results',
      'radiology-results',
    ]);
  });
});

describe('ReferralsCard: opening the referral form PDF', () => {
  type FakeTab = { location: { href: string }; close: ReturnType<typeof vi.fn>; closed: boolean };
  let openedTabs: FakeTab[];

  beforeEach(() => {
    vi.clearAllMocks();
    accessibility.isAppointmentReadOnly = false;
    packetPreview.current = undefined;
    progressNoteConfig.current = { data: undefined, isLoading: false };
    api.listReferrals.mockResolvedValue({ referrals });
    openedTabs = [];
    vi.stubGlobal(
      'open',
      vi.fn(() => {
        const tab: FakeTab = { location: { href: '' }, close: vi.fn(), closed: false };
        openedTabs.push(tab);
        return tab;
      })
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, blob: async () => new Blob(['%PDF']) }))
    );
    URL.createObjectURL = vi.fn(() => 'blob:referral-form');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('Preview opens the tab during the click, before the save it waits on, then shows the PDF in it', async () => {
    let finishSave: (value: { referral: ReferralDTO }) => void = () => undefined;
    api.saveReferral.mockImplementation(() => new Promise((resolve) => (finishSave = resolve)));
    api.getReferralPdf.mockResolvedValue({ presignedURL: 'https://example.test/referral.pdf' });
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    await user.click(screen.getByTestId(dataTestIds.referrals.previewButton));

    expect(window.open).toHaveBeenCalledTimes(1);
    expect(window.open).toHaveBeenCalledWith('', '_blank');
    await waitFor(() => expect(api.saveReferral).toHaveBeenCalledTimes(1));
    expect(api.getReferralPdf).not.toHaveBeenCalled();

    finishSave({ referral: referrals[0] });

    await waitFor(() => expect(openedTabs[0].location.href).toBe('blob:referral-form'));
    expect(api.getReferralPdf).toHaveBeenCalledWith(expect.anything(), { referralId: referrals[0].id });
    expect(fetch).toHaveBeenCalledWith('https://example.test/referral.pdf', expect.anything());
    expect(window.open).toHaveBeenCalledTimes(1);
  });

  it('closes the reserved tab and says so when the form cannot be generated', async () => {
    api.saveReferral.mockResolvedValue({ referral: referrals[0] });
    api.getReferralPdf.mockRejectedValue(new Error('render failed'));
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    await user.click(screen.getByTestId(dataTestIds.referrals.previewButton));

    await waitFor(() => expect(openedTabs[0].close).toHaveBeenCalled());
    expect(enqueueSnackbar).toHaveBeenCalledWith('Failed to open the referral form. Please try again.', {
      variant: 'error',
    });
  });

  it('closes the reserved tab without generating anything when the form does not validate', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));
    await user.click(screen.getByTestId(dataTestIds.referrals.previewButton));

    await waitFor(() => expect(openedTabs[0].close).toHaveBeenCalled());
    expect(api.saveReferral).not.toHaveBeenCalled();
    expect(api.getReferralPdf).not.toHaveBeenCalled();
  });

  it('opens the PDF URL itself when the PDF cannot be fetched as a file', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 403, blob: async () => new Blob(['<Error/>']) }))
    );
    api.getReferralPdf.mockResolvedValue({ presignedURL: 'https://example.test/referral.pdf' });
    const answered: ReferralDTO = {
      ...referrals[0],
      status: 'response-received',
      responseDocumentReferenceIds: ['d1'],
    };
    api.listReferrals.mockResolvedValue({ referrals: [answered] });
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(answered.id)));
    await user.click(screen.getByTestId(dataTestIds.referrals.printLink));

    expect(window.open).toHaveBeenCalledWith('', '_blank');
    await waitFor(() => expect(openedTabs[0].location.href).toBe('https://example.test/referral.pdf'));
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});

describe('ReferralsCard: specialties', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    accessibility.isAppointmentReadOnly = false;
    packetPreview.current = undefined;
    progressNoteConfig.current = {
      data: { specialtyTransferOptions: ['Urology', 'Orthopedics'] },
      isLoading: false,
    };
    api.listReferrals.mockResolvedValue({ referrals });
  });

  it("offers the practice's configured specialties, then Other", async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));
    await user.click(within(screen.getByTestId(dataTestIds.referrals.specialty)).getByRole('combobox'));

    const options = (await screen.findAllByRole('option')).map((option) => option.textContent);
    expect(options).toEqual(['Orthopedics', 'Urology', 'Other']);
  });

  it('shows a saved specialty that is no longer configured as Other with its text', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[1].id)));

    const form = screen.getByTestId(dataTestIds.referrals.form);
    expect(within(form).getByTestId(dataTestIds.referrals.specialty)).toHaveTextContent('Other');
    expect(within(form).getByTestId(dataTestIds.referrals.specialtyOther)).toHaveValue('ENT');
  });
});

describe('ReferralsCard: closing a referral', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    accessibility.isAppointmentReadOnly = false;
    packetPreview.current = undefined;
    progressNoteConfig.current = { data: undefined, isLoading: false };
    api.listReferrals.mockResolvedValue({ referrals });
    api.updateReferralStatus.mockResolvedValue({ referral: { ...referrals[0], status: 'closed' } });
  });

  it('closes with the chosen reason and outcome from the dialog', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    await user.click(screen.getByTestId(dataTestIds.referrals.closeButton));
    const dialog = await screen.findByTestId(dataTestIds.referrals.closeDialog);
    // Close Referral stays enabled; without a reason it says what is missing instead of closing.
    await user.click(within(dialog).getByTestId(dataTestIds.dialog.proceedButton));
    expect(await within(dialog).findByText('Select a reason')).toBeInTheDocument();
    expect(api.updateReferralStatus).not.toHaveBeenCalled();

    await user.click(within(within(dialog).getByTestId(dataTestIds.referrals.closeReason)).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'Patient seen' }));
    await user.type(within(dialog).getByTestId(dataTestIds.referrals.closeOutcome), 'Cast placed');
    await user.click(within(dialog).getByTestId(dataTestIds.dialog.proceedButton));

    await waitFor(() => expect(api.updateReferralStatus).toHaveBeenCalledTimes(1));
    expect(api.updateReferralStatus).toHaveBeenCalledWith(expect.anything(), {
      action: 'close',
      referralId: referrals[0].id,
      reason: 'patient-seen',
      outcome: 'Cast placed',
    });
    await waitFor(() => expect(screen.queryByTestId(dataTestIds.referrals.closeDialog)).toBeNull());
  });
});

describe('PatientReferralsTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    packetPreview.current = undefined;
    packetPreview.calls = [];
    progressNoteConfig.current = { data: undefined, isLoading: false };
    icdSearch.codes = [];
    api.listReferrals.mockResolvedValue({ referrals });
    api.saveReferral.mockImplementation(async (_oystehr: unknown, input: { reason: string }) => ({
      referral: { ...referrals[0], reason: input.reason },
    }));
  });

  it("lets a visit's referral be edited from the patient record, keeping its visit", async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <PatientReferralsTab patientId="patient-1" />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await user.click(await screen.findByTestId(dataTestIds.referrals.row(referrals[0].id)));

    const form = screen.getByTestId(dataTestIds.referrals.form);
    await user.type(within(form).getByTestId(dataTestIds.referrals.reason), '; seen in ED');
    await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

    await waitFor(() => expect(api.saveReferral).toHaveBeenCalledTimes(1));
    expect(api.saveReferral.mock.calls[0][1]).toMatchObject({
      referralId: referrals[0].id,
      patientId: 'patient-1',
      encounterId: 'encounter-1',
      reason: `${referrals[0].reason}; seen in ED`,
    });
    expect(within(form).getByTestId(dataTestIds.referrals.sendFaxButton)).toBeEnabled();
  });

  it('lists the referrals with their date and the shared no-recipient label, under the same header as the card', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <PatientReferralsTab patientId="patient-1" />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const row = await screen.findByTestId(dataTestIds.referrals.row(referrals[1].id));
    expect(row).toHaveTextContent('11/01/2026');
    expect(row).toHaveTextContent('No recipient');
    expect(row).not.toHaveTextContent('No recipient: patient chooses');
    expect(screen.getByTestId(dataTestIds.referrals.card)).toHaveTextContent('Referrals2');
    expect(screen.getByTestId(dataTestIds.referrals.addButton)).toBeEnabled();
  });

  it("links a referral's visit to that visit's Plan tab, with the referral open", async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <PatientReferralsTab patientId="patient-1" />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const row = await screen.findByTestId(dataTestIds.referrals.row(referrals[0].id));
    expect(within(row).getByRole('link', { name: 'Visit' })).toHaveAttribute(
      'href',
      `/in-person/appointment-1/plan?referralId=${referrals[0].id}`
    );
  });

  it('adds a referral without a visit from the patient record', async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <PatientReferralsTab patientId="patient-1" />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));

    const form = screen.getByTestId(dataTestIds.referrals.form);
    expect(screen.getByText('No visit: created from the patient record')).toBeInTheDocument();
    expect(form).not.toHaveTextContent('This visit');
    expect(packetPreview.calls.every((call) => !call.enabled)).toBe(true);
  });

  it('finds a diagnosis by ICD-10 search, with no visit diagnoses to offer', async () => {
    icdSearch.codes = [{ code: 'M17.11', display: 'Unilateral primary osteoarthritis, right knee' }];
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <PatientReferralsTab patientId="patient-1" />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));
    const diagnoses = within(screen.getByTestId(dataTestIds.referrals.form)).getByTestId(
      dataTestIds.referrals.diagnoses
    );
    const search = within(diagnoses).getByRole('combobox');
    await user.click(search);
    expect(await screen.findByText('Start typing to load results')).toBeInTheDocument();

    await user.type(search, 'knee');
    await user.click(
      await screen.findByRole(
        'option',
        { name: 'M17.11 Unilateral primary osteoarthritis, right knee' },
        { timeout: 3000 }
      )
    );

    expect(diagnoses).toHaveTextContent('M17.11 Unilateral primary osteoarthritis, right knee');
  });

  it('opens and closes a referral from the keyboard with its Expand button, which says whether it is open', async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <PatientReferralsTab patientId="patient-1" />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const expand = await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id));
    expect(expand).toHaveAttribute('aria-expanded', 'false');

    expand.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId(dataTestIds.referrals.form)).toBeInTheDocument();
    expect(expand).toHaveAttribute('aria-expanded', 'true');
    expect(expand).toHaveTextContent('Collapse');

    await user.keyboard(' ');
    expect(screen.queryByTestId(dataTestIds.referrals.form)).not.toBeInTheDocument();
  });

  it('drops an unsaved new referral when the record switches to another patient, so it cannot be saved to them', async () => {
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tabFor = (patientId: string): JSX.Element => (
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <PatientReferralsTab patientId={patientId} />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const { rerender } = render(tabFor('patient-1'));

    await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));
    const form = screen.getByTestId(dataTestIds.referrals.form);
    await user.type(within(form).getByTestId(dataTestIds.referrals.reason), 'Knee pain');

    rerender(tabFor('patient-2'));

    expect(screen.queryByTestId(dataTestIds.referrals.form)).not.toBeInTheDocument();
    expect(screen.getByTestId(dataTestIds.referrals.addButton)).toBeEnabled();
  });
});

describe('ReferralsCard: a new referral kept as a draft', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    flags.sendgridEnabled = false;
    accessibility.isAppointmentReadOnly = false;
    packetPreview.current = undefined;
    packetPreview.loading = false;
    progressNoteConfig.current = { data: undefined, isLoading: false };
    chart.diagnosis = [];
    chart.cache = undefined;
    api.listReferrals.mockResolvedValue({ referrals });
    api.saveReferral.mockImplementation(async (_oystehr: unknown, input: { reason: string }) => ({
      referral: { ...referrals[1], id: '33333333-3333-4333-8333-333333333333', reason: input.reason },
    }));
  });

  const hasReferralDraft = (): boolean => useReferralDraftStore.getState().hasDraft('encounter-1');

  const startReferral = async (user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
    await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));
    const form = screen.getByTestId(dataTestIds.referrals.form);
    await user.click(within(within(form).getByTestId(dataTestIds.referrals.specialty)).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'ENT' }));
    await user.type(within(form).getByTestId(dataTestIds.referrals.reason), 'Recurrent otitis media');
    return form;
  };

  it('reopens an unsaved new referral with what was entered when the card is left and opened again', async () => {
    const user = userEvent.setup();
    const unmount = renderCard();
    const form = await startReferral(user);
    expect(form).toHaveTextContent('You have a referral in progress. Your draft will be saved.');
    unmount();

    renderCard();

    const restored = await screen.findByTestId(dataTestIds.referrals.form);
    expect(within(restored).getByTestId(dataTestIds.referrals.reason)).toHaveValue('Recurrent otitis media');
    expect(within(restored).getByTestId(dataTestIds.referrals.specialty)).toHaveTextContent('ENT');
    expect(restored).toHaveTextContent(
      'Your previously entered data has been restored. Click "Clear Form" to start fresh.'
    );
    expect(screen.getByTestId(dataTestIds.referrals.addButton)).toBeDisabled();
  });

  it('keeps a picked directory contact and its fax on the restored referral', async () => {
    vi.mocked(searchAddressBook).mockResolvedValue({
      contacts: [{ id: 'c-fax', organizationName: 'Lakeside ENT', fax: '+12125550100', tags: [] }],
    });
    const user = userEvent.setup();
    const unmount = renderCard();
    const form = await startReferral(user);
    await user.click(within(form).getByTestId(dataTestIds.referrals.recipient).querySelector('input')!);
    await user.click(await screen.findByRole('option', { name: /Lakeside ENT/ }));
    const fax = faxInput(form).value;
    expect(fax).not.toBe('');
    unmount();

    renderCard();

    const restored = await screen.findByTestId(dataTestIds.referrals.form);
    expect(within(restored).getByTestId(dataTestIds.referrals.recipient).querySelector('input')).toHaveValue(
      'Lakeside ENT'
    );
    expect(faxInput(restored)).toHaveValue(fax);
    await user.click(within(restored).getByTestId(dataTestIds.referrals.saveButton));
    await waitFor(() => expect(api.saveReferral).toHaveBeenCalledTimes(1));
    expect(api.saveReferral.mock.calls[0][1]).toMatchObject({ recipientContactId: 'c-fax', specialty: 'ENT' });
  });

  it('starts over from Clear Form, dropping the draft', async () => {
    const user = userEvent.setup();
    const unmount = renderCard();
    await startReferral(user);
    unmount();
    renderCard();

    const restored = await screen.findByTestId(dataTestIds.referrals.form);
    await user.click(within(restored).getByTestId(dataTestIds.referrals.clearFormButton));

    expect(within(restored).getByTestId(dataTestIds.referrals.reason)).toHaveValue('');
    expect(restored).not.toHaveTextContent('Your previously entered data has been restored');
    expect(within(restored).queryByTestId(dataTestIds.referrals.clearFormButton)).toBeNull();
    expect(hasReferralDraft()).toBe(false);
  });

  it('drops the draft once the referral is saved', async () => {
    const user = userEvent.setup();
    const unmount = renderCard();
    const form = await startReferral(user);
    await user.click(within(form).getByTestId(dataTestIds.referrals.saveButton));

    await waitFor(() => expect(screen.queryByTestId(dataTestIds.referrals.form)).toBeNull());
    expect(hasReferralDraft()).toBe(false);
    unmount();
    renderCard();
    await screen.findByTestId(dataTestIds.referrals.row(referrals[0].id));
    expect(screen.queryByTestId(dataTestIds.referrals.form)).toBeNull();
  });

  it('drops the draft when the new referral is discarded', async () => {
    const user = userEvent.setup();
    renderCard();
    await startReferral(user);

    await user.click(screen.getByRole('button', { name: 'Discard' }));

    expect(screen.queryByTestId(dataTestIds.referrals.form)).toBeNull();
    expect(hasReferralDraft()).toBe(false);
  });

  it('does not keep a new referral nothing was entered in', async () => {
    const user = userEvent.setup();
    const unmount = renderCard();
    await user.click(await screen.findByTestId(dataTestIds.referrals.addButton));
    expect(screen.getByTestId(dataTestIds.referrals.form)).not.toHaveTextContent('Your draft will be saved');
    unmount();

    renderCard();

    await screen.findByTestId(dataTestIds.referrals.row(referrals[0].id));
    expect(screen.queryByTestId(dataTestIds.referrals.form)).toBeNull();
    expect(hasReferralDraft()).toBe(false);
  });

  it('keeps no draft for a referral that is already saved', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByTestId(dataTestIds.referrals.expandButton(referrals[0].id)));
    await user.type(screen.getByTestId(dataTestIds.referrals.reason), '; seen in ED');

    expect(hasReferralDraft()).toBe(false);
  });
});
