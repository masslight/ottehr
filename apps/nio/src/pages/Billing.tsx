import { Lock as LockIcon } from '@mui/icons-material';
import {
  Box,
  Button,
  Checkbox,
  Chip,
  Container,
  FormControlLabel,
  Paper,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { ChangeEvent, FC, ReactElement, ReactNode, useState } from 'react';
import { BillingSettings, useBillingStore } from '../state/billing.store';
import { otherColors } from '../themes/ottehr/colors';

const SectionCard: FC<{ title: string; children: ReactNode }> = ({ title, children }) => (
  <Paper sx={{ p: 3 }}>
    <Typography variant="h5" color="primary.dark" sx={{ mb: 2 }}>
      {title}
    </Typography>
    {children}
  </Paper>
);

const OptionFields: FC<{ children: ReactNode }> = ({ children }) => (
  <Stack spacing={2} sx={{ pl: 4, pb: 2 }}>
    {children}
  </Stack>
);

const StripeNote = (): ReactElement => (
  <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: 'text.secondary' }}>
    <LockIcon sx={{ fontSize: 14 }} />
    <Typography variant="caption">Processed securely by Stripe</Typography>
  </Stack>
);

export default function Billing(): ReactElement {
  const billing = useBillingStore();

  const [form, setForm] = useState<BillingSettings>({
    autoPayEnabled: billing.autoPayEnabled,
    electronicRecipient: billing.electronicRecipient,
    electronicEmail: billing.electronicEmail,
    faxEnabled: billing.faxEnabled,
    faxRecipient: billing.faxRecipient,
    faxNumber: billing.faxNumber,
    mailEnabled: billing.mailEnabled,
    mailAttn: billing.mailAttn,
    mailStreet: billing.mailStreet,
    mailCity: billing.mailCity,
    mailState: billing.mailState,
    mailZip: billing.mailZip,
    defaultPaymentMethod: billing.defaultPaymentMethod,
    cardName: billing.cardName,
    cardNumber: billing.cardNumber,
    cardExp: billing.cardExp,
    cardCvc: billing.cardCvc,
    achAccountHolder: billing.achAccountHolder,
    achRouting: billing.achRouting,
    achAccount: billing.achAccount,
  });

  const isDirty = (Object.keys(form) as (keyof BillingSettings)[]).some((key) => form[key] !== billing[key]);

  const setField =
    (field: Exclude<keyof BillingSettings, 'faxEnabled' | 'mailEnabled' | 'defaultPaymentMethod'>) =>
    (event: ChangeEvent<HTMLInputElement>): void =>
      setForm((prev) => ({ ...prev, [field]: event.target.value }));

  const toggle = (field: 'autoPayEnabled' | 'faxEnabled' | 'mailEnabled') => (): void =>
    setForm((prev) => ({ ...prev, [field]: !prev[field] }));

  const filled = (value: string): boolean => value.trim() !== '';

  const cardComplete = filled(form.cardName) && filled(form.cardNumber) && filled(form.cardExp) && filled(form.cardCvc);
  const achComplete = filled(form.achAccountHolder) && filled(form.achRouting) && filled(form.achAccount);

  const isValid =
    filled(form.electronicRecipient) &&
    filled(form.electronicEmail) &&
    (!form.faxEnabled || (filled(form.faxRecipient) && filled(form.faxNumber))) &&
    (!form.mailEnabled ||
      (filled(form.mailAttn) &&
        filled(form.mailStreet) &&
        filled(form.mailCity) &&
        filled(form.mailState) &&
        filled(form.mailZip))) &&
    // The default payment method must be fully entered; the other may be filled in later.
    (form.defaultPaymentMethod === 'card' ? cardComplete : achComplete);

  return (
    <Container maxWidth="xl" sx={{ py: 4 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 3 }}>
        <Typography variant="h3" color="primary.dark">
          Billing
        </Typography>
        <Button variant="contained" disabled={!isDirty || !isValid} onClick={() => billing.updateSettings(form)}>
          Save Changes
        </Button>
      </Stack>
      <Paper sx={{ p: 2, px: 3, mb: 3, maxWidth: 1100 }}>
        <FormControlLabel
          control={<Checkbox checked={form.autoPayEnabled} onChange={toggle('autoPayEnabled')} />}
          label="Automatically pay invoices on due date"
        />
      </Paper>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
          gap: 3,
          alignItems: 'start',
          maxWidth: 1100,
        }}
      >
        <SectionCard title="Invoice Delivery">
          <FormControlLabel control={<Checkbox checked disabled />} label="Electronic (required)" />
          <OptionFields>
            <TextField
              label="Recipient / Entity Name"
              value={form.electronicRecipient}
              onChange={setField('electronicRecipient')}
              required
              error={!filled(form.electronicRecipient)}
              fullWidth
            />
            <TextField
              label="Email"
              type="email"
              value={form.electronicEmail}
              onChange={setField('electronicEmail')}
              required
              error={!filled(form.electronicEmail)}
              fullWidth
            />
          </OptionFields>
          <FormControlLabel
            control={<Checkbox checked={form.faxEnabled} onChange={toggle('faxEnabled')} />}
            label="Fax"
            sx={{ display: 'flex' }}
          />
          {form.faxEnabled && (
            <OptionFields>
              <TextField
                label="Recipient / Entity Name"
                value={form.faxRecipient}
                onChange={setField('faxRecipient')}
                required
                error={!filled(form.faxRecipient)}
                fullWidth
              />
              <TextField
                label="Fax Number"
                value={form.faxNumber}
                onChange={setField('faxNumber')}
                required
                error={!filled(form.faxNumber)}
                fullWidth
              />
            </OptionFields>
          )}
          <FormControlLabel
            control={<Checkbox checked={form.mailEnabled} onChange={toggle('mailEnabled')} />}
            label="Mail"
            sx={{ display: 'flex' }}
          />
          {form.mailEnabled && (
            <OptionFields>
              <TextField
                label="ATTN Line"
                value={form.mailAttn}
                onChange={setField('mailAttn')}
                required
                error={!filled(form.mailAttn)}
                fullWidth
              />
              <TextField
                label="Street Address"
                value={form.mailStreet}
                onChange={setField('mailStreet')}
                required
                error={!filled(form.mailStreet)}
                fullWidth
              />
              <Stack direction="row" spacing={2}>
                <TextField
                  label="City"
                  value={form.mailCity}
                  onChange={setField('mailCity')}
                  required
                  error={!filled(form.mailCity)}
                  sx={{ flex: 2 }}
                />
                <TextField
                  label="State"
                  value={form.mailState}
                  onChange={setField('mailState')}
                  required
                  error={!filled(form.mailState)}
                  sx={{ flex: 1 }}
                />
                <TextField
                  label="ZIP"
                  value={form.mailZip}
                  onChange={setField('mailZip')}
                  required
                  error={!filled(form.mailZip)}
                  sx={{ flex: 1 }}
                />
              </Stack>
            </OptionFields>
          )}
        </SectionCard>

        <SectionCard title="Payment Options">
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Both payment methods can be entered; the selected one is used as the default payment.
          </Typography>
          <RadioGroup
            value={form.defaultPaymentMethod}
            onChange={(event: ChangeEvent<HTMLInputElement>) =>
              setForm((prev) => ({ ...prev, defaultPaymentMethod: event.target.value as 'card' | 'ach' }))
            }
          >
            <Stack direction="row" alignItems="center" spacing={1}>
              <FormControlLabel value="card" control={<Radio />} label="Credit Card" />
              {form.defaultPaymentMethod === 'card' && <Chip label="Default" size="small" color="primary" />}
            </Stack>
            <OptionFields>
              <Box
                sx={{
                  border: `1px solid ${otherColors.lightDivider}`,
                  borderRadius: 1,
                  p: 2,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }}
              >
                <TextField
                  label="Name on Card"
                  value={form.cardName}
                  onChange={setField('cardName')}
                  required={form.defaultPaymentMethod === 'card'}
                  error={form.defaultPaymentMethod === 'card' && !filled(form.cardName)}
                  fullWidth
                />
                <TextField
                  label="Card Number"
                  value={form.cardNumber}
                  onChange={setField('cardNumber')}
                  required={form.defaultPaymentMethod === 'card'}
                  error={form.defaultPaymentMethod === 'card' && !filled(form.cardNumber)}
                  fullWidth
                />
                <Stack direction="row" spacing={2}>
                  <TextField
                    label="Expiration (MM/YY)"
                    value={form.cardExp}
                    onChange={setField('cardExp')}
                    required={form.defaultPaymentMethod === 'card'}
                    error={form.defaultPaymentMethod === 'card' && !filled(form.cardExp)}
                    sx={{ flex: 1 }}
                  />
                  <TextField
                    label="CVC"
                    value={form.cardCvc}
                    onChange={setField('cardCvc')}
                    required={form.defaultPaymentMethod === 'card'}
                    error={form.defaultPaymentMethod === 'card' && !filled(form.cardCvc)}
                    sx={{ flex: 1 }}
                  />
                </Stack>
                <StripeNote />
              </Box>
            </OptionFields>
            <Stack direction="row" alignItems="center" spacing={1}>
              <FormControlLabel value="ach" control={<Radio />} label="ACH Transfer" />
              {form.defaultPaymentMethod === 'ach' && <Chip label="Default" size="small" color="primary" />}
            </Stack>
            <OptionFields>
              <Box
                sx={{
                  border: `1px solid ${otherColors.lightDivider}`,
                  borderRadius: 1,
                  p: 2,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }}
              >
                <TextField
                  label="Account Holder"
                  value={form.achAccountHolder}
                  onChange={setField('achAccountHolder')}
                  required={form.defaultPaymentMethod === 'ach'}
                  error={form.defaultPaymentMethod === 'ach' && !filled(form.achAccountHolder)}
                  fullWidth
                />
                <TextField
                  label="Routing Number"
                  value={form.achRouting}
                  onChange={setField('achRouting')}
                  required={form.defaultPaymentMethod === 'ach'}
                  error={form.defaultPaymentMethod === 'ach' && !filled(form.achRouting)}
                  fullWidth
                />
                <TextField
                  label="Account Number"
                  value={form.achAccount}
                  onChange={setField('achAccount')}
                  required={form.defaultPaymentMethod === 'ach'}
                  error={form.defaultPaymentMethod === 'ach' && !filled(form.achAccount)}
                  fullWidth
                />
                <StripeNote />
              </Box>
            </OptionFields>
          </RadioGroup>
        </SectionCard>
      </Box>
    </Container>
  );
}
