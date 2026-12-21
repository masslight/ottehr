import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Coverage, Patient, QuestionnaireResponse, RelatedPerson } from 'fhir/r4b';
import { DateTime } from 'luxon';
import React, { type InputHTMLAttributes, type ReactNode, useState } from 'react';
import { FormProvider, useForm, type UseFormReturn } from 'react-hook-form';
import { dataTestIds } from 'src/constants/data-test-ids';
import { PATIENT_RECORD_CONFIG } from 'utils/lib/ottehr-config/patient-record';
import { CoverageCheckWithDetails } from 'utils/lib/types/api/patient-account';
import { CoverageWithPriority, OrderedCoveragesWithSubscribers } from 'utils/lib/types/data/account';
import { InsuranceEligibilityCheckStatus } from 'utils/lib/types/data/paperwork/paperwork.types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ============================================================================
// MOCKS
// ============================================================================
// Default to a plain <input> so most tests don't fight react-imask. One test
// flips this back to the real component to exercise the ZIP unmask round-trip.
let useRealInputMask = false;
vi.mock('ui-components/lib/components/InputMask', async () => {
  const React = await import('react');
  const Real = await vi.importActual<typeof import('ui-components/lib/components/InputMask')>(
    'ui-components/lib/components/InputMask'
  );
  return {
    ...Real,
    InputMask: React.forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { unmask?: boolean }>(
      ({ onChange, value, unmask: _unmask, ...rest }, ref) => {
        if (useRealInputMask) {
          const RealComponent = Real.InputMask as unknown as React.ComponentType<any>;
          return <RealComponent {...rest} value={value} onChange={onChange} ref={ref} unmask={_unmask} />;
        }
        return <input ref={ref} {...rest} onChange={onChange} value={value as string | undefined} />;
      }
    ),
  };
});

vi.mock('src/hooks/useEligibilityConfig', () => ({
  useResolvedEligibilityConfig: () => ({ shortListCodes: ['UC'], primaryCode: 'UC' }),
}));

const executeZambdaMock = vi.hoisted(() => vi.fn());
vi.mock('src/hooks/useAppClients', () => ({
  useApiClients: () => ({ oystehr: undefined, oystehrZambda: { zambda: { execute: executeZambdaMock } } }),
}));

// InsuranceContainer renders <InsuranceCarrierQuickPicks>, which calls
// useMergedInsuranceQuickPicks → useFhirQuickPicks. The default oystehrZambda
// mock above is a partial stub (no .config), so let the hook never fire by
// returning a stable fixture here. The section-save tests don't interact with
// quick picks; this just keeps the component renderable.
const insuranceQuickPicksFixture = [
  { id: 'qp-1', name: '1st Auto & Casualty - MN Only', organizationReference: 'https://rcm-api.example/payer/J1585' },
];
vi.mock('src/hooks/useMergedQuickPicks', () => ({
  useMergedInsuranceQuickPicks: () => ({
    quickPicks: insuranceQuickPicksFixture,
    loading: false,
    refetch: vi.fn(),
  }),
}));

// Short-circuit the carrier dropdown's network call. The DynamicReferenceField
// uses useQuery to load payer options; return a stable fixture so the
// Autocomplete renders a known option without hitting any backend.
const carrierOptions = [{ reference: 'https://rcm-api.example/payer/J1585', display: '1st Auto & Casualty - MN Only' }];
vi.mock('@tanstack/react-query', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query');
  return {
    ...actual,
    useQuery: (args: { queryKey: ReadonlyArray<unknown>; queryFn?: () => Promise<unknown> }) => {
      const keyString = JSON.stringify(args.queryKey);
      if (keyString.includes('get-all-insurance-payers') || keyString.includes('get-answer-options')) {
        return { data: carrierOptions, isLoading: false, isRefetching: false };
      }

      return actual.useQuery(args as any);
    },
  };
});

const mutateAsyncMock = vi.fn<(qr: QuestionnaireResponse) => Promise<void>>();
let mutationPending = false;
vi.mock('../../src/hooks/useGetPatient', () => ({
  useUpdatePatientAccount: (onSuccess?: () => Promise<void> | void) => ({
    mutateAsync: async (qr: QuestionnaireResponse) => {
      const result = await mutateAsyncMock(qr);
      await onSuccess?.();
      return result;
    },
    isPending: mutationPending,
  }),
  useRemovePatientCoverage: () => ({ mutate: vi.fn(), isPending: false }),
}));

// Imported AFTER the mocks so they take effect.
import { getDateOfServiceLabel } from '../../src/features/visits/shared/components/patient/EligibilityDetailsDialog';
import {
  buildInsuranceSectionCounts,
  useCoverageFormRehydration,
  usePatientFormDefaultsSync,
} from '../../src/features/visits/shared/components/patient/insuranceFormHelpers';
import { InsuranceSection } from '../../src/features/visits/shared/components/patient/InsuranceSection';
import { createDynamicValidationResolver } from '../../src/features/visits/shared/components/patient/patientRecordValidation';

// ============================================================================
// FIXTURES
// ============================================================================
const PATIENT_ID = 'patient-1';
const PRIMARY_COVERAGE_ID = 'coverage-primary';

const insuranceItems = PATIENT_RECORD_CONFIG.FormFields.insurance.items as Array<Record<string, { key: string }>>;
const PRIMARY = insuranceItems[0];
const SECONDARY = insuranceItems[1];

const fakePatient: Patient = {
  resourceType: 'Patient',
  id: PATIENT_ID,
  name: [{ given: ['Pat'], family: 'Iemt' }],
  birthDate: '1990-01-01',
  address: [{ line: ['1 Main St'], city: 'Town', state: 'CA', postalCode: '90210' }],
  gender: 'female',
};

const makeFullPrimaryCoverages = (): OrderedCoveragesWithSubscribers => ({
  primary: {
    resourceType: 'Coverage',
    id: PRIMARY_COVERAGE_ID,
    status: 'active',
    beneficiary: { reference: `Patient/${PATIENT_ID}` },
    subscriberId: 'MEMBER-123',
    payor: [{ reference: 'Organization/payer-1' }],
    class: [{ type: { coding: [{ code: 'plan' }] }, value: 'J1585' }],
    order: 1,
    relationship: { coding: [{ display: 'Self' }] },
  } as Coverage,
  primarySubscriber: {
    resourceType: 'RelatedPerson',
    id: 'related-primary',
    patient: { reference: `Patient/${PATIENT_ID}` },
    name: [{ given: ['Pat'], family: 'Iemt' }],
    gender: 'female',
    birthDate: '1990-01-01',
    address: [{ line: ['1 Main St'], city: 'Town', state: 'CA', postalCode: '90210' }],
  } as RelatedPerson,
});

// Pre-fill the primary slot's form fields as if a saved primary coverage had
// already been hydrated into the form (e.g. the patient is mid-flow adding a
// secondary). The section save validates all rendered insurance fields on click,
// so without this the primary's empty required fields would fail that validation.
const seedPrimaryFromCoverage = (defaults: Record<string, unknown>): Record<string, unknown> => ({
  ...defaults,
  [PRIMARY.insurancePriority.key]: 'Primary',
  [PRIMARY.insuranceCarrier.key]: carrierOptions[0],
  [PRIMARY.memberId.key]: 'MEMBER-123',
  [PRIMARY.relationship.key]: 'Self',
  [PRIMARY.policyHolderAddressAsPatient.key]: true,
  [PRIMARY.zip.key]: '90210',
});

// Default form values mirroring an empty patient record so RHF's dirty
// comparison stays sane.
const makeEmptyFormDefaults = (): Record<string, unknown> => {
  const defaults: Record<string, unknown> = {
    'patient-first-name': 'Pat',
    'patient-last-name': 'Iemt',
    'patient-birthdate': '1990-01-01',
    'patient-birth-sex': 'Female',
    'patient-street-address': '1 Main St',
    'patient-street-address-2': '',
    'patient-city': 'Town',
    'patient-state': 'CA',
    'patient-zip': '90210',
  };
  [PRIMARY, SECONDARY].forEach((group) => {
    Object.values(group).forEach((item) => {
      const key = item.key;
      if (key === 'insurance-carrier' || key === 'insurance-carrier-2') {
        defaults[key] = null;
      } else if (key.startsWith('policy-holder-address-as-patient')) {
        defaults[key] = false;
      } else {
        defaults[key] = '';
      }
    });
  });
  return defaults;
};

// Fill the minimum set of primary required fields. Uses relationship=Self so
// policy-holder name/DOB/sex/address fields auto-populate via dynamic
// population — keeps the test focused on the section save path, not on
// poking every MUI dropdown.
const fillRequiredPrimaryFields = (methods: UseFormReturn, zip = '90210'): void => {
  methods.setValue(PRIMARY.insuranceCarrier.key, carrierOptions[0], { shouldDirty: true });
  methods.setValue(PRIMARY.memberId.key, 'MEMBER-123', { shouldDirty: true });
  methods.setValue(PRIMARY.relationship.key, 'Self', { shouldDirty: true });
  methods.setValue(PRIMARY.policyHolderAddressAsPatient.key, true, { shouldDirty: true });
  // policy-holder-zip will be auto-populated by the dynamic-population effect,
  // but providing it explicitly lets tests target ZIP-specific behavior.
  methods.setValue(PRIMARY.zip.key, zip, { shouldDirty: true });
};

const fillRequiredSecondaryFields = (methods: UseFormReturn): void => {
  methods.setValue(SECONDARY.insuranceCarrier.key, carrierOptions[0], { shouldDirty: true });
  methods.setValue(SECONDARY.memberId.key, 'MEMBER-SECONDARY', { shouldDirty: true });
  methods.setValue(SECONDARY.relationship.key, 'Self', { shouldDirty: true });
  methods.setValue(SECONDARY.policyHolderAddressAsPatient.key, true, { shouldDirty: true });
  methods.setValue(SECONDARY.zip.key, '90210', { shouldDirty: true });
};

// ============================================================================
// HARNESS
// ============================================================================
interface HarnessControl {
  setCoverages: (next: OrderedCoveragesWithSubscribers) => void;
  setCoveragesFormValues: (next: Record<string, unknown> | undefined) => void;
  setFormDefaults: (next: Record<string, unknown> | undefined) => void;
  setCoveragesRefetching: (next: boolean) => void;
  methods: UseFormReturn;
}

interface HarnessProps {
  initialCoverages?: OrderedCoveragesWithSubscribers;
  defaultValues?: Record<string, unknown>;
  coverageChecks?: CoverageCheckWithDetails[];
  visitDate?: string;
  controlRef: { current?: HarnessControl };
}

const Harness: React.FC<HarnessProps> = ({
  initialCoverages,
  defaultValues,
  coverageChecks,
  visitDate,
  controlRef,
}) => {
  const [coverages, setCoveragesState] = useState<OrderedCoveragesWithSubscribers>(initialCoverages ?? {});
  const [coveragesFormValues, setCoveragesFormValuesState] = useState<Record<string, unknown> | undefined>(undefined);
  const [formDefaults, setFormDefaultsState] = useState<Record<string, unknown> | undefined>(undefined);
  const [coveragesRefetching, setCoveragesRefetchingState] = useState(false);

  const orderedCoverages: CoverageWithPriority[] = [];
  if (coverages.primary) orderedCoverages.push({ resource: coverages.primary, startingPriority: 1 });
  if (coverages.secondary) orderedCoverages.push({ resource: coverages.secondary, startingPriority: 2 });

  const newInsuranceOrdinal = orderedCoverages.some((c) => c.startingPriority === 1) ? 2 : 1;
  const [isAddingInsurance, setIsAddingInsurance] = useState(false);

  const renderedSectionCounts = buildInsuranceSectionCounts({
    hasPrimary: Boolean(coverages.primary),
    hasSecondary: Boolean(coverages.secondary),
    isAddingInsurance,
    newInsuranceOrdinal,
  });

  const methods = useForm({
    defaultValues: defaultValues ?? makeEmptyFormDefaults(),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    resolver: createDynamicValidationResolver({ renderedSectionCounts }),
  });

  useCoverageFormRehydration({
    coveragesFormValues,
    patientId: PATIENT_ID,
    primaryCoverageId: coverages.primary?.id,
    secondaryCoverageId: coverages.secondary?.id,
    methods,
  });

  usePatientFormDefaultsSync({ defaultFormVals: formDefaults, coveragesRefetching, patientId: PATIENT_ID, methods });

  // Expose imperative handles for tests once the form is mounted.
  controlRef.current = {
    setCoverages: setCoveragesState,
    setCoveragesFormValues: setCoveragesFormValuesState,
    setFormDefaults: setFormDefaultsState,
    setCoveragesRefetching: setCoveragesRefetchingState,
    methods,
  };

  const handleStartAddInsurance = (): void => {
    setIsAddingInsurance(true);
    const index = newInsuranceOrdinal - 1;
    const fields = insuranceItems[index];
    Object.values(fields).forEach((field) => {
      methods.setValue(field.key, '', { shouldDirty: false });
    });
    const priorityValue = newInsuranceOrdinal === 1 ? 'Primary' : 'Secondary';
    methods.setValue(fields.insurancePriority.key, priorityValue, { shouldDirty: true });
  };

  const handleCancelAddInsurance = (): void => setIsAddingInsurance(false);
  const handleCloseAddInsurance = (): void => setIsAddingInsurance(false);

  return (
    <FormProvider {...methods}>
      <InsuranceSection
        coverages={orderedCoverages}
        patient={fakePatient}
        accountData={{ coverageChecks: coverageChecks ?? [] }}
        removeCoverage={{ isPending: false }}
        onRemoveCoverage={() => undefined}
        isAddingInsurance={isAddingInsurance}
        onStartAddInsurance={handleStartAddInsurance}
        onCancelAddInsurance={handleCancelAddInsurance}
        onCloseAddInsurance={handleCloseAddInsurance}
        newInsuranceOrdinal={newInsuranceOrdinal}
        visitDate={visitDate}
      />
    </FormProvider>
  );
};

const renderHarness = (props: Omit<HarnessProps, 'controlRef'> = {}): HarnessControl => {
  const controlRef: { current?: HarnessControl } = {};
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }): JSX.Element => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  render(<Harness {...props} controlRef={controlRef} />, { wrapper });
  if (!controlRef.current) throw new Error('Harness did not initialize controlRef');
  return controlRef.current;
};

// Helpers to extract section ids and answers from a posted QR.
const sectionLinkIds = (qr: QuestionnaireResponse): string[] => (qr.item ?? []).map((s) => s.linkId);
const answeredLinkIds = (qr: QuestionnaireResponse, sectionId: string): string[] => {
  const section = qr.item?.find((s) => s.linkId === sectionId);
  return (section?.item ?? []).filter((i) => Boolean(i.answer?.length)).map((i) => i.linkId);
};

// ============================================================================
// TESTS
// ============================================================================
describe('InsuranceSection — section save flow', () => {
  beforeEach(() => {
    mutateAsyncMock.mockReset();
    mutateAsyncMock.mockResolvedValue(undefined);
    mutationPending = false;
    useRealInputMask = false;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('opens an inline primary form when "Add Insurance" is clicked on an empty patient', async () => {
    const user = userEvent.setup();
    renderHarness();

    const addButton = await screen.findByRole('button', { name: /add insurance/i });
    await user.click(addButton);

    // Once the inline form is open, the SectionSaveButton becomes visible
    // because handleStartAddInsurance seeds insurance-priority as dirty.
    expect(await screen.findByRole('button', { name: /^save$/i })).toBeInTheDocument();
  });

  it('submits a QR scoped to insurance-section only when the primary section save fires', async () => {
    const user = userEvent.setup();
    const control = renderHarness();

    await user.click(await screen.findByRole('button', { name: /add insurance/i }));
    act(() => fillRequiredPrimaryFields(control.methods));

    // The Save button is enabled once the section is dirty; with required fields
    // populated the click validates cleanly and submits.
    const saveButton = await screen.findByRole('button', { name: /^save$/i });
    await waitFor(() => expect(saveButton).not.toBeDisabled());
    await user.click(saveButton);

    await waitFor(() => expect(mutateAsyncMock).toHaveBeenCalledTimes(1));
    const qr = mutateAsyncMock.mock.calls[0][0];

    expect(qr.subject?.reference).toBe(`Patient/${PATIENT_ID}`);
    expect(sectionLinkIds(qr)).toContain('insurance-section');
    expect(sectionLinkIds(qr)).not.toContain('insurance-section-2');

    const primaryAnswers = answeredLinkIds(qr, 'insurance-section');
    expect(primaryAnswers).toEqual(
      expect.arrayContaining([
        'insurance-priority',
        'insurance-carrier',
        'insurance-member-id',
        'patient-relationship-to-insured',
      ])
    );
  });

  it('closes the inline form after a successful save so the new coverage container can claim the same field names without wiping values', async () => {
    const user = userEvent.setup();
    const control = renderHarness();

    await user.click(await screen.findByRole('button', { name: /add insurance/i }));
    act(() => fillRequiredPrimaryFields(control.methods));

    const saveButton = await screen.findByRole('button', { name: /^save$/i });
    await waitFor(() => expect(saveButton).not.toBeDisabled());
    await user.click(saveButton);
    await waitFor(() => expect(mutateAsyncMock).toHaveBeenCalled());

    // Simulate the refetch landing.
    act(() => control.setCoverages(makeFullPrimaryCoverages()));

    // The "Primary insurance" header rendered by the coverage container should
    // be visible, and the user's just-saved values remain intact in form state.
    await waitFor(() => expect(screen.getByText(/Primary insurance/i)).toBeInTheDocument());
    expect(control.methods.getValues(PRIMARY.memberId.key)).toBe('MEMBER-123');
    expect(control.methods.getValues(PRIMARY.relationship.key)).toBe('Self');
    expect(control.methods.getValues(PRIMARY.insuranceCarrier.key)).toMatchObject(carrierOptions[0]);
  });

  it('keeps the section save button hidden after a primary save lands (form clean — ZIP regression)', async () => {
    const user = userEvent.setup();
    useRealInputMask = true; // exercise the actual IMaskInput emit semantics
    const control = renderHarness();

    await user.click(await screen.findByRole('button', { name: /add insurance/i }));
    // Enter a 9-digit ZIP — the historical bug surfaced specifically on
    // 9-digit ZIPs where the unmasked default mismatched the masked emit.
    act(() => fillRequiredPrimaryFields(control.methods, '222041234'));

    const saveButton = await screen.findByRole('button', { name: /^save$/i });
    await waitFor(() => expect(saveButton).not.toBeDisabled());
    await user.click(saveButton);
    await waitFor(() => expect(mutateAsyncMock).toHaveBeenCalled());

    // Simulate the refetch returning the canonical (unmasked) ZIP that the
    // backend persisted, then prime the rehydration with it. After this lands
    // the form must NOT report dirty: that's the regression we fixed.
    act(() => {
      control.setCoverages(makeFullPrimaryCoverages());
      const formValues = control.methods.getValues();
      control.setCoveragesFormValues({ ...formValues, [PRIMARY.zip.key]: '222041234' });
    });

    await waitFor(() => expect(screen.getByText(/Primary insurance/i)).toBeInTheDocument());
    // The Section save button is rendered only when the section is dirty. If
    // the ZIP regression came back it would be visible (and enabled).
    expect(screen.queryByRole('button', { name: /^save$/i })).toBeNull();
    expect(control.methods.formState.isDirty).toBe(false);
  });

  it('submits the secondary section answers when saving a newly-added secondary insurance', async () => {
    const user = userEvent.setup();
    const control = renderHarness({
      initialCoverages: makeFullPrimaryCoverages(),
      defaultValues: seedPrimaryFromCoverage(makeEmptyFormDefaults()),
    });

    // Primary is already there — clicking Add Insurance opens the secondary slot.
    await user.click(await screen.findByRole('button', { name: /add insurance/i }));
    act(() => fillRequiredSecondaryFields(control.methods));

    const saveButton = await screen.findByRole('button', { name: /^save$/i });
    await waitFor(() => expect(saveButton).not.toBeDisabled());
    await user.click(saveButton);

    await waitFor(() => expect(mutateAsyncMock).toHaveBeenCalledTimes(1));
    const qr = mutateAsyncMock.mock.calls[0][0];

    // The unified section-save covers both rendered ordinals — the primary
    // section may also appear (idempotent re-send of the loaded values), but
    // what must be true is that insurance-section-2 carries the new answers.
    expect(sectionLinkIds(qr)).toContain('insurance-section-2');
    const secondaryAnswers = answeredLinkIds(qr, 'insurance-section-2');
    expect(secondaryAnswers).toEqual(
      expect.arrayContaining([
        'insurance-priority-2',
        'insurance-carrier-2',
        'insurance-member-id-2',
        'patient-relationship-to-insured-2',
      ])
    );
  });
});

describe('InsuranceSection — eligibility-derived insurance type', () => {
  const makeCoverageCheck = (insuranceCode: string): CoverageCheckWithDetails =>
    ({
      status: InsuranceEligibilityCheckStatus.eligibilityConfirmed,
      dateISO: '2026-01-01T00:00:00.000Z',
      coverageDetails: { insurance: { insuranceCode } },
      subscriberId: 'MEMBER-123',
      payorRef: 'Organization/payer-1',
      planId: undefined,
    }) as CoverageCheckWithDetails;

  it('prefills the plan type from the eligibility check (PPO)', async () => {
    const control = renderHarness({
      initialCoverages: makeFullPrimaryCoverages(),
      coverageChecks: [makeCoverageCheck('PR')],
    });

    await waitFor(() => expect(control.methods.getValues(PRIMARY.insurancePlanType.key)).toBe('12'));
    expect(screen.getByDisplayValue(/^12 - /)).toBeInTheDocument();
  });

  it('leaves a plan type already on the coverage alone', async () => {
    const control = renderHarness({
      initialCoverages: makeFullPrimaryCoverages(),
      defaultValues: { ...seedPrimaryFromCoverage(makeEmptyFormDefaults()), [PRIMARY.insurancePlanType.key]: 'HM' },
      coverageChecks: [makeCoverageCheck('PR')],
    });

    await screen.findByText(/Primary insurance/i);
    expect(control.methods.getValues(PRIMARY.insurancePlanType.key)).toBe('HM');
  });

  it('leaves the plan type empty when no check matches the coverage', async () => {
    const control = renderHarness({
      initialCoverages: makeFullPrimaryCoverages(),
      coverageChecks: [{ ...makeCoverageCheck('PR'), subscriberId: 'SOMEONE-ELSE' } as CoverageCheckWithDetails],
    });

    await screen.findByText(/Primary insurance/i);
    expect(control.methods.getValues(PRIMARY.insurancePlanType.key)).toBe('');
  });

  // OTR-3632: a reset from fresh account + stale coverages emptied the field, and the eligibility
  // autofill re-dirtied it, hiding the saved value until a page refresh.
  it('keeps the newly saved plan type when the account refetch lands before the coverages refetch', async () => {
    const user = userEvent.setup();
    const savedDefaults = seedPrimaryFromCoverage(makeEmptyFormDefaults());
    const control = renderHarness({
      initialCoverages: makeFullPrimaryCoverages(),
      defaultValues: savedDefaults,
      coverageChecks: [makeCoverageCheck('PR')],
    });
    act(() => control.setFormDefaults(savedDefaults));
    await waitFor(() => expect(control.methods.getValues(PRIMARY.insurancePlanType.key)).toBe('12'));

    act(() => control.methods.setValue(PRIMARY.insurancePlanType.key, '13', { shouldDirty: true }));
    await user.click(await screen.findByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(mutateAsyncMock).toHaveBeenCalledTimes(1));
    expect(answeredLinkIds(mutateAsyncMock.mock.calls[0][0], 'insurance-section')).toContain(
      PRIMARY.insurancePlanType.key
    );

    act(() => {
      control.setCoveragesRefetching(true);
      control.setFormDefaults({ ...savedDefaults });
    });
    act(() => {
      control.setFormDefaults({ ...savedDefaults, [PRIMARY.insurancePlanType.key]: '13' });
      control.setCoveragesRefetching(false);
    });

    await waitFor(() => expect(screen.queryByRole('button', { name: /^save$/i })).toBeNull());
    expect(control.methods.getValues(PRIMARY.insurancePlanType.key)).toBe('13');
    expect(control.methods.getFieldState(PRIMARY.insurancePlanType.key).isDirty).toBe(false);
  });
});

describe('InsuranceSection — eligibility date of service', () => {
  const dateOfServiceInput = (): HTMLInputElement =>
    screen.getByTestId(dataTestIds.insuranceContainer.dateOfServiceInput) as HTMLInputElement;

  it('starts the date field on the visit date', async () => {
    renderHarness({ initialCoverages: makeFullPrimaryCoverages(), visitDate: '2025-03-04' });

    await screen.findByText(/Primary insurance/i);
    expect(screen.getByText('Check:')).toBeInTheDocument();
    expect(dateOfServiceInput().value).toBe('03/04/2025');
  });

  it('starts the date field on today when there is no visit', async () => {
    renderHarness({ initialCoverages: makeFullPrimaryCoverages() });

    await screen.findByText(/Primary insurance/i);
    expect(dateOfServiceInput().value).toBe(DateTime.now().toFormat('MM/dd/yyyy'));
  });

  it('updates the date when another day is picked from the calendar', async () => {
    const user = userEvent.setup();
    renderHarness({ initialCoverages: makeFullPrimaryCoverages(), visitDate: '2025-03-04' });

    await screen.findByText(/Primary insurance/i);
    await user.click(screen.getByRole('button', { name: /choose date/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('gridcell', { name: '10' }));

    await waitFor(() => expect(dateOfServiceInput().value).toBe('03/10/2025'));
  });

  it('explains the date on hover but keeps the tooltip off the open calendar', async () => {
    const user = userEvent.setup();
    renderHarness({ initialCoverages: makeFullPrimaryCoverages(), visitDate: '2025-03-04' });

    await screen.findByText(/Primary insurance/i);
    await user.hover(dateOfServiceInput());
    expect(await screen.findByRole('tooltip')).toHaveTextContent(/Date of service the eligibility check is run for/);

    await user.click(screen.getByRole('button', { name: /choose date/i }));
    await screen.findByRole('dialog');
    await user.hover(screen.getByRole('dialog'));
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
  });

  it('labels a check run for a date of service other than the day it was run', () => {
    expect(getDateOfServiceLabel('2025-03-04', '2026-01-01T12:00:00.000Z')).toBe('DOS 03/04/2025');
    expect(getDateOfServiceLabel('2026-01-01', '2026-01-01T12:00:00.000Z')).toBeUndefined();
    expect(getDateOfServiceLabel(undefined, '2026-01-01T12:00:00.000Z')).toBeUndefined();
  });

  it('compares the date of service with the check day in the given timezone', () => {
    const checkedAt = '2026-12-11T05:30:00.000Z'; // Dec 11 in New York, Dec 10 in Los Angeles
    expect(getDateOfServiceLabel('2026-12-10', checkedAt, 'America/New_York')).toBe('DOS 12/10/2026');
    expect(getDateOfServiceLabel('2026-12-10', checkedAt, 'America/Los_Angeles')).toBeUndefined();
  });
});

describe('InsuranceSection — eligibility recheck', () => {
  const previousCheck = {
    status: InsuranceEligibilityCheckStatus.eligibilityConfirmed,
    dateISO: '2026-01-01T00:00:00.000Z',
    servicedDate: '2026-01-01',
    coverageDetails: { insurance: { insuranceCode: 'PR' } },
    financialDetails: [{ description: 'old financial' }],
    deductible: [{ description: 'old deductible' }],
    copay: [{ description: 'old copay' }],
    subscriberId: 'MEMBER-123',
    payorRef: 'Organization/payer-1',
  } as unknown as CoverageCheckWithDetails;

  beforeEach(() => executeZambdaMock.mockReset());

  it('sends the picked date of service and shows it on the new check', async () => {
    const user = userEvent.setup();
    executeZambdaMock.mockResolvedValue({
      output: {
        primary: {
          status: InsuranceEligibilityCheckStatus.eligibilityConfirmed,
          dateISO: '2026-02-02T00:00:00.000Z',
          servicedDate: '2025-03-04',
          copay: [{ description: 'new copay' }],
        },
      },
    });
    renderHarness({
      initialCoverages: makeFullPrimaryCoverages(),
      defaultValues: seedPrimaryFromCoverage(makeEmptyFormDefaults()),
      coverageChecks: [previousCheck],
      visitDate: '2025-03-04',
    });

    await screen.findByText(/Primary insurance/i);
    await user.click(screen.getByTestId(dataTestIds.insuranceContainer.recheckEligibilityButton));

    await waitFor(() => expect(executeZambdaMock).toHaveBeenCalledTimes(1));
    expect(executeZambdaMock.mock.calls[0][0]).toMatchObject({
      id: 'get-eligibility',
      patientId: PATIENT_ID,
      coverageToCheck: 'primary',
      servicedDate: '2025-03-04',
    });
    expect(await screen.findByText(/DOS 03\/04\/2025/)).toBeInTheDocument();
  });

  it('falls back to the requested date when the response does not echo one', async () => {
    const user = userEvent.setup();
    executeZambdaMock.mockResolvedValue({
      output: {
        primary: {
          status: InsuranceEligibilityCheckStatus.eligibilityConfirmed,
          dateISO: '2026-02-02T00:00:00.000Z',
        },
      },
    });
    renderHarness({
      initialCoverages: makeFullPrimaryCoverages(),
      defaultValues: seedPrimaryFromCoverage(makeEmptyFormDefaults()),
      visitDate: '2025-03-04',
    });

    await screen.findByText(/Primary insurance/i);
    await user.click(screen.getByTestId(dataTestIds.insuranceContainer.recheckEligibilityButton));

    expect(await screen.findByText(/DOS 03\/04\/2025/)).toBeInTheDocument();
  });
});

describe('usePatientFormDefaultsSync', () => {
  type SyncProps = { defaults: Record<string, unknown>; refetching: boolean; patientId: string };

  const renderSync = (initial: SyncProps): ReturnType<typeof renderHook<UseFormReturn, SyncProps>> =>
    renderHook(
      ({ defaults, refetching, patientId }: SyncProps) => {
        const methods = useForm({ defaultValues: defaults });
        usePatientFormDefaultsSync({ defaultFormVals: defaults, coveragesRefetching: refetching, patientId, methods });
        return methods;
      },
      { initialProps: initial }
    );

  it('defers a same-patient reset while coverages refetch, then applies the fresh defaults', () => {
    const { result, rerender } = renderSync({ defaults: { plan: '12' }, refetching: false, patientId: 'a' });

    rerender({ defaults: { plan: '' }, refetching: true, patientId: 'a' });
    expect(result.current.getValues('plan')).toBe('12');

    rerender({ defaults: { plan: '13' }, refetching: false, patientId: 'a' });
    expect(result.current.getValues('plan')).toBe('13');
  });

  it('keeps in-progress edits on a same-patient reset', () => {
    const { result, rerender } = renderSync({ defaults: { plan: '12', name: 'A' }, refetching: false, patientId: 'a' });
    act(() => result.current.setValue('name', 'edited', { shouldDirty: true }));

    rerender({ defaults: { plan: '13', name: 'A' }, refetching: false, patientId: 'a' });
    expect(result.current.getValues()).toEqual({ plan: '13', name: 'edited' });
  });

  it("resets to the new patient's values right away, even while coverages refetch", () => {
    const { result, rerender } = renderSync({ defaults: { name: 'A' }, refetching: false, patientId: 'a' });
    act(() => result.current.setValue('name', 'edited for A', { shouldDirty: true }));

    rerender({ defaults: { name: 'B' }, refetching: true, patientId: 'b' });
    expect(result.current.getValues('name')).toBe('B');
    expect(result.current.formState.dirtyFields).toEqual({});
  });
});
