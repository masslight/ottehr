import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ─── Mocks (must come before component imports) ─────────────────────────────

const { mockCreateUpdateOrder, mockNavigate, mockEnqueueSnackbar, accessibility, quickPickHook } = vi.hoisted(() => ({
  mockCreateUpdateOrder: vi.fn(),
  mockNavigate: vi.fn(),
  mockEnqueueSnackbar: vi.fn(),
  accessibility: { isAppointmentReadOnly: false },
  quickPickHook: { getValues: undefined as undefined | (() => any), openQuickPickDialog: vi.fn() },
}));

// The order being edited, as get-immunization-orders returns it: the same object on every render.
const SAVED_ORDER = vi.hoisted(() => ({
  orders: [
    {
      id: 'order-9',
      details: {
        medication: { id: '03', name: 'MMR' },
        dose: '0.5',
        units: 'ml',
        orderedProvider: { id: 'prov-2', name: 'Dr. Other' },
      },
      administrationDetails: {},
    },
  ],
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    // no orderId → isCreating = true
    useParams: () => ({ id: 'appt-1' }),
  };
});

vi.mock('notistack', () => ({
  enqueueSnackbar: mockEnqueueSnackbar,
}));

vi.mock('../../src/hooks/useAppClients', () => ({
  useApiClients: () => ({}),
}));

// An administrator who is also a provider: lines get "Ordered by" by default and offer "Save as quick pick".
vi.mock('../../src/hooks/useEvolveUser', () => ({
  default: () => ({ hasRole: () => true, profile: 'Practitioner/prov-1', userName: 'Dr. Test' }),
}));

vi.mock('../../src/hooks/useCommandPaletteSource', () => ({
  useCommandPaletteSource: vi.fn(),
}));

vi.mock('../../src/hooks/usePendingQuickPick', () => ({
  usePendingQuickPick: vi.fn(),
}));

vi.mock('../../src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => accessibility,
}));

vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({
    resources: {
      encounter: { id: 'enc-imm-lines' },
      patient: { id: 'pat-1' },
    },
  }),
}));

vi.mock('../../src/features/visits/in-person/components/RoundedButton', () => ({
  ButtonRounded: ({ children, onClick }: any) => <button onClick={onClick}>{children}</button>,
}));

vi.mock('../../src/components/AccordionCard', () => ({
  AccordionCard: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('../../src/components/BaseBreadcrumbs', () => ({
  BaseBreadcrumbs: () => <div />,
}));

vi.mock('../../src/components/dialogs/CustomDialog', () => ({
  CustomDialog: () => <div />,
}));

vi.mock('../../src/features/visits/in-person/components/medication-administration/PageHeader', () => ({
  PageHeader: () => <div />,
}));

vi.mock('../../src/features/visits/in-person/components/WarningBlock', () => ({
  WarningBlock: () => <div />,
}));

vi.mock('../../src/features/visits/shared/components/QuickPickSaveDialogs', () => ({
  QuickPickSaveDialogs: () => <div />,
}));

vi.mock('../../src/features/immunization/hooks/useImmunizationQuickPickManagement', () => ({
  useImmunizationQuickPickManagement: ({ getValues }: { getValues: () => any }) => {
    quickPickHook.getValues = getValues;
    return {
      mergedQuickPicks: [],
      mergedQuickPicksLoading: false,
      quickPickDialogOpen: false,
      setQuickPickDialogOpen: vi.fn(),
      quickPickName: '',
      setQuickPickName: vi.fn(),
      existingQuickPicks: [],
      quickPickSaving: false,
      openQuickPickDialog: quickPickHook.openQuickPickDialog,
      onSaveAsQuickPick: vi.fn(),
    };
  },
}));

vi.mock('../../src/features/visits/in-person/hooks/useImmunization', () => ({
  useCancelImmunizationOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateUpdateImmunizationOrder: () => ({ mutateAsync: mockCreateUpdateOrder, isPending: false }),
  useGetImmunizationOrders: ({ orderId }: { orderId?: string }) => ({
    data: orderId ? SAVED_ORDER : undefined,
    isLoading: false,
  }),
}));

vi.mock('../../src/features/immunization/components/OrderHistoryTable', () => ({
  OrderHistoryTable: () => <div />,
}));

// A line shows its vaccine, dose and errors, and offers its remove button, a typed dose, a quick pick and "Save as
// quick pick".
vi.mock('../../src/features/immunization/components/ImmunizationSentences', () => ({
  ImmunizationSectionLabel: ({ children }: any) => <h3>{children}</h3>,
  ImmunizationSentences: ({ values, index, onChange, onRemove, onQuickPick, onSaveQuickPick, errors }: any) => (
    <div
      data-testid="immunization-line"
      data-vaccine={values.details.medication?.name ?? ''}
      data-dose={values.details.dose ?? ''}
      data-ordered-by={values.details.orderedProvider?.name ?? ''}
    >
      {errors.length > 0 && <p data-testid="line-errors">{errors.join('. ')}</p>}
      {onRemove && <button onClick={onRemove}>Remove immunization {index + 1}</button>}
      <button onClick={() => onChange({ ...values, details: { ...values.details, dose: '2' } })}>Type dose 2</button>
      <button
        onClick={() =>
          onQuickPick({ name: 'Tdap adult', vaccine: { id: '115', name: 'Tdap' }, dose: '0.5', units: 'ml' })
        }
      >
        Pick the quick pick
      </button>
      {onSaveQuickPick && <button onClick={onSaveQuickPick}>Save as quick pick</button>}
    </div>
  ),
}));

// ─── Component + real draft store (imports after all vi.mock calls) ──────────

import { ImmunizationDraftLine } from '../../src/features/immunization/components/immunizationLines';
import { ImmunizationOrderCreateEdit } from '../../src/features/immunization/pages/ImmunizationOrderCreateEdit';
import { usePendingQuickPick } from '../../src/hooks/usePendingQuickPick';
import { useImmunizationOrderStore } from '../../src/state/draft-data.store';

// ─── Constants ───────────────────────────────────────────────────────────────

const ENCOUNTER_ID = 'enc-imm-lines';
const PROVIDER = { id: 'prov-2', name: 'Dr. Other' };
const ADD_ANOTHER = 'Add another immunization';

const completeLine = (id: string, vaccine: string, dose: string): ImmunizationDraftLine => ({
  details: { medication: { id, name: vaccine }, dose, units: 'ml', orderedProvider: PROVIDER },
  administrationDetails: { lot: `lot-${vaccine}` },
});

const MMR = completeLine('03', 'MMR', '0.5');
const DTAP = completeLine('20', 'DTaP', '1');
const HEP_B = completeLine('08', 'Hep B', '0.5');

const seedLines = (...lines: ImmunizationDraftLine[]): void => {
  useImmunizationOrderStore.getState().setDraft(ENCOUNTER_ID, { lines });
};

const lineElements = (): HTMLElement[] => screen.getAllByTestId('immunization-line');
const lineVaccines = (): (string | null)[] => lineElements().map((line) => line.getAttribute('data-vaccine'));
const draftLines = (): ImmunizationDraftLine[] | undefined =>
  useImmunizationOrderStore.getState().getDraft(ENCOUNTER_ID).lines;
const sentVaccines = (): string[] =>
  mockCreateUpdateOrder.mock.calls.map(([request]) => request.details.medication.name);

const requestFor = (line: ImmunizationDraftLine): object => ({
  encounterId: ENCOUNTER_ID,
  orderId: undefined,
  details: line.details,
  administrationDetails: line.administrationDetails,
});

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('ImmunizationOrderCreateEdit — several immunizations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateUpdateOrder.mockReset();
    mockCreateUpdateOrder.mockResolvedValue({ orderId: 'order-1' });
    accessibility.isAppointmentReadOnly = false;
    useImmunizationOrderStore.setState({ draftsByEncounterId: {} });
  });

  describe('adding and removing', () => {
    it('opens with one empty immunization, which cannot be removed, and the button for one', () => {
      render(<ImmunizationOrderCreateEdit />);

      expect(lineVaccines()).toEqual(['']);
      expect(screen.queryByRole('button', { name: /Remove immunization/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Order Immunization' })).toBeInTheDocument();
    });

    it('"Add another immunization" adds an empty one after the others, and the button counts them', async () => {
      const user = userEvent.setup();
      render(<ImmunizationOrderCreateEdit />);
      await user.click(within(lineElements()[0]).getByRole('button', { name: 'Pick the quick pick' }));

      await user.click(screen.getByRole('button', { name: ADD_ANOTHER }));
      expect(lineVaccines()).toEqual(['Tdap', '']);
      expect(screen.getByRole('button', { name: 'Order 2 Immunizations' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: ADD_ANOTHER }));
      expect(lineVaccines()).toEqual(['Tdap', '', '']);
      expect(screen.getByRole('button', { name: 'Order 3 Immunizations' })).toBeInTheDocument();
    });

    it('gives a new immunization the current provider as Ordered by', async () => {
      const user = userEvent.setup();
      render(<ImmunizationOrderCreateEdit />);
      await user.click(screen.getByRole('button', { name: ADD_ANOTHER }));

      expect(lineElements().map((line) => line.getAttribute('data-ordered-by'))).toEqual(['Dr. Test', 'Dr. Test']);
    });

    it('removes the immunization whose ✕ was clicked, and never the last one', async () => {
      seedLines(MMR, DTAP, HEP_B);
      const user = userEvent.setup();
      render(<ImmunizationOrderCreateEdit />);

      await user.click(screen.getByRole('button', { name: 'Remove immunization 2' }));
      expect(lineVaccines()).toEqual(['MMR', 'Hep B']);
      expect(screen.getByRole('button', { name: 'Order 2 Immunizations' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Remove immunization 1' }));
      expect(lineVaccines()).toEqual(['Hep B']);
      expect(screen.queryByRole('button', { name: /Remove immunization/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Order Immunization' })).toBeInTheDocument();
    });

    it('a quick pick and a change fill only the immunization they were made in', async () => {
      seedLines(MMR, DTAP);
      const user = userEvent.setup();
      render(<ImmunizationOrderCreateEdit />);

      await user.click(within(lineElements()[1]).getByRole('button', { name: 'Pick the quick pick' }));
      expect(lineVaccines()).toEqual(['MMR', 'Tdap']);
      expect(lineElements().map((line) => line.getAttribute('data-dose'))).toEqual(['0.5', '0.5']);

      await user.click(within(lineElements()[0]).getByRole('button', { name: 'Type dose 2' }));
      expect(lineElements().map((line) => line.getAttribute('data-dose'))).toEqual(['2', '0.5']);
      expect(lineVaccines()).toEqual(['MMR', 'Tdap']);
    });

    it('a quick pick from outside the form fills the first immunization without a vaccine, else adds one', () => {
      render(<ImmunizationOrderCreateEdit />);
      // what the command palette and a pending quick pick call: the handler given to usePendingQuickPick
      const pickFromOutside = (name: string, id: string): void =>
        act(() => vi.mocked(usePendingQuickPick).mock.lastCall?.[1]({ name, vaccine: { id, name }, dose: '0.5' }));

      pickFromOutside('Tdap', '115');
      expect(lineVaccines()).toEqual(['Tdap']);

      pickFromOutside('MMR', '03');
      expect(lineVaccines()).toEqual(['Tdap', 'MMR']);
      expect(screen.getByRole('button', { name: 'Order 2 Immunizations' })).toBeInTheDocument();
      expect(draftLines()?.map((line) => line.details.medication?.name)).toEqual(['Tdap', 'MMR']);
    });

    it('"Save as quick pick" saves the immunization it was clicked in', async () => {
      seedLines(MMR, DTAP);
      const user = userEvent.setup();
      render(<ImmunizationOrderCreateEdit />);

      await user.click(within(lineElements()[1]).getByRole('button', { name: 'Save as quick pick' }));

      expect(quickPickHook.openQuickPickDialog).toHaveBeenCalledTimes(1);
      expect(quickPickHook.getValues?.().details.medication).toEqual({ id: '20', name: 'DTaP' });
    });

    it('"Clear Form" takes the page back to one empty immunization and clears the draft', async () => {
      seedLines(MMR, DTAP, HEP_B);
      const user = userEvent.setup();
      render(<ImmunizationOrderCreateEdit />);

      await user.click(screen.getByRole('button', { name: /clear form/i }));

      expect(lineVaccines()).toEqual(['']);
      expect(screen.getByRole('button', { name: 'Order Immunization' })).toBeInTheDocument();
      expect(useImmunizationOrderStore.getState().hasDraft(ENCOUNTER_ID)).toBe(false);
    });
  });

  describe('the draft', () => {
    it('keeps every immunization, and brings them all back', async () => {
      const user = userEvent.setup();
      const { unmount } = render(<ImmunizationOrderCreateEdit />);
      await user.click(within(lineElements()[0]).getByRole('button', { name: 'Pick the quick pick' }));
      await user.click(screen.getByRole('button', { name: ADD_ANOTHER }));
      await user.click(within(lineElements()[1]).getByRole('button', { name: 'Type dose 2' }));

      expect(draftLines()).toHaveLength(2);
      expect(draftLines()?.[0].details).toMatchObject({ medication: { id: '115', name: 'Tdap' }, dose: '0.5' });
      expect(draftLines()?.[1].details).toMatchObject({ dose: '2' });
      // the line's key is the page's own, not part of what is kept
      expect(draftLines()?.[0]).not.toHaveProperty('key');

      unmount();
      render(<ImmunizationOrderCreateEdit />);
      expect(lineVaccines()).toEqual(['Tdap', '']);
      expect(lineElements().map((line) => line.getAttribute('data-dose'))).toEqual(['0.5', '2']);
      expect(screen.getByRole('alert')).toHaveTextContent('previously entered data has been restored');
    });

    it('drops a removed immunization from the draft', async () => {
      seedLines(MMR, DTAP);
      const user = userEvent.setup();
      render(<ImmunizationOrderCreateEdit />);

      await user.click(screen.getByRole('button', { name: 'Remove immunization 1' }));

      expect(draftLines()?.map((line) => line.details.medication?.name)).toEqual(['DTaP']);
    });

    it('loads a draft saved before the page took several immunizations, and saves it in the new shape', async () => {
      useImmunizationOrderStore.getState().setDraft(ENCOUNTER_ID, {
        medication: { id: '03', name: 'MMR' },
        dose: '0.5',
        administrationDetails: { lot: 'L1' },
      });
      const user = userEvent.setup();
      render(<ImmunizationOrderCreateEdit />);
      expect(lineVaccines()).toEqual(['MMR']);

      await user.click(screen.getByRole('button', { name: 'Type dose 2' }));

      const draft = useImmunizationOrderStore.getState().getDraft(ENCOUNTER_ID);
      expect(draft.lines).toEqual([
        {
          details: { medication: { id: '03', name: 'MMR' }, dose: '2', orderedProvider: expect.anything() },
          administrationDetails: expect.objectContaining({ lot: 'L1' }),
        },
      ]);
      // each value is kept once: the one-order fields are gone from the top level
      expect(draft.medication).toBeUndefined();
      expect(draft.dose).toBeUndefined();
      expect(draft.administrationDetails).toBeUndefined();
    });
  });

  describe('ordering', () => {
    it('orders every immunization with one click, one call each in order, then clears the draft and leaves', async () => {
      seedLines(MMR, DTAP, HEP_B);
      const user = userEvent.setup();
      render(<ImmunizationOrderCreateEdit />);

      await user.click(screen.getByRole('button', { name: 'Order 3 Immunizations' }));

      await waitFor(() => expect(mockNavigate).toHaveBeenCalledTimes(1));
      expect(mockCreateUpdateOrder.mock.calls.map(([request]) => request)).toEqual([
        requestFor(MMR),
        requestFor(DTAP),
        requestFor(HEP_B),
      ]);
      expect(useImmunizationOrderStore.getState().hasDraft(ENCOUNTER_ID)).toBe(false);
      expect(mockEnqueueSnackbar).not.toHaveBeenCalled();
    });

    it('sends the next immunization only after the one before it was saved', async () => {
      seedLines(MMR, DTAP);
      let finishFirst: (value: unknown) => void = () => undefined;
      mockCreateUpdateOrder.mockImplementationOnce(() => new Promise((resolve) => (finishFirst = resolve)));
      const user = userEvent.setup();
      render(<ImmunizationOrderCreateEdit />);

      await user.click(screen.getByRole('button', { name: 'Order 2 Immunizations' }));
      await waitFor(() => expect(mockCreateUpdateOrder).toHaveBeenCalledTimes(1));
      // nothing can be added or removed while the orders are being saved
      expect(screen.getByRole('button', { name: ADD_ANOTHER })).toBeDisabled();
      expect(screen.queryByRole('button', { name: /Remove immunization/ })).not.toBeInTheDocument();

      finishFirst({ orderId: 'order-1' });
      await waitFor(() => expect(mockNavigate).toHaveBeenCalledTimes(1));
      expect(sentVaccines()).toEqual(['MMR', 'DTaP']);
    });

    it('when the second of three fails: the first leaves the form, the other two stay, and it says so', async () => {
      seedLines(MMR, DTAP, HEP_B);
      mockCreateUpdateOrder
        .mockResolvedValueOnce({ orderId: 'order-1' })
        .mockRejectedValueOnce({ message: 'Vaccine "DTaP" is not in the vaccine list' });
      const user = userEvent.setup();
      render(<ImmunizationOrderCreateEdit />);

      await user.click(screen.getByRole('button', { name: 'Order 3 Immunizations' }));

      await waitFor(() => expect(mockEnqueueSnackbar).toHaveBeenCalledTimes(1));
      // saving stopped at the failure: the third was not sent
      expect(sentVaccines()).toEqual(['MMR', 'DTaP']);
      expect(mockEnqueueSnackbar).toHaveBeenCalledWith(
        '1 of 3 immunizations ordered. Vaccine "DTaP" is not in the vaccine list',
        { variant: 'error' }
      );
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(lineVaccines()).toEqual(['DTaP', 'Hep B']);
      expect(draftLines()?.map((line) => line.details.medication?.name)).toEqual(['DTaP', 'Hep B']);
      expect(screen.getByRole('button', { name: 'Order 2 Immunizations' })).toBeEnabled();
    });

    it('a retry after a failure orders only what is still on the form, never the saved one again', async () => {
      seedLines(MMR, DTAP, HEP_B);
      mockCreateUpdateOrder.mockResolvedValueOnce({ orderId: 'order-1' }).mockRejectedValueOnce(new Error('boom'));
      const user = userEvent.setup();
      render(<ImmunizationOrderCreateEdit />);
      await user.click(screen.getByRole('button', { name: 'Order 3 Immunizations' }));
      await waitFor(() => expect(mockEnqueueSnackbar).toHaveBeenCalledTimes(1));
      mockCreateUpdateOrder.mockClear();

      await user.click(screen.getByRole('button', { name: 'Order 2 Immunizations' }));

      await waitFor(() => expect(mockNavigate).toHaveBeenCalledTimes(1));
      expect(mockCreateUpdateOrder.mock.calls.map(([request]) => request)).toEqual([
        requestFor(DTAP),
        requestFor(HEP_B),
      ]);
      expect(useImmunizationOrderStore.getState().hasDraft(ENCOUNTER_ID)).toBe(false);
    });

    it('when the first fails nothing leaves the form, and the message is the error alone', async () => {
      seedLines(MMR, DTAP);
      mockCreateUpdateOrder.mockRejectedValueOnce({ message: 'Encounter is locked' });
      const user = userEvent.setup();
      render(<ImmunizationOrderCreateEdit />);

      await user.click(screen.getByRole('button', { name: 'Order 2 Immunizations' }));

      await waitFor(() =>
        expect(mockEnqueueSnackbar).toHaveBeenCalledWith('Encounter is locked', { variant: 'error' })
      );
      expect(mockCreateUpdateOrder).toHaveBeenCalledTimes(1);
      expect(lineVaccines()).toEqual(['MMR', 'DTaP']);
    });

    it('orders nothing while any immunization is incomplete, and says what is missing under that one', async () => {
      seedLines(MMR, { details: { medication: { id: '20', name: 'DTaP' } }, administrationDetails: {} });
      const user = userEvent.setup();
      render(<ImmunizationOrderCreateEdit />);

      await user.click(screen.getByRole('button', { name: 'Order 2 Immunizations' }));

      expect(mockCreateUpdateOrder).not.toHaveBeenCalled();
      const [complete, incomplete] = lineElements();
      expect(within(complete).queryByTestId('line-errors')).not.toBeInTheDocument();
      expect(within(incomplete).getByTestId('line-errors')).toHaveTextContent('Enter the dose. Pick the units');
      expect(lineVaccines()).toEqual(['MMR', 'DTaP']);
    });
  });

  describe('where there is one immunization only', () => {
    it('edits an existing order as one immunization, without adding or removing', () => {
      seedLines(DTAP, HEP_B);
      render(<ImmunizationOrderCreateEdit orderId="order-9" />);

      expect(lineVaccines()).toEqual(['MMR']);
      expect(screen.queryByRole('button', { name: ADD_ANOTHER })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Remove immunization/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument();
    });

    it('saves an edited order with its id and keeps it on the form', async () => {
      const user = userEvent.setup();
      render(<ImmunizationOrderCreateEdit orderId="order-9" />);
      await user.click(screen.getByRole('button', { name: 'Type dose 2' }));

      await user.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() => expect(mockNavigate).toHaveBeenCalledTimes(1));
      expect(mockCreateUpdateOrder).toHaveBeenCalledTimes(1);
      expect(mockCreateUpdateOrder.mock.calls[0][0]).toMatchObject({ orderId: 'order-9', details: { dose: '2' } });
      expect(lineVaccines()).toEqual(['MMR']);
    });

    it('offers no adding or removing on a read-only visit', () => {
      seedLines(MMR, DTAP);
      accessibility.isAppointmentReadOnly = true;
      render(<ImmunizationOrderCreateEdit />);

      expect(lineVaccines()).toEqual(['MMR', 'DTaP']);
      expect(screen.queryByRole('button', { name: ADD_ANOTHER })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Remove immunization/ })).not.toBeInTheDocument();
    });
  });
});
