import {
  AccountBalance as AccountBalanceIcon,
  Add as AddIcon,
  CreditCard as CreditCardIcon,
  DeleteOutline as DeleteIcon,
  Lock as LockIcon,
} from '@mui/icons-material';
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Typography,
} from '@mui/material';
import { ReactElement, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { otherColors } from 'utils/lib/theme/billing-palette';
import { NioPaymentMethod } from '../../constants/nioPortal';
import { NioBox } from './NioBox';
import { useNioPortalSettings, useNioPortalStore } from './nioPortalStore';
import { NioTextField } from './NioTextField';

const StripeNote = (): ReactElement => (
  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, color: 'text.secondary' }}>
    <LockIcon sx={{ fontSize: 14 }} />
    <Typography variant="caption">Processed securely by Stripe</Typography>
  </Box>
);

const methodLabel = (method: NioPaymentMethod): string =>
  method.kind === 'card'
    ? `Card •••• ${method.lastFour} (exp ${method.expiration})`
    : `Bank account •••• ${method.lastFour}`;

/** The organization's saved cards and bank accounts; the first one is the default. */
export function NioPaymentMethods({ nioId }: { nioId: string }): ReactElement {
  const { paymentMethods } = useNioPortalSettings(nioId);
  const updateSettings = useNioPortalStore((state) => state.update);
  const [adding, setAdding] = useState<NioPaymentMethod['kind'] | null>(null);

  const save = (methods: NioPaymentMethod[]): void => updateSettings(nioId, { paymentMethods: methods });

  return (
    <NioBox title="Payment Methods">
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Any number of cards and bank accounts can be saved; the default is used for automatic payments.
      </Typography>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        {paymentMethods.length === 0 && <Typography variant="body2">No payment methods on file.</Typography>}
        {paymentMethods.map((method, index) => (
          <Box
            key={method.id}
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1.5,
              border: `1px solid ${otherColors.lightDivider}`,
              borderRadius: 1,
              py: 1,
              px: 2,
            }}
          >
            {method.kind === 'card' ? <CreditCardIcon color="disabled" /> : <AccountBalanceIcon color="disabled" />}
            <Box sx={{ flex: 1 }}>
              <Typography variant="body2" fontWeight={500}>
                {methodLabel(method)}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {method.holder}
              </Typography>
            </Box>
            {index === 0 ? (
              <Chip label="Default" size="small" color="primary" />
            ) : (
              <Button
                size="small"
                onClick={() => save([method, ...paymentMethods.filter((other) => other.id !== method.id)])}
              >
                Make Default
              </Button>
            )}
            <IconButton
              size="small"
              aria-label={`Remove ${methodLabel(method)}`}
              onClick={() => save(paymentMethods.filter((other) => other.id !== method.id))}
            >
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Box>
        ))}
      </Box>
      <Box sx={{ display: 'flex', gap: 1, mt: 2, mb: 1 }}>
        <Button variant="outlined" size="small" startIcon={<AddIcon />} onClick={() => setAdding('card')}>
          Add Card
        </Button>
        <Button variant="outlined" size="small" startIcon={<AddIcon />} onClick={() => setAdding('ach')}>
          Add Bank Account
        </Button>
      </Box>
      <StripeNote />
      {adding && (
        <AddPaymentMethodDialog
          kind={adding}
          onClose={() => setAdding(null)}
          onAdd={(method) => {
            save([...paymentMethods, method]);
            setAdding(null);
          }}
        />
      )}
    </NioBox>
  );
}

const EMPTY_METHOD = { holder: '', number: '', expiration: '', cvc: '', routing: '' };

function AddPaymentMethodDialog({
  kind,
  onClose,
  onAdd,
}: {
  kind: NioPaymentMethod['kind'];
  onClose: () => void;
  onAdd: (method: NioPaymentMethod) => void;
}): ReactElement {
  const methods = useForm({ defaultValues: EMPTY_METHOD });
  const title = kind === 'card' ? 'Add Card' : 'Add Bank Account';

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <FormProvider {...methods}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
            <Typography variant="caption" color="text.secondary">
              Prototype: use test numbers only. Nothing is sent to Stripe.
            </Typography>
            {kind === 'card' ? (
              <>
                <NioTextField name="holder" label="Name on Card" required />
                <NioTextField name="number" label="Card Number" required />
                <Box sx={{ display: 'flex', gap: 2 }}>
                  <NioTextField name="expiration" label="Expiration (MM/YY)" required />
                  <NioTextField name="cvc" label="CVC" required />
                </Box>
              </>
            ) : (
              <>
                <NioTextField name="holder" label="Account Holder" required />
                <NioTextField name="routing" label="Routing Number" required />
                <NioTextField name="number" label="Account Number" required />
              </>
            )}
          </Box>
        </FormProvider>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          onClick={methods.handleSubmit(({ holder, number, expiration }) =>
            // Only what the list shows is kept, never the full number.
            onAdd({
              id: crypto.randomUUID(),
              kind,
              holder,
              lastFour: number.replace(/\D/g, '').slice(-4),
              expiration,
            })
          )}
        >
          {title}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
