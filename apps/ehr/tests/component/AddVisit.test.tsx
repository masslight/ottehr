import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, waitForElementToBeRemoved, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VisitType } from 'config-types/config/booking';
import { DateTime, Settings } from 'luxon';
import { ReactNode } from 'react';
import { BrowserRouter, MemoryRouter, useNavigate } from 'react-router-dom';
import {
  getReasonForVisitOptionsForServiceCategory,
  serviceCategorySupportsContext,
} from 'utils/lib/config-helpers/booking';
import { BOOKING_CONFIG } from 'utils/lib/ottehr-config/booking';
import { ServiceMode, ServiceVisitType } from 'utils/lib/types/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataTestIds } from '../../src/constants/data-test-ids';
import { CheckBeforeBooking } from '../../src/features/provider-schedule/addVisit/ScheduleBookingSummary';
import AddPatient from '../../src/pages/AddPatient';
import {
  FIXTURE_DATE,
  fixtureGroups,
  fixtureResponse,
  LAB_GROUP,
  LIN,
  NORTHSIDE,
  WHITAKER,
} from '../unit/provider-schedule-fixture';

// `routerState` stands in for what ScheduledFollowupParentSelector passes through
// `navigate(..., { state })`; MemoryRouter is the only way to seed it without
// mocking useLocation out from under every other router-aware child.
const TestProviders = ({ children, routerState }: { children: ReactNode; routerState?: unknown }): JSX.Element => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={queryClient}>
      {routerState ? (
        <MemoryRouter initialEntries={[{ pathname: '/visits/add', state: routerState }]}>{children}</MemoryRouter>
      ) : (
        <BrowserRouter>{children}</BrowserRouter>
      )}
    </QueryClientProvider>
  );
};

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: vi.fn(),
  };
});

const mockLocation = {
  resourceType: 'Location',
  id: 'test-location-1',
  name: 'Test Location',
  identifier: [
    {
      system: 'https://fhir.ottehr.com/r4/slug',
      value: 'test-location',
    },
  ],
};
const mockSchedule = {
  resourceType: 'Schedule',
  id: 'test-schedule-1',
  actor: [
    {
      reference: 'Location/test-location-1',
    },
  ],
};

// Mock the API client hooks to avoid authentication errors.
// IMPORTANT: the mocked clients are hoisted to module scope so the factory
// returns the same reference on every render. Returning a fresh object
// literal per call makes `useApiClients()` produce a new `oystehr` ref each
// render, which causes effects that depend on it (e.g. BookableSelect's
// load-bookable-targets effect) to refire on every render → infinite loop.
const mockOystehr = {
  fhir: {
    search: vi.fn().mockResolvedValue({
      entry: [
        {
          resource: mockLocation,
          search: {
            mode: 'match',
          },
        },
      ],
      total: 1,
      unbundle: () => [mockLocation, mockSchedule],
    }),
  },
};
const mockApiClients: { oystehr: typeof mockOystehr; oystehrZambda: unknown } = {
  oystehr: mockOystehr,
  oystehrZambda: null,
};
vi.mock('../../src/hooks/useAppClients', () => ({
  useApiClients: () => mockApiClients,
}));
// A booking started on the Schedule page loads the provider's day (L2 test below). The new patient
// in these tests matches no one, so the duplicate check passes.
const scheduleApi = vi.hoisted(() => ({
  getProviderScheduleView: vi.fn(),
  createSlot: vi.fn(),
  checkDuplicatePatients: vi.fn(),
}));
vi.mock('../../src/api/api', async () => ({ ...(await vi.importActual('../../src/api/api')), ...scheduleApi }));

describe('AddVisit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    scheduleApi.checkDuplicatePatients.mockResolvedValue({ candidates: [] });
  });

  const selectServiceCategory = async (
    user: ReturnType<typeof userEvent.setup>,
    screen: typeof import('@testing-library/react').screen,
    category?: string
  ): Promise<void> => {
    if (BOOKING_CONFIG.serviceCategories.length === 1) {
      // should be selected by default
      return;
    }
    const serviceCategoryDropdown = screen.getByTestId(dataTestIds.addPatientPage.serviceCategoryDropdown);
    const serviceCategoryButton = serviceCategoryDropdown.querySelector('[role="combobox"]');
    await user.click(serviceCategoryButton!);
    let serviceCategoryOption = BOOKING_CONFIG.serviceCategories[0].category.display;
    if (category) {
      const matchingOption = BOOKING_CONFIG.serviceCategories.find((sc) => sc.category.code === category);
      expect(matchingOption).toBeDefined();
      serviceCategoryOption = matchingOption!.category.display;
    }
    const generalOption = await screen.findByText(serviceCategoryOption);
    await user.click(generalOption);
  };

  it('Renders with appropriate fields', () => {
    render(
      <TestProviders>
        <AddPatient />
      </TestProviders>
    );

    const pageTitle = screen.getByTestId(dataTestIds.addPatientPage.pageTitle);
    expect(pageTitle).toBeVisible();
  });

  describe('Visit length (L2)', () => {
    const prebookLabel = BOOKING_CONFIG.ehrBookingOptions.find((o) => o.id === VisitType.InPersonPreBook)!.label;

    it('starts at the service length and steps by 10 minutes', async () => {
      const user = userEvent.setup();
      render(
        <TestProviders>
          <AddPatient />
        </TestProviders>
      );
      expect(screen.queryByTestId('visit-length')).toBeNull();
      const visitTypeDropdown = screen.getByTestId(dataTestIds.addPatientPage.visitTypeDropdown);
      await user.click(visitTypeDropdown.querySelector('[role="combobox"]')!);
      await user.click(await screen.findByText(prebookLabel));
      await selectServiceCategory(user, screen);
      const length = screen.getByTestId('visit-length');
      expect(within(length).getByText('15 min')).toBeTruthy();
      await user.click(within(length).getByRole('button', { name: 'Longer' }));
      expect(within(length).getByText('25 min')).toBeTruthy();
      expect(within(length).getByText(/is usually 15 min/)).toBeTruthy();
    });

    it('keeps a length picked on the Schedule page when a service is picked', async () => {
      const user = userEvent.setup();
      mockApiClients.oystehrZambda = {};
      scheduleApi.getProviderScheduleView.mockResolvedValue(fixtureResponse());
      const params = new URLSearchParams({
        scheduleProvider: LIN,
        scheduleLocation: NORTHSIDE,
        scheduleStart: `${FIXTURE_DATE}T09:00:00.000-06:00`,
        scheduleLength: '40',
      });
      try {
        render(
          <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <MemoryRouter initialEntries={[`/visits/add?${params.toString()}`]}>
              <AddPatient />
            </MemoryRouter>
          </QueryClientProvider>
        );
        const length = screen.getByTestId('visit-length');
        expect(within(length).getByText('40 min')).toBeTruthy();
        await screen.findByDisplayValue('Avery Lin · Northside');
        // The office's time, labelled with the office's timezone, whatever the browser's timezone is.
        expect(screen.getByDisplayValue('November 19, 9:00 AM CST')).toBeTruthy();
        await selectServiceCategory(user, screen);
        expect(within(length).getByText('40 min')).toBeTruthy();
        expect(within(length).getByText(/is usually 15 min/)).toBeTruthy();
      } finally {
        mockApiClients.oystehrZambda = null;
      }
    });
  });

  describe('Booking from the Schedule page', () => {
    it('leaves no gap above the warnings where the alert has no heading of its own', () => {
      render(<CheckBeforeBooking warnings={['Blocked.']} heading={false} />);
      const list = screen.getByRole('list');
      expect(screen.queryByText('Check before booking')).toBeNull();
      expect(getComputedStyle(list).marginTop).toBe('0px');
    });

    it('Cancel and the Schedule breadcrumb keep Find room as it was', async () => {
      const user = userEvent.setup();
      const navigateMock = vi.fn();
      vi.mocked(useNavigate).mockReturnValue(navigateMock);
      mockApiClients.oystehrZambda = {};
      scheduleApi.getProviderScheduleView.mockResolvedValue(fixtureResponse());
      const params = new URLSearchParams({
        scheduleProvider: LIN,
        scheduleLocation: NORTHSIDE,
        scheduleStart: `${FIXTURE_DATE}T09:00:00.000-06:00`,
        scheduleLength: '20',
        scheduleFit: '20',
        scheduleFitType: 'svc-sick',
      });
      try {
        render(
          <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <MemoryRouter initialEntries={[`/visits/add?${params.toString()}`]}>
              <AddPatient />
            </MemoryRouter>
          </QueryClientProvider>
        );
        const back = `/schedule?view=day&date=${FIXTURE_DATE}&fit=20&fitType=svc-sick`;
        expect(screen.getByRole('link', { name: 'Schedule' })).toHaveAttribute('href', back);
        await user.click(screen.getByTestId(dataTestIds.addPatientPage.cancelButton));
        expect(navigateMock).toHaveBeenCalledWith(back);
      } finally {
        mockApiClients.oystehrZambda = null;
      }
    });

    it("repeats that the provider isn't working at the office that day", async () => {
      mockApiClients.oystehrZambda = {};
      scheduleApi.getProviderScheduleView.mockResolvedValue(fixtureResponse());
      const params = new URLSearchParams({
        scheduleProvider: WHITAKER,
        scheduleLocation: NORTHSIDE,
        scheduleStart: `${FIXTURE_DATE}T10:00:00.000-06:00`,
      });
      try {
        render(
          <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <MemoryRouter initialEntries={[`/visits/add?${params.toString()}`]}>
              <AddPatient />
            </MemoryRouter>
          </QueryClientProvider>
        );
        await screen.findByDisplayValue('Sam Whitaker · Northside');
        const summary = screen.getByTestId('schedule-booking-summary');
        expect(within(summary).getByText("Sam Whitaker isn't working at Northside that day.")).toBeTruthy();
        expect(within(summary).queryByText(/no schedule at this location/)).toBeNull();
      } finally {
        mockApiClients.oystehrZambda = null;
      }
    });

    it('asks "Check before booking" once, as the dialog title, when the time still warns on save', async () => {
      const user = userEvent.setup();
      mockApiClients.oystehrZambda = {};
      scheduleApi.getProviderScheduleView.mockResolvedValue(fixtureResponse());
      // 12:10 is blocked on Lin's schedule (12:00–1:50), so saving asks staff to confirm.
      const params = new URLSearchParams({
        scheduleProvider: LIN,
        scheduleLocation: NORTHSIDE,
        scheduleStart: `${FIXTURE_DATE}T12:10:00.000-06:00`,
      });
      try {
        render(
          <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <MemoryRouter initialEntries={[`/visits/add?${params.toString()}`]}>
              <AddPatient />
            </MemoryRouter>
          </QueryClientProvider>
        );
        await screen.findByDisplayValue('Avery Lin · Northside');

        const phoneNumberInput = screen.getByTestId(dataTestIds.addPatientPage.mobilePhoneInput).querySelector('input');
        await user.click(phoneNumberInput!);
        await user.paste('1234567890');
        await user.click(screen.getByTestId(dataTestIds.addPatientPage.searchForPatientsButton));
        const notFoundButton = await screen.findByTestId(dataTestIds.addPatientPage.patientNotFoundButton);
        await user.click(notFoundButton);
        await waitForElementToBeRemoved(notFoundButton);
        await user.click(screen.getByTestId(dataTestIds.addPatientPage.firstNameInput).querySelector('input')!);
        await user.paste('John');
        await user.click(screen.getByTestId(dataTestIds.addPatientPage.lastNameInput).querySelector('input')!);
        await user.paste('Doe');
        await user.click(await screen.findByPlaceholderText('MM/DD/YYYY'));
        await user.paste('01/01/2000');
        await user.click(
          screen.getByTestId(dataTestIds.addPatientPage.sexAtBirthDropdown).querySelector('[role="combobox"]')!
        );
        await user.click(await screen.findByText('Male'));
        await selectServiceCategory(user, screen);
        await user.click(
          screen.getByTestId(dataTestIds.addPatientPage.reasonForVisitDropdown).querySelector('[role="combobox"]')!
        );
        await user.click((await screen.findAllByRole('option'))[0]);

        await user.click(screen.getByTestId(dataTestIds.addPatientPage.addButton));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText("Blocked on Avery Lin's schedule (12:00 PM – 1:50 PM).")).toBeTruthy();
        expect(dialog.closest('[data-dialog-variant]')?.getAttribute('data-dialog-variant')).toBe('alert');
        expect(within(dialog).getByRole('button', { name: 'Book Anyway' })).toBeTruthy();
        expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeTruthy();
        expect(within(dialog).getAllByText('Check before booking')).toHaveLength(1);
      } finally {
        mockApiClients.oystehrZambda = null;
      }
    }, 15000);

    it("books a group's own schedule at the schedule's office, so the visit shows on that office's Tracking Board", async () => {
      // The reported bug: the Slot carried no office, so the visit was saved with no Location.
      const user = userEvent.setup();
      mockApiClients.oystehrZambda = {};
      const [lab] = fixtureGroups();
      lab.schedules = lab.schedules.map((s) => ({ ...s, allServices: true }));
      scheduleApi.getProviderScheduleView.mockResolvedValue({ ...fixtureResponse(), groups: [lab] });
      scheduleApi.createSlot.mockRejectedValue(new Error('stop here'));
      // The fixture day is still ahead, so the time has no warning to confirm.
      const millis = DateTime.fromISO(`${FIXTURE_DATE}T08:00`, { zone: 'America/Chicago' }).toMillis();
      Settings.now = () => millis;
      const params = new URLSearchParams({
        scheduleGroup: LAB_GROUP,
        scheduleLocation: NORTHSIDE,
        scheduleStart: `${FIXTURE_DATE}T10:30:00.000-06:00`,
      });
      try {
        render(
          <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <MemoryRouter initialEntries={[`/visits/add?${params.toString()}`]}>
              <AddPatient />
            </MemoryRouter>
          </QueryClientProvider>
        );
        await screen.findByDisplayValue('Lab · Northside');

        const phoneNumberInput = screen.getByTestId(dataTestIds.addPatientPage.mobilePhoneInput).querySelector('input');
        await user.click(phoneNumberInput!);
        await user.paste('1234567890');
        await user.click(screen.getByTestId(dataTestIds.addPatientPage.searchForPatientsButton));
        const notFoundButton = await screen.findByTestId(dataTestIds.addPatientPage.patientNotFoundButton);
        await user.click(notFoundButton);
        await waitForElementToBeRemoved(notFoundButton);
        await user.click(screen.getByTestId(dataTestIds.addPatientPage.firstNameInput).querySelector('input')!);
        await user.paste('John');
        await user.click(screen.getByTestId(dataTestIds.addPatientPage.lastNameInput).querySelector('input')!);
        await user.paste('Doe');
        await user.click(await screen.findByPlaceholderText('MM/DD/YYYY'));
        await user.paste('01/01/2000');
        await user.click(
          screen.getByTestId(dataTestIds.addPatientPage.sexAtBirthDropdown).querySelector('[role="combobox"]')!
        );
        await user.click(await screen.findByText('Male'));
        await selectServiceCategory(user, screen);
        await user.click(
          screen.getByTestId(dataTestIds.addPatientPage.reasonForVisitDropdown).querySelector('[role="combobox"]')!
        );
        await user.click((await screen.findAllByRole('option'))[0]);

        await user.click(screen.getByTestId(dataTestIds.addPatientPage.addButton));
        await waitFor(() => expect(scheduleApi.createSlot).toHaveBeenCalled());
        expect(scheduleApi.createSlot.mock.calls[0][0]).toMatchObject({
          scheduleId: lab.schedules[0].scheduleId,
          atLocationId: NORTHSIDE,
        });
      } finally {
        mockApiClients.oystehrZambda = null;
        Settings.now = () => Date.now();
      }
    }, 15000);

    it('warns that a past time is in the past and books it once staff confirm', async () => {
      const user = userEvent.setup();
      mockApiClients.oystehrZambda = {};
      scheduleApi.getProviderScheduleView.mockResolvedValue(fixtureResponse());
      scheduleApi.createSlot.mockRejectedValue(new Error('stop here'));
      // 11:00 is open on Lin's schedule; the clock is the next day.
      const millis = DateTime.fromISO(`${FIXTURE_DATE}T12:00`, { zone: 'America/Chicago' })
        .plus({ days: 1 })
        .toMillis();
      Settings.now = () => millis;
      const startISO = `${FIXTURE_DATE}T11:00:00.000-06:00`;
      const params = new URLSearchParams({
        scheduleProvider: LIN,
        scheduleLocation: NORTHSIDE,
        scheduleStart: startISO,
      });
      try {
        render(
          <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <MemoryRouter initialEntries={[`/visits/add?${params.toString()}`]}>
              <AddPatient />
            </MemoryRouter>
          </QueryClientProvider>
        );
        await screen.findByDisplayValue('Avery Lin · Northside');
        const summary = screen.getByTestId('schedule-booking-summary');
        expect(within(summary).getByText('This time is in the past.')).toBeTruthy();

        const phoneNumberInput = screen.getByTestId(dataTestIds.addPatientPage.mobilePhoneInput).querySelector('input');
        await user.click(phoneNumberInput!);
        await user.paste('1234567890');
        await user.click(screen.getByTestId(dataTestIds.addPatientPage.searchForPatientsButton));
        const notFoundButton = await screen.findByTestId(dataTestIds.addPatientPage.patientNotFoundButton);
        await user.click(notFoundButton);
        await waitForElementToBeRemoved(notFoundButton);
        await user.click(screen.getByTestId(dataTestIds.addPatientPage.firstNameInput).querySelector('input')!);
        await user.paste('John');
        await user.click(screen.getByTestId(dataTestIds.addPatientPage.lastNameInput).querySelector('input')!);
        await user.paste('Doe');
        await user.click(await screen.findByPlaceholderText('MM/DD/YYYY'));
        await user.paste('01/01/2000');
        await user.click(
          screen.getByTestId(dataTestIds.addPatientPage.sexAtBirthDropdown).querySelector('[role="combobox"]')!
        );
        await user.click(await screen.findByText('Male'));
        await selectServiceCategory(user, screen);
        await user.click(
          screen.getByTestId(dataTestIds.addPatientPage.reasonForVisitDropdown).querySelector('[role="combobox"]')!
        );
        await user.click((await screen.findAllByRole('option'))[0]);

        await user.click(screen.getByTestId(dataTestIds.addPatientPage.addButton));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText('This time is in the past.')).toBeTruthy();
        expect(scheduleApi.createSlot).not.toHaveBeenCalled();
        await user.click(within(dialog).getByRole('button', { name: 'Book Anyway' }));
        await waitFor(() => expect(scheduleApi.createSlot).toHaveBeenCalled());
        expect(scheduleApi.createSlot.mock.calls[0][0]).toMatchObject({ startISO, walkin: false });
      } finally {
        mockApiClients.oystehrZambda = null;
        Settings.now = () => Date.now();
      }
    }, 15000);
  });

  it('Cancel button navigates back to visits page', async () => {
    const user = userEvent.setup();
    const navigateMock = vi.fn();
    vi.mocked(useNavigate).mockReturnValue(navigateMock);

    render(
      <TestProviders>
        <AddPatient />
      </TestProviders>
    );

    const cancelButton = screen.getByTestId(dataTestIds.addPatientPage.cancelButton);
    expect(cancelButton).toBeVisible();

    await user.click(cancelButton);
    expect(navigateMock).toHaveBeenCalledWith('/visits');
  });

  it('Shows validation error on mobile phone field when searching without entering a phone number', async () => {
    const user = userEvent.setup();

    render(
      <TestProviders>
        <AddPatient />
      </TestProviders>
    );

    await user.click(screen.getByTestId(dataTestIds.addPatientPage.searchForPatientsButton));

    const errorMessage = screen.getByText('Please enter at least one search term');
    expect(errorMessage).toBeVisible();
  });

  it('Searches for patients when pressing Enter in the patient search fields', async () => {
    const user = userEvent.setup();

    render(
      <TestProviders>
        <AddPatient />
      </TestProviders>
    );

    const phoneNumberInput = screen.getByTestId(dataTestIds.addPatientPage.mobilePhoneInput).querySelector('input');

    await user.click(phoneNumberInput!);
    await user.paste('1234567890');
    await user.keyboard('{Enter}');

    expect(await screen.findByTestId(dataTestIds.addPatientPage.patientNotFoundButton)).toBeVisible();
    expect(screen.queryByText('Please search for patients before adding')).not.toBeInTheDocument();
  });

  it('Shows validation error on mobile phone field when searching with an invalid phone number', async () => {
    const user = userEvent.setup();

    render(
      <TestProviders>
        <AddPatient />
      </TestProviders>
    );

    const phoneNumberInput = screen.getByTestId(dataTestIds.addPatientPage.mobilePhoneInput).querySelector('input');

    await user.click(phoneNumberInput!);
    await user.paste('123'); // Invalid number (less than 10 digits)

    await user.click(screen.getByTestId(dataTestIds.addPatientPage.searchForPatientsButton));

    const errorMessage = screen.getByText('Phone number must be 10 digits in the format (xxx) xxx-xxxx');
    expect(errorMessage).toBeVisible();
  });

  it('Shows validation error on date of birth field when entering an invalid date format', async () => {
    const user = userEvent.setup();

    render(
      <TestProviders>
        <AddPatient />
      </TestProviders>
    );

    // First, complete the phone search flow to reveal the date of birth field
    const phoneNumberInput = screen.getByTestId(dataTestIds.addPatientPage.mobilePhoneInput).querySelector('input');

    await user.click(phoneNumberInput!);
    await user.paste('1234567890');
    await user.click(screen.getByTestId(dataTestIds.addPatientPage.searchForPatientsButton));

    // Wait for the dialog to appear and then click the "Patient Not Found" button
    const notFoundButton = await screen.findByTestId(dataTestIds.addPatientPage.patientNotFoundButton);
    await user.click(notFoundButton);

    // Now test the date validation
    const dateOfBirthInput = await screen.findByPlaceholderText('MM/DD/YYYY');
    expect(dateOfBirthInput).toBeVisible();

    await user.click(dateOfBirthInput);
    await user.paste('3'); // Invalid date format
    await user.tab(); // Trigger validation by moving focus away

    const errorMessage = screen.getByText('please enter date in format MM/DD/YYYY');
    expect(errorMessage).toBeVisible();
  });

  describe('Required field validation', () => {
    const prebookOption = BOOKING_CONFIG.ehrBookingOptions.find((opt) => opt.id === VisitType.InPersonPreBook);
    const postTelemedOption = BOOKING_CONFIG.ehrBookingOptions.find((opt) => opt.id === VisitType.InPersonPostTelemed);

    it('Shows error when clicking Add button without selecting a location', async () => {
      const user = userEvent.setup();

      render(
        <TestProviders>
          <AddPatient />
        </TestProviders>
      );

      const addButton = screen.getByTestId(dataTestIds.addPatientPage.addButton);
      await user.click(addButton);

      // HTML5 validation should prevent submission - form should still be visible
      expect(screen.getByTestId(dataTestIds.addPatientPage.pageTitle)).toBeInTheDocument();

      // Verify location input has required attribute
      const locationInput = screen.getByTestId(dataTestIds.addPatientPage.bookableSelect).querySelector('input');
      expect(locationInput).toHaveAttribute('required');
    });

    it('Shows error message when clicking Add button without searching for patient', async () => {
      const user = userEvent.setup();

      render(
        <TestProviders>
          <AddPatient />
        </TestProviders>
      );

      // Enter phone number but don't search
      const phoneNumberInput = screen.getByTestId(dataTestIds.addPatientPage.mobilePhoneInput).querySelector('input');
      await user.click(phoneNumberInput!);
      await user.paste('1234567890');

      const addButton = screen.getByTestId(dataTestIds.addPatientPage.addButton);
      await user.click(addButton);

      // Should show specific error about needing to search
      const errorMessage = screen.getByText('Please search for patients before adding');
      expect(errorMessage).toBeVisible();
    });

    it('Validates all required fields are present after patient search and service category selection', async () => {
      const user = userEvent.setup();

      render(
        <TestProviders>
          <AddPatient />
        </TestProviders>
      );

      // Complete phone search flow
      const phoneNumberInput = screen.getByTestId(dataTestIds.addPatientPage.mobilePhoneInput).querySelector('input');
      await user.click(phoneNumberInput!);
      await user.paste('1234567890');
      await user.click(screen.getByTestId(dataTestIds.addPatientPage.searchForPatientsButton));

      const notFoundButton = await screen.findByTestId(dataTestIds.addPatientPage.patientNotFoundButton);
      await user.click(notFoundButton);

      // Verify all required fields are present with required attribute
      const firstNameInput = screen.getByTestId(dataTestIds.addPatientPage.firstNameInput).querySelector('input');
      expect(firstNameInput).toHaveAttribute('required');

      const lastNameInput = screen.getByTestId(dataTestIds.addPatientPage.lastNameInput).querySelector('input');
      expect(lastNameInput).toHaveAttribute('required');

      const dateOfBirthInput = await screen.findByPlaceholderText('MM/DD/YYYY');
      expect(dateOfBirthInput).toHaveAttribute('required');

      const sexAtBirthInput = screen.getByTestId(dataTestIds.addPatientPage.sexAtBirthDropdown).querySelector('input');
      expect(sexAtBirthInput).toHaveAttribute('required');

      // Select service category
      await selectServiceCategory(user, screen);

      const reasonForVisitInput = screen
        .getByTestId(dataTestIds.addPatientPage.reasonForVisitDropdown)
        .querySelector('input');
      expect(reasonForVisitInput).toHaveAttribute('required');

      const visitTypeInput = screen.getByTestId(dataTestIds.addPatientPage.visitTypeDropdown).querySelector('input');
      expect(visitTypeInput).toHaveAttribute('required');
    });

    it.skipIf(!prebookOption)(
      'Shows dialog when clicking Add for prebook visit without selecting a time slot',
      async () => {
        const user = userEvent.setup();

        render(
          <TestProviders>
            <AddPatient />
          </TestProviders>
        );

        // Complete the form up to visit type selection
        const phoneNumberInput = screen.getByTestId(dataTestIds.addPatientPage.mobilePhoneInput).querySelector('input');
        await user.click(phoneNumberInput!);
        await user.paste('1234567890');
        await user.click(screen.getByTestId(dataTestIds.addPatientPage.searchForPatientsButton));

        const notFoundButton = await screen.findByTestId(dataTestIds.addPatientPage.patientNotFoundButton);
        await user.click(notFoundButton);
        await waitForElementToBeRemoved(notFoundButton);

        // Fill required fields
        const firstNameInput = screen.getByTestId(dataTestIds.addPatientPage.firstNameInput).querySelector('input');
        await user.click(firstNameInput!);
        await user.paste('John');

        const lastNameInput = screen.getByTestId(dataTestIds.addPatientPage.lastNameInput).querySelector('input');
        await user.click(lastNameInput!);
        await user.paste('Doe');

        const dateOfBirthInput = await screen.findByPlaceholderText('MM/DD/YYYY');
        await user.click(dateOfBirthInput);
        await user.paste('01/01/2000');

        // Select sex at birth
        const sexAtBirthDropdown = screen.getByTestId(dataTestIds.addPatientPage.sexAtBirthDropdown);
        const sexAtBirthButton = sexAtBirthDropdown.querySelector('[role="combobox"]');
        await user.click(sexAtBirthButton!);
        const maleOption = await screen.findByText('Male');
        await user.click(maleOption);

        // Select service category
        await selectServiceCategory(user, screen);

        // Select reason for visit
        const reasonDropdown = screen.getByTestId(dataTestIds.addPatientPage.reasonForVisitDropdown);
        const reasonButton = reasonDropdown.querySelector('[role="combobox"]');
        await user.click(reasonButton!);
        // Use the first available option
        const reasonOptions = await screen.findAllByRole('option');
        await user.click(reasonOptions[0]);

        // Select prebook visit type
        const visitTypeDropdown = screen.getByTestId(dataTestIds.addPatientPage.visitTypeDropdown);
        const visitTypeButton = visitTypeDropdown.querySelector('[role="combobox"]');
        await user.click(visitTypeButton!);
        const prebookMenuOption = await screen.findByText(prebookOption!.label);
        await user.click(prebookMenuOption);

        // Select location
        const locationSelect = screen.getByTestId(dataTestIds.addPatientPage.bookableSelect);
        const locationInput = locationSelect.querySelector('input')!;
        await user.click(locationInput);
        const locationOption = await screen.findByText('Test Location');
        await user.click(locationOption);

        // Try to submit without selecting a slot
        const addButton = screen.getByTestId(dataTestIds.addPatientPage.addButton);
        await user.click(addButton);

        // Should show warning dialog
        const dialogMessage = await screen.findByText('To continue, please select an available appointment.');
        expect(dialogMessage).toBeVisible();
      },
      10000
    );

    it.skipIf(!postTelemedOption)(
      'Shows dialog when clicking Add for post-telemed visit without selecting a time slot',
      async () => {
        const user = userEvent.setup();

        render(
          <TestProviders>
            <AddPatient />
          </TestProviders>
        );

        // Complete the form up to visit type selection
        const phoneNumberInput = screen.getByTestId(dataTestIds.addPatientPage.mobilePhoneInput).querySelector('input');
        await user.click(phoneNumberInput!);
        await user.paste('1234567890');
        await user.click(screen.getByTestId(dataTestIds.addPatientPage.searchForPatientsButton));

        const notFoundButton = await screen.findByTestId(dataTestIds.addPatientPage.patientNotFoundButton);
        await user.click(notFoundButton);
        await waitForElementToBeRemoved(notFoundButton);

        // Fill required fields
        const firstNameInput = screen.getByTestId(dataTestIds.addPatientPage.firstNameInput).querySelector('input');
        await user.click(firstNameInput!);
        await user.paste('John');

        const lastNameInput = screen.getByTestId(dataTestIds.addPatientPage.lastNameInput).querySelector('input');
        await user.click(lastNameInput!);
        await user.paste('Doe');

        const dateOfBirthInput = await screen.findByPlaceholderText('MM/DD/YYYY');
        await user.click(dateOfBirthInput);
        await user.paste('01/01/2000');

        // Select sex at birth
        const sexAtBirthDropdown = screen.getByTestId(dataTestIds.addPatientPage.sexAtBirthDropdown);
        const sexAtBirthButton = sexAtBirthDropdown.querySelector('[role="combobox"]');
        await user.click(sexAtBirthButton!);
        const maleOption = await screen.findByText('Male');
        await user.click(maleOption);

        // Select service category
        await selectServiceCategory(user, screen);

        // Select reason for visit
        const reasonDropdown = screen.getByTestId(dataTestIds.addPatientPage.reasonForVisitDropdown);
        const reasonButton = reasonDropdown.querySelector('[role="combobox"]');
        await user.click(reasonButton!);
        const reasonOptions = await screen.findAllByRole('option');
        await user.click(reasonOptions[0]);

        // Select post-telemed visit type
        const visitTypeDropdown = screen.getByTestId(dataTestIds.addPatientPage.visitTypeDropdown);
        const visitTypeButton = visitTypeDropdown.querySelector('[role="combobox"]');
        await user.click(visitTypeButton!);
        const postTelemedMenuOption = await screen.findByText(postTelemedOption!.label);
        await user.click(postTelemedMenuOption);

        // Select location
        const locationSelect = screen.getByTestId(dataTestIds.addPatientPage.bookableSelect);
        const locationInput = locationSelect.querySelector('input')!;
        await user.click(locationInput);
        const locationOption = await screen.findByText('Test Location');
        await user.click(locationOption);

        // Try to submit without selecting a slot
        const addButton = screen.getByTestId(dataTestIds.addPatientPage.addButton);
        await user.click(addButton);

        // Should show warning dialog
        const dialogMessage = await screen.findByText('To continue, please select an available appointment.');
        expect(dialogMessage).toBeVisible();
      },
      10000
    );
  });

  describe('Service category and reason for visit validation', () => {
    it('Should display correct reason for visit options for each service category', async () => {
      const user = userEvent.setup();

      render(
        <TestProviders>
          <AddPatient />
        </TestProviders>
      );

      // Complete phone search flow to reveal the form
      const phoneNumberInput = screen.getByTestId(dataTestIds.addPatientPage.mobilePhoneInput).querySelector('input');
      await user.click(phoneNumberInput!);
      await user.paste('1234567890');
      await user.click(screen.getByTestId(dataTestIds.addPatientPage.searchForPatientsButton));

      const notFoundButton = await screen.findByTestId(dataTestIds.addPatientPage.patientNotFoundButton);
      await user.click(notFoundButton);
      await waitForElementToBeRemoved(notFoundButton);

      // Test each service category
      for (const serviceCategoryConfig of BOOKING_CONFIG.serviceCategories) {
        // Select the service category
        await selectServiceCategory(user, screen, serviceCategoryConfig.category.code);

        // Wait for reason for visit dropdown to appear
        const reasonDropdown = await screen.findByTestId(
          dataTestIds.addPatientPage.reasonForVisitDropdown,
          {},
          { timeout: 3000 }
        );

        // Open the reason for visit dropdown
        const reasonButton = reasonDropdown.querySelector('[role="combobox"]');
        await user.click(reasonButton!);

        // Get the expected options for this service category
        const expectedOptions = getReasonForVisitOptionsForServiceCategory(serviceCategoryConfig.category.code);
        expect(expectedOptions.length).toBeGreaterThan(0);

        // Get all visible options in the dropdown
        const optionElements = await screen.findAllByRole('option');

        // Filter to only reason for visit options (exclude any other dropdowns that might be open)
        const reasonOptions = optionElements.filter((option) => {
          const text = option.textContent;
          return expectedOptions.some((expected) => expected.label === text);
        });

        // Verify we have the correct number of reason for visit options
        expect(reasonOptions.length).toBe(expectedOptions.length);

        // Verify each expected option is present
        for (const expectedOption of expectedOptions) {
          const matchingOption = reasonOptions.find((option) => option.textContent === expectedOption.label);
          expect(matchingOption).toBeDefined();
        }

        // Close the dropdown by clicking elsewhere
        await user.keyboard('{Escape}');

        // Select a different service category for the next iteration (unless it's the last one)
        if (serviceCategoryConfig !== BOOKING_CONFIG.serviceCategories[BOOKING_CONFIG.serviceCategories.length - 1]) {
          const serviceCategoryDropdown = screen.getByTestId(dataTestIds.addPatientPage.serviceCategoryDropdown);
          const serviceCategoryButton = serviceCategoryDropdown.querySelector('[role="combobox"]');
          await user.click(serviceCategoryButton!);

          // Click to close the service category dropdown
          await user.keyboard('{Escape}');
        }
      }
    });
  });

  // OTR-2721: When staff pick a service that doesn't offer walk-in and then
  // try to pick a walk-in visit type, the old form silently substituted the
  // service to the first walk-in-compatible one (Acne Facial in the reporter's
  // repro). The fix filters the Visit Type dropdown by the picked service so
  // unsupported modalities aren't offered in the first place.
  describe('Service Category ↔ Visit Type coupling (OTR-2721)', () => {
    const walkInInPersonLabel = BOOKING_CONFIG.ehrBookingOptions.find((o) => o.id === VisitType.InPersonWalkIn)?.label;
    const prebookInPersonLabel = BOOKING_CONFIG.ehrBookingOptions.find((o) => o.id === VisitType.InPersonPreBook)
      ?.label;
    const virtualScheduledLabel = BOOKING_CONFIG.ehrBookingOptions.find((o) => o.id === VisitType.VirtualScheduled)
      ?.label;
    const virtualOnDemandLabel = BOOKING_CONFIG.ehrBookingOptions.find((o) => o.id === VisitType.VirtualOnDemand)
      ?.label;

    // FHIR-sourced categories go through the strict path in
    // serviceCategorySupportsContext: empty arrays = "supports nothing". So
    // tagging visitTypes:['prebook'] here excludes walk-in and lets us test
    // the filter behavior without adding new BOOKING_CONFIG entries. Kept
    // in-person-only so the virtual visit types drop out on the mode axis
    // (rather than accidentally passing the empty-arrays-supports-all
    // BOOKING_CONFIG rule).
    const prebookOnlyFhirCategory = {
      id: 'fhir-svc-prebook-only',
      name: 'Crystal Therapy (Test)',
      code: 'crystal-therapy-test',
      active: true,
      config: {
        serviceModes: ['in-person'],
        visitTypes: ['prebook'],
        reasonsForVisit: [{ label: 'Consultation', value: 'consultation' }],
      },
    };

    const mockOystehrZambda = {
      zambda: {
        execute: vi.fn(),
        // Referenced by getLocations via oystehr.zambda.executePublic. Never
        // fires in these tests (we don't set selectedBookable) but stub it so
        // any incidental call resolves cleanly.
        executePublic: vi.fn().mockResolvedValue({ output: null }),
      },
    };

    beforeEach(() => {
      mockOystehrZambda.zambda.execute.mockReset();
      mockOystehrZambda.zambda.execute.mockResolvedValue({
        output: { serviceCategories: [prebookOnlyFhirCategory] },
      });
      mockApiClients.oystehrZambda = mockOystehrZambda;
    });

    afterEach(() => {
      mockApiClients.oystehrZambda = null;
    });

    const openVisitTypeDropdown = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
      const visitTypeDropdown = screen.getByTestId(dataTestIds.addPatientPage.visitTypeDropdown);
      const visitTypeButton = visitTypeDropdown.querySelector('[role="combobox"]');
      await user.click(visitTypeButton!);
    };

    const getServiceCategoryButton = (): Element | null => {
      const dropdown = screen.getByTestId(dataTestIds.addPatientPage.serviceCategoryDropdown);
      return dropdown.querySelector('[role="combobox"]');
    };

    const pickPrebookOnlyServiceCategory = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
      // Wait until the merged catalog has settled: either the picker becomes
      // enabled (≥2 entries — merged BOOKING_CONFIG + our FHIR mock), or it
      // stays disabled AND auto-selects Crystal Therapy (the case where
      // BOOKING_CONFIG contributes zero entries for this project). Guarding
      // for both shapes keeps the test insensitive to BOOKING_CONFIG count.
      //
      // The combobox node is re-queried inside waitFor and again after —
      // if MUI's Select re-renders (react-query resolution swaps its option
      // set), the earlier DOM reference could be a detached node that never
      // reflects the settled state.
      await waitFor(() => {
        const btn = getServiceCategoryButton();
        // Assert presence first — without it a missing combobox would leave
        // `disabled=false` and `displayed=''`, which trivially satisfies the
        // OR below and lets waitFor pass on an empty DOM.
        expect(btn).not.toBeNull();
        const disabled = btn!.getAttribute('aria-disabled') === 'true';
        const displayed = btn!.textContent ?? '';
        expect(!disabled || displayed.includes(prebookOnlyFhirCategory.name)).toBe(true);
      });
      const settledButton = getServiceCategoryButton();
      if (settledButton?.getAttribute('aria-disabled') === 'true') {
        // Locked picker → the wait verified Crystal Therapy is the pick.
        // No dropdown to open.
        return;
      }
      await user.click(settledButton!);
      const option = await screen.findByText(prebookOnlyFhirCategory.name);
      await user.click(option);
    };

    it('filters the Visit Type dropdown to only modalities the picked Service Category supports', async () => {
      // With a prebook-only in-person FHIR service picked, walk-in and both
      // virtual options must drop out of the Visit Type dropdown. This is the
      // "option (b)" fix from OTR-2721: hide the incompatible modalities up
      // front so staff never reach the state where the old code silently
      // swapped the service.
      const user = userEvent.setup();
      render(
        <TestProviders>
          <AddPatient />
        </TestProviders>
      );

      // The zambda mock was set in beforeEach; nothing to await here — the
      // helper below opens the dropdown and polls until the FHIR entry lands.
      await pickPrebookOnlyServiceCategory(user);
      await openVisitTypeDropdown(user);

      const listbox = await screen.findByRole('listbox');
      // Each check is guarded on the label existing in the profile's
      // ehrBookingOptions — some profiles omit virtual entirely (anycare,
      // umc) or offer only walk-in (pedi-q). A visit type the profile
      // doesn't offer at all is trivially absent from the filtered list;
      // asserting against `undefined` would throw before the meaningful
      // check even runs.
      //
      // Prebook + PostTelemed (in-person, visitCtx undefined → passes the
      // visit-type dimension with any non-empty tag list) survive the filter.
      if (prebookInPersonLabel) {
        expect(within(listbox).getByText(prebookInPersonLabel)).toBeInTheDocument();
      }
      // Walk-in (in-person + walk-in) and the two virtual modes are excluded.
      if (walkInInPersonLabel) {
        expect(within(listbox).queryByText(walkInInPersonLabel)).not.toBeInTheDocument();
      }
      if (virtualScheduledLabel) {
        expect(within(listbox).queryByText(virtualScheduledLabel)).not.toBeInTheDocument();
      }
      if (virtualOnDemandLabel) {
        expect(within(listbox).queryByText(virtualOnDemandLabel)).not.toBeInTheDocument();
      }
    });

    it('shows all Visit Type options when the picked Service Category supports every modality', async () => {
      // Sanity check that the filter only kicks in when the picked category
      // actually restricts modalities. BOOKING_CONFIG entries have empty
      // serviceModes/visitTypes arrays, which the helper treats as "supports
      // all" — so all 5 booking options must still render.
      const user = userEvent.setup();
      render(
        <TestProviders>
          <AddPatient />
        </TestProviders>
      );

      await selectServiceCategory(user, screen);
      await openVisitTypeDropdown(user);

      const listbox = await screen.findByRole('listbox');
      for (const option of BOOKING_CONFIG.ehrBookingOptions) {
        expect(within(listbox).getByText(option.label)).toBeInTheDocument();
      }
    });
  });
  // OTR-3299: starting a scheduled follow-up carries the initial encounter's visit
  // type, service, and location into this form so staff don't retype what the parent
  // visit already recorded. Every prefilled control stays editable.
  describe('Scheduled follow-up prefill (OTR-3299)', () => {
    // Derive the pair from config rather than hardcoding it, so a project that
    // swizzles BOOKING_CONFIG exercises its own categories.
    const prefillCategory = BOOKING_CONFIG.serviceCategories.find((sc) =>
      serviceCategorySupportsContext(
        { ...sc, source: 'booking-config' },
        ServiceMode['in-person'],
        ServiceVisitType.prebook
      )
    );
    const prefillVisitTypeLabel = BOOKING_CONFIG.ehrBookingOptions.find((o) => o.id === VisitType.InPersonPreBook)
      ?.label;

    const followUpRouterState = {
      followUpOptions: { parentEncounterId: 'parent-encounter-1' },
      parentLocation: { ...mockLocation, walkinSchedule: mockSchedule },
      patientId: 'test-patient-1',
      patientInfo: {
        id: 'test-patient-1',
        newPatient: false,
        firstName: 'Xiulan',
        lastName: 'Rose',
        dateOfBirth: '1990-01-01',
        sex: 'female',
      },
      prefill: { visitType: VisitType.InPersonPreBook, serviceCategoryCode: prefillCategory?.category.code },
    };

    const renderFollowUp = (): void => {
      render(
        <TestProviders routerState={followUpRouterState}>
          <AddPatient />
        </TestProviders>
      );
    };

    const comboboxIn = (testId: string): Element => {
      const dropdown = screen.getByTestId(testId);
      return dropdown.querySelector('[role="combobox"]')!;
    };

    it('opens with the parent visit type, service, and location already selected', async () => {
      expect(prefillCategory).toBeDefined();
      expect(prefillVisitTypeLabel).toBeDefined();

      renderFollowUp();

      expect(comboboxIn(dataTestIds.addPatientPage.visitTypeDropdown)).toHaveTextContent(prefillVisitTypeLabel!);
      expect(comboboxIn(dataTestIds.addPatientPage.serviceCategoryDropdown)).toHaveTextContent(
        prefillCategory!.category.display!
      );

      const locationInput = screen
        .getByTestId(dataTestIds.addPatientPage.bookableSelect)
        .querySelector('input') as HTMLInputElement;
      await waitFor(() => expect(locationInput).toHaveValue(mockLocation.name));
    });

    it('leaves the prefilled controls editable', async () => {
      const user = userEvent.setup();
      const otherVisitType = BOOKING_CONFIG.ehrBookingOptions.find((o) => o.id === VisitType.InPersonWalkIn);
      expect(otherVisitType).toBeDefined();

      renderFollowUp();

      // "Where to book" is gated on a visit type being set — the prefill must unlock it,
      // otherwise the seeded location would be visible but unchangeable.
      expect(screen.getByTestId(dataTestIds.addPatientPage.bookableSelect).querySelector('input')).toBeEnabled();

      await user.click(comboboxIn(dataTestIds.addPatientPage.visitTypeDropdown));
      await user.click(await screen.findByText(otherVisitType!.label));

      expect(comboboxIn(dataTestIds.addPatientPage.visitTypeDropdown)).toHaveTextContent(otherVisitType!.label);
    });

    // The prefilled service can be an admin-created (FHIR-sourced) category, which is
    // absent from the merged catalog until that query resolves. Without the
    // isCatalogLoaded guard in AddPatient, the stale-selection cleanup fires on the
    // first render and clears the seed permanently — nothing re-sets it afterwards.
    describe('with an admin-created (FHIR-sourced) service prefilled', () => {
      const fhirCategory = {
        id: 'fhir-svc-prefill',
        name: 'Crystal Therapy (Prefill Test)',
        code: 'crystal-therapy-prefill',
        active: true,
        config: {
          serviceModes: ['in-person'],
          visitTypes: ['prebook'],
          reasonsForVisit: [{ label: 'Consultation', value: 'consultation' }],
        },
      };

      const mockOystehrZambda = {
        zambda: {
          execute: vi.fn(),
          executePublic: vi.fn().mockResolvedValue({ output: null }),
        },
      };

      beforeEach(() => {
        mockOystehrZambda.zambda.execute.mockReset();
        mockOystehrZambda.zambda.execute.mockResolvedValue({ output: { serviceCategories: [fhirCategory] } });
        mockApiClients.oystehrZambda = mockOystehrZambda;
      });

      afterEach(() => {
        mockApiClients.oystehrZambda = null;
      });

      it('keeps the prefilled service while the zambda client is still unavailable', async () => {
        mockApiClients.oystehrZambda = null;

        render(
          <TestProviders
            routerState={{
              ...followUpRouterState,
              prefill: { visitType: VisitType.InPersonPreBook, serviceCategoryCode: fhirCategory.code },
            }}
          >
            <AddPatient />
          </TestProviders>
        );

        const valueInput = (): HTMLInputElement | null =>
          screen.getByTestId(dataTestIds.addPatientPage.serviceCategoryDropdown).querySelector('input');
        await waitFor(() => expect(valueInput()).toHaveValue(fhirCategory.code));
        // Give the cleanup effect every chance to fire before declaring the seed safe.
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(valueInput()).toHaveValue(fhirCategory.code);
      });

      it('keeps the prefilled service instead of clearing it while the catalog loads', async () => {
        render(
          <TestProviders
            routerState={{
              ...followUpRouterState,
              prefill: { visitType: VisitType.InPersonPreBook, serviceCategoryCode: fhirCategory.code },
            }}
          >
            <AddPatient />
          </TestProviders>
        );

        await waitFor(() =>
          expect(comboboxIn(dataTestIds.addPatientPage.serviceCategoryDropdown)).toHaveTextContent(fhirCategory.name)
        );
      });
    });

    it('leaves the visit type unset when there is no follow-up state', () => {
      render(
        <TestProviders>
          <AddPatient />
        </TestProviders>
      );

      // MUI's Select renders a zero-width space in the combobox when nothing is
      // picked, so assert on the hidden input that carries the actual value.
      expect(screen.getByTestId(dataTestIds.addPatientPage.visitTypeDropdown).querySelector('input')).toHaveValue('');
    });
  });
});
