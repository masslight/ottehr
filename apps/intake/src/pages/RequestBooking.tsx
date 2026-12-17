import { Alert, Autocomplete, Box, Skeleton, TextField, Typography } from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Slot } from 'fhir/r4b';
import noop from 'lodash/noop';
import { DateTime } from 'luxon';
import { FC, FormEvent, ReactNode, useState } from 'react';
import { useParams } from 'react-router-dom';
import ottehrApi from 'src/api/ottehrApi';
import { PageContainer } from 'src/components/CustomContainer';
import DateInputFields from 'src/components/form/DateInputFields';
import Schedule from 'src/components/Schedule';
import { useUCZambdaClient } from 'src/hooks/useUCZambdaClient';
import { useGetBookableItems, useGetSchedule } from 'src/telemed/features/appointments/appointment.queries';
import { useOystehrAPIClient } from 'src/telemed/utils/getOystehrAPI';
import { BoldPurpleInputLabel } from 'ui-components/lib/components/paperwork/form-components/BoldPurpleInputLabel';
import { ControlButtons } from 'ui-components/lib/components/paperwork/form-components/ControlButtons';
import { BOOKING_CONFIG } from 'utils/lib/ottehr-config/booking';
import { BookableItem, ScheduleType, ServiceMode } from 'utils/lib/types/common';
import type {
  ExampleRequestInvitation,
  ExampleRequestVerification,
} from 'utils/lib/types/data/billing/example-requests';
import { createSlotParamsFromSlotAndOptions } from 'utils/lib/utils/scheduleUtils';

export const REQUEST_BOOKING_PATH = '/request/:requestId';

const CODE_LENGTH = 6;

class RequestError extends Error {}

// These routes exist only on the local zambda server.
const callRequestApi = async <T,>(path: string, body?: object): Promise<T> => {
  let response: Response;
  try {
    response = await fetch(`${import.meta.env.VITE_APP_PROJECT_API_ZAMBDA_URL}/prototype/requests/${path}`, {
      method: body ? 'POST' : 'GET',
      ...(body && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new RequestError('The local backend is not running. Start it and reload this page.');
  }
  const output = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new RequestError(output?.message ?? 'The local backend does not know this page yet. Restart it and reload.');
  }
  return output;
};

const errorText = (error: Error | null): string | undefined =>
  error ? (error instanceof RequestError ? error.message : 'Something went wrong. Please try again.') : undefined;

const ErrorMessage: FC<{ error: Error | null }> = ({ error }) =>
  error ? (
    <Alert severity="error" sx={{ mt: 2 }}>
      {errorText(error)}
    </Alert>
  ) : null;

const LoadingSkeleton: FC = () => <Skeleton variant="rounded" height={96} sx={{ mt: 2 }} />;

/** Where the visit is and when, once booked. */
interface Booking {
  locationName: string;
  start: string;
  timezone: string;
}

interface Verified {
  dateOfBirth: string;
  request: ExampleRequestVerification;
}

const BirthdayStep: FC<{ requestId: string; onVerified: (verified: Verified) => void }> = ({
  requestId,
  onVerified,
}) => {
  const [day, setDay] = useState('');
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (dateOfBirth: string): Promise<Verified> => ({
      dateOfBirth,
      request: await callRequestApi<ExampleRequestVerification>(`${encodeURIComponent(requestId)}/verify`, {
        dateOfBirth,
      }),
    }),
    onSuccess: onVerified,
  });

  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        mutate(`${year}-${month}-${day}`);
      }}
    >
      <DateInputFields
        required
        label="Date of birth"
        selectedDay={day}
        selectedMonth={month}
        selectedYear={year}
        setSelectedDay={setDay}
        setSelectedMonth={setMonth}
        setSelectedYear={setYear}
      />
      <ErrorMessage error={error} />
      <ControlButtons backButton={false} loading={isPending} submitDisabled={!day || !month || !year} />
    </form>
  );
};

/** Stands in for signing in with a text message: nothing is sent and any code is accepted. */
const SimulatedLoginStep: FC<{ phoneLastDigits: string; onLoggedIn: () => void }> = ({
  phoneLastDigits,
  onLoggedIn,
}) => {
  const [codeRequested, setCodeRequested] = useState(false);
  const [code, setCode] = useState('');

  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (codeRequested) onLoggedIn();
        else setCodeRequested(true);
      }}
    >
      <Alert severity="info" sx={{ mb: 3 }}>
        Prototype: no text message is sent. Any {CODE_LENGTH} digits will work.
      </Alert>
      <Typography variant="body1">
        {codeRequested
          ? `Enter the ${CODE_LENGTH}-digit code for the phone number ending in ${phoneLastDigits}.`
          : `We will text a code to the phone number ending in ${phoneLastDigits}.`}
      </Typography>
      {codeRequested && (
        <Box sx={{ mt: 2 }}>
          <BoldPurpleInputLabel required shrink htmlFor="login-code">
            Code
          </BoldPurpleInputLabel>
          <TextField
            id="login-code"
            autoFocus
            fullWidth
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH))}
            inputProps={{ inputMode: 'numeric', autoComplete: 'one-time-code' }}
          />
        </Box>
      )}
      <ControlButtons
        backButton={false}
        submitLabel={codeRequested ? 'Log in' : 'Text me a code'}
        submitDisabled={codeRequested && code.length !== CODE_LENGTH}
      />
    </form>
  );
};

const LocationAndTimeStep: FC<{ requestId: string; verified: Verified; onBooked: (booking: Booking) => void }> = ({
  requestId,
  verified,
  onBooked,
}) => {
  const { serviceCategory } = verified.request;
  const serviceMode = ServiceMode['in-person'];
  const apiClient = useOystehrAPIClient({ tokenless: true });
  const zambdaClient = useUCZambdaClient({ tokenless: true });
  const [chosenLocation, setChosenLocation] = useState<BookableItem | null>(null);

  const bookables = useGetBookableItems(apiClient, Boolean(apiClient), { serviceMode });
  const locations = (bookables.data?.items ?? []).filter(({ resourceType }) => resourceType === 'Location');
  const location = chosenLocation ?? (locations.length === 1 ? locations[0] : null);

  const schedule = useGetSchedule(apiClient, Boolean(apiClient) && Boolean(location?.slug), {
    slug: location?.slug ?? '',
    scheduleType: ScheduleType.location,
    serviceCategoryCode: serviceCategory,
    serviceMode,
  });
  const timezone = location?.timezone ?? schedule.data?.timezone ?? 'America/New_York';
  const slots = (schedule.data?.available ?? []).map(({ slot }) => slot);

  const booking = useMutation({
    mutationFn: async (slot: Slot): Promise<Booking> => {
      if (!zambdaClient) throw new Error('API client is not ready');
      const questionnaireCanonical = BOOKING_CONFIG.inPersonQuestionnaireCanonical;
      const heldSlot = await ottehrApi.createSlot(
        {
          ...createSlotParamsFromSlotAndOptions(slot, {
            originalBookingUrl: window.location.pathname,
            status: 'busy-tentative',
            serviceModality: serviceMode,
          }),
          serviceCategoryCode: serviceCategory,
          ...(questionnaireCanonical && { questionnaireCanonical }),
        },
        zambdaClient
      );
      await callRequestApi(`${encodeURIComponent(requestId)}/book`, {
        dateOfBirth: verified.dateOfBirth,
        slotId: heldSlot.id,
      });
      return { locationName: location?.label ?? '', start: slot.start, timezone };
    },
    onSuccess: onBooked,
    onError: (error) => {
      console.error('error booking the requested visit', error);
      // The chosen time may be taken by now
      void schedule.refetch();
    },
  });

  let times: ReactNode = null;
  if (location && schedule.isPending) times = <LoadingSkeleton />;
  else if (location && schedule.isError) times = <ErrorMessage error={schedule.error} />;
  else if (location && slots.length === 0) {
    times = (
      <Alert severity="info" sx={{ mt: 2 }}>
        There are no open times at this location. Please choose another one.
      </Alert>
    );
  } else if (location) {
    times = (
      <Schedule
        key={location.resourceId}
        customOnSubmit={(slot) => slot && booking.mutate(slot)}
        submitPending={booking.isPending}
        slotData={slots}
        slotsLoading={false}
        existingSelectedSlot={undefined}
        timezone={timezone}
        forceClosedToday={false}
        forceClosedTomorrow={false}
        handleSlotSelected={noop}
        bookableSlug={location.slug}
        bookableScheduleType={ScheduleType.location}
        serviceCategoryCode={serviceCategory}
      />
    );
  }

  return (
    <>
      {bookables.isPending ? (
        <LoadingSkeleton />
      ) : (
        <Autocomplete
          id="request-location"
          options={locations}
          value={location}
          disabled={booking.isPending}
          onChange={(_event, value) => {
            booking.reset();
            setChosenLocation(value);
          }}
          getOptionLabel={({ label }) => label}
          getOptionKey={({ resourceId }) => resourceId}
          isOptionEqualToValue={(option, value) => option.resourceId === value.resourceId}
          renderInput={(params) => (
            <>
              <BoldPurpleInputLabel required shrink htmlFor="request-location">
                Location
              </BoldPurpleInputLabel>
              <TextField {...params} placeholder="Search or select" />
            </>
          )}
        />
      )}
      <ErrorMessage error={bookables.error} />
      <ErrorMessage error={booking.error} />
      <Box sx={{ mt: 3 }}>{times}</Box>
    </>
  );
};

/**
 * Prototype: the link a person gets when an organization requested a visit for them. Their birthday
 * and a simulated login are all that is asked before choosing a location and time.
 */
const RequestBooking: FC = () => {
  const { requestId = '' } = useParams();
  const [verified, setVerified] = useState<Verified>();
  const [loggedIn, setLoggedIn] = useState(false);
  const [booking, setBooking] = useState<Booking>();
  const invitation = useQuery({
    queryKey: ['request-invitation', requestId],
    queryFn: () => callRequestApi<ExampleRequestInvitation>(encodeURIComponent(requestId)),
    retry: false,
  });

  if (invitation.isPending) {
    return (
      <PageContainer title="Schedule your visit">
        <LoadingSkeleton />
      </PageContainer>
    );
  }
  if (invitation.isError) {
    return (
      <PageContainer title="Schedule your visit">
        <ErrorMessage error={invitation.error} />
      </PageContainer>
    );
  }
  const { organizationName } = invitation.data;

  if (!verified) {
    return (
      <PageContainer
        title="Schedule your visit"
        description={`${organizationName} requested a visit for you. Enter your date of birth to continue.`}
      >
        <BirthdayStep requestId={requestId} onVerified={setVerified} />
      </PageContainer>
    );
  }
  const { firstName, phoneLastDigits, reason } = verified.request;

  if (!loggedIn) {
    return (
      <PageContainer title="Log in">
        <SimulatedLoginStep phoneLastDigits={phoneLastDigits} onLoggedIn={() => setLoggedIn(true)} />
      </PageContainer>
    );
  }
  if (!booking) {
    return (
      <PageContainer
        title={`Hi ${firstName}, choose a location and time`}
        description={`${reason}, requested by ${organizationName}`}
      >
        <LocationAndTimeStep requestId={requestId} verified={verified} onBooked={setBooking} />
      </PageContainer>
    );
  }
  const start = DateTime.fromISO(booking.start, { zone: booking.timezone });
  return (
    <PageContainer title="Your visit is booked">
      <Typography variant="h3" color="primary.main">
        {start.toFormat("cccc, LLLL d 'at' h:mm a ZZZZ")}
      </Typography>
      <Typography variant="body1" sx={{ mt: 1 }}>
        {booking.locationName}
      </Typography>
      <Typography variant="body1" color="text.secondary" sx={{ mt: 2 }}>
        {reason}, requested by {organizationName}. There is nothing else to fill out.
      </Typography>
    </PageContainer>
  );
};

export default RequestBooking;
