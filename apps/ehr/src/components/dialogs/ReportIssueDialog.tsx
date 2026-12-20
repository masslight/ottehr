import { TextField, Typography } from '@mui/material';
import { AlertColor } from '@mui/material/Alert';
import Oystehr from '@oystehr/sdk';
import { Appointment, Communication, Encounter, Patient } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { ReactElement, useState } from 'react';
import { COMMUNICATION_ISSUE_REPORT_CODE } from 'utils/lib/types/common';
import useEvolveUser from '../../hooks/useEvolveUser';
import { AppDialog } from './AppDialog';

interface ReportIssueDialogProps {
  open: boolean;
  handleClose: () => void;
  oystehr: Oystehr | undefined;
  patient: Patient | undefined;
  appointment: Appointment | undefined;
  encounter: Encounter;
  locationId: string | undefined;
  setToastMessage: React.Dispatch<React.SetStateAction<string | undefined>>;
  setToastType: React.Dispatch<React.SetStateAction<AlertColor | undefined>>;
  setSnackbarOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

export default function ReportIssueDialog({
  open,
  handleClose,
  oystehr,
  patient,
  appointment,
  encounter,
  locationId,
  setToastMessage,
  setToastType,
  setSnackbarOpen,
}: ReportIssueDialogProps): ReactElement {
  const [reportIssueLoading, setReportIssueLoading] = useState<boolean>(false);
  const [issueDetails, setIssueDetails] = useState<string>('');
  const [error, setError] = useState<boolean>(false);
  const [submitted, setSubmitted] = useState<boolean>(false);
  const detailsMissing = submitted && issueDetails.trim() === '';

  const user = useEvolveUser();

  const handleReportIssue = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setSubmitted(true);
    if (issueDetails.trim() === '') return;
    setError(false);
    setReportIssueLoading(true);

    const issueCommunication: Communication = {
      resourceType: 'Communication',
      status: 'in-progress',
      category: [
        {
          coding: [COMMUNICATION_ISSUE_REPORT_CODE],
        },
      ],
      encounter: {
        type: 'Encounter',
        reference: `Encounter/${encounter.id}`,
      },
      sent: DateTime.now().toISO() || '',
      payload: [
        {
          contentString: issueDetails,
        },
      ],
    };

    if (user?.profile) {
      issueCommunication.sender = {
        type: 'Practitioner',
        reference: user.profile,
      };
    }
    if (patient?.id) {
      issueCommunication.subject = {
        type: 'Patient',
        reference: `Patient/${patient.id}`,
      };
    }

    const about = [];
    if (appointment?.id) {
      about.push({
        type: 'Appointment',
        reference: `Appointment/${appointment.id}`,
      });
    }
    if (locationId) {
      about.push({
        type: 'Location',
        reference: `Location/${locationId}`,
      });
    }
    if (about.length > 0) {
      issueCommunication.about = about;
    }

    try {
      await oystehr?.fhir.create(issueCommunication);
      setToastMessage('Issue submitted successfully!');
      setToastType('success');
      setSnackbarOpen(true);
      handleClose();
    } catch (e) {
      console.log('error', e);
      setError(true);
    }
    setReportIssueLoading(false);
    setIssueDetails('');
    setSubmitted(false);
  };

  const handleDialogClose = (): void => {
    handleClose();
    setIssueDetails('');
    setError(false);
    setSubmitted(false);
  };

  return (
    <AppDialog
      variant="form"
      size="s"
      open={open}
      onClose={() => {
        handleClose();
        setSubmitted(false);
      }}
      title="Report issue"
      onSubmit={(e) => void handleReportIssue(e)}
      primary={{ label: 'Submit Issue', loading: reportIssueLoading }}
      dismiss={{ onClick: handleDialogClose }}
    >
      <div>
        <Typography>
          Did you or the patient have an issue interacting with the software? Please let us know what you experienced.
          This feedback will be submitted directly to the development team.
        </Typography>
        <TextField
          required
          multiline
          minRows={3}
          placeholder={'Enter issue details here...'}
          value={issueDetails}
          onChange={(e) => setIssueDetails(e.target.value)}
          error={detailsMissing}
          helperText={detailsMissing ? 'Issue details are required' : undefined}
          sx={{ marginTop: 1, width: '100%' }}
        />
      </div>
      {error && (
        <Typography color="error" variant="body2" mt={2}>
          There was an error sending this issue report, please try again.
        </Typography>
      )}
    </AppDialog>
  );
}
