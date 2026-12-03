import { DataGridProProps } from '@mui/x-data-grid-pro';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { MemoryRouter } from 'react-router-dom';
import {
  ErxEventDTO,
  PrescribedMedicationDTO,
  PrescriptionStatementDTO,
} from 'utils/lib/types/api/chart-data/chart-data.types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrescriptionTable } from '../../src/features/visits/in-person/components/erx/PrescriptionTable';

const daysAgo = (days: number): string => DateTime.utc().minus({ days }).toISO()!;
const localDate = (sent: string, days: number): string =>
  DateTime.fromISO(sent).toLocal().plus({ days }).toFormat('MM/dd/yyyy');
const VISIT_START = daysAgo(10);
const ENCOUNTER_ID = 'enc-1';
const APPOINTMENT = {
  id: 'appt-1',
  start: VISIT_START,
  description: 'Ear pain',
  appointmentType: { text: 'prebook' },
  meta: { tag: [{ code: 'OTTEHR-IP' }] },
};
const accepted = (sent: string): ErxEventDTO[] => [
  { code: 'ordered', recorded: sent },
  { code: 'accepted', recorded: sent },
];
const statement = (overrides: Partial<PrescriptionStatementDTO> = {}): PrescriptionStatementDTO => ({
  id: 'ms-1',
  status: 'active',
  ...overrides,
});
const prescription = (
  resourceId: string,
  name: string,
  sent: string,
  overrides: Partial<PrescribedMedicationDTO> = {}
): PrescribedMedicationDTO => ({
  resourceId,
  name,
  status: 'active',
  instructions: `Directions for ${name}`,
  pharmacyName: 'Apex Discount Drugs',
  encounterId: ENCOUNTER_ID,
  sent,
  events: accepted(sent),
  statement: statement({ id: `ms-${resourceId}` }),
  ...overrides,
});

// Sent 10 days ago, 30 days' supply: 20 days to go.
const FUTURE = prescription('mr-future', 'Lisinopril 10 mg Tablet', daysAgo(10), {
  order: { daysSupply: 30, numberOfRefills: 0 },
});
// Sent 40 days ago for 10 days: ran out 30 days ago, still Active.
const PAST = prescription('mr-past', 'Amoxicillin 400 mg/5ml Susp', daysAgo(40), {
  order: { daysSupply: 10, numberOfRefills: 0 },
});
// Two more fills after the first: 40 days ago plus 3 × 10 days.
const REFILLS = prescription('mr-refills', 'Cetirizine 1 mg/ml Solution', daysAgo(40), {
  order: { daysSupply: 10, numberOfRefills: 2 },
});
// A renewal stores its fills, not its refills: 40 days ago plus 2 × 10 days.
const RENEWAL = prescription('mr-renewal', 'Montelukast 4 mg Chewable Tablet', daysAgo(40), {
  order: { daysSupply: 10, numberOfRefills: 2 },
  events: [...accepted(daysAgo(40)), { code: 'renewed', recorded: daysAgo(40) }],
});
// As needed by the frequency blank: never orange.
const PRN = prescription('mr-prn', 'Ibuprofen 100 mg/5ml Susp', daysAgo(40), {
  instructions: 'Take 7.5 mL by mouth every 6 hours for up to 5 days',
  order: {
    daysSupply: 5,
    numberOfRefills: 0,
    metadata: {
      version: 1,
      route: 'by mouth',
      dose: '7.5 mL',
      frequency: 'every 6 hours as needed',
      durationDays: '5',
    },
  },
});
// As needed by the directions alone.
const PRN_TEXT = prescription('mr-prn-text', 'Albuterol 90 mcg/act Inhaler', daysAgo(40), {
  instructions: 'Inhale 2 puffs every 4 hours as needed, with spacer',
  order: { daysSupply: 30, numberOfRefills: 1 },
});
const NO_SUPPLY = prescription('mr-none', 'Hydrocortisone 1% Cream', daysAgo(5), {
  order: { numberOfRefills: 0 },
});
const INACTIVE = prescription('mr-inactive', 'Prednisolone 15 mg/5ml Solution', daysAgo(40), {
  order: { daysSupply: 5, numberOfRefills: 0 },
  statement: statement({
    id: 'ms-inactive',
    status: 'stopped',
    statusChanges: [{ status: 'stopped', by: 'Abrams, Daniel', at: '2026-10-20T15:00:00.000Z' }],
    note: 'Finished early',
  }),
});
// Cancelled, with the eRx service's statement still active.
const CANCELLED = prescription('mr-cancelled', 'Ondansetron 4 mg/5ml Sol', daysAgo(2), {
  status: 'cancelled',
  order: { daysSupply: 3, numberOfRefills: 0 },
  events: [...accepted(daysAgo(2)), { code: 'cancelled', recorded: daysAgo(1) }],
});
// Not accepted by Surescripts yet: no statement.
const SENDING = prescription('mr-sending', 'Azithromycin 200 mg/5ml Susp', daysAgo(0), {
  status: 'draft',
  events: [{ code: 'ordered', recorded: daysAgo(0) }],
  statement: undefined,
  order: { daysSupply: 5, numberOfRefills: 0 },
});
// Ordered outside this visit.
const ELSEWHERE = prescription('mr-elsewhere', 'Fluticasone 50 mcg/act Spray', daysAgo(3), {
  encounterId: 'enc-other',
  order: { daysSupply: 30, numberOfRefills: 0 },
});
// Ten rows: one page.
const ROWS = [FUTURE, PAST, REFILLS, RENEWAL, PRN, PRN_TEXT, NO_SUPPLY, INACTIVE, CANCELLED, SENDING];

const mocks = vi.hoisted(() => ({
  refetch: vi.fn(),
  setSectionData: vi.fn(),
  updateErxPrescription: vi.fn(),
  rows: [] as PrescribedMedicationDTO[],
}));

// jsdom measures nothing, so the grid's virtualization would render no rows.
vi.mock('@mui/x-data-grid-pro', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mui/x-data-grid-pro')>();
  return {
    ...actual,
    DataGridPro: (props: DataGridProProps) => <actual.DataGridPro {...props} disableVirtualization />,
  };
});
vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn(), closeSnackbar: vi.fn() }));
vi.mock('src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {} }) }));
vi.mock('src/api/api', () => ({ updateErxPrescription: mocks.updateErxPrescription }));
vi.mock('../../src/features/visits/shared/hooks/useChartSection', () => ({
  useChartSection: () => ({
    isLoading: false,
    isFetching: false,
    data: { prescribedMedications: mocks.rows, prescribedMedicationsRequesterPractitioners: [] },
    refetch: mocks.refetch,
    setSectionData: mocks.setSectionData,
  }),
}));
vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({ appointment: APPOINTMENT, encounter: { id: ENCOUNTER_ID } }),
}));

const renderTable = (): ReturnType<typeof userEvent.setup> => {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <PrescriptionTable />
      </QueryClientProvider>
    </MemoryRouter>
  );
  return user;
};
// The table's row, not the medication's hover card, which repeats the name.
const row = (name: string): HTMLElement =>
  screen
    .getAllByText(name)
    .map((element) => element.closest<HTMLElement>('[role="row"]'))
    .find(Boolean)!;
const cell = (name: string, field: string): HTMLElement =>
  row(name).querySelector<HTMLElement>(`[data-field="${field}"]`)!;
const takingChip = (name: string): HTMLElement => within(cell(name, 'taking')).getByRole('button');
const ran = (name: string): HTMLElement | null => within(cell(name, 'supplyEnds')).queryByTestId('WarningAmberIcon');

describe('Prescription table: taking, supply ends and notes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rows = ROWS;
    mocks.updateErxPrescription.mockImplementation(async (_oystehr: unknown, { status, note }) => ({
      statement: statement({
        id: 'ms-x',
        status: status ?? 'active',
        note,
        statusChanges: [{ status: status ?? 'active', by: 'Rivera, Jamie', at: daysAgo(0) }],
      }),
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lays the columns out as Medication, the unlabelled actions, Ordered, Status, Taking, Supply ends, Notes', () => {
    renderTable();
    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent);
    expect(headers.slice(2)).toEqual(['Medication', '', 'Ordered', 'Status', 'Taking', 'Supply ends', 'Notes']);
    // The expander leads the row, before the checkbox, as on Ottehr's other expandable tables.
    const [toggle, check] = Array.from(row(FUTURE.name!).querySelectorAll<HTMLElement>('[data-field]'));
    expect(within(toggle).getByRole('button', { name: 'Details' })).toBeInTheDocument();
    expect(within(check).getByRole('checkbox', { hidden: true })).toBeInTheDocument();
    expect(within(cell(FUTURE.name!, 'actions')).queryByRole('button', { name: 'Details' })).toBeNull();
    expect(screen.getAllByRole('columnheader')[3]).toHaveAttribute('aria-label', 'Actions');
  });

  it('shows when the supply ends: the send date plus the days’ supply of every fill', () => {
    renderTable();
    expect(cell(FUTURE.name!, 'supplyEnds')).toHaveTextContent(localDate(FUTURE.sent!, 30));
    expect(ran(FUTURE.name!)).toBeNull();
    // The first fill plus two refills
    expect(cell(REFILLS.name!, 'supplyEnds')).toHaveTextContent(localDate(REFILLS.sent!, 30));
    // A renewal's number is its fills
    expect(cell(RENEWAL.name!, 'supplyEnds')).toHaveTextContent(localDate(RENEWAL.sent!, 20));
    expect(cell(NO_SUPPLY.name!, 'supplyEnds')).toHaveTextContent('—');
  });

  it('warns when the supply ran out and the prescription is still Active', async () => {
    const user = renderTable();
    expect(cell(PAST.name!, 'supplyEnds')).toHaveTextContent(localDate(PAST.sent!, 10));
    expect(ran(PAST.name!)).not.toBeNull();
    await user.hover(ran(PAST.name!)!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'The supply ran out and the prescription is still marked Active'
    );
    // Past, but Inactive: the date in grey, no warning
    expect(cell(INACTIVE.name!, 'supplyEnds')).toHaveTextContent(localDate(INACTIVE.sent!, 5));
    expect(ran(INACTIVE.name!)).toBeNull();
    expect(ran(CANCELLED.name!)).toBeNull();
  });

  // The pharmacy may never have received an order Surescripts hasn't accepted, so it has no supply to run out.
  it('shows no supply end for an errored prescription or one stuck in Sending', () => {
    mocks.rows = [
      prescription('mr-error', 'Cefdinir 250 mg/5ml Susp', daysAgo(40), {
        status: 'stopped',
        events: [
          { code: 'ordered', recorded: daysAgo(40) },
          { code: 'error 601', recorded: daysAgo(40) },
        ],
        statement: undefined,
        order: { daysSupply: 10, numberOfRefills: 0 },
      }),
      { ...SENDING, sent: daysAgo(40) },
    ];
    renderTable();
    expect(cell('Cefdinir 250 mg/5ml Susp', 'supplyEnds')).toHaveTextContent('—');
    expect(cell(SENDING.name!, 'supplyEnds')).toHaveTextContent('—');
    expect(ran(SENDING.name!)).toBeNull();
  });

  it('never warns for an as-needed order, by its frequency blank or its directions', () => {
    renderTable();
    expect(cell(PRN.name!, 'supplyEnds')).toHaveTextContent(`${localDate(PRN.sent!, 5)}As needed`);
    expect(ran(PRN.name!)).toBeNull();
    expect(cell(PRN_TEXT.name!, 'supplyEnds')).toHaveTextContent(`${localDate(PRN_TEXT.sent!, 60)}As needed`);
    expect(ran(PRN_TEXT.name!)).toBeNull();
  });

  // The patient never got a supply the pharmacy didn't dispense (domain r5 #1, staging a6702446); a later fill wins.
  it('never warns once the pharmacy reports it not dispensed, until a later dispense', () => {
    const notDispensed = prescription('mr-not-dispensed', 'Mupirocin 2% Ointment', daysAgo(40), {
      order: { daysSupply: 7, numberOfRefills: 0 },
      events: [...accepted(daysAgo(40)), { code: 'notdispensed', recorded: daysAgo(37) }],
    });
    const dispensedLater = prescription('mr-dispensed-later', 'Cephalexin 250 mg/5ml Susp', daysAgo(40), {
      order: { daysSupply: 7, numberOfRefills: 0 },
      events: [
        ...accepted(daysAgo(40)),
        { code: 'notdispensed', recorded: daysAgo(37) },
        { code: 'dispensed', recorded: daysAgo(36) },
      ],
    });
    mocks.rows = [notDispensed, dispensedLater];
    renderTable();
    expect(cell(notDispensed.name!, 'supplyEnds')).toHaveTextContent(
      `${localDate(notDispensed.sent!, 7)}Not dispensed`
    );
    expect(ran(notDispensed.name!)).toBeNull();
    expect(cell(dispensedLater.name!, 'supplyEnds')).not.toHaveTextContent('Not dispensed');
    expect(ran(dispensedLater.name!)).not.toBeNull();
  });

  it('shows a cancelled prescription as Inactive, and the chip can’t be switched', async () => {
    const user = renderTable();
    const chip = takingChip(CANCELLED.name!);
    expect(chip).toHaveTextContent('Inactive');
    expect(chip).toHaveClass('Mui-disabled');
    await user.hover(chip.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('A cancelled prescription is always inactive');
  });

  // The pharmacy discontinues the original once a change request is approved, as it does a cancelled one.
  it('shows a prescription replaced by an approved change request as Inactive, locked, with its supply in grey', async () => {
    const replaced = prescription('mr-replaced', 'Amoxicillin 500 mg Capsule', daysAgo(40), {
      order: { daysSupply: 10, numberOfRefills: 0 },
      events: [
        ...accepted(daysAgo(40)),
        { code: 'changerequested', recorded: daysAgo(39) },
        { code: 'changeapproved', text: 'Change approved: Generic Substitution', recorded: daysAgo(39) },
      ],
    });
    mocks.rows = [replaced];
    const user = renderTable();
    const chip = takingChip(replaced.name!);
    expect(chip).toHaveTextContent('Inactive');
    expect(chip).toHaveClass('Mui-disabled');
    expect(cell(replaced.name!, 'supplyEnds')).toHaveTextContent(localDate(replaced.sent!, 10));
    expect(ran(replaced.name!)).toBeNull();
    await user.hover(chip.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Replaced by an approved change request');
  });

  // The table stays a list; who switched Taking and when is part of the row's history.
  it('lists each time staff marked Taking, who and when, in the history, not under the chip', async () => {
    const marked = prescription('mr-marked', 'Prednisolone 15 mg/5ml Solution', daysAgo(40), {
      order: { daysSupply: 5, numberOfRefills: 0 },
      events: [...accepted(daysAgo(40)), { code: 'dispensed', text: 'Dispensed', recorded: daysAgo(30) }],
      statement: statement({
        id: 'ms-marked',
        status: 'stopped',
        statusChanges: [
          { status: 'stopped', by: 'Rivera, Jamie', at: daysAgo(35) },
          { status: 'active', by: 'Rivera, Jamie', at: daysAgo(34) },
          { status: 'stopped', by: 'Abrams, Daniel', at: daysAgo(10) },
        ],
      }),
    });
    mocks.rows = [marked];
    const user = renderTable();
    expect(cell(marked.name!, 'taking')).toHaveTextContent(/^Inactive$/);
    await user.click(within(row(marked.name!)).getByRole('button', { name: 'Details' }));
    const region = await screen.findByRole('region', { name: /^Details and history/ });
    const items = within(region).getAllByRole('listitem');
    // In time order among the eRx events: dispensed 30 days ago sits between the second and third switch.
    expect(items.slice(-4).map((item) => item.querySelector('.what')!.textContent)).toEqual([
      'Marked inactiveRivera, Jamie',
      'Marked activeRivera, Jamie',
      'Dispensed',
      'Marked inactiveAbrams, Daniel',
    ]);
    expect(items.at(-1)).toHaveTextContent(DateTime.fromISO(daysAgo(10)).toLocal().toFormat('MM/dd h:mm a'));
  });

  it('disables the chip and the note until Surescripts accepts the prescription', async () => {
    const user = renderTable();
    expect(takingChip(SENDING.name!)).toHaveClass('Mui-disabled');
    expect(within(cell(SENDING.name!, 'note')).getByRole('textbox')).toBeDisabled();
    await user.hover(takingChip(SENDING.name!).parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Available once Surescripts accepts the prescription');
  });

  // Surescripts never accepts an errored prescription, so the patient can't be taking it.
  it('shows an errored prescription as Inactive, locked, since it never reached the pharmacy', async () => {
    const errored = prescription('mr-error', 'Cefdinir 250 mg/5ml Susp', daysAgo(2), {
      status: 'stopped',
      events: [
        { code: 'ordered', recorded: daysAgo(2) },
        { code: 'error 601', recorded: daysAgo(2) },
      ],
      statement: undefined,
      order: { daysSupply: 10, numberOfRefills: 0 },
    });
    mocks.rows = [errored];
    const user = renderTable();
    const chip = takingChip(errored.name!);
    expect(chip).toHaveTextContent('Inactive');
    expect(chip).toHaveClass('Mui-disabled');
    await user.hover(chip.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent("The prescription didn't reach the pharmacy");
    await user.unhover(chip.parentElement!);
    const note = within(cell(errored.name!, 'note')).getByRole('textbox');
    expect(note).toBeDisabled();
    await user.hover(note.closest('.MuiInputBase-root')!.parentElement!);
    await waitFor(() =>
      expect(screen.getAllByRole('tooltip').at(-1)).toHaveTextContent("The prescription didn't reach the pharmacy")
    );
  });

  // The chip shows the switch, so only a failed save says anything.
  it('switches Taking on click without a message', async () => {
    const user = renderTable();
    await user.click(takingChip(FUTURE.name!));
    await waitFor(() => expect(mocks.setSectionData).toHaveBeenCalledTimes(1));
    expect(mocks.updateErxPrescription).toHaveBeenCalledWith(
      {},
      { medicationRequestId: 'mr-future', status: 'stopped' }
    );
    expect(enqueueSnackbar).not.toHaveBeenCalled();
    // The chip doesn't tick the row.
    expect(within(row(FUTURE.name!)).getByRole('checkbox', { hidden: true })).not.toBeChecked();
  });

  it('switches the chip at once and saves in the background, in click order', async () => {
    const saves: { status?: string; resolve: () => void }[] = [];
    mocks.updateErxPrescription.mockImplementation(
      (_oystehr: unknown, { status }) =>
        new Promise((resolve) =>
          saves.push({ status, resolve: () => resolve({ statement: statement({ id: 'ms-x', status }) }) })
        )
    );
    const user = renderTable();
    await user.click(takingChip(FUTURE.name!));
    expect(takingChip(FUTURE.name!)).toHaveTextContent('Inactive');
    expect(takingChip(FUTURE.name!)).not.toHaveClass('Mui-disabled');
    // A second click before the first save finishes waits for it.
    await user.click(takingChip(FUTURE.name!));
    expect(takingChip(FUTURE.name!)).toHaveTextContent('Active');
    await waitFor(() => expect(saves).toHaveLength(1));
    saves[0].resolve();
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(saves.map(({ status }) => status)).toEqual(['stopped', 'active']);
    // The first save's answer doesn't flip the chip back while the second is on its way.
    expect(takingChip(FUTURE.name!)).toHaveTextContent('Active');
    saves[1].resolve();
    await waitFor(() => expect(mocks.setSectionData).toHaveBeenCalledTimes(2));
  });

  it('shows the Taking status the server kept in the row', async () => {
    const user = renderTable();
    await user.click(takingChip(FUTURE.name!));
    await waitFor(() => expect(mocks.setSectionData).toHaveBeenCalledTimes(1));
    const updater = mocks.setSectionData.mock.calls[0][0] as (previous: {
      prescribedMedications: PrescribedMedicationDTO[];
    }) => { prescribedMedications: PrescribedMedicationDTO[] };
    const next = updater({ prescribedMedications: ROWS }).prescribedMedications;
    expect(next.find((item) => item.resourceId === 'mr-future')?.statement).toMatchObject({ status: 'stopped' });
    expect(next.find((item) => item.resourceId === 'mr-past')?.statement).toMatchObject({ status: 'active' });
  });

  it('tells the user when the switch fails, and leaves the row as it was', async () => {
    mocks.updateErxPrescription.mockRejectedValueOnce(new Error('boom'));
    const user = renderTable();
    await user.click(takingChip(FUTURE.name!));
    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith(`Unable to save ${FUTURE.name}. Please try again.`, {
        variant: 'error',
      })
    );
    expect(mocks.setSectionData).not.toHaveBeenCalled();
    await waitFor(() => expect(takingChip(FUTURE.name!)).toHaveTextContent('Active'));
  });

  it('opens the note on click without ticking or expanding the row, and saves it', async () => {
    const user = renderTable();
    const note = within(cell(FUTURE.name!, 'note')).getByRole('textbox', { name: `Note for ${FUTURE.name}` });
    expect(note).toHaveAttribute('placeholder', 'Add internal note...');
    expect(note).toHaveAttribute('maxlength', '160');
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    await user.click(note);
    expect(within(row(FUTURE.name!)).getByRole('checkbox', { hidden: true })).not.toBeChecked();
    expect(screen.queryByRole('region', { name: /^Details and history/ })).not.toBeInTheDocument();
    expect(within(row(FUTURE.name!)).getByRole('button', { name: 'Details' })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    await user.type(note, 'Mom says finished 11/14');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mocks.updateErxPrescription).toHaveBeenCalledTimes(1));
    expect(mocks.updateErxPrescription).toHaveBeenCalledWith(
      {},
      { medicationRequestId: 'mr-future', note: 'Mom says finished 11/14' }
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument());
    expect(within(row(FUTURE.name!)).getByRole('checkbox', { hidden: true })).not.toBeChecked();
  });

  it('shows the saved note at rest', () => {
    renderTable();
    expect(within(cell(INACTIVE.name!, 'note')).getByRole('textbox')).toHaveValue('Finished early');
  });

  // A fixed two-line box would hold a one-line note at its top, above the middle of a tall row.
  it('sizes the note at rest to its lines, up to two, so it centres in the row', () => {
    renderTable();
    const note = within(cell(INACTIVE.name!, 'note')).getByRole('textbox');
    expect(note.style.maxHeight).toBe('3em');
    expect(note.style.height).not.toBe('3em');
  });

  it('names who ordered it and links the visit in the details; an order from elsewhere has none', async () => {
    mocks.rows = [FUTURE, ELSEWHERE];
    const user = renderTable();
    await user.click(within(row(FUTURE.name!)).getByRole('button', { name: 'Details' }));
    const details = (await screen.findByRole('region', { name: /^Details and history/ })).querySelector('dl')!;
    expect(details).not.toHaveTextContent('Prescriber');
    const visitDate = DateTime.fromISO(VISIT_START).toLocal().toFormat('MM/dd/yyyy');
    const link = within(details).getByRole('link', { name: `${visitDate} · In-Person Pre-booked · Ear pain` });
    expect(link).toHaveAttribute('href', '/in-person/appt-1');
    await user.click(within(row(ELSEWHERE.name!)).getByRole('button', { name: 'Details' }));
    const other = screen
      .getAllByRole('region', { name: /^Details and history/ })
      .find((region) => region.getAttribute('aria-label')?.includes(ELSEWHERE.name!))!
      .querySelector('dl')!;
    expect(other).toHaveTextContent('VisitNone');
    expect(within(other).queryByRole('link')).not.toBeInTheDocument();
  });

  // The eRx service keeps an approved refill request on the original visit's encounter, though it wasn't ordered there.
  it('names no visit for an approved refill request', async () => {
    mocks.rows = [RENEWAL];
    const user = renderTable();
    await user.click(within(row(RENEWAL.name!)).getByRole('button', { name: 'Details' }));
    const details = (await screen.findByRole('region', { name: /^Details and history/ })).querySelector('dl')!;
    expect(details).toHaveTextContent('VisitNone (approved refill request)');
    expect(within(details).queryByRole('link')).not.toBeInTheDocument();
  });

  // An approved change request too: the eRx service saves it on the original's visit.
  it('names no visit for an approved change request', async () => {
    const changed = prescription('mr-changed', 'Amoxicillin 500 mg Capsule', daysAgo(3), {
      order: { daysSupply: 10, numberOfRefills: 0 },
      events: [...accepted(daysAgo(3)), { code: 'changed', text: 'Prescription changed', recorded: daysAgo(3) }],
    });
    mocks.rows = [changed];
    const user = renderTable();
    await user.click(within(row(changed.name!)).getByRole('button', { name: 'Details' }));
    const details = (await screen.findByRole('region', { name: /^Details and history/ })).querySelector('dl')!;
    expect(details).toHaveTextContent('VisitNone (approved change request)');
    expect(within(details).queryByRole('link')).not.toBeInTheDocument();
  });
});
