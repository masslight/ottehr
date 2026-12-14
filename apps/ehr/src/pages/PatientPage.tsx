import { progressNoteIcon } from '@ehrTheme/icons';
import ContactPageOutlinedIcon from '@mui/icons-material/ContactPageOutlined';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import DownloadIcon from '@mui/icons-material/Download';
import HistoryEduOutlinedIcon from '@mui/icons-material/HistoryEduOutlined';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import MergeIcon from '@mui/icons-material/MergeType';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import { TabContext, TabList, TabPanel } from '@mui/lab';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Paper,
  Skeleton,
  Stack,
  Tab,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { enqueueSnackbar } from 'notistack';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AccountSettingsDialog } from 'src/components/dialogs/AccountSettingsDialog';
import { PatientInHouseLabsTab } from 'src/components/PatientInHouseLabsTab';
import { PatientRadiologyTab } from 'src/components/PatientRadiologyTab';
import { PatientChatButton } from 'src/features/chat/PatientChatButton';
import { PatientFlowsheets } from 'src/features/flowsheets/components/PatientFlowsheets';
import { MedicalRecordDateRangeDialog } from 'src/features/medical-record-export/components/MedicalRecordDateRangeDialog';
import { PatientNotesButton } from 'src/features/patient-notes/components/PatientNotesButton';
import { PatientReferralsTab } from 'src/features/referrals/PatientReferralsTab';
import { fetchMedicalRecordDocumentCount } from 'src/features/send-documents/api/documentPacketApi';
import { useSendDocuments } from 'src/features/send-documents/hooks/useSendDocuments';
import { PacketVisitOption } from 'src/features/send-documents/model/types';
import { SendDocumentsDialog } from 'src/features/send-documents/ui/SendDocumentsDialog';
import { ROUTER_PATH } from 'src/features/visits/in-person/routing/routesInPerson';
import { PatientAvatar } from 'src/features/visits/shared/components/patient/info/Avatar';
import Contacts from 'src/features/visits/shared/components/patient/info/Contacts';
import { FullNameDisplay } from 'src/features/visits/shared/components/patient/info/FullNameDisplay';
import { IdentifiersRow } from 'src/features/visits/shared/components/patient/info/IdentifiersRow';
import Summary from 'src/features/visits/shared/components/patient/info/Summary';
import { PatientFollowupEncountersGrid } from 'src/features/visits/shared/components/patient/PatientFollowupEncountersGrid';
import { useOystehrAPIClient } from 'src/features/visits/shared/hooks/useOystehrAPIClient';
import { usePrintEncounterLabel } from 'src/features/visits/shared/hooks/usePrintEncounterLabel';
import { formatVisitDateTimeWithZone } from 'src/helpers/formatDateTime';
import { getLegacyDataUrl } from 'src/helpers/legacyData';
import { useDownloadMedicalRecord } from 'src/hooks/useDownloadMedicalRecord';
import useEvolveUser from 'src/hooks/useEvolveUser';
import { useGetActiveMergeTask } from 'src/hooks/useGetPatient';
import { useMedicalRecordDateSpan } from 'src/hooks/useMedicalRecordDateSpan';
import { formatPatientTabTitle } from 'src/shared/utils/patientTabTitle';
import { otherColors } from 'src/themes/ottehr/colors';
import {
  getFirstName,
  getFullestAvailableName,
  getLastName,
  getMergedIntoPatientReference,
} from 'utils/lib/fhir/patient';
import { GetMergePatientsTaskResponse, MergePatientsResponse } from 'utils/lib/types/api/patient-account';
import { RoleType } from 'utils/lib/types/api/user.types';
import {
  MedicalRecordDateRange,
  NO_MEDICAL_RECORDS_IN_RANGE_MESSAGE,
} from 'utils/lib/types/data/get-patient-medical-record.types';
import CustomBreadcrumbs from '../components/CustomBreadcrumbs';
import GoToButton from '../components/GoToButton';
import { PatientEncountersGrid } from '../components/PatientEncountersGrid';
import { PatientLabsTab } from '../components/PatientLabsTab';
import { PatientMergedBanner } from '../components/PatientMergedBanner';
import { PatientsMergeDifference } from '../components/patients-merge/PatientsMergeDifference';
import { dataTestIds } from '../constants/data-test-ids';
import { FEATURE_FLAGS } from '../constants/feature-flags';
import { useApiClients } from '../hooks/useAppClients';
import { useGetPatient } from '../hooks/useGetPatient';
import { useGetPatientVisitHistory } from '../hooks/useGetPatientVisitHistory';
import PageContainer from '../layout/PageContainer';

export default function PatientPage(): JSX.Element {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isLegacyPatientFollowupsEnabled = FEATURE_FLAGS.LEGACY_PATIENT_FOLLOWUPS_ENABLED;
  const sendMedicalRecordLabel = FEATURE_FLAGS.SENDGRID_ENABLED ? 'Send by Fax or Email' : 'Send as Fax';
  const visibleTabs = [
    'encounters',
    ...(isLegacyPatientFollowupsEnabled ? ['followups'] : []),
    ...(FEATURE_FLAGS.LAB_ORDERS_ENABLED ? ['labs'] : []),
    ...(FEATURE_FLAGS.IN_HOUSE_LABS_ENABLED ? ['in-house-labs'] : []),
    ...(FEATURE_FLAGS.RADIOLOGY_ENABLED ? ['radiology'] : []),
    'flowsheets',
    'referrals',
  ];
  const isVisibleTab = (value: unknown): value is string => typeof value === 'string' && visibleTabs.includes(value);
  const tabFromUrl = searchParams.get('tab');
  const tabFromState = location.state?.defaultTab;
  const tab = isVisibleTab(tabFromUrl) ? tabFromUrl : isVisibleTab(tabFromState) ? tabFromState : 'encounters';
  const setTab = (newTab: string): void => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', newTab);
        return next;
      },
      { replace: true }
    );
  };
  const [showAccountSettingsDialog, setShowAccountSettingsDialog] = useState(false);
  const [mergePatientIds, setMergePatientIds] = useState<[string, string] | null>(null);
  const [medicalRecordMenuAnchor, setMedicalRecordMenuAnchor] = useState<HTMLElement | null>(null);
  // Which of the patient-record send entry points is open; the source it sends is derived from it.
  const [sendDocumentsDialog, setSendDocumentsDialog] = useState<'patient-docs' | 'medical-record' | null>(null);
  const [medicalRecordAction, setMedicalRecordAction] = useState<'download' | 'fax'>('download');
  const [isMedicalRecordRangeOpen, setIsMedicalRecordRangeOpen] = useState(false);
  const [medicalRecordDateRange, setMedicalRecordDateRange] = useState<MedicalRecordDateRange | null>(null);

  const currentUser = useEvolveUser();
  const isAdmin = currentUser?.hasRole([RoleType.Administrator]) ?? false;

  const { loading, patient, duplicatePatients } = useGetPatient(id);

  const { downloadMedicalRecord, isDownloading: isDownloadingMedicalRecord } = useDownloadMedicalRecord(id);
  const packetApiClient = useOystehrAPIClient();

  const queryClient = useQueryClient();
  const { data: mergeTaskData, refetch: refetchMergeTask } = useGetActiveMergeTask(id);
  const activeMergeTask = mergeTaskData?.task ?? null;
  const mergeFailed = activeMergeTask?.status === 'failed';
  // This patient is a merged-away record (it was absorbed into another patient).
  const isMergedPatient = !!patient && !!getMergedIntoPatientReference(patient);
  // Once this patient is a merged-away record the merge is done, so don't keep
  // showing the in-progress banner even if the task poll lags behind.
  const mergeInProgress = !!activeMergeTask && !mergeFailed && !isMergedPatient;
  const wasMergeInProgressRef = useRef(false);

  const { oystehr: oystehrAdmin } = useApiClients();
  const handleDismissMergeTask = async (): Promise<void> => {
    if (!activeMergeTask?.id || !oystehrAdmin) return;
    try {
      await oystehrAdmin.fhir.patch({
        resourceType: 'Task',
        id: activeMergeTask.id,
        operations: [
          { op: 'replace', path: '/status', value: 'cancelled' },
          {
            op: 'add',
            path: '/statusReason',
            value: { text: 'Dismissed by user' },
          },
        ],
      });
      await refetchMergeTask();
    } catch (e) {
      enqueueSnackbar('Failed to dismiss the merge task. Please try again.', { variant: 'error' });
      console.error('Dismiss merge task error', e);
    }
  };

  useEffect(() => {
    if (mergeInProgress) {
      wasMergeInProgressRef.current = true;
    }
  }, [mergeInProgress]);

  // The merged-away patient won't necessarily see its merge task clear (the task
  // targets the surviving patient), so while a merge is underway also refresh
  // this patient's resource to pick up the merged state directly.
  useEffect(() => {
    if (!mergeInProgress) return;
    const interval = setInterval(() => {
      void queryClient.refetchQueries({ queryKey: ['useGetPatientPatientResources', id], type: 'all' });
    }, 3000);
    return () => clearInterval(interval);
  }, [mergeInProgress, id, queryClient]);

  // Completion is observed two ways: the merge task clears (the surviving
  // patient's view) or this patient becomes a merged-away record. Either way,
  // refresh patient/account/coverage queries so the UI picks up the merged state.
  const mergeResolved = (mergeTaskData != null && mergeTaskData.task === null) || !!isMergedPatient;
  useEffect(() => {
    if (!mergeResolved) return;
    if (wasMergeInProgressRef.current) {
      wasMergeInProgressRef.current = false;
      enqueueSnackbar('Patients merged successfully', { variant: 'success' });
    }
    void queryClient.refetchQueries({ queryKey: ['useGetPatientPatientResources'], type: 'all' });
    void queryClient.refetchQueries({ queryKey: ['patient-account-get'], type: 'all' });
    void queryClient.refetchQueries({ queryKey: ['patient-coverages'], type: 'all' });
    void queryClient.refetchQueries({ queryKey: ['otherPatientsWithSameNameResources'], type: 'all' });
  }, [mergeResolved, queryClient]);

  // Called once the merge has been kicked off. The merge runs asynchronously and
  // frequently finishes before the first 3s poll, so we can't rely on polling to
  // catch the task in an active state. Seed the cache from the authoritative
  // kickoff result so the in-progress banner shows immediately, and mark that a
  // merge is underway so the "merged successfully" snackbar fires once the task
  // clears.
  const handleMergeStarted = (
    result: MergePatientsResponse & { mainPatientId: string; otherPatientId: string }
  ): void => {
    setMergePatientIds(null);
    // This page polls the merge task for `id`. The current patient may be the
    // surviving (main) patient or the one being merged away (the admin can swap
    // which is main in the dialog) — either way the merge concerns this page.
    if (result.mainPatientId !== id && result.otherPatientId !== id) return;
    // Report the other party from this page's perspective.
    const otherPatientId = result.mainPatientId === id ? result.otherPatientId : result.mainPatientId;
    queryClient.setQueryData<GetMergePatientsTaskResponse>(['active-merge-task', { patientId: id }], {
      task: { id: result.taskId, status: result.status, otherPatientId },
    });
    // Don't arm the success snackbar for a task that came back already failed —
    // otherwise dismissing it would surface a misleading "merged successfully".
    if (result.status !== 'failed') {
      wasMergeInProgressRef.current = true;
    }
    void refetchMergeTask();
  };

  const handleMergeClick = (): void => {
    if (mergeInProgress) {
      enqueueSnackbar('A merge is already in progress for this patient.', { variant: 'info' });
      return;
    }
    if (id && duplicatePatients[0]?.id) {
      setMergePatientIds([id, duplicatePatients[0].id]);
    }
  };

  const { firstName, lastName } = useMemo(() => {
    if (!patient) return {};
    return {
      firstName: getFirstName(patient),
      lastName: getLastName(patient),
    };
  }, [patient]);

  const { data: visitHistory } = useGetPatientVisitHistory(patient?.id);

  const appointments = useMemo(() => visitHistory?.visits ?? [], [visitHistory?.visits]);
  const latestAppointment = appointments?.[0];
  const latestEncounterId = latestAppointment?.encounterId;
  const { printEncounterLabel, isPrinting: isPrintingLabel } = usePrintEncounterLabel();
  const recordDateSpan = useMedicalRecordDateSpan(id, isMedicalRecordRangeOpen);

  const sendableVisits: PacketVisitOption[] = useMemo(
    () =>
      appointments.map((appointment) => ({
        appointmentId: appointment.appointmentId,
        label: appointment.dateTime
          ? formatVisitDateTimeWithZone(appointment.dateTime, appointment.timezone)
          : appointment.appointmentId,
      })),
    [appointments]
  );

  const packetSource = useMemo(() => {
    if (!id || !sendDocumentsDialog) return undefined;
    if (sendDocumentsDialog === 'medical-record') {
      return medicalRecordDateRange
        ? ({ type: 'medical-record', patientId: id, dateRange: medicalRecordDateRange } as const)
        : undefined;
    }
    return { type: 'visits', patientId: id, appointmentIds: sendableVisits.map((v) => v.appointmentId) } as const;
  }, [sendDocumentsDialog, sendableVisits, id, medicalRecordDateRange]);

  const sendDocumentsController = useSendDocuments(packetSource);
  const { open: openSendDialog, isOpen: isSendDialogOpen } = sendDocumentsController;

  // The controller owns the dialog's open state; clearing which entry point opened it keeps the
  // source in step when the user closes it.
  useEffect(() => {
    if (!isSendDialogOpen) setSendDocumentsDialog(null);
  }, [isSendDialogOpen]);

  const openSendDialogFor = (target: 'patient-docs' | 'medical-record'): void => {
    if (target === 'patient-docs' && !sendableVisits.length) {
      enqueueSnackbar('This patient has no visits to send.', { variant: 'info' });
      return;
    }
    setSendDocumentsDialog(target);
    openSendDialog();
  };

  const confirmMedicalRecordRange = async (dateRange: MedicalRecordDateRange): Promise<void> => {
    if (medicalRecordAction === 'download') {
      await downloadMedicalRecord(dateRange);
      return;
    }
    if (!id || !packetApiClient) throw new Error('Fax service is not ready yet. Please try again.');
    if ((await fetchMedicalRecordDocumentCount(packetApiClient, id, dateRange)) === 0) {
      throw new Error(NO_MEDICAL_RECORDS_IN_RANGE_MESSAGE);
    }
    setMedicalRecordDateRange(dateRange);
    openSendDialogFor('medical-record');
  };

  const tabTitle = (patient && formatPatientTabTitle(getFullestAvailableName(patient))) ?? 'Patient Profile';

  return (
    <>
      <PageContainer tabTitle={tabTitle}>
        <Stack spacing={2}>
          <CustomBreadcrumbs
            chain={[
              { link: '/patients', children: 'Patients' },
              {
                link: '#',
                children: loading ? (
                  <Skeleton width={150} />
                ) : (
                  <>
                    <Typography component="span" sx={{ fontWeight: 500 }}>{`${lastName}, `}</Typography>
                    <Typography component="span">{`${firstName}`}</Typography>
                  </>
                ),
              },
            ]}
          />
          <Typography variant="subtitle1" color="primary.main">
            Visit History
          </Typography>

          <Paper
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 3,
              mt: 2,
              p: 3,
            }}
          >
            <PatientAvatar id={id} />

            <Box sx={{ flexGrow: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
              <IdentifiersRow patient={patient} loading={loading} />
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <FullNameDisplay patient={patient} loading={loading} />
                <PatientNotesButton patientId={patient?.id} />
                {!isMergedPatient && (
                  <PatientChatButton
                    patient={patient}
                    latestVisitId={latestAppointment?.appointmentId}
                    latestEncounterId={latestEncounterId}
                  />
                )}
              </Box>
              <Summary patient={patient} loading={loading} />
              <Contacts patient={patient} loading={loading} />
            </Box>

            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: 'repeat(5, 1fr)',
                gap: 1,
                alignSelf: 'flex-start',
              }}
            >
              {latestAppointment && (
                <GoToButton
                  text="Progress Note"
                  backgroundColor={otherColors.lightBlue}
                  onClick={() =>
                    window.open(
                      `/in-person/${latestAppointment.appointmentId}/${ROUTER_PATH.REVIEW_AND_SIGN}`,
                      '_blank',
                      'noopener,noreferrer'
                    )
                  }
                >
                  <img src={progressNoteIcon} alt="" />
                </GoToButton>
              )}
              {latestEncounterId && !isMergedPatient && (
                <GoToButton
                  text="Print Label"
                  backgroundColor={otherColors.lightBlue}
                  dataTestId={dataTestIds.patientRecordPage.printLabelButton}
                  loading={isPrintingLabel}
                  onClick={() => void printEncounterLabel(latestEncounterId)}
                >
                  <PrintOutlinedIcon />
                </GoToButton>
              )}
              {!isMergedPatient && (
                <>
                  <GoToButton
                    text="Patient Profile"
                    backgroundColor={otherColors.lightBlue}
                    dataTestId={dataTestIds.patientRecordPage.seeAllPatientInfoButton}
                    onClick={() => navigate(`/patient/${id}/info`)}
                  >
                    <ContactPageOutlinedIcon />
                  </GoToButton>
                  <GoToButton
                    text="Account Settings"
                    backgroundColor={otherColors.lightBlue}
                    onClick={() => setShowAccountSettingsDialog(true)}
                  >
                    <SettingsOutlinedIcon />
                  </GoToButton>
                  {FEATURE_FLAGS.LEGACY_DATA_ENABLED && patient && (
                    <GoToButton
                      text="Legacy Data"
                      backgroundColor={otherColors.lightBlue}
                      dataTestId={dataTestIds.patientRecordPage.legacyDataButton}
                      to={getLegacyDataUrl(patient)}
                    >
                      <HistoryOutlinedIcon />
                    </GoToButton>
                  )}
                  {/* Review Docs opens the second row of the grid, as laid out in the design. */}
                  <Box sx={{ gridColumnStart: 1 }}>
                    <GoToButton
                      text="Review Docs"
                      backgroundColor={otherColors.lightBlue}
                      onClick={() => navigate(`/patient/${id}/docs`)}
                    >
                      <DescriptionOutlinedIcon />
                    </GoToButton>
                  </Box>
                  <GoToButton
                    text="Send Patient Docs"
                    backgroundColor={otherColors.lightBlue}
                    dataTestId={dataTestIds.patientRecordPage.sendPatientDocsButton}
                    onClick={() => openSendDialogFor('patient-docs')}
                  >
                    <SendOutlinedIcon />
                  </GoToButton>
                  <GoToButton
                    text="Medical Record"
                    backgroundColor={otherColors.lightBlue}
                    dataTestId={dataTestIds.patientRecordPage.medicalRecordButton}
                    loading={isDownloadingMedicalRecord}
                    onClick={(event) => setMedicalRecordMenuAnchor(event.currentTarget)}
                  >
                    <Inventory2OutlinedIcon />
                  </GoToButton>
                  <GoToButton
                    text="Action Logs"
                    backgroundColor={otherColors.lightBlue}
                    onClick={() => navigate(`/patient/${id}/action-logs`)}
                  >
                    <HistoryEduOutlinedIcon />
                  </GoToButton>
                </>
              )}
            </Box>
          </Paper>

          <Menu
            anchorEl={medicalRecordMenuAnchor}
            open={Boolean(medicalRecordMenuAnchor)}
            onClose={() => setMedicalRecordMenuAnchor(null)}
          >
            <MenuItem
              data-testid={dataTestIds.patientRecordPage.downloadMedicalRecordArchiveMenuItem}
              disabled={isDownloadingMedicalRecord}
              onClick={() => {
                setMedicalRecordMenuAnchor(null);
                setMedicalRecordAction('download');
                setIsMedicalRecordRangeOpen(true);
              }}
            >
              <ListItemIcon>
                <DownloadIcon fontSize="small" color="primary" />
              </ListItemIcon>
              <ListItemText>Download Archive</ListItemText>
            </MenuItem>
            <MenuItem
              data-testid={dataTestIds.patientRecordPage.sendMedicalRecordMenuItem}
              onClick={() => {
                setMedicalRecordMenuAnchor(null);
                setMedicalRecordAction('fax');
                setIsMedicalRecordRangeOpen(true);
              }}
            >
              <ListItemIcon>
                <SendOutlinedIcon fontSize="small" color="primary" />
              </ListItemIcon>
              <ListItemText>{sendMedicalRecordLabel}</ListItemText>
            </MenuItem>
          </Menu>

          <MedicalRecordDateRangeDialog
            open={isMedicalRecordRangeOpen}
            confirmText={medicalRecordAction === 'fax' ? sendMedicalRecordLabel : 'Download Archive'}
            recordDates={recordDateSpan.data}
            loading={recordDateSpan.isFetching}
            loadFailed={recordDateSpan.isError}
            onClose={() => setIsMedicalRecordRangeOpen(false)}
            onConfirm={confirmMedicalRecordRange}
          />

          <SendDocumentsDialog
            controller={sendDocumentsController}
            title={sendDocumentsDialog === 'medical-record' ? 'Send Medical Record' : 'Send Patient Docs'}
            visits={sendDocumentsDialog === 'patient-docs' ? sendableVisits : undefined}
          />

          <PatientMergedBanner patient={patient} />

          {mergeInProgress && (
            <Alert
              severity="info"
              icon={<CircularProgress size={20} />}
              sx={{ '& .MuiAlert-icon': { display: 'flex', alignItems: 'center' } }}
            >
              Patients merge in progress (merging with patient {activeMergeTask?.otherPatientId || 'unknown'})
            </Alert>
          )}

          {mergeFailed && (
            <Alert
              severity="error"
              action={
                <Button color="error" size="small" onClick={() => void handleDismissMergeTask()}>
                  Dismiss
                </Button>
              }
            >
              Patients merge failed
              {activeMergeTask?.otherPatientId ? ` (with patient ${activeMergeTask.otherPatientId})` : ''}:{' '}
              {activeMergeTask?.statusReason || 'Unknown error.'}
            </Alert>
          )}

          {!isMergedPatient && (
            <>
              {!mergeInProgress && !mergeFailed && duplicatePatients.length > 0 && id && (
                <Alert
                  severity="warning"
                  action={
                    <Tooltip
                      title={!isAdmin ? 'To merge patients you must have the Administrator role' : ''}
                      placement="top"
                    >
                      <span>
                        <Button
                          color="warning"
                          size="small"
                          startIcon={<MergeIcon />}
                          onClick={handleMergeClick}
                          disabled={!isAdmin}
                        >
                          Merge Patients
                        </Button>
                      </span>
                    </Tooltip>
                  }
                >
                  Potential duplicate patients found
                </Alert>
              )}

              {mergePatientIds && !mergeInProgress && !mergeFailed && (
                <PatientsMergeDifference
                  open
                  close={() => setMergePatientIds(null)}
                  patientIds={mergePatientIds}
                  onSuccess={handleMergeStarted}
                />
              )}

              <TabContext value={tab}>
                <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
                  <TabList onChange={(_, newTab) => setTab(newTab)}>
                    <Tab
                      value="encounters"
                      label={
                        <Typography sx={{ textTransform: 'none', fontWeight: 500, fontSize: '14px' }}>
                          Visits - {appointments?.length || 0}
                        </Typography>
                      }
                    />
                    {isLegacyPatientFollowupsEnabled && (
                      <Tab
                        value="followups"
                        label={
                          <Typography sx={{ textTransform: 'none', fontWeight: 500, fontSize: '14px' }}>
                            Patient Follow-ups
                          </Typography>
                        }
                      />
                    )}
                    {FEATURE_FLAGS.LAB_ORDERS_ENABLED && (
                      <Tab
                        data-testid={dataTestIds.externalLabs.patientRecordLabsTab}
                        value="labs"
                        label={
                          <Typography sx={{ textTransform: 'none', fontWeight: 500, fontSize: '14px' }}>
                            Labs
                          </Typography>
                        }
                      />
                    )}
                    {FEATURE_FLAGS.IN_HOUSE_LABS_ENABLED && (
                      <Tab
                        value="in-house-labs"
                        label={
                          <Typography sx={{ textTransform: 'none', fontWeight: 500, fontSize: '14px' }}>
                            In-House Labs
                          </Typography>
                        }
                      />
                    )}
                    {FEATURE_FLAGS.RADIOLOGY_ENABLED && (
                      <Tab
                        value="radiology"
                        label={
                          <Typography sx={{ textTransform: 'none', fontWeight: 500, fontSize: '14px' }}>
                            Radiology
                          </Typography>
                        }
                      />
                    )}
                    <Tab
                      value="flowsheets"
                      label={
                        <Typography sx={{ textTransform: 'none', fontWeight: 500, fontSize: '14px' }}>
                          Flowsheets
                        </Typography>
                      }
                    />
                    <Tab
                      value="referrals"
                      label={
                        <Typography sx={{ textTransform: 'none', fontWeight: 500, fontSize: '14px' }}>
                          Referrals
                        </Typography>
                      }
                    />
                  </TabList>
                </Box>

                <TabPanel value="encounters" sx={{ p: 0 }}>
                  <PatientEncountersGrid
                    patient={patient}
                    totalCount={appointments.length}
                    latestVisitDate={latestAppointment?.dateTime ?? null}
                  />
                </TabPanel>
                {isLegacyPatientFollowupsEnabled && (
                  <TabPanel value="followups" sx={{ p: 0 }}>
                    <PatientFollowupEncountersGrid patient={patient} loading={loading}></PatientFollowupEncountersGrid>
                  </TabPanel>
                )}
                {FEATURE_FLAGS.LAB_ORDERS_ENABLED && (
                  <TabPanel value="labs" sx={{ p: 0 }}>
                    <PatientLabsTab patientId={id || ''} />
                  </TabPanel>
                )}
                {FEATURE_FLAGS.IN_HOUSE_LABS_ENABLED && (
                  <TabPanel value="in-house-labs" sx={{ p: 0 }}>
                    <PatientInHouseLabsTab titleText="In-House Labs" patientId={id || ''} />
                  </TabPanel>
                )}
                {FEATURE_FLAGS.RADIOLOGY_ENABLED && (
                  <TabPanel value="radiology" sx={{ p: 0 }}>
                    <PatientRadiologyTab patientId={id || ''} />
                  </TabPanel>
                )}
                <TabPanel value="flowsheets" sx={{ p: 0 }}>
                  <PatientFlowsheets patientId={id || ''} />
                </TabPanel>
                <TabPanel value="referrals" sx={{ p: 0 }}>
                  <PatientReferralsTab patientId={id || ''} />
                </TabPanel>
              </TabContext>
              {showAccountSettingsDialog ? (
                <AccountSettingsDialog
                  patientId={id ?? ''}
                  handleClose={(): void => {
                    setShowAccountSettingsDialog(false);
                  }}
                />
              ) : null}
            </>
          )}
        </Stack>
      </PageContainer>
    </>
  );
}
