import { Close as CloseIcon } from '@mui/icons-material';
import {
  Alert,
  Avatar,
  Box,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Typography,
} from '@mui/material';
import { ReactElement, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import { MEDIUM_LABELS } from 'utils/lib/helpers/rcm/scheduled-outreach-config';
import { otherColors } from 'utils/lib/theme/billing-palette';
import { BillingPatientMessage, BillingPatientMessageMedium } from 'utils/lib/types/api/billing-patient-messages.types';
import { getOutreachHistory } from '../api/api';
import { useApiClients } from '../hooks/useAppClients';
import { formatDateTime } from '../utils/format';

const TEXT: Record<BillingPatientMessageMedium, { caption: string; empty: string }> = {
  sms: {
    caption: 'Read-only view of SMS messages between the clinic and the patient.',
    empty: 'No SMS messages found for this patient.',
  },
  email: {
    caption: 'Outreach emails sent to the patient.',
    empty: 'No outreach emails found for this patient.',
  },
};

export interface OutreachHistoryDialogProps {
  patientId: string;
  patientName: string;
  medium: BillingPatientMessageMedium;
  onClose: () => void;
}

export function OutreachHistoryDialog({
  patientId,
  patientName,
  medium,
  onClose,
}: OutreachHistoryDialogProps): ReactElement {
  const { oystehrZambda } = useApiClients();
  const [messages, setMessages] = useState<BillingPatientMessage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const text = TEXT[medium];
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!oystehrZambda) return;
    let active = true;
    getOutreachHistory(oystehrZambda, { patientId, medium })
      .then((response) => {
        if (active) setMessages(response.messages);
      })
      .catch((err) => {
        if (active) setError(getApiError({ error: err, defaultError: 'Failed to load the message history' }));
      });
    return () => {
      active = false;
    };
  }, [oystehrZambda, patientId, medium]);

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (content) content.scrollTop = content.scrollHeight;
  }, [messages]);

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <Box>
          <Typography variant="h5">
            {MEDIUM_LABELS[medium]} History — {patientName}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {text.caption}
          </Typography>
        </Box>
        <IconButton size="small" onClick={onClose} aria-label="Close">
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers ref={contentRef}>
        {error ? (
          <Alert severity="error">{error}</Alert>
        ) : !messages ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
            <CircularProgress size={28} aria-label="Loading message history" />
          </Box>
        ) : messages.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 6 }}>
            {text.empty}
          </Typography>
        ) : (
          <Stack spacing={1.5}>
            {messages.map((message, index) => (
              <Box
                key={index}
                sx={{
                  display: 'flex',
                  flexDirection: message.isFromPatient ? 'row' : 'row-reverse',
                  alignItems: 'flex-end',
                  gap: 1,
                }}
              >
                <Avatar
                  sx={{
                    width: 28,
                    height: 28,
                    fontSize: 12,
                    bgcolor: message.isFromPatient ? 'text.secondary' : 'primary.main',
                  }}
                >
                  {message.isFromPatient ? 'P' : 'C'}
                </Avatar>
                <Box
                  sx={{
                    maxWidth: '75%',
                    borderRadius: 2,
                    p: 1,
                    bgcolor: message.isFromPatient ? 'background.default' : otherColors.outreachInfoBgSubtle,
                  }}
                >
                  <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                    {message.content}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {[message.recipient && `To: ${message.recipient}`, message.sent && formatDateTime(message.sent)]
                      .filter(Boolean)
                      .join(' · ')}
                  </Typography>
                </Box>
              </Box>
            ))}
          </Stack>
        )}
      </DialogContent>
    </Dialog>
  );
}
