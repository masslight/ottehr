import { Box, Chip, Tooltip, Typography } from '@mui/material';
import { ReactElement, ReactNode } from 'react';
import { MEDIUM_LABELS, OUTREACH_TASK_STATUS_LABELS } from 'utils/lib/helpers/rcm/scheduled-outreach-config';
import { otherColors, palette } from 'utils/lib/theme/billing-palette';
import { NotificationMedium } from 'utils/lib/types/api/scheduled-outreach.types';
import { BillingOutreachTask } from 'utils/lib/types/data/billing/billing.types';
import { formatCurrencyFromCents } from 'utils/lib/utils/convert';
import { formatDateTime } from '../utils/format';
import { CopyButton } from './CopyButton';

const TONES = {
  success: { backgroundColor: otherColors.outreachSuccessBgSubtle, color: palette.success.dark },
  error: { backgroundColor: otherColors.outreachErrorBgSubtle, color: otherColors.outreachErrorText },
  warning: { backgroundColor: otherColors.outreachWarningBgSubtle, color: palette.warning.dark },
  info: { backgroundColor: otherColors.outreachInfoBgSubtle, color: otherColors.outreachInfoText },
  purple: { backgroundColor: otherColors.outreachPurpleBg, color: otherColors.outreachPurpleText },
};

function Section({
  title,
  tone,
  children,
}: {
  title: string;
  tone: keyof typeof TONES;
  children: ReactNode;
}): ReactElement {
  return (
    <Box sx={{ bgcolor: TONES[tone].backgroundColor, borderRadius: 1, p: 1 }}>
      <Typography variant="caption" sx={{ display: 'block', fontWeight: 600, color: TONES[tone].color }}>
        {title}
      </Typography>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, mt: 0.25 }}>{children}</Box>
    </Box>
  );
}

function CopyLine({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <CopyButton value={value} label={label}>
      <Typography variant="body2" sx={{ whiteSpace: 'nowrap' }}>
        <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500 }}>
          {label}:
        </Box>{' '}
        {value}
      </Typography>
    </CopyButton>
  );
}

function MediumResults({ results }: { results: NonNullable<BillingOutreachTask['executionResult']> }): ReactElement {
  return (
    <>
      {results.map((result, index) => (
        <Box key={index} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <Chip
            label={MEDIUM_LABELS[result.medium as NotificationMedium] ?? result.medium}
            size="small"
            sx={{
              height: 18,
              fontSize: 11,
              bgcolor: result.success ? otherColors.outreachSuccessBg : otherColors.outreachErrorBg,
              color: result.success ? palette.success.dark : otherColors.outreachErrorText,
            }}
          />
          {(result.error || !result.success) && (
            <Typography variant="caption" sx={{ color: otherColors.outreachErrorText }}>
              {result.error ?? 'not sent'}
            </Typography>
          )}
        </Box>
      ))}
    </>
  );
}

function TaskDetails({ task }: { task: BillingOutreachTask }): ReactElement {
  const { chargeResult, retryInfo } = task;
  const isChargeCard = task.actionType === 'charge-card';
  return (
    <Box sx={{ p: 1.5, display: 'flex', flexDirection: 'column', gap: 1 }}>
      <CopyLine label="Task ID" value={task.id} />
      {task.status === 'cancelled' && task.cancellationReason && (
        <Section title="Cancellation Reason" tone="warning">
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', color: TONES.warning.color }}>
            {task.cancellationReason}
          </Typography>
        </Section>
      )}
      {task.status === 'failed' && task.errorMessage && (
        <Section title="Error" tone="error">
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', color: TONES.error.color }}>
            {task.errorMessage}
          </Typography>
        </Section>
      )}
      {isChargeCard && chargeResult && (
        <Section
          title={chargeResult.success ? 'Charge Successful' : 'Charge Failed'}
          tone={chargeResult.success ? 'success' : 'error'}
        >
          {chargeResult.amountCents != null && (
            <Typography variant="body2">Amount: {formatCurrencyFromCents(chargeResult.amountCents)}</Typography>
          )}
          {chargeResult.transactionId && <CopyLine label="Transaction ID" value={chargeResult.transactionId} />}
          {chargeResult.error && (
            <Typography variant="body2" sx={{ color: TONES.error.color }}>
              {chargeResult.error}
            </Typography>
          )}
        </Section>
      )}
      {isChargeCard && retryInfo && (
        <Section title="Retry Info" tone="warning">
          <Typography variant="body2">
            Attempts: {retryInfo.attemptCount} / {retryInfo.maxAttempts}
          </Typography>
          <Typography variant="body2">
            Remaining: {Math.max(0, retryInfo.maxAttempts - retryInfo.attemptCount)}
          </Typography>
          {retryInfo.nextRetryDate && (
            <Typography variant="body2">Next retry: {formatDateTime(retryInfo.nextRetryDate)}</Typography>
          )}
        </Section>
      )}
      {!!task.notificationResults?.length && (
        <Section title="Post-Charge Notifications" tone="purple">
          <MediumResults results={task.notificationResults} />
        </Section>
      )}
      {task.actionType === 'send-notification' && !!task.executionResult?.length && (
        <Section title="Notification Results" tone="info">
          <MediumResults results={task.executionResult} />
        </Section>
      )}
      {task.completedDateTime && (
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          {OUTREACH_TASK_STATUS_LABELS[task.status] ?? task.status}: {formatDateTime(task.completedDateTime)}
        </Typography>
      )}
    </Box>
  );
}

export function OutreachStatusTooltip({
  task,
  children,
}: {
  task: BillingOutreachTask;
  children: ReactNode;
}): ReactElement {
  return (
    <Tooltip
      title={<TaskDetails task={task} />}
      placement="bottom-start"
      disableFocusListener
      leaveDelay={200}
      slotProps={{
        tooltip: { sx: { bgcolor: 'background.paper', color: 'text.primary', boxShadow: 3, maxWidth: 420, p: 0 } },
      }}
    >
      <Box component="span" sx={{ display: 'flex' }}>
        {children}
      </Box>
    </Tooltip>
  );
}
