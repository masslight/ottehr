import { otherColors } from '@ehrTheme/colors';
import ClearIcon from '@mui/icons-material/Clear';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import {
  Box,
  Button,
  CircularProgress,
  FormControlLabel,
  GridLegacy as Grid,
  IconButton,
  Link,
  Paper,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type Oystehr from '@oystehr/sdk';
import { useQueryClient } from '@tanstack/react-query';
import { enqueueSnackbar } from 'notistack';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useNavigate } from 'react-router-dom';
import DetailPageContainer from 'src/features/common/DetailPageContainer';
import { GET_TASKS_KEY } from 'src/features/visits/in-person/hooks/useTasks';
import { SearchResultParsedPatient } from 'src/features/visits/shared/components/patients-search/types';
import {
  useCancelMatchUnsolicitedResultTask,
  useFinalizeUnsolicitedResultMatch,
  useGetUnsolicitedResultsMatchData,
} from 'src/features/visits/shared/stores/appointment/appointment.queries';
import PageContainer from 'src/layout/PageContainer';
import { LAB_ORDER_UPDATE_RESOURCES_EVENTS, UnsolicitedResultsRequestType } from 'utils/lib/types/data/labs/labs.types';
import { APIErrorCode } from 'utils/lib/types/errors';
import { formatDateForLabs } from 'utils/lib/utils/dateUtils';
import { UnsolicitedPatientMatchSearchCard } from '../components/unsolicited-results/UnsolicitedPatientMatchSearchCard';
import { UnsolicitedVisitMatchCard } from '../components/unsolicited-results/UnsolicitedVisitMatchCard';
import { useExternalLabsUrls } from '../embed/externalLabsUrls';

type OystehrSdkError = Oystehr.OystehrSdkError;

export const UnsolicitedResultsMatch: React.FC = () => {
  const { diagnosticReportId } = useParams();
  const queryClient = useQueryClient();
  const { mutate: cancelTask, isPending: isCancelling } = useCancelMatchUnsolicitedResultTask();
  const { mutate: matchResult, isPending: isMatching, error: matchError } = useFinalizeUnsolicitedResultMatch();
  const navigate = useNavigate();
  const { isEmbed, unsolicitedUrl, unsolicitedInboxUrl } = useExternalLabsUrls();
  // Embed routes have no tasks screen, so matching or rejecting returns to the unsolicited inbox.
  const exitUrl = unsolicitedInboxUrl ?? '/tasks';
  const [selectedPatient, setSelectedPatient] = useState<SearchResultParsedPatient | undefined>();
  const [confirmedSelectedPatient, setConfirmedSelectedPatient] = useState<SearchResultParsedPatient | undefined>();
  const [srIdForConfirmedMatchedVisit, setSrIdForConfirmedMatchedVisit] = useState<string>('');
  const PAGE_TITLE = 'Match Unsolicited Test Results';

  if (!diagnosticReportId) {
    throw new Error('diagnosticReportId is required');
  }

  const {
    data,
    isLoading,
    error: resourceSearchError,
  } = useGetUnsolicitedResultsMatchData({
    requestType: UnsolicitedResultsRequestType.MATCH_UNSOLICITED_RESULTS,
    diagnosticReportId,
  });

  const labProvidedInfo = [
    {
      fieldName: 'Patient name',
      value: data?.unsolicitedLabInfo?.patientName,
    },
    {
      fieldName: 'Patient DOB',
      value: data?.unsolicitedLabInfo?.patientDOB,
    },
    {
      fieldName: 'Provider',
      value: data?.unsolicitedLabInfo?.provider,
    },
    {
      fieldName: 'Test',
      value: data?.unsolicitedLabInfo?.test,
    },
    {
      fieldName: 'Performing Lab',
      value: data?.unsolicitedLabInfo?.labName,
    },
    {
      fieldName: 'Received',
      value: formatDateForLabs(data?.unsolicitedLabInfo?.resultsReceived, undefined),
    },
  ];

  const handleConfirmPatientMatch = (confirmed: SearchResultParsedPatient | undefined): void => {
    setSelectedPatient(undefined);
    setConfirmedSelectedPatient(confirmed);
  };

  const readyToSubmit = !!confirmedSelectedPatient;

  const handleReject = (): void => {
    if (data?.taskId) {
      cancelTask(
        {
          taskId: data.taskId,
          event: LAB_ORDER_UPDATE_RESOURCES_EVENTS.cancelUnsolicitedResultTask,
        },
        {
          onSuccess: async () => {
            await queryClient.invalidateQueries({
              queryKey: [GET_TASKS_KEY],
              exact: false,
            });
            navigate(exitUrl);
          },
          onError: (error) => {
            console.error('Cancel task failed:', error);
            enqueueSnackbar('An error occurred rejecting this task. Please try again.', { variant: 'error' });
          },
        }
      );
    } else {
      console.log('data.task could not be parsed');
      enqueueSnackbar('An error occurred rejecting this task. Please try again.', { variant: 'error' });
    }
  };

  const handleMatch = (): void => {
    if (data?.taskId && confirmedSelectedPatient) {
      matchResult(
        {
          event: LAB_ORDER_UPDATE_RESOURCES_EVENTS.matchUnsolicitedResult,
          taskId: data.taskId,
          diagnosticReportId,
          patientToMatchId: confirmedSelectedPatient.id,
          srToMatchId: srIdForConfirmedMatchedVisit,
        },
        {
          onSuccess: async () => {
            await queryClient.invalidateQueries({
              queryKey: [GET_TASKS_KEY],
              exact: false,
            });
            navigate(exitUrl);
          },
          onError: (error) => {
            console.error('Matching unsolicited result failed:', error);
            if ((error as OystehrSdkError)?.code !== APIErrorCode.UNSOLICITED_RESULTS_ALREADY_MATCHED) {
              enqueueSnackbar('An error occurred matching this result. Please try again.', { variant: 'error' });
            }
          },
        }
      );
    } else {
      console.log('data.task or confirmedSelectedPatient could not be parsed');
      enqueueSnackbar('An error occurred rejecting this task. Please try again.', { variant: 'error' });
    }
  };

  const renderPageError = (
    errorMessageGeneral: string,
    errorMessageAdditional: string | undefined,
    extraContent?: JSX.Element
  ): JSX.Element => {
    return (
      <PageContainer showEnvFooter={!isEmbed}>
        <DetailPageContainer>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography variant="h4" sx={{ fontWeight: '600px', color: 'primary.dark' }}>
              {PAGE_TITLE}
            </Typography>
          </Box>
          <Paper sx={{ p: 3, mt: 1 }}>
            <Typography color="error">{errorMessageGeneral}</Typography>
            {errorMessageAdditional && <Typography color="error">Error message: {errorMessageAdditional}</Typography>}
            {extraContent}
          </Paper>
        </DetailPageContainer>
      </PageContainer>
    );
  };

  const viewResultsLink = (
    <Link
      sx={{ mt: 1, cursor: 'pointer' }}
      onClick={() => navigate(unsolicitedUrl(`/unsolicited-results/${diagnosticReportId}/review`))}
    >
      Click here to view the results
    </Link>
  );

  if (resourceSearchError) {
    const link =
      (resourceSearchError as OystehrSdkError)?.code === APIErrorCode.UNSOLICITED_RESULTS_ALREADY_MATCHED
        ? viewResultsLink
        : undefined;

    const errorMessageGeneral = 'There was an error loading the page, please try again.';
    const errorMessageAdditional = resourceSearchError?.message;

    return renderPageError(errorMessageGeneral, errorMessageAdditional, link);
  }

  if (matchError && (matchError as OystehrSdkError)?.code === APIErrorCode.UNSOLICITED_RESULTS_ALREADY_MATCHED) {
    const errorMessageGeneral = 'There was an error matching this result.';
    const errorMessageAdditional = matchError?.message;

    return renderPageError(errorMessageGeneral, errorMessageAdditional, viewResultsLink);
  }

  return (
    <PageContainer showEnvFooter={!isEmbed}>
      <DetailPageContainer>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Typography variant="h4" sx={{ fontWeight: '600px', color: 'primary.dark' }}>
            {PAGE_TITLE}
          </Typography>
        </Box>
        <Paper sx={{ p: 3 }}>
          {isLoading ? (
            <CircularProgress />
          ) : (
            <Stack spacing={'24px'}>
              <Stack spacing={'8px'}>
                <Typography variant="body1" sx={{ fontWeight: 500, color: 'primary.dark' }}>
                  Lab provided info:
                </Typography>
                {labProvidedInfo.map((info, idx) => {
                  return (
                    <Typography variant="body1" key={`lab-provided-info-${idx}`}>
                      <span style={{ fontWeight: 500 }}>{info.fieldName}: </span>
                      {info.value ?? 'n/a'}
                    </Typography>
                  );
                })}
              </Stack>
              <Stack spacing={'8px'}>
                <Typography variant="body1" sx={{ fontWeight: 500, color: 'primary.dark' }}>
                  Match to patient:
                </Typography>
                {confirmedSelectedPatient ? (
                  <TextField
                    label="Selected"
                    InputProps={{
                      readOnly: true,
                      endAdornment: (
                        <IconButton onClick={() => setConfirmedSelectedPatient(undefined)} edge="end" size="small">
                          <ClearIcon />
                        </IconButton>
                      ),
                    }}
                    value={`${confirmedSelectedPatient.name} (${confirmedSelectedPatient.birthDate})`}
                  ></TextField>
                ) : (
                  <UnsolicitedPatientMatchSearchCard
                    selectedPatient={selectedPatient}
                    setSelectedPatient={setSelectedPatient}
                    handleConfirmPatientMatch={handleConfirmPatientMatch}
                  ></UnsolicitedPatientMatchSearchCard>
                )}
              </Stack>
              <Stack spacing={'8px'}>
                <Typography variant="body1" sx={{ fontWeight: 500, color: 'primary.dark' }}>
                  Match to visit:
                </Typography>
                {!confirmedSelectedPatient?.id ? (
                  <RadioGroup value={''}>
                    <FormControlLabel
                      key={`visit-date-radio-none-val-locked`}
                      value=""
                      control={<Radio disabled />}
                      label="none"
                    />
                  </RadioGroup>
                ) : (
                  <UnsolicitedVisitMatchCard
                    diagnosticReportId={diagnosticReportId}
                    patientId={confirmedSelectedPatient.id}
                    srIdForConfirmedMatchedVisit={srIdForConfirmedMatchedVisit}
                    setSrIdForConfirmedMatchedVisit={setSrIdForConfirmedMatchedVisit}
                  />
                )}
              </Stack>
              {confirmedSelectedPatient?.id && (
                <Stack>
                  <Box
                    sx={{
                      width: '100%',
                      height: '48px',
                      background: `${otherColors.infoBackground}`,
                      display: 'flex',
                      justifyContent: 'left',
                      alignItems: 'center',
                      borderRadius: '4px',
                      py: '6px',
                      px: '16px',
                    }}
                    gap="12px"
                  >
                    <InfoIcon sx={{ color: 'info.main' }}></InfoIcon>
                    <Typography variant="button" sx={{ textTransform: 'none', color: 'primary.dark' }}>
                      Please notify provider to review the unsolicited test result.
                    </Typography>
                  </Box>
                </Stack>
              )}
              <Stack>
                <Grid container sx={{ justifyContent: 'end' }} gap={'12px'}>
                  <Button
                    loading={isCancelling}
                    variant="outlined"
                    sx={{
                      borderRadius: '50px',
                      textTransform: 'none',
                      py: 1,
                      px: 5,
                      textWrap: 'nowrap',
                      fontSize: '15px',
                    }}
                    color="error"
                    size={'medium'}
                    onClick={handleReject}
                  >
                    Reject
                  </Button>
                  <Button
                    loading={isMatching}
                    variant="contained"
                    sx={{ borderRadius: '50px', textTransform: 'none', py: 1, px: 5, textWrap: 'nowrap' }}
                    color="primary"
                    size={'medium'}
                    onClick={handleMatch}
                    disabled={!readyToSubmit}
                  >
                    Submit
                  </Button>
                </Grid>
              </Stack>
            </Stack>
          )}
        </Paper>
        <Button
          // An embed link can open this page first, so back goes to the inbox rather than browser history.
          onClick={() => (unsolicitedInboxUrl ? navigate(unsolicitedInboxUrl) : navigate(-1))}
          variant="outlined"
          sx={{ borderRadius: '50px', textTransform: 'none', fontWeight: 500, fontSize: '15px', width: '100px' }}
        >
          Back
        </Button>
      </DetailPageContainer>
    </PageContainer>
  );
};
