import { otherColors } from '@ehrTheme/colors';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CalendarMonthOutlinedIcon from '@mui/icons-material/CalendarMonthOutlined';
import CloseIcon from '@mui/icons-material/Close';
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import PaidOutlinedIcon from '@mui/icons-material/PaidOutlined';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import {
  Box,
  Chip,
  FormControlLabel,
  GridLegacy as Grid,
  IconButton,
  Link,
  ListItemIcon,
  Menu,
  MenuItem,
  Popover,
  Skeleton,
  Stack,
  Switch,
  TextField,
  Typography,
  useTheme,
} from '@mui/material';
import { TypographyVariantsOptions } from '@mui/material/styles';
import { styled } from '@mui/system';
import { useQueryClient } from '@tanstack/react-query';
import { Appointment } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';
import { CommandPaletteSearchButton } from 'src/components/CommandPaletteSearchButton';
import { FlaggedReasonIcon } from 'src/components/FlaggedReasonIcon';
import { GenericToolTip } from 'src/components/GenericToolTip';
import { FLAGGED_REASON_FOR_VISIT_TOOLTIP, FLAGGED_REASONS_FOR_VISIT } from 'src/constants';
import { useSendDocuments } from 'src/features/send-documents/hooks/useSendDocuments';
import { SendDocumentsDialog } from 'src/features/send-documents/ui/SendDocumentsDialog';
import { CreateTaskDialog } from 'src/features/tasks/components/CreateTaskDialog';
import { VisitRequestChip } from 'src/features/visits/requested/VisitRequestChip';
import { useGetPatientCoverages } from 'src/hooks/useGetPatient';
import { useServiceCategoryAbbreviationResolver } from 'src/hooks/useServiceCategoryAbbreviation';
import { useFindApplicableFeeScheduleQuery } from 'src/rcm/state/fee-schedules/fee-schedule.queries';
import { formatLabelValue } from 'src/shared/utils/formatLabelValue';
import { DEFAULT_TAB_TITLE, formatPatientTabTitle } from 'src/shared/utils/patientTabTitle';
import {
  getAppointmentRoom,
  isAppointmentOccupationalMedicine,
  isAppointmentPreOp,
  updateAppointmentRoom,
} from 'utils/lib/fhir/appointments';
import { CASE_RATE_CODE, RCM_TAG_SYSTEM, ROOM_EXTENSION_URL, SERVICE_CATEGORY_SYSTEM } from 'utils/lib/fhir/constants';
import {
  getAnnotationFollowupStatusLabel,
  getEncounterLocationId,
  getInitialEncounterIdForFollowUp,
  PaymentVariant,
} from 'utils/lib/fhir/encounter';
import { getCoding } from 'utils/lib/fhir/helpers';
import { isInPersonAppointment } from 'utils/lib/fhir/moduleIdentification';
import { getFullestAvailableName } from 'utils/lib/fhir/patient';
import { getAdmitterPractitionerId, getAttendingPractitionerId } from 'utils/lib/fhir/practitioners';
import { extractPayerIdFromUrl, findOrgMatchingReference } from 'utils/lib/helpers/helpers';
import { VisitStatusLabel } from 'utils/lib/types/api/appointment.types';
import { VitalFieldNames } from 'utils/lib/types/api/chart-data/chart-data.constants';
import type { VitalsWeightObservationDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { VitalsHeaderUnitSystem } from 'utils/lib/types/api/progress-note-config/progress-note-config.types';
import { FhirAppointmentType } from 'utils/lib/types/common';
import { REASON_FOR_VISIT_SEPARATOR } from 'utils/lib/types/constants';
import { PRACTITIONER_CODINGS } from 'utils/lib/types/data/appointments/appointments.types';
import { formatDateToMDYWithTime } from 'utils/lib/utils/date';
import { dataTestIds } from '../../../../constants/data-test-ids';
import { useApiClients } from '../../../../hooks/useAppClients';
import { PatientNotesButton } from '../../../patient-notes/components/PatientNotesButton';
import { ProfileAvatar } from '../../shared/components/ProfileAvatar';
import { useGetHistoricalVitals, useGetVitals } from '../../shared/components/vitals/hooks/useGetVitals';
import { useVitalsHeaderUnitSystem } from '../../shared/components/vitals/hooks/useVitalsHeaderUnitSystem';
import { invalidateChart } from '../../shared/hooks/chartSectionCache';
import { useChartData } from '../../shared/hooks/useChartData';
import { useGetAppointmentAccessibility } from '../../shared/hooks/useGetAppointmentAccessibility';
import { useGetEmployees } from '../../shared/hooks/useGetEmployees';
import { useGroupMemberPractitionerIds } from '../../shared/hooks/useGroupMemberPractitionerIds';
import { useOystehrAPIClient } from '../../shared/hooks/useOystehrAPIClient';
import { usePractitionerActions } from '../../shared/hooks/usePractitioner';
import { useAppointmentData } from '../../shared/stores/appointment/appointment.store';
import { getVisitEmployerDisplay } from '../../shared/visitEmployer';
import { ChangeStatusDropdown } from './ChangeStatusDropdown';
import { InternalNotes } from './InternalNotes';
import { formatHeaderWeight, KeyVitals } from './KeyVitals';
import { PrintVisitLabelButton } from './PrintVisitLabelButton';

const HeaderWrapper = styled(Box)(({ theme }) => ({
  position: 'sticky',
  top: 0,
  zIndex: 100,
  backgroundColor: theme.palette.background.paper,
  padding: '8px 16px 8px 0',
  borderBottom: `1px solid ${theme.palette.divider}`,
  boxShadow: '0px 2px 4px -1px #00000033',
}));

const PatientName = styled(Typography)(({ theme }) => ({
  ...(theme?.typography as TypographyVariantsOptions).h4,
  textAlign: 'left',
  fontWeight: 'bold',
  color: theme.palette.primary.dark,
  cursor: 'pointer',
}));

const PatientMetadata = styled(Typography)(({ theme }) => ({
  fontSize: '14px',
  fontWeight: 400,
  color: theme.palette.text.secondary,
}));

const SMALL_SCREEN_MEDIA_QUERY = '@media (max-width: 1179px)';

const PatientInfoWrapper = styled(Box)({
  display: 'flex',
  alignItems: 'center',
  columnGap: '8px',
});

const getPatientWeightFallback = (
  weight: string | undefined,
  unitSystem: VitalsHeaderUnitSystem
): string | undefined => {
  const normalizedWeight = weight?.replace(/\s/g, '');
  const weightKg = normalizedWeight?.match(/^(\d+(?:\.\d+)?)kg/)?.[1];
  return weightKg ? formatHeaderWeight(Number(weightKg), unitSystem) : undefined;
};

const getWeightRefusedLabel = (): string => 'Weight: Patient Refused';

const isPatientRefusedWeightObservation = (observation: VitalsWeightObservationDTO): boolean =>
  observation.extraWeightOptions?.includes('patient_refused') ?? false;

const getDisplayWeight = (
  currentObservations: VitalsWeightObservationDTO[],
  historicalObservations: VitalsWeightObservationDTO[],
  patientWeight: string | undefined,
  unitSystem: VitalsHeaderUnitSystem
): string | undefined => {
  const latestDisplayableObservation = [...currentObservations, ...historicalObservations].find(
    (observation) => isPatientRefusedWeightObservation(observation) || typeof observation.value === 'number'
  );

  if (latestDisplayableObservation) {
    if (isPatientRefusedWeightObservation(latestDisplayableObservation)) {
      return getWeightRefusedLabel();
    }

    if (typeof latestDisplayableObservation.value === 'number') {
      return formatHeaderWeight(latestDisplayableObservation.value, unitSystem);
    }
  }

  if (currentObservations.length === 0 && historicalObservations.length === 0) {
    return getPatientWeightFallback(patientWeight, unitSystem);
  }

  return undefined;
};

const getFollowupStatusChip = (status: 'OPEN' | 'RESOLVED'): ReactElement => {
  interface ColorScheme {
    bg: string;
    text: string;
  }

  type StatusType = 'OPEN' | 'RESOLVED';

  const StatusChip = styled(Chip)(() => ({
    borderRadius: '8px',
    padding: '0 9px',
    margin: 0,
    height: '24px',
    '& .MuiChip-label': {
      padding: 0,
      fontWeight: 'bold',
      fontSize: '0.7rem',
    },
    '& .MuiChip-icon': {
      marginLeft: 'auto',
      marginRight: '-4px',
      order: 1,
    },
  }));

  const statusColors: Record<StatusType, ColorScheme> = {
    OPEN: { bg: '#b3e5fc', text: '#01579B' },
    RESOLVED: { bg: '#c8e6c9', text: '#1b5e20' },
  };
  const statusVal =
    status === 'OPEN'
      ? { statusText: 'OPEN', statusColors: statusColors.OPEN }
      : { statusText: 'RESOLVED', statusColors: statusColors.RESOLVED };
  return (
    <StatusChip
      label={statusVal.statusText}
      sx={{
        backgroundColor: statusVal.statusColors.bg,
        color: statusVal.statusColors.text,
        '& .MuiSvgIcon-root': {
          color: 'inherit',
          fontSize: '1.2rem',
          margin: '0 -4px 0 2px',
        },
      }}
    />
  );
};

export const Header = (): JSX.Element => {
  const { id: appointmentID } = useParams();
  const navigate = useNavigate();
  const theme = useTheme();

  const {
    resources: { appointment: appointmentValues, patient, encounter: encounterValues },
    mappedData,
    appointment,
    practitioners,
    group,
    location,
    locations,
    encounter,
    followUpOriginEncounter,
    appointmentRefetch,
    selectedEncounterId,
  } = useAppointmentData();

  const apiClient = useOystehrAPIClient();

  const { data: insuranceData } = useGetPatientCoverages({ apiClient, patientId: patient?.id ?? null });

  const { visitType } = useGetAppointmentAccessibility();
  const isFollowup = visitType === 'follow-up';

  const { chartData } = useChartData();

  const effectiveEncounterId = selectedEncounterId ?? encounter?.id;

  // Annotation follow-ups record no vitals of their own and reference the parent visit's
  // Appointment, so a historical lookup keyed on the follow-up encounter searches strictly
  // before that appointment's start — skipping the parent visit's own vitals and surfacing
  // the previous visit's values instead. Read header vitals from the origin encounter.
  const vitalsEncounterId = isFollowup ? followUpOriginEncounter?.id : effectiveEncounterId;
  const { data: encounterVitals } = useGetVitals(vitalsEncounterId);
  const { data: historicalVitals } = useGetHistoricalVitals(vitalsEncounterId);
  const vitalsHeaderUnitSystem = useVitalsHeaderUnitSystem();

  const start = encounter?.period?.start ?? appointmentValues?.start;

  let optionalVisitLabel = '';

  if (isFollowup) {
    const locationId = getEncounterLocationId(encounter);
    if (locationId) {
      const matchedLocation = locations.find((location) => location?.id === locationId);
      optionalVisitLabel = matchedLocation?.name ?? '';
    }
  } else {
    if (!optionalVisitLabel && appointment?.participant?.length) {
      const nonPatientParticipant = appointment.participant.find(
        (p) => typeof p?.actor?.reference === 'string' && !p.actor.reference.includes('Patient/')
      );

      const ref = nonPatientParticipant?.actor?.reference;

      if (ref) {
        const [type, id] = ref.split('/');

        if (type === 'Location' && location?.name) {
          optionalVisitLabel = location.name;
        }

        if (type === 'HealthcareService' && group?.name) {
          optionalVisitLabel = group.name;
        }

        const visitOwner = practitioners?.find((p) => p?.id === id);
        if (type === 'Practitioner' && visitOwner) {
          optionalVisitLabel = getFullestAvailableName(visitOwner) ?? '';
        }
      }
    }
  }

  const userTimezone = DateTime.local().zoneName;
  const { date = '', time = '' } = formatDateToMDYWithTime(start, userTimezone) ?? {};
  const visitText = `Visit: ${date} ${time}${optionalVisitLabel ? ` | ${optionalVisitLabel}` : ''}`.trim();
  const resolveServiceCategoryAbbr = useServiceCategoryAbbreviationResolver();
  const serviceCategoryCoding = getCoding(appointment?.serviceCategory, SERVICE_CATEGORY_SYSTEM);
  const serviceCategory = resolveServiceCategoryAbbr(serviceCategoryCoding?.code ?? serviceCategoryCoding?.display);
  const visitBookingType = appointment
    ? appointment.appointmentType?.text === FhirAppointmentType.prebook
      ? 'Scheduled'
      : 'On Demand'
    : undefined;
  const room = appointment ? getAppointmentRoom(appointment) : undefined;
  const rooms = useMemo(
    () => location?.extension?.filter((ext) => ext.url === ROOM_EXTENSION_URL).map((ext) => ext.valueString),
    [location]
  );
  const visitTypeAndCategory = [isInPersonAppointment(appointment) ? 'In Person' : 'Virtual', serviceCategory]
    .filter(Boolean)
    .join(' | ');

  const assignedIntakePerformerId = encounter ? getAdmitterPractitionerId(encounter) : undefined;
  const assignedProviderId = encounter ? getAttendingPractitionerId(encounter) : undefined;
  const encounterPaymentVariant = encounterValues?.payment;
  const isOccMed = appointment ? isAppointmentOccupationalMedicine(appointment) : false;
  const isPreOp = appointment ? isAppointmentPreOp(appointment) : false;

  const primaryInsurancePayerRef =
    insuranceData?.coverages.primary?.payor.find((p) => !!p.reference)?.reference ??
    insuranceData?.coverages.secondary?.payor.find((p) => !!p.reference)?.reference ??
    insuranceData?.coverages.workersComp?.payor.find((p) => !!p.reference)?.reference;
  const insuranceOrgId =
    extractPayerIdFromUrl(primaryInsurancePayerRef) ?? primaryInsurancePayerRef?.replace('Organization/', '');
  const dateOfService = appointment?.start?.split('T')[0];

  const employerOrgId =
    encounterPaymentVariant === PaymentVariant.employer || isPreOp
      ? insuranceData?.occupationalMedicineEmployerOrganization?.id ?? insuranceData?.employerOrganization?.id
      : undefined;

  const isPayerVariant =
    encounterPaymentVariant === PaymentVariant.insurance || encounterPaymentVariant === PaymentVariant.employer;
  const canQueryFeeSchedule = isPayerVariant && (!!insuranceOrgId || !!employerOrgId) && !!dateOfService;

  const { data: feeScheduleResult, isFetched: feeScheduleFetched } = useFindApplicableFeeScheduleQuery(
    canQueryFeeSchedule ? insuranceOrgId : undefined,
    canQueryFeeSchedule ? dateOfService : undefined,
    location?.id,
    canQueryFeeSchedule ? employerOrgId : undefined
  );
  const payerFeeSchedule = feeScheduleResult?.feeSchedule ?? undefined;
  const isCaseRate =
    payerFeeSchedule?.meta?.tag?.some((t) => t.system === RCM_TAG_SYSTEM && t.code === CASE_RATE_CODE) ?? false;

  const insuranceName = findOrgMatchingReference(primaryInsurancePayerRef, insuranceData?.insuranceOrgs)?.name;

  const employerName =
    insuranceData?.occupationalMedicineEmployerOrganization?.name ?? insuranceData?.employerOrganization?.name;

  // Pre-op stores its employer on the Encounter; the Account's employer is another visit's.
  const preOpEmployerName = isPreOp ? getVisitEmployerDisplay(encounter) : undefined;

  const isPaymentUnset = !encounterPaymentVariant && !isPreOp;

  const paymentDisplayValue = (() => {
    if (isPaymentUnset) return 'Not set';
    if (encounterPaymentVariant === PaymentVariant.selfPay) return 'Self-Pay';
    if (isOccMed && encounterPaymentVariant === PaymentVariant.employer) {
      return `${employerName ?? 'Employer'} (Occ-med)`;
    }
    if (isPreOp) return `${preOpEmployerName ?? insuranceName ?? 'Insurance'} (Pre-op)`;
    if (!canQueryFeeSchedule || !feeScheduleFetched) return insuranceName ?? '';
    if (!payerFeeSchedule) return `${insuranceName} (No Fee Schedule)`;
    return `${insuranceName} (${isCaseRate ? 'Case Rate' : 'Fee for Service'})`;
  })();
  const patientName = formatLabelValue(mappedData?.patientName, 'Name');
  const patientFirstLastName = [patient?.firstName, patient?.lastName].filter(Boolean).join(' ') || undefined;

  useEffect(() => {
    const tabTitle = formatPatientTabTitle(patientFirstLastName, room);
    if (tabTitle) {
      document.title = tabTitle;
    }
    return () => {
      document.title = DEFAULT_TAB_TITLE;
    };
  }, [patientFirstLastName, room]);

  const pronouns = formatLabelValue(mappedData?.pronouns, 'Pronouns');
  const gender = formatLabelValue(mappedData?.gender, 'Gender');
  const language = formatLabelValue(mappedData?.preferredLanguage, 'Lang');
  const dob = formatLabelValue(mappedData?.DOB, 'DOB', true);
  const weight = getDisplayWeight(
    encounterVitals?.[VitalFieldNames.VitalWeight] ?? [],
    historicalVitals?.[VitalFieldNames.VitalWeight] ?? [],
    mappedData?.weight,
    vitalsHeaderUnitSystem
  );

  const allergies = formatLabelValue(
    chartData?.allergies
      ?.filter((allergy) => allergy.current === true)
      ?.map((allergy) => allergy.name)
      ?.join(', '),
    'Allergy',
    true,
    'none'
  );

  const [shouldRefetchPractitioners, setShouldRefetchPractitioners] = useState(false);

  const queryClient = useQueryClient();
  useEffect(() => {
    if (shouldRefetchPractitioners) {
      // The visit note carries the encounter's practitioners; re-read it where it is shown.
      void invalidateChart(queryClient, encounter?.id);
      setShouldRefetchPractitioners(false);
    }
  }, [shouldRefetchPractitioners, queryClient, encounter?.id]);

  const reasonForVisit = formatLabelValue(appointmentValues?.description, "Reason for today's Visit");
  const userId = formatLabelValue(patient?.id);
  const [status, setStatus] = useState<VisitStatusLabel | undefined>(undefined);
  const [primaryReasonForVisit, additionalReasonForVisit] = reasonForVisit.split(REASON_FOR_VISIT_SEPARATOR);
  const isReasonForVisitFlagged =
    FLAGGED_REASONS_FOR_VISIT.includes(primaryReasonForVisit) &&
    (isFollowup
      ? getAnnotationFollowupStatusLabel(encounter?.status) === 'OPEN'
      : !(['cancelled', 'no show', 'completed', 'discharged'] as (VisitStatusLabel | undefined)[]).includes(status));
  const [headerMenuAnchorEl, setHeaderMenuAnchorEl] = useState<null | HTMLElement>(null);
  const [careTeamAnchorEl, setCareTeamAnchorEl] = useState<null | HTMLElement>(null);
  const [showCreateTaskDialog, setShowCreateTaskDialog] = useState(false);
  const sendDocumentsController = useSendDocuments(
    appointmentID ? { type: 'visit', appointmentId: appointmentID } : undefined
  );
  const {
    isEncounterUpdatePending: isUpdatingPractitionerForIntake,
    handleUpdatePractitioner: handleUpdatePractitionerForIntake,
  } = usePractitionerActions(encounter, 'start', PRACTITIONER_CODINGS.Admitter);
  const {
    isEncounterUpdatePending: isUpdatingPractitionerForProvider,
    handleUpdatePractitioner: handleUpdatePractitionerForProvider,
  } = usePractitionerActions(encounter, 'start', PRACTITIONER_CODINGS.Attender);

  const { oystehr, oystehrZambda } = useApiClients();

  const { data: employees, isLoading: employeesIsLoading } = useGetEmployees();

  // Group-membership filter for the Provider/ATND dropdown. Only renders when
  // the appointment came through a group HS — confines the picker to the
  // group's roster so the front desk doesn't unknowingly assign outside it.
  // Toggle defaults on; user can flip it off when a deliberate cross-group
  // assignment is needed.
  const groupMemberPractitionerIds = useGroupMemberPractitionerIds(group);
  const [restrictProvidersToGroup, setRestrictProvidersToGroup] = useState(true);
  const filteredProviders =
    group && restrictProvidersToGroup && groupMemberPractitionerIds
      ? employees?.providers?.filter((p) => groupMemberPractitionerIds.includes(p.practitionerId))
      : employees?.providers;
  const [roomSaving, setRoomSaving] = useState(false);

  const findEmployeeName = (practitionerId: string | undefined): string =>
    [...(employees?.nonProviders ?? []), ...(employees?.providers ?? [])].find(
      (employee) => employee.practitionerId === practitionerId
    )?.name ?? 'Not assigned';
  const careTeamTooltip = isFollowup ? (
    `Follow-up provider: ${findEmployeeName(assignedProviderId)}`
  ) : (
    <Box>
      <div>Intake: {findEmployeeName(assignedIntakePerformerId)}</div>
      <div>Provider: {findEmployeeName(assignedProviderId)}</div>
    </Box>
  );

  if (!employeesIsLoading && oystehrZambda && !employees) {
    return <Box sx={{ padding: '16px' }}>There must be some employees registered to use charting.</Box>;
  }

  const handleRoomChange = async (newRoom: string): Promise<void> => {
    if (!oystehr || !appointment?.id) return;
    setRoomSaving(true);
    try {
      const appointmentToUpdate = await oystehr.fhir.get<Appointment>({
        resourceType: 'Appointment',
        id: appointment.id,
      });
      await updateAppointmentRoom(appointmentToUpdate, newRoom || undefined, oystehr);
      await appointmentRefetch();
    } catch (error: any) {
      console.log(error.message);
      enqueueSnackbar('An error occurred trying to update the room. Please try again.', { variant: 'error' });
    } finally {
      setRoomSaving(false);
    }
  };

  const handleUpdateIntakeAssignment = async (practitionerId: string): Promise<void> => {
    try {
      if (!appointmentID) return;
      await handleUpdatePractitionerForIntake(practitionerId);
      await appointmentRefetch();
      setShouldRefetchPractitioners(true);
    } catch (error: any) {
      console.log(error.message);
      enqueueSnackbar(`An error occurred trying to update the intake assignment. Please try again.`, {
        variant: 'error',
      });
    }
  };

  const handleUpdateProviderAssignment = async (practitionerId: string): Promise<void> => {
    try {
      if (!appointmentID) return;
      await handleUpdatePractitionerForProvider(practitionerId);
      await appointmentRefetch();
      setShouldRefetchPractitioners(true);
    } catch (error: any) {
      console.log(error.message);
      enqueueSnackbar(`An error occurred trying to update the provider assignment. Please try again.`, {
        variant: 'error',
      });
    }
  };

  return (
    <HeaderWrapper data-testid={dataTestIds.inPersonHeader.container}>
      <Stack flexDirection="row">
        <Box sx={{ width: 70 }} display="flex" alignItems="center" justifyContent="center">
          <IconButton onClick={() => navigate('/visits')} sx={{ width: 40, height: 40 }}>
            <ArrowBackIcon />
          </IconButton>
        </Box>
        <Grid container spacing={2} sx={{ padding: '0 18px 0 4px' }}>
          <Grid item xs={12}>
            <Grid container alignItems="center" justifyContent="space-between" wrap="nowrap">
              <Grid item>
                <Grid container alignItems="center" spacing={2}>
                  <Grid item>
                    {isFollowup ? (
                      getFollowupStatusChip(getAnnotationFollowupStatusLabel(encounter?.status))
                    ) : (
                      <ChangeStatusDropdown
                        appointmentID={appointmentID}
                        onStatusChange={setStatus}
                        dataTestId={dataTestIds.inPersonHeader.changeStatusDropdown}
                      />
                    )}
                  </Grid>
                  <Grid item>
                    <Link
                      component={RouterLink}
                      to={`/visit/${appointmentValues?.id}`}
                      variant="body2"
                      sx={{
                        color: theme.palette.text.secondary,
                        textDecorationColor: theme.palette.text.secondary,
                      }}
                    >
                      <PatientMetadata sx={{ whiteSpace: 'nowrap' }}>{visitText}</PatientMetadata>
                    </Link>
                  </Grid>
                  {visitTypeAndCategory && (
                    <Grid item>
                      <PatientMetadata sx={{ whiteSpace: 'nowrap' }}>{visitTypeAndCategory}</PatientMetadata>
                    </Grid>
                  )}
                  {visitBookingType && (
                    <Grid item>
                      <PatientMetadata sx={{ whiteSpace: 'nowrap' }}>{visitBookingType}</PatientMetadata>
                    </Grid>
                  )}
                  <Grid item sx={{ display: 'flex' }}>
                    <GenericToolTip title={`Payment: ${paymentDisplayValue}`} placement="top" customWidth={400}>
                      <PaidOutlinedIcon
                        data-testid={dataTestIds.inPersonHeader.payment}
                        aria-label={`Payment: ${paymentDisplayValue}`}
                        titleAccess={`Payment: ${paymentDisplayValue}`}
                        fontSize="small"
                        sx={{ color: isPaymentUnset ? theme.palette.error.main : theme.palette.text.secondary }}
                      />
                    </GenericToolTip>
                  </Grid>
                  <Grid item sx={{ display: 'flex' }}>
                    <GenericToolTip title={careTeamTooltip} placement="top" customWidth={400}>
                      <IconButton
                        size="small"
                        aria-label="Care team"
                        data-testid={dataTestIds.inPersonHeader.careTeamButton}
                        onClick={(e) => setCareTeamAnchorEl(e.currentTarget)}
                      >
                        <GroupsOutlinedIcon fontSize="small" />
                      </IconButton>
                    </GenericToolTip>
                    <Popover
                      open={Boolean(careTeamAnchorEl)}
                      anchorEl={careTeamAnchorEl}
                      onClose={() => setCareTeamAnchorEl(null)}
                      anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
                    >
                      <Stack
                        spacing={2}
                        sx={{ p: 2, minWidth: 300 }}
                        data-testid={dataTestIds.inPersonHeader.careTeamPopover}
                      >
                        {isFollowup ? (
                          <Stack direction="row" spacing={1} alignItems="center">
                            <PatientMetadata sx={{ whiteSpace: 'nowrap' }}>Follow-up provider:</PatientMetadata>
                            {employees ? (
                              <TextField
                                select
                                fullWidth
                                data-testid={dataTestIds.inPersonHeader.providerPractitionerInput}
                                sx={{ minWidth: 120 }}
                                variant="standard"
                                value={assignedProviderId ?? ''}
                                disabled={isUpdatingPractitionerForProvider}
                                onChange={(e) => {
                                  void handleUpdateProviderAssignment(e.target.value);
                                }}
                              >
                                {employees.providers
                                  ?.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
                                  ?.map((provider) => (
                                    <MenuItem key={provider.practitionerId} value={provider.practitionerId}>
                                      {provider.name}
                                    </MenuItem>
                                  ))}
                              </TextField>
                            ) : (
                              <Skeleton sx={{ width: 120, minWidth: 120 }} animation="wave" />
                            )}
                          </Stack>
                        ) : (
                          <>
                            <Stack direction="row" spacing={1} alignItems="center">
                              <PatientMetadata sx={{ minWidth: 70 }}>Intake:</PatientMetadata>
                              {employees ? (
                                <TextField
                                  select
                                  fullWidth
                                  data-testid={dataTestIds.inPersonHeader.intakePractitionerInput}
                                  sx={{ minWidth: 120 }}
                                  variant="standard"
                                  value={assignedIntakePerformerId ?? ''}
                                  disabled={isUpdatingPractitionerForIntake}
                                  onChange={(e) => {
                                    void handleUpdateIntakeAssignment(e.target.value);
                                  }}
                                >
                                  {employees.nonProviders
                                    ?.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
                                    ?.map((nonProvider) => (
                                      <MenuItem key={nonProvider.practitionerId} value={nonProvider.practitionerId}>
                                        {nonProvider.name}
                                      </MenuItem>
                                    ))}
                                </TextField>
                              ) : (
                                <Skeleton sx={{ width: 120, minWidth: 120 }} animation="wave" />
                              )}
                            </Stack>
                            <Stack direction="row" spacing={1} alignItems="center">
                              <PatientMetadata sx={{ minWidth: 70 }}>Provider:</PatientMetadata>
                              {employees ? (
                                <TextField
                                  select
                                  fullWidth
                                  data-testid={dataTestIds.inPersonHeader.providerPractitionerInput}
                                  sx={{ minWidth: 120 }}
                                  variant="standard"
                                  value={assignedProviderId ?? ''}
                                  disabled={isUpdatingPractitionerForProvider}
                                  onChange={(e) => {
                                    void handleUpdateProviderAssignment(e.target.value);
                                  }}
                                >
                                  {group && (
                                    <MenuItem
                                      // Embedding a non-option control inside a MUI Select
                                      // menu requires defending against several behaviors that
                                      // would otherwise close the dropdown on every toggle:
                                      //   - `disabled` makes Select's selection logic skip
                                      //     this child instead of treating clicks as option
                                      //     picks. The sx overrides undo `disabled`'s visual
                                      //     dimming and pointer-events blocking so the Switch
                                      //     stays interactive.
                                      //   - Stops on mousedown/click/keydown at the MenuItem
                                      //     level catch Select's event delegation before it
                                      //     can read the toggle interaction as an option pick.
                                      //   - Stops on the Switch's own change/click prevent the
                                      //     events from bubbling to any parent input listener.
                                      //   - `inputProps.tabIndex: -1` keeps focus on the
                                      //     MenuList — without it the hidden checkbox grabs
                                      //     focus on click and the Menu closes thinking focus
                                      //     left the option list.
                                      // We don't know which single piece is sufficient (each
                                      // trim attempt regressed). Treat this as a load-bearing
                                      // bundle and edit only when MUI behavior changes.
                                      disabled
                                      disableRipple
                                      sx={{
                                        px: 2,
                                        py: 1,
                                        borderBottom: '1px solid',
                                        borderColor: 'divider',
                                        cursor: 'default',
                                        '&.Mui-disabled': {
                                          opacity: 1,
                                          pointerEvents: 'auto',
                                        },
                                        '&:hover': { backgroundColor: 'transparent' },
                                      }}
                                      onMouseDown={(e) => e.stopPropagation()}
                                      onClick={(e) => e.stopPropagation()}
                                      onKeyDown={(e) => e.stopPropagation()}
                                    >
                                      <FormControlLabel
                                        onClick={(e) => e.stopPropagation()}
                                        control={
                                          <Switch
                                            size="small"
                                            checked={restrictProvidersToGroup}
                                            onChange={(e) => {
                                              e.stopPropagation();
                                              setRestrictProvidersToGroup(e.target.checked);
                                            }}
                                            onClick={(e) => e.stopPropagation()}
                                            inputProps={{ tabIndex: -1 }}
                                          />
                                        }
                                        label={
                                          <Typography variant="caption">
                                            Members of {group.name ?? 'group'} only
                                          </Typography>
                                        }
                                      />
                                    </MenuItem>
                                  )}
                                  {filteredProviders
                                    ?.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
                                    ?.map((provider) => (
                                      <MenuItem key={provider.practitionerId} value={provider.practitionerId}>
                                        {provider.name}
                                      </MenuItem>
                                    ))}
                                </TextField>
                              ) : (
                                <Skeleton sx={{ width: 120, minWidth: 120 }} animation="wave" />
                              )}
                            </Stack>
                          </>
                        )}
                      </Stack>
                    </Popover>
                  </Grid>
                  <VisitRequestChip encounterId={encounter?.id} />
                  {!isFollowup && rooms && rooms.length > 0 && (
                    <Grid item>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <PatientMetadata>Room: </PatientMetadata>
                        <TextField
                          select
                          fullWidth
                          data-testid={dataTestIds.inPersonHeader.roomSelect}
                          sx={{ minWidth: 120 }}
                          variant="standard"
                          value={room ?? ''}
                          disabled={roomSaving}
                          onChange={(e) => {
                            void handleRoomChange(e.target.value);
                          }}
                        >
                          <MenuItem value={''}>None</MenuItem>
                          {rooms.map(
                            (roomOption) =>
                              roomOption && (
                                <MenuItem key={roomOption} value={roomOption}>
                                  {roomOption}
                                </MenuItem>
                              )
                          )}
                        </TextField>
                      </Stack>
                    </Grid>
                  )}
                </Grid>
              </Grid>
              <Grid item sx={{ flexShrink: 0 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <CommandPaletteSearchButton />
                  <IconButton onClick={() => navigate('/visits')}>
                    <CloseIcon />
                  </IconButton>
                </Stack>
              </Grid>
            </Grid>
          </Grid>
          <Grid item xs={12} sx={{ mt: -2 }}>
            <Grid container alignItems="center" spacing={2}>
              <Grid item alignSelf={'flex-start'} sx={{ mt: 0.5 }}>
                <ProfileAvatar appointmentID={appointmentID} />
              </Grid>
              <Grid item xs>
                <PatientInfoWrapper>
                  <Grid>
                    <PatientInfoWrapper sx={{ flexWrap: 'wrap' }}>
                      <GenericToolTip title={pronouns} placement="top" describeChild>
                        <PatientName
                          data-testid={dataTestIds.inPersonHeader.patientName}
                          onClick={() => navigate(`/patient/${userId}`)}
                        >
                          {patientName}
                        </PatientName>
                      </GenericToolTip>
                      <PatientNotesButton patientId={userId} />
                      <PrintVisitLabelButton encounterId={effectiveEncounterId} />
                      <PatientMetadata sx={{ fontWeight: 500 }}>{dob}</PatientMetadata>
                      <Box component="span">|</Box>
                      <PatientMetadata
                        data-testid={dataTestIds.inPersonHeader.allergies}
                        sx={{
                          fontWeight: chartData?.allergies?.length ? 700 : 400,
                          // On small screens allergies drop to their own line below the patient name
                          [SMALL_SCREEN_MEDIA_QUERY]: { flexBasis: '100%', maxWidth: '100%' },
                        }}
                      >
                        {allergies}
                      </PatientMetadata>
                    </PatientInfoWrapper>
                    <PatientInfoWrapper>
                      <PatientMetadata>{gender}</PatientMetadata> |
                      {weight ? (
                        <>
                          <PatientMetadata data-testid={dataTestIds.inPersonHeader.weight}>{weight}</PatientMetadata> |
                        </>
                      ) : null}
                      <PatientMetadata>{language}</PatientMetadata> |
                      {isReasonForVisitFlagged ? (
                        <GenericToolTip title={FLAGGED_REASON_FOR_VISIT_TOOLTIP} placement="top">
                          <Stack direction="row" alignItems="center">
                            <FlaggedReasonIcon style={{ verticalAlign: 'middle' }} />
                            <PatientMetadata data-testid={dataTestIds.inPersonHeader.reasonForVisit}>
                              <span style={{ color: otherColors.priorityHighText }}>{primaryReasonForVisit}</span>
                              {additionalReasonForVisit && `${REASON_FOR_VISIT_SEPARATOR}${additionalReasonForVisit}`}
                            </PatientMetadata>
                          </Stack>
                        </GenericToolTip>
                      ) : (
                        <PatientMetadata data-testid={dataTestIds.inPersonHeader.reasonForVisit}>
                          {reasonForVisit}
                        </PatientMetadata>
                      )}
                      <KeyVitals vitals={encounterVitals} unitSystem={vitalsHeaderUnitSystem} />
                    </PatientInfoWrapper>
                  </Grid>
                </PatientInfoWrapper>
              </Grid>
              <Grid
                item
                sx={{
                  [SMALL_SCREEN_MEDIA_QUERY]: {
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 0.5,
                  },
                  alignSelf: 'flex-start',
                  mt: 0.5,
                }}
              >
                <Stack direction="row" spacing={0.5} alignItems="center">
                  {effectiveEncounterId ? <InternalNotes /> : null}
                  <IconButton
                    onClick={(e) => setHeaderMenuAnchorEl(e.currentTarget)}
                    sx={{ color: theme.palette.primary.main }}
                  >
                    <MoreVertIcon />
                  </IconButton>
                </Stack>
                <Menu
                  anchorEl={headerMenuAnchorEl}
                  open={!!headerMenuAnchorEl}
                  onClose={() => setHeaderMenuAnchorEl(null)}
                  anchorOrigin={{
                    vertical: 'bottom',
                    horizontal: 'right',
                  }}
                  transformOrigin={{
                    vertical: 'top',
                    horizontal: 'right',
                  }}
                >
                  <MenuItem
                    onClick={() => {
                      setHeaderMenuAnchorEl(null);
                      if (patient?.id) {
                        const initialEncounterId = getInitialEncounterIdForFollowUp(encounter);
                        navigate(`/patient/${patient.id}/followup/add`, {
                          state: { initialEncounterId },
                        });
                      }
                    }}
                    disabled={!patient?.id}
                    sx={{ color: theme.palette.primary.main, fontWeight: 500 }}
                  >
                    <ListItemIcon sx={{ color: theme.palette.primary.main }}>
                      <CalendarMonthOutlinedIcon fontSize="small" />
                    </ListItemIcon>
                    Create Follow-Up Visit
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      setHeaderMenuAnchorEl(null);
                      setShowCreateTaskDialog(true);
                    }}
                    sx={{ color: theme.palette.primary.main, fontWeight: 500 }}
                  >
                    <ListItemIcon sx={{ color: theme.palette.primary.main }}>
                      <AddOutlinedIcon fontSize="small" />
                    </ListItemIcon>
                    Create Task
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      setHeaderMenuAnchorEl(null);
                      sendDocumentsController.open();
                    }}
                    disabled={!appointmentID}
                    sx={{ color: theme.palette.primary.main, fontWeight: 500 }}
                    data-testid={dataTestIds.sendDocumentsDialog.menuItem}
                  >
                    <ListItemIcon sx={{ color: theme.palette.primary.main }}>
                      <SendOutlinedIcon fontSize="small" />
                    </ListItemIcon>
                    Send Documents
                  </MenuItem>
                </Menu>
                <CreateTaskDialog open={showCreateTaskDialog} handleClose={() => setShowCreateTaskDialog(false)} />
                <SendDocumentsDialog controller={sendDocumentsController} />
              </Grid>
            </Grid>
          </Grid>
        </Grid>
      </Stack>
    </HeaderWrapper>
  );
};
