import {
  Alert,
  alpha,
  Box,
  capitalize,
  Chip,
  Divider,
  InputAdornment,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useState } from 'react';
import { dataTestIds } from 'src/constants/data-test-ids';
import { useApiClients } from 'src/hooks/useAppClients';
import { CreditCardBrandIcon } from 'ui-components/lib/components/CreditCardBrandIcon';
import {
  PatientPaymentDTO,
  PAYMENT_REFUND_MEDIUMS,
  PAYMENT_REFUND_VOID_REASONS,
  PaymentRefundDTO,
  PaymentRefundMedium,
  PaymentRefundVoidReason,
} from 'utils/lib/types/api/patient-payment-types';
import { APIError, isApiError } from 'utils/lib/types/errors';
import { AppDialog, AppDialogAction, AppDialogPrimary } from './AppDialog';

interface PaymentDetailsDialogProps {
  open: boolean;
  payment: PatientPaymentDTO;
  encounterId: string;
  canManagePayments: boolean;
  onPaymentChanged: () => Promise<void>;
  handleClose: () => void;
}

const usdFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const formatCents = (cents: number): string => usdFormatter.format(cents / 100);
const formatDate = (iso: string): string => DateTime.fromISO(iso).toLocaleString(DateTime.DATETIME_SHORT);

export type PaymentRefundState = 'none' | 'partial' | 'full' | 'voided';

export const getRefundState = (payment: PatientPaymentDTO): PaymentRefundState => {
  if (payment.voided) return 'voided';
  const refunded = payment.refundedAmountInCents ?? 0;
  if (refunded <= 0) return 'none';
  return refunded >= payment.amountInCents ? 'full' : 'partial';
};

export const RefundChip = ({
  state,
  size = 'small',
}: {
  state: PaymentRefundState;
  size?: 'small' | 'medium';
}): ReactElement | null => {
  if (state === 'none') return null;
  return (
    <Chip
      label={state === 'voided' ? 'VOIDED' : state === 'full' ? 'REFUNDED' : 'PARTIALLY REFUNDED'}
      size={size}
      sx={{
        fontSize: '0.65rem',
        fontWeight: 700,
        letterSpacing: '0.4px',
        height: 20,
        color: 'error.dark',
        backgroundColor: (theme) => alpha(theme.palette.error.light, 0.12),
      }}
    />
  );
};

const methodLabel = (payment: PatientPaymentDTO): string => {
  if (payment.cardLast4) {
    return `${capitalize(payment.cardBrand ?? 'Card')} •••• ${payment.cardLast4}`;
  }
  return capitalize(payment.paymentMethod);
};

const refundStatusLabel = (refund: PaymentRefundDTO): string => {
  if (!refund.status) return 'unknown';
  return refund.status.replace(/_/g, ' ');
};

const isSettledRefund = (refund: PaymentRefundDTO): boolean =>
  refund.status !== 'failed' && refund.status !== 'canceled';

const REFUNDABLE_METHODS = ['card', 'card-reader', 'cash', 'check', 'external-card-reader'];
const VOIDABLE_METHODS = ['cash', 'check', 'external-card-reader'];
// refunds for these are recorded in the EHR only; the money goes back to the patient by hand
const MANUAL_REFUND_METHODS = ['cash', 'check', 'external-card-reader'];
const isManualRefundPayment = (payment: PatientPaymentDTO): boolean =>
  MANUAL_REFUND_METHODS.includes(payment.paymentMethod);

// stripe-linked payments can additionally record a refund that was issued outside Stripe
const STRIPE_LINKED_METHODS = ['card', 'card-reader'];

const REFUND_MEDIUM_LABELS: Record<PaymentRefundMedium, string> = {
  'external-card-reader': 'External card reader',
  cash: 'Cash',
  check: 'Check',
  other: 'Other',
};

function PaymentActionDialog({
  action,
  payment,
  encounterId,
  onClose,
  onDone,
}: {
  action: 'refund' | 'external-refund' | 'void';
  payment: PatientPaymentDTO;
  encounterId: string;
  onClose: () => void;
  onDone: () => Promise<void>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();
  const isRefund = action === 'refund' || action === 'external-refund';
  const [reason, setReason] = useState<PaymentRefundVoidReason | ''>('');
  const [medium, setMedium] = useState<PaymentRefundMedium | ''>('');
  const [notes, setNotes] = useState('');

  // frozen at open so a mid-processing list refetch can't shift validation under the user
  const [remainingCents] = useState(() => payment.amountInCents - (payment.refundedAmountInCents ?? 0));
  const [amountText, setAmountText] = useState((remainingCents / 100).toFixed(2));
  // stable per dialog open so a retry resumes the same refund instead of recording a second one
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  // set by the first attempt to submit; until then an untouched field shows no error
  const [submitted, setSubmitted] = useState(false);

  const parsedAmountCents = Math.round(Number(amountText) * 100);
  const amountValid =
    !isRefund || (Number.isFinite(parsedAmountCents) && parsedAmountCents > 0 && parsedAmountCents <= remainingCents);
  const amountError =
    isRefund && (submitted || amountText.trim() !== '') && !amountValid
      ? `Enter an amount between $0.01 and ${formatCents(remainingCents)}`
      : undefined;
  const reasonMissing = submitted && !reason;
  const mediumMissing = submitted && action === 'external-refund' && !medium;

  const mutation = useMutation({
    mutationFn: async () => {
      if (!oystehrZambda) throw new Error('Oystehr client is not available');
      await oystehrZambda.zambda.execute({
        id: isRefund ? 'refund-billing-patient-payment' : 'void-billing-patient-payment',
        encounterId,
        paymentNoticeId: payment.fhirPaymentNotificationId,
        reason,
        ...(isRefund ? { amountInCents: parsedAmountCents, idempotencyKey } : {}),
        ...(action === 'external-refund' ? { external: true, medium } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
    },
    onSuccess: async () => {
      enqueueSnackbar(
        action === 'external-refund'
          ? 'External refund recorded successfully'
          : action === 'refund'
          ? 'Refund issued successfully'
          : 'Payment voided successfully',
        {
          variant: 'success',
        }
      );
      await onDone();
      onClose();
    },
    onError: (error) => {
      const message = isApiError(error)
        ? (error as APIError).message
        : `Something went wrong. Payment was not ${isRefund ? 'refunded' : 'voided'}.`;
      enqueueSnackbar(message, { variant: 'error' });
    },
    retry: 0,
  });

  const processing = mutation.isPending;
  const showAmountError = !!amountError && !processing;

  const title =
    action === 'external-refund' ? 'Record External Refund' : action === 'refund' ? 'Refund Payment' : 'Void Payment';
  const primary: AppDialogPrimary = {
    label: action === 'external-refund' ? 'Record Refund' : action === 'refund' ? 'Issue Refund' : 'Void Payment',
    onClick: () => {
      setSubmitted(true);
      if (!reason || !amountValid || (action === 'external-refund' && !medium)) return;
      mutation.mutate();
    },
    loading: processing,
  };
  const content = (
    <>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {action === 'external-refund'
          ? `Up to ${formatCents(
              remainingCents
            )} can be recorded as refunded. No money will move through Stripe — issue the refund to the patient separately; this only documents it.`
          : action === 'refund'
          ? isManualRefundPayment(payment)
            ? `Up to ${formatCents(
                remainingCents
              )} can be recorded as refunded. Return the money to the patient directly — this only records the refund.`
            : `Up to ${formatCents(remainingCents)} can be refunded to the original credit card.`
          : 'The payment will be voided and no longer counted toward the total collected.'}
      </Typography>
      {isRefund && (
        <TextField
          fullWidth
          required
          label="Refund amount"
          type="number"
          value={amountText}
          onChange={(e) => setAmountText(e.target.value)}
          disabled={processing}
          error={showAmountError}
          helperText={showAmountError ? amountError : undefined}
          inputProps={{ min: 0.01, max: remainingCents / 100, step: 0.01 }}
          InputProps={{ startAdornment: <InputAdornment position="start">$</InputAdornment> }}
          sx={{ mb: 2, mt: 0.5 }}
        />
      )}
      {action === 'external-refund' && (
        <TextField
          select
          fullWidth
          required
          label="Refunded via"
          value={medium}
          onChange={(e) => setMedium(e.target.value as PaymentRefundMedium)}
          disabled={processing}
          error={mediumMissing}
          helperText={mediumMissing ? 'Select how the refund was made' : undefined}
          sx={{ mb: 2, mt: 0.5 }}
        >
          {PAYMENT_REFUND_MEDIUMS.map((option) => (
            <MenuItem key={option} value={option}>
              {REFUND_MEDIUM_LABELS[option]}
            </MenuItem>
          ))}
        </TextField>
      )}
      <TextField
        select
        fullWidth
        required
        label="Reason"
        value={reason}
        onChange={(e) => setReason(e.target.value as PaymentRefundVoidReason)}
        disabled={processing}
        error={reasonMissing}
        helperText={reasonMissing ? 'Reason is required' : undefined}
        sx={{ mb: 2, mt: 0.5 }}
      >
        {PAYMENT_REFUND_VOID_REASONS.map((option) => (
          <MenuItem key={option} value={option}>
            {option}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        fullWidth
        multiline
        minRows={2}
        label="Notes (optional)"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        disabled={processing}
      />
    </>
  );

  // Voiding takes the payment out of the total collected; the two refund actions are forms.
  return action === 'void' ? (
    <AppDialog variant="destructive" open onClose={onClose} title={title} primary={primary}>
      {content}
    </AppDialog>
  ) : (
    <AppDialog variant="form" size="s" open onClose={onClose} title={title} primary={primary}>
      {content}
    </AppDialog>
  );
}

export default function PaymentDetailsDialog({
  open,
  payment,
  encounterId,
  canManagePayments,
  onPaymentChanged,
  handleClose,
}: PaymentDetailsDialogProps): ReactElement {
  const refundState = getRefundState(payment);
  const refundedCents = payment.refundedAmountInCents ?? 0;
  const netCents = payment.amountInCents - refundedCents;
  const refunds = payment.refunds ?? [];
  const [action, setAction] = useState<'refund' | 'external-refund' | 'void' | null>(null);

  const refundApplies =
    REFUNDABLE_METHODS.includes(payment.paymentMethod) &&
    // a card or terminal payment Stripe recorded without a PaymentIntent cannot be refunded from here
    (!STRIPE_LINKED_METHODS.includes(payment.paymentMethod) || !!payment.stripePaymentId) &&
    !payment.voided &&
    netCents > 0 &&
    !!payment.fhirPaymentNotificationId;
  const externalRefundApplies = refundApplies && STRIPE_LINKED_METHODS.includes(payment.paymentMethod);
  const voidApplies =
    VOIDABLE_METHODS.includes(payment.paymentMethod) &&
    !payment.voided &&
    refundedCents <= 0 &&
    !!payment.fhirPaymentNotificationId;

  const detailRows: { label: string; value: string | ReactElement }[] = [
    {
      label: 'Method',
      value: (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          {payment.cardBrand && <CreditCardBrandIcon brand={payment.cardBrand} />}
          <Typography variant="body2">{methodLabel(payment)}</Typography>
        </Box>
      ),
    },
    { label: 'Date', value: formatDate(payment.dateISO) },
    { label: 'Amount', value: formatCents(payment.amountInCents) },
    ...(payment.takenBy ? [{ label: 'Taken by', value: payment.takenBy }] : []),
    ...(refundState === 'partial' || refundState === 'full'
      ? [
          { label: 'Refunded', value: `-${formatCents(refundedCents)}` },
          { label: 'Net', value: formatCents(netCents) },
        ]
      : []),
    ...(payment.voided
      ? [
          ...(payment.voidReason ? [{ label: 'Void reason', value: payment.voidReason }] : []),
          ...(payment.voidNotes ? [{ label: 'Void notes', value: payment.voidNotes }] : []),
          ...(payment.voidedBy ? [{ label: 'Voided by', value: payment.voidedBy }] : []),
        ]
      : []),
    ...(payment.description ? [{ label: 'Description', value: payment.description }] : []),
    ...(payment.paymentMethod === 'card' && payment.stripePaymentId
      ? [{ label: 'Credit card payment', value: payment.stripePaymentId }]
      : []),
  ];

  const refundRoleNote = 'Only users with the Billing Admin role can refund payments';
  const voidRoleNote = 'Only users with the Billing Admin role can void payments';
  const actions: AppDialogAction[] = [
    ...(refundApplies
      ? [
          {
            label: isManualRefundPayment(payment) ? 'Record Refund' : 'Refund Payment',
            onClick: () => setAction('refund'),
            tone: 'error' as const,
            disabled: !canManagePayments,
          },
        ]
      : []),
    ...(externalRefundApplies
      ? [
          {
            label: 'Record External Refund',
            onClick: () => setAction('external-refund'),
            tone: 'error' as const,
            disabled: !canManagePayments,
          },
        ]
      : []),
    ...(voidApplies
      ? [
          {
            label: 'Void Payment',
            onClick: () => setAction('void'),
            tone: 'error' as const,
            disabled: !canManagePayments,
          },
        ]
      : []),
  ];
  // The disabled buttons used to explain themselves in a tooltip; the shell's buttons have none.
  const roleNote = canManagePayments
    ? undefined
    : refundApplies && voidApplies
    ? 'Only users with the Billing Admin role can refund or void payments'
    : refundApplies
    ? refundRoleNote
    : voidApplies
    ? voidRoleNote
    : undefined;

  return (
    <>
      <AppDialog
        variant="form"
        size="m"
        open={open}
        onClose={handleClose}
        title="Payment Details"
        // A viewer: Close is the filled primary on the far right, after the red outlined actions.
        dismiss={false}
        primary={{ label: 'Close', onClick: handleClose, 'data-testid': dataTestIds.dialog.cancelButton }}
        actions={actions}
        footerNote={roleNote}
      >
        {refundState !== 'none' && (
          <Box sx={{ mb: 1.5 }}>
            <RefundChip state={refundState} />
          </Box>
        )}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          {detailRows.map((row) => (
            <Box key={row.label} sx={{ display: 'flex', gap: 2 }}>
              <Typography variant="body2" color="text.secondary" sx={{ width: 130, flexShrink: 0 }}>
                {row.label}
              </Typography>
              {typeof row.value === 'string' ? (
                <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>
                  {row.value}
                </Typography>
              ) : (
                row.value
              )}
            </Box>
          ))}
        </Box>
        {refundState !== 'none' && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            {refundState === 'voided'
              ? `This payment has been voided${
                  payment.voidReason ? ` (${payment.voidReason.toLowerCase()})` : ''
                } and is not counted toward the total collected.`
              : refundState === 'full'
              ? `This payment has been fully refunded${
                  isManualRefundPayment(payment) || refunds.some((r) => r.medium) ? '' : ' to the credit card'
                } and is not counted toward the total collected.`
              : `${formatCents(refundedCents)} of this payment has been refunded${
                  isManualRefundPayment(payment) || refunds.some((r) => r.medium) ? '' : ' to the credit card'
                }. Only the remaining ${formatCents(netCents)} counts toward the total collected.`}
          </Alert>
        )}
        {(refunds.length > 0 || refundState === 'partial' || refundState === 'full') && (
          <>
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" color="primary.dark" sx={{ mb: 0.5 }}>
              Transactions
            </Typography>
            <Table size="small" sx={{ '& td, & th': { px: 0, py: 0.5 } }}>
              <TableHead>
                <TableRow>
                  <TableCell>Type</TableCell>
                  <TableCell>Date</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell align="right">Amount</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                <TableRow>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600}>
                      Payment
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">{formatDate(payment.dateISO)}</Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">succeeded</Typography>
                  </TableCell>
                  <TableCell align="right">
                    <Typography variant="body2">{formatCents(payment.amountInCents)}</Typography>
                  </TableCell>
                </TableRow>
                {refunds.map((refund) => (
                  <TableRow key={refund.stripeRefundId}>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>
                        Refund
                      </Typography>
                      {!refund.stripeRefundId.startsWith('manual_') && (
                        <Typography variant="caption" color="text.secondary" sx={{ wordBreak: 'break-all' }}>
                          {refund.stripeRefundId}
                        </Typography>
                      )}
                      {refund.medium && (
                        <Typography variant="caption" color="text.secondary" display="block">
                          via {REFUND_MEDIUM_LABELS[refund.medium].toLowerCase()}
                        </Typography>
                      )}
                      {refund.reason && (
                        <Typography variant="caption" color="text.secondary" display="block">
                          {refund.reason.replace(/_/g, ' ')}
                        </Typography>
                      )}
                      {refund.notes && (
                        <Typography variant="caption" color="text.secondary" display="block">
                          {refund.notes}
                        </Typography>
                      )}
                      {refund.refundedBy && (
                        <Typography variant="caption" color="text.secondary" display="block">
                          by {refund.refundedBy}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2">{formatDate(refund.dateISO)}</Typography>
                    </TableCell>
                    <TableCell>
                      <Typography
                        variant="body2"
                        color={isSettledRefund(refund) ? undefined : 'text.secondary'}
                        sx={!isSettledRefund(refund) ? { textDecoration: 'line-through' } : undefined}
                      >
                        {refundStatusLabel(refund)}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Typography variant="body2" color="error.main">
                        -{formatCents(refund.amountInCents)}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ))}
                {(refundState === 'partial' || refundState === 'full') && (
                  <TableRow sx={{ '& td': { borderBottom: 0 } }}>
                    <TableCell colSpan={3}>
                      <Typography variant="body2" fontWeight={700}>
                        Net
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Typography variant="body2" fontWeight={700}>
                        {formatCents(netCents)}
                      </Typography>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </>
        )}
      </AppDialog>
      {action && (
        <PaymentActionDialog
          action={action}
          payment={payment}
          encounterId={encounterId}
          onClose={() => setAction(null)}
          onDone={onPaymentChanged}
        />
      )}
    </>
  );
}
