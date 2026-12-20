import { useAuth0 } from '@auth0/auth0-react';
import ClearIcon from '@mui/icons-material/Clear';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import RefreshIcon from '@mui/icons-material/Refresh';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  FormControlLabel,
  FormHelperText,
  GridLegacy as Grid,
  IconButton,
  Link,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { Task } from 'fhir/r4b';
import { enqueueSnackbar } from 'notistack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router-dom';
import { deleteInboundFax, fileInboundFax } from 'src/api/api';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { EmployeeSelectInput } from 'src/components/input/EmployeeSelectInput';
import { SelectInput } from 'src/components/input/SelectInput';
import { NO_RECIPIENT_LABEL } from 'src/features/referrals/referralForm.helpers';
import { REFERRALS_QUERY_KEY, useReferralsQuery } from 'src/features/referrals/referrals.queries';
import { formatDate, GET_TASKS_KEY } from 'src/features/visits/in-person/hooks/useTasks';
import { SearchResultParsedPatient } from 'src/features/visits/shared/components/patients-search/types';
import { formatISOStringToDateAndTime } from 'src/helpers/formatDateTime';
import { useApiClients } from 'src/hooks/useAppClients';
import {
  parsePatientDocsFolders,
  PatientDocumentsFolder,
  QUERY_KEYS,
  useGetPatientDocsFolders,
} from 'src/hooks/useGetPatientDocs';
import { useGetPatientVisitHistory } from 'src/hooks/useGetPatientVisitHistory';
import PageContainer from 'src/layout/PageContainer';
import { getVisitTypeLabelForTypeAndServiceMode } from 'src/shared/utils/formatLabelValue';
import { getPresignedURL } from 'utils/lib/helpers/presigned-file-url/helpers';
import { isReferralOpen, REFERRAL_STATUS_LABELS, ReferralDTO } from 'utils/lib/types/api/referrals/referrals.types';
import { FAX_TASK, isInboundFaxDeleting, isInboundFaxFiled } from 'utils/lib/types/data/tasks/types';
import { APIErrorCode } from 'utils/lib/types/errors';
import { formatDateForDisplay } from 'utils/lib/utils/dateUtils';
import { UnsolicitedPatientMatchSearchCard } from '../../external-labs/components/unsolicited-results/UnsolicitedPatientMatchSearchCard';

// Someone else filed, completed or deleted the fax (or changed its folder) after this page loaded.
// The API error may carry its code directly or nested under `output`.
const isStaleFaxError = (e: unknown): boolean => {
  const error = e as { code?: number; output?: { code?: number } } | undefined;
  return (error?.code ?? error?.output?.code) === APIErrorCode.PRECONDITION_FAILED;
};
const STALE_FAX_MESSAGE = 'This fax was changed by someone else. The page has been refreshed.';

const referralOptionLabel = (referral: ReferralDTO): string =>
  [
    referral.specialty,
    referral.recipient?.name ?? NO_RECIPIENT_LABEL,
    REFERRAL_STATUS_LABELS[referral.status],
    `created ${formatDateForDisplay(referral.createdAt)}`,
  ].join(', ');

type MatchFormValues = {
  visitEncounterId: string | null;
  referralId: string | null;
  reviewAssignee: { id: string; name: string } | null;
};

export const InboundFaxMatch: React.FC = () => {
  const { communicationId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { oystehr, oystehrZambda } = useApiClients();
  const { getAccessTokenSilently } = useAuth0();

  const [isLoading, setIsLoading] = useState(true);
  const [isFiling, setIsFiling] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [error, setError] = useState<string>();
  // Set when the fax is already filed or its task completed: show the PDF read-only with this notice,
  // no match form.
  const [readOnlyNotice, setReadOnlyNotice] = useState<string>();
  const readOnly = !!readOnlyNotice;
  const [reloadCount, setReloadCount] = useState(0);
  // A previous delete reserved the fax but did not finish: it can only be deleted again, not filed.
  const [deletionPending, setDeletionPending] = useState(false);

  const [taskId, setTaskId] = useState<string>();
  const [pdfUrl, setPdfUrl] = useState<string>();
  const [presignedPdfUrl, setPresignedPdfUrl] = useState<string>();
  const [isPresigning, setIsPresigning] = useState(false);
  const [senderFaxNumber, setSenderFaxNumber] = useState<string>();
  const [pageCount, setPageCount] = useState<string>();
  const [receivedDate, setReceivedDate] = useState<string>();

  const [confirmedSelectedPatient, setConfirmedSelectedPatient] = useState<SearchResultParsedPatient | undefined>();
  const [selectedFolder, setSelectedFolder] = useState<PatientDocumentsFolder | undefined>();
  const [documentName, setDocumentName] = useState('');
  const [createReviewTask, setCreateReviewTask] = useState(false);
  const methods = useForm<MatchFormValues>({
    defaultValues: { visitEncounterId: null, referralId: null, reviewAssignee: null },
  });
  const { setValue } = methods;
  const [visitEncounterId, referralId, reviewAssignee] = methods.watch([
    'visitEncounterId',
    'referralId',
    'reviewAssignee',
  ]);

  if (!communicationId) {
    throw new Error('communicationId is required');
  }

  // Get a presigned URL for the fax PDF. Extracted so the user can retry after a failure —
  // Save is disabled until the preview loads so staff never file a document they haven't seen.
  const loadPresignedUrl = useCallback(
    async (faxPdfUrl: string): Promise<void> => {
      setIsPresigning(true);
      try {
        const token = await getAccessTokenSilently();
        const presigned = await getPresignedURL(faxPdfUrl, token);
        setPresignedPdfUrl(presigned);
      } catch (e) {
        console.error('Failed to get presigned PDF URL:', e);
      } finally {
        setIsPresigning(false);
      }
    },
    [getAccessTokenSilently]
  );

  // Load Communication and Task data
  useEffect(() => {
    const loadData = async (): Promise<void> => {
      if (!oystehr) return;

      try {
        // Find the task for this communication. Search without a status filter so an
        // already-actioned fax can be told apart from a bogus/unknown communication id.
        const tasks = (
          await oystehr.fhir.search<Task>({
            resourceType: 'Task',
            params: [{ name: 'based-on', value: `Communication/${communicationId}` }],
          })
        ).unbundle();

        // Assigning a task moves it from ready to in-progress; both are still open for matching
        // until the fax is filed.
        const openTask = tasks.find(
          (t) => (t.status === 'ready' || t.status === 'in-progress') && !isInboundFaxFiled(t)
        );
        // Filing marks the task filed (it stays open until staff press Complete) and the Communication
        // + PDF still exist, so a filed or completed fax can be viewed read-only. (Enhancement: the Task
        // doesn't record the patient/DocumentReference it was filed to, so we can't deep-link to the
        // filed chart doc.)
        const completedTask = tasks.find((t) => t.status === 'completed' || isInboundFaxFiled(t));
        const task = openTask ?? completedTask;
        if (!task?.id) {
          // Deleting cancels the task and removes the Communication + PDF — nothing left to show.
          setError(
            tasks.some((t) => t.status === 'cancelled')
              ? 'This fax was deleted and is no longer available.'
              : 'No matching task found for this fax'
          );
          setIsLoading(false);
          return;
        }
        if (!openTask) {
          // A completed task without the filed marker is ambiguous: tasks completed before filing stopped
          // auto-completing were all filed, but carry no marker, so this can't claim either way.
          setReadOnlyNotice(
            tasks.some(isInboundFaxFiled)
              ? 'This fax has already been filed.'
              : "This fax's task was completed. It may not have been filed to a patient's chart."
          );
        }
        setTaskId(task.id);
        setDeletionPending(!!openTask && isInboundFaxDeleting(openTask));

        // Extract task input values
        const getInputValue = (code: string): string | undefined => {
          const input = task.input?.find((i) => i.type?.coding?.some((c) => c.code === code));
          return input?.valueString;
        };

        const faxPdfUrl = getInputValue(FAX_TASK.input.pdfUrl);
        const faxSender = getInputValue(FAX_TASK.input.senderFaxNumber);
        const faxPageCount = getInputValue(FAX_TASK.input.pageCount);
        const faxReceivedDate = getInputValue(FAX_TASK.input.receivedDate);

        setPdfUrl(faxPdfUrl);
        setSenderFaxNumber(faxSender);
        setPageCount(faxPageCount);
        setReceivedDate(faxReceivedDate);

        // Get presigned URL for the PDF
        if (faxPdfUrl) {
          await loadPresignedUrl(faxPdfUrl);
        }

        setDocumentName(`Fax from ${faxSender || 'unknown'}`);
        setIsLoading(false);
      } catch (e) {
        console.error('Failed to load fax data:', e);
        setError('Failed to load fax data');
        setIsLoading(false);
      }
    };

    void loadData();
  }, [oystehr, communicationId, loadPresignedUrl, reloadCount]);

  // Load patient folders when patient is confirmed. Reuses the shared docs-folders hook so
  // custom folders and synthesized system folders (patients with no per-patient List yet)
  // show up here exactly like they do on the patient docs page.
  const confirmedPatientId = confirmedSelectedPatient?.id ?? '';
  const { data: foldersData, isLoading: foldersLoading } = useGetPatientDocsFolders({
    patientId: confirmedPatientId,
  });
  const folders: PatientDocumentsFolder[] = useMemo(
    () => (confirmedPatientId && foldersData ? parsePatientDocsFolders(foldersData, confirmedPatientId) : []),
    [foldersData, confirmedPatientId]
  );

  const { data: referralsData, isLoading: referralsLoading } = useReferralsQuery(
    confirmedPatientId ? { patientId: confirmedPatientId } : undefined
  );
  const openReferrals: ReferralDTO[] = useMemo(
    () => (referralsData?.referrals ?? []).filter((referral) => isReferralOpen(referral.status)),
    [referralsData]
  );
  const selectedReferral = openReferrals.find((referral) => referral.id === referralId);
  const selectedReferralClosed = !!referralId && !referralsLoading && !selectedReferral;

  const { data: visitHistory, isLoading: visitsLoading } = useGetPatientVisitHistory(confirmedSelectedPatient?.id);
  // Follow-ups, scheduled ones included, are only listed under their original visit.
  const visitOptions = useMemo(() => {
    const dateLabel = (dateTime: string | undefined): string =>
      dateTime ? formatISOStringToDateAndTime(dateTime) : '';
    return (visitHistory?.visits ?? []).flatMap((visit) => [
      ...(visit.encounterId
        ? [
            {
              encounterId: visit.encounterId,
              label: `${getVisitTypeLabelForTypeAndServiceMode({
                type: visit.type,
                serviceMode: visit.serviceMode,
              })} ${dateLabel(visit.dateTime)}`,
            },
          ]
        : []),
      ...(visit.followUps ?? []).map((followUp) => ({
        encounterId: followUp.encounterId,
        label: `${followUp.type ?? '-'} ${dateLabel(followUp.dateTime)}`,
      })),
    ]);
  }, [visitHistory]);

  // Auto-confirm on radio select — no intermediate "Select" button step needed
  const handlePatientSelect = useCallback(
    (patient: SearchResultParsedPatient | undefined): void => {
      setConfirmedSelectedPatient(patient);
      setSelectedFolder(undefined);
      setValue('visitEncounterId', null);
      setValue('referralId', null);
    },
    [setValue]
  );

  const handleFile = async (): Promise<void> => {
    if (!oystehrZambda || !taskId || !confirmedSelectedPatient || !selectedFolder || !pdfUrl || !documentName) return;

    setIsFiling(true);
    try {
      // The folder id may be a `synthetic:${internalName}` sentinel for a folder the patient has
      // no List for yet. The zambda materializes those (validating against the folder catalog and
      // re-checking patient ownership) — folder Lists are never created from the browser.
      await fileInboundFax(oystehrZambda, {
        taskId,
        communicationId,
        patientId: confirmedSelectedPatient.id,
        folderId: selectedFolder.id,
        internalName: selectedFolder.internalName,
        documentName,
        ...(visitEncounterId ? { encounterId: visitEncounterId } : {}),
        ...(createReviewTask && reviewAssignee
          ? { reviewTaskAssignee: { id: reviewAssignee.id, name: reviewAssignee.name } }
          : {}),
        ...(referralId ? { referralId } : {}),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [GET_TASKS_KEY], exact: false }),
        queryClient.invalidateQueries({
          queryKey: [QUERY_KEYS.GET_PATIENT_DOCS_FOLDERS, { patientId: confirmedSelectedPatient.id }],
        }),
        queryClient.invalidateQueries({ queryKey: [REFERRALS_QUERY_KEY] }),
      ]);
      enqueueSnackbar(createReviewTask ? 'Fax filed and review task created' : 'Fax filed successfully', {
        variant: 'success',
      });
      navigate('/tasks');
    } catch (e) {
      console.error('Failed to file fax:', e);
      void queryClient.invalidateQueries({ queryKey: [REFERRALS_QUERY_KEY] });
      if (isStaleFaxError(e)) {
        enqueueSnackbar(STALE_FAX_MESSAGE, { variant: 'error' });
        setReloadCount((count) => count + 1);
      } else {
        enqueueSnackbar('Failed to file fax. Please try again.', { variant: 'error' });
      }
    } finally {
      setIsFiling(false);
    }
  };

  const handleDelete = async (): Promise<void> => {
    if (!oystehrZambda || !taskId) return;

    setIsDeleting(true);
    try {
      // The zambda derives the PDF url to clean up from the Task itself, so a fax with a
      // missing/broken PDF can still be deleted.
      await deleteInboundFax(oystehrZambda, {
        taskId,
        communicationId,
      });
      await queryClient.invalidateQueries({ queryKey: [GET_TASKS_KEY], exact: false });
      enqueueSnackbar('Fax deleted', { variant: 'success' });
      navigate('/tasks');
    } catch (e) {
      console.error('Failed to delete fax:', e);
      if (isStaleFaxError(e)) {
        enqueueSnackbar(STALE_FAX_MESSAGE, { variant: 'error' });
        setReloadCount((count) => count + 1);
      } else {
        enqueueSnackbar('Failed to delete fax. Please try again.', { variant: 'error' });
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const previewUnavailable = !!pdfUrl && !presignedPdfUrl;
  const readyToSubmit =
    !!confirmedSelectedPatient &&
    !!selectedFolder &&
    !!documentName.trim() &&
    !!pdfUrl &&
    !!taskId &&
    // Staff must be able to see the document before filing it against a patient chart.
    !!presignedPdfUrl &&
    !deletionPending &&
    !selectedReferralClosed &&
    (!createReviewTask || !!reviewAssignee);

  if (error) {
    return (
      <PageContainer>
        <Paper sx={{ p: 3, maxWidth: 680, mx: 'auto' }}>
          <Typography variant="h4" sx={{ fontWeight: 600, color: 'primary.dark', mb: 2 }}>
            Match Inbound Fax
          </Typography>
          <Typography color="error">{error}</Typography>
        </Paper>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <Box sx={{ px: 3, maxWidth: 1400, mx: 'auto', width: '100%' }}>
        <Typography variant="h4" sx={{ fontWeight: 600, color: 'primary.dark', mb: 2 }}>
          Match Inbound Fax
        </Typography>

        {isLoading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
            <CircularProgress />
          </Box>
        ) : (
          <Grid container spacing={3}>
            {/* Left side: PDF viewer */}
            <Grid item xs={12} md={7}>
              <Paper sx={{ p: 2, height: '80vh' }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                  <Typography variant="subtitle2" sx={{ color: 'primary.dark' }}>
                    Fax from {senderFaxNumber || 'unknown'} &middot; {pageCount || '?'} pages &middot; Received{' '}
                    {receivedDate ? formatDate(receivedDate) : 'unknown'}
                  </Typography>
                  {presignedPdfUrl && (
                    <Link
                      href={presignedPdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      variant="body2"
                      sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, whiteSpace: 'nowrap' }}
                    >
                      Open PDF in new tab
                      <OpenInNewIcon fontSize="inherit" />
                    </Link>
                  )}
                </Stack>
                {presignedPdfUrl ? (
                  <Box
                    component="iframe"
                    src={presignedPdfUrl}
                    title="Inbound fax PDF preview"
                    sx={{ width: '100%', height: 'calc(100% - 30px)', border: 'none' }}
                  />
                ) : (
                  <Box
                    sx={{
                      width: '100%',
                      height: 'calc(100% - 30px)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 2,
                      alignItems: 'center',
                      justifyContent: 'center',
                      bgcolor: 'grey.100',
                    }}
                  >
                    {isPresigning ? (
                      <CircularProgress />
                    ) : (
                      <>
                        <Typography color="text.secondary">
                          {pdfUrl ? 'PDF preview unavailable' : 'No PDF found for this fax'}
                        </Typography>
                        {pdfUrl && (
                          <Button
                            variant="outlined"
                            startIcon={<RefreshIcon />}
                            onClick={() => void loadPresignedUrl(pdfUrl)}
                            sx={{ borderRadius: '50px', textTransform: 'none' }}
                          >
                            Retry preview
                          </Button>
                        )}
                      </>
                    )}
                  </Box>
                )}
              </Paper>
            </Grid>

            {/* Right side: matching form, or a read-only notice once the fax has been filed */}
            <Grid item xs={12} md={5}>
              {readOnly ? (
                <Alert severity="info">{readOnlyNotice}</Alert>
              ) : (
                <Paper sx={{ p: 3 }}>
                  <FormProvider {...methods}>
                    <Stack spacing={3}>
                      {deletionPending && (
                        <Alert severity="warning">
                          A previous attempt to delete this fax did not finish. It can no longer be filed; delete it
                          again.
                        </Alert>
                      )}
                      {/* Patient search */}
                      <Stack spacing={1}>
                        <Typography variant="body1" sx={{ fontWeight: 500, color: 'primary.dark' }}>
                          Match to patient:
                        </Typography>
                        {confirmedSelectedPatient ? (
                          <TextField
                            label="Selected"
                            InputProps={{
                              readOnly: true,
                              endAdornment: (
                                <IconButton onClick={() => handlePatientSelect(undefined)} edge="end" size="small">
                                  <ClearIcon />
                                </IconButton>
                              ),
                            }}
                            value={`${confirmedSelectedPatient.name} (${confirmedSelectedPatient.birthDate})`}
                          />
                        ) : (
                          <UnsolicitedPatientMatchSearchCard
                            selectedPatient={confirmedSelectedPatient}
                            setSelectedPatient={handlePatientSelect}
                            handleConfirmPatientMatch={handlePatientSelect}
                          />
                        )}
                      </Stack>

                      {confirmedSelectedPatient && (
                        <SelectInput
                          name="visitEncounterId"
                          label="Connect to a visit (optional)"
                          options={visitsLoading ? [] : visitOptions.map((visit) => visit.encounterId)}
                          getOptionLabel={(option) =>
                            visitOptions.find((visit) => visit.encounterId === option)?.label ?? option
                          }
                          loading={visitsLoading}
                          size="medium"
                          dataTestId="inbound-fax-visit-select"
                        />
                      )}

                      {/* Response to one of the patient's open referrals */}
                      {confirmedSelectedPatient && (referralsLoading || openReferrals.length > 0 || !!referralId) && (
                        <Box>
                          <SelectInput
                            name="referralId"
                            label="Response to referral (optional)"
                            options={
                              referralsLoading
                                ? []
                                : [
                                    ...openReferrals.map((referral) => referral.id),
                                    ...(selectedReferralClosed && referralId ? [referralId] : []),
                                  ]
                            }
                            getOptionLabel={(option) => {
                              const referral = referralsData?.referrals.find((candidate) => candidate.id === option);
                              return referral ? referralOptionLabel(referral) : 'Referral no longer open';
                            }}
                            loading={referralsLoading}
                            size="medium"
                            dataTestId="inbound-fax-referral-select"
                          />
                          {selectedReferral && (
                            <FormHelperText>
                              Sets the referral to Response received and routes a review task to{' '}
                              {selectedReferral.referringProvider.name}
                            </FormHelperText>
                          )}
                          {selectedReferralClosed && (
                            <FormHelperText error>
                              This referral is no longer open. Clear it to file the fax.
                            </FormHelperText>
                          )}
                        </Box>
                      )}

                      {/* Folder selection */}
                      {confirmedSelectedPatient && (
                        <Stack spacing={1}>
                          <Typography variant="body1" sx={{ fontWeight: 500, color: 'primary.dark' }}>
                            Select folder:
                          </Typography>
                          {foldersLoading ? (
                            <CircularProgress size={24} />
                          ) : folders.length === 0 ? (
                            <Typography color="text.secondary">No folders found for this patient</Typography>
                          ) : (
                            <List dense disablePadding>
                              {[...folders]
                                .sort((a, b) => a.folderName.localeCompare(b.folderName))
                                .map((folder) => (
                                  <ListItemButton
                                    key={folder.id}
                                    selected={selectedFolder?.id === folder.id}
                                    onClick={() =>
                                      setSelectedFolder(selectedFolder?.id === folder.id ? undefined : folder)
                                    }
                                    sx={{ borderRadius: 1 }}
                                  >
                                    <ListItemIcon sx={{ minWidth: 36 }}>
                                      <FolderOutlinedIcon />
                                    </ListItemIcon>
                                    <ListItemText
                                      primary={`${folder.folderName} (${folder.documentsCount})`}
                                      primaryTypographyProps={{
                                        fontWeight: selectedFolder?.id === folder.id ? 600 : 400,
                                      }}
                                    />
                                  </ListItemButton>
                                ))}
                            </List>
                          )}
                        </Stack>
                      )}

                      {/* Document name */}
                      {confirmedSelectedPatient && selectedFolder && (
                        <Stack spacing={1}>
                          <Typography variant="body1" sx={{ fontWeight: 500, color: 'primary.dark' }}>
                            Document name:
                          </Typography>
                          <TextField
                            fullWidth
                            value={documentName}
                            onChange={(e) => setDocumentName(e.target.value)}
                            placeholder="Enter document name"
                          />
                        </Stack>
                      )}

                      {confirmedSelectedPatient && selectedFolder && (
                        <Stack spacing={1}>
                          <FormControlLabel
                            control={
                              <Checkbox
                                checked={createReviewTask}
                                onChange={(e) => setCreateReviewTask(e.target.checked)}
                              />
                            }
                            label="Create task to review this fax"
                          />
                          {createReviewTask && (
                            <EmployeeSelectInput
                              name="reviewAssignee"
                              label="Assign task to"
                              required
                              size="medium"
                              dataTestId="inbound-fax-review-assignee"
                            />
                          )}
                        </Stack>
                      )}

                      {/* Actions */}
                      {previewUnavailable && !isPresigning && (
                        <Typography variant="body2" color="error" textAlign="right">
                          The fax preview must load before it can be filed. Use “Retry preview”.
                        </Typography>
                      )}
                      <Stack direction="row" spacing={2} justifyContent="flex-end">
                        <Button
                          loading={isDeleting}
                          variant="outlined"
                          color="error"
                          onClick={() => setDeleteDialogOpen(true)}
                          sx={{ borderRadius: '50px', textTransform: 'none', px: 4 }}
                        >
                          Delete
                        </Button>
                        <AppDialog
                          variant="destructive"
                          open={deleteDialogOpen}
                          onClose={() => setDeleteDialogOpen(false)}
                          title="Delete inbound fax?"
                          primary={{
                            label: 'Delete Fax',
                            loading: isDeleting,
                            onClick: async () => {
                              await handleDelete();
                              setDeleteDialogOpen(false);
                            },
                          }}
                        >
                          {`This will permanently delete the ${pageCount || '?'}-page fax received from ${
                            senderFaxNumber || 'unknown'
                          } on ${receivedDate ? formatDate(receivedDate) : 'an unknown date'}. This cannot be undone.`}
                        </AppDialog>
                        <Button
                          loading={isFiling}
                          variant="contained"
                          color="primary"
                          onClick={handleFile}
                          disabled={!readyToSubmit}
                          sx={{ borderRadius: '50px', textTransform: 'none', px: 4 }}
                        >
                          Save
                        </Button>
                      </Stack>
                    </Stack>
                  </FormProvider>
                </Paper>
              )}
            </Grid>
          </Grid>
        )}
      </Box>
    </PageContainer>
  );
};
