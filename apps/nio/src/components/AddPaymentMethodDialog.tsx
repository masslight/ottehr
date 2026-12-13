import { Lock as LockIcon } from '@mui/icons-material';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { FC, ReactElement, useEffect, useState } from 'react';
import { AchPaymentMethod, CardPaymentMethod } from '../state/billing.store';

const StripeNote = (): ReactElement => (
  <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: 'text.secondary' }}>
    <LockIcon sx={{ fontSize: 14 }} />
    <Typography variant="caption">Processed securely by Stripe</Typography>
  </Stack>
);

export const AddPaymentMethodDialog: FC<{
  kind?: 'card' | 'ach';
  onClose: () => void;
  onAdd: (method: Omit<CardPaymentMethod, 'id'> | Omit<AchPaymentMethod, 'id'>) => void;
}> = ({ kind, onClose, onAdd }) => {
  const [card, setCard] = useState({ name: '', number: '', exp: '', cvc: '' });
  const [ach, setAch] = useState({ accountHolder: '', routing: '', account: '' });

  useEffect(() => {
    if (kind) {
      setCard({ name: '', number: '', exp: '', cvc: '' });
      setAch({ accountHolder: '', routing: '', account: '' });
    }
  }, [kind]);

  const filled = (value: string): boolean => value.trim() !== '';
  const canAdd =
    kind === 'card'
      ? filled(card.name) && filled(card.number) && filled(card.exp) && filled(card.cvc)
      : filled(ach.accountHolder) && filled(ach.routing) && filled(ach.account);

  const handleAdd = (): void => {
    if (kind === 'card') {
      onAdd({ kind: 'card', ...card });
    } else {
      onAdd({ kind: 'ach', ...ach });
    }
    onClose();
  };

  return (
    <Dialog open={kind !== undefined} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle color="primary.dark" variant="h4">
        {kind === 'card' ? 'Add Card' : 'Add Bank Account'}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {kind === 'card' ? (
            <>
              <TextField
                label="Name on Card"
                value={card.name}
                onChange={(event) => setCard((prev) => ({ ...prev, name: event.target.value }))}
                fullWidth
                autoFocus
              />
              <TextField
                label="Card Number"
                value={card.number}
                onChange={(event) => setCard((prev) => ({ ...prev, number: event.target.value }))}
                fullWidth
              />
              <Stack direction="row" spacing={2}>
                <TextField
                  label="Expiration (MM/YY)"
                  value={card.exp}
                  onChange={(event) => setCard((prev) => ({ ...prev, exp: event.target.value }))}
                  sx={{ flex: 1 }}
                />
                <TextField
                  label="CVC"
                  value={card.cvc}
                  onChange={(event) => setCard((prev) => ({ ...prev, cvc: event.target.value }))}
                  sx={{ flex: 1 }}
                />
              </Stack>
            </>
          ) : (
            <>
              <TextField
                label="Account Holder"
                value={ach.accountHolder}
                onChange={(event) => setAch((prev) => ({ ...prev, accountHolder: event.target.value }))}
                fullWidth
                autoFocus
              />
              <TextField
                label="Routing Number"
                value={ach.routing}
                onChange={(event) => setAch((prev) => ({ ...prev, routing: event.target.value }))}
                fullWidth
              />
              <TextField
                label="Account Number"
                value={ach.account}
                onChange={(event) => setAch((prev) => ({ ...prev, account: event.target.value }))}
                fullWidth
              />
            </>
          )}
          <StripeNote />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!canAdd} onClick={handleAdd}>
          {kind === 'card' ? 'Add Card' : 'Add Bank Account'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
