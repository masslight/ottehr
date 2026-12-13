import { Lock as LockIcon } from '@mui/icons-material';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { ChangeEvent, FC, ReactElement, useEffect, useState } from 'react';
import { paymentMethodLabel, useBillingStore } from '../state/billing.store';
import { formatInvoiceAmount, Invoice, invoiceTotal, useInvoicesStore } from '../state/invoices.store';
import { otherColors } from '../themes/ottehr/colors';

const StripeNote = (): ReactElement => (
  <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: 'text.secondary' }}>
    <LockIcon sx={{ fontSize: 14 }} />
    <Typography variant="caption">Processed securely by Stripe</Typography>
  </Stack>
);

const EntryBox: FC<{ children: React.ReactNode }> = ({ children }) => (
  <Box
    sx={{
      border: `1px solid ${otherColors.lightDivider}`,
      borderRadius: 1,
      p: 2,
      ml: 4,
      mb: 1,
      display: 'flex',
      flexDirection: 'column',
      gap: 2,
    }}
  >
    {children}
  </Box>
);

export const PayInvoiceDialog: FC<{
  invoice?: Invoice;
  onClose: () => void;
}> = ({ invoice, onClose }) => {
  const paymentMethods = useBillingStore((state) => state.paymentMethods);
  const defaultPaymentMethodId = useBillingStore((state) => state.defaultPaymentMethodId);
  const markPaid = useInvoicesStore((state) => state.markPaid);

  // A saved method id, or one of the "enter something new" options.
  const defaultSelection = defaultPaymentMethodId || paymentMethods[0]?.id || 'new-card';
  const [selection, setSelection] = useState<string>(defaultSelection);
  const [newCard, setNewCard] = useState({ name: '', number: '', exp: '', cvc: '' });
  const [newAch, setNewAch] = useState({ holder: '', routing: '', account: '' });

  useEffect(() => {
    if (invoice) {
      setSelection(defaultSelection);
      setNewCard({ name: '', number: '', exp: '', cvc: '' });
      setNewAch({ holder: '', routing: '', account: '' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoice]);

  if (!invoice) {
    return <></>;
  }

  const total = invoiceTotal(invoice);

  const filled = (value: string): boolean => value.trim() !== '';
  const canPay =
    selection === 'new-card'
      ? filled(newCard.name) && filled(newCard.number) && filled(newCard.exp) && filled(newCard.cvc)
      : selection === 'new-ach'
      ? filled(newAch.holder) && filled(newAch.routing) && filled(newAch.account)
      : true;

  const setCardField =
    (field: keyof typeof newCard) =>
    (event: ChangeEvent<HTMLInputElement>): void =>
      setNewCard((prev) => ({ ...prev, [field]: event.target.value }));

  const setAchField =
    (field: keyof typeof newAch) =>
    (event: ChangeEvent<HTMLInputElement>): void =>
      setNewAch((prev) => ({ ...prev, [field]: event.target.value }));

  const handlePay = (): void => {
    markPaid(invoice.id);
    onClose();
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle color="primary.dark" variant="h4">
        Pay Invoice {invoice.number}
      </DialogTitle>
      <DialogContent>
        <Typography variant="body1" sx={{ mb: 2 }}>
          Amount due: <strong>{formatInvoiceAmount(total)}</strong>
        </Typography>
        <RadioGroup value={selection} onChange={(event) => setSelection(event.target.value)}>
          {paymentMethods.map((method) => (
            <FormControlLabel
              key={method.id}
              value={method.id}
              control={<Radio />}
              label={`${paymentMethodLabel(method)}${method.id === defaultPaymentMethodId ? ' — default' : ''}`}
            />
          ))}
          <FormControlLabel value="new-card" control={<Radio />} label="Use a different credit card" />
          {selection === 'new-card' && (
            <EntryBox>
              <TextField label="Name on Card" value={newCard.name} onChange={setCardField('name')} fullWidth />
              <TextField label="Card Number" value={newCard.number} onChange={setCardField('number')} fullWidth />
              <Stack direction="row" spacing={2}>
                <TextField
                  label="Expiration (MM/YY)"
                  value={newCard.exp}
                  onChange={setCardField('exp')}
                  sx={{ flex: 1 }}
                />
                <TextField label="CVC" value={newCard.cvc} onChange={setCardField('cvc')} sx={{ flex: 1 }} />
              </Stack>
              <StripeNote />
            </EntryBox>
          )}
          <FormControlLabel value="new-ach" control={<Radio />} label="Use a different bank account" />
          {selection === 'new-ach' && (
            <EntryBox>
              <TextField label="Account Holder" value={newAch.holder} onChange={setAchField('holder')} fullWidth />
              <TextField label="Routing Number" value={newAch.routing} onChange={setAchField('routing')} fullWidth />
              <TextField label="Account Number" value={newAch.account} onChange={setAchField('account')} fullWidth />
              <StripeNote />
            </EntryBox>
          )}
        </RadioGroup>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!canPay} onClick={handlePay}>
          Pay {formatInvoiceAmount(total)}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
