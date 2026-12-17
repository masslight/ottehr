import {
  AccountBalance as AccountBalanceIcon,
  Add as AddIcon,
  CreditCard as CreditCardIcon,
  DeleteOutline as DeleteOutlineIcon,
  Lock as LockIcon,
} from '@mui/icons-material';
import {
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  Container,
  Divider,
  FormControlLabel,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { ChangeEvent, FC, ReactElement, ReactNode, useState } from 'react';
import { AddPaymentMethodDialog } from '../components/AddPaymentMethodDialog';
import {
  BillingSettings,
  CoverageConfig,
  CUSTOM_TPA_ID,
  CustomTpa,
  DeliveryMethod,
  INSURANCE_PAYERS,
  InsurancePayer,
  PayerKind,
  paymentMethodLabel,
  TPA_ORGANIZATIONS,
  useBillingStore,
} from '../state/billing.store';
import { otherColors } from '../themes/ottehr/colors';

const PAYER_KIND_LABELS: Record<PayerKind, string> = {
  organization: 'Organization Itself',
  insurance: 'Insurance',
  tpa: 'Third Party Administrator',
  patient: 'Patient',
};

const DELIVERY_METHOD_LABELS: Record<DeliveryMethod, string> = {
  electronic: 'Electronic Invoice',
  fax: 'Fax',
  mail: 'Mail',
};

const DELIVERY_CONTACT_LABELS: Record<DeliveryMethod, string> = {
  electronic: 'Delivery Email',
  fax: 'Fax Number',
  mail: 'Mailing Address',
};

export const coverageComplete = (coverage: CoverageConfig): boolean => {
  if (!coverage.offered) {
    return true;
  }
  if (coverage.payerKind === 'insurance') {
    // Insurance payers are submitted to as claims — no invoicing to configure.
    return coverage.insuranceId.trim() !== '';
  }
  if (coverage.payerKind === 'tpa') {
    const tpaIdentified =
      coverage.tpaId === CUSTOM_TPA_ID ? coverage.customTpa.name.trim() !== '' : coverage.tpaId !== '';
    return tpaIdentified && coverage.deliveryContact.trim() !== '';
  }
  return true;
};

const payerLabel = (payer: InsurancePayer): string => `${payer.name} (${payer.payerId})`;

const CoverageSection: FC<{
  title: string;
  coverage: CoverageConfig;
  payerKinds: PayerKind[];
  onChange: (coverage: CoverageConfig) => void;
}> = ({ title, coverage, payerKinds, onChange }) => {
  const setCustomTpaField =
    (field: keyof CustomTpa) =>
    (event: ChangeEvent<HTMLInputElement>): void =>
      onChange({ ...coverage, customTpa: { ...coverage.customTpa, [field]: event.target.value } });
  const selectedInsurance = INSURANCE_PAYERS.find((payer) => payer.id === coverage.insuranceId) ?? null;
  return (
    <Box>
      <FormControlLabel
        control={
          <Switch
            size="small"
            checked={coverage.offered}
            onChange={(event) => onChange({ ...coverage, offered: event.target.checked })}
          />
        }
        label={title}
        slotProps={{ typography: { variant: 'subtitle2', color: 'text.secondary' } }}
        sx={{ ml: -0.5, mb: 1 }}
      />
      {!coverage.offered && (
        <Typography variant="body2" color="text.secondary">
          Not provided by the organization.
        </Typography>
      )}
      <Stack spacing={2} sx={{ display: coverage.offered ? undefined : 'none' }}>
        <TextField
          select
          label="Who Pays for the Visit"
          value={coverage.payerKind}
          onChange={(event) => {
            const payerKind = event.target.value as PayerKind;
            onChange({
              ...coverage,
              payerKind,
              // Invoices to the organization itself must be delivered electronically.
              deliveryMethod: payerKind === 'organization' ? 'electronic' : coverage.deliveryMethod,
            });
          }}
          disabled={payerKinds.length === 1}
          size="small"
          fullWidth
        >
          {payerKinds.map((kind) => (
            <MenuItem key={kind} value={kind}>
              {PAYER_KIND_LABELS[kind]}
            </MenuItem>
          ))}
        </TextField>
        {coverage.payerKind === 'insurance' && (
          <Autocomplete
            options={INSURANCE_PAYERS}
            getOptionLabel={payerLabel}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            value={selectedInsurance}
            onChange={(_event, value) => onChange({ ...coverage, insuranceId: value?.id ?? '' })}
            size="small"
            renderInput={(params) => (
              <TextField
                {...params}
                label="Insurance"
                placeholder="Search insurances"
                required
                error={coverage.insuranceId === ''}
              />
            )}
          />
        )}
        {coverage.payerKind === 'tpa' && (
          <TextField
            select
            label="Third Party Administrator"
            value={coverage.tpaId}
            onChange={(event) => onChange({ ...coverage, tpaId: event.target.value })}
            required
            error={coverage.tpaId === ''}
            size="small"
            fullWidth
          >
            {TPA_ORGANIZATIONS.map((tpa) => (
              <MenuItem key={tpa.id} value={tpa.id}>
                {tpa.name}
              </MenuItem>
            ))}
            <Divider />
            <MenuItem value={CUSTOM_TPA_ID}>Enter another organization…</MenuItem>
          </TextField>
        )}
        {coverage.payerKind === 'tpa' && coverage.tpaId === CUSTOM_TPA_ID && (
          <>
            <TextField
              label="Organization Name"
              value={coverage.customTpa.name}
              onChange={setCustomTpaField('name')}
              required
              error={coverage.customTpa.name.trim() === ''}
              size="small"
              fullWidth
            />
            <Stack direction="row" spacing={2}>
              <TextField
                label="Contact Name (optional)"
                value={coverage.customTpa.contactName}
                onChange={setCustomTpaField('contactName')}
                size="small"
                sx={{ flex: 1 }}
              />
              <TextField
                label="Phone (optional)"
                value={coverage.customTpa.phone}
                onChange={setCustomTpaField('phone')}
                size="small"
                sx={{ flex: 1 }}
              />
            </Stack>
            <TextField
              label="Organization Address (optional)"
              value={coverage.customTpa.address}
              onChange={setCustomTpaField('address')}
              size="small"
              fullWidth
            />
          </>
        )}
        {coverage.payerKind === 'insurance' && (
          <Typography variant="caption" color="text.secondary">
            Claims are submitted directly to the insurance — no invoicing.
          </Typography>
        )}
        {coverage.payerKind === 'patient' && (
          <Typography variant="caption" color="text.secondary">
            The patient pays the clinic directly — your organization is not invoiced.
          </Typography>
        )}
        {(coverage.payerKind === 'organization' || coverage.payerKind === 'tpa') && (
          <TextField
            select
            label="Invoice Delivery"
            value={coverage.deliveryMethod}
            onChange={(event) => onChange({ ...coverage, deliveryMethod: event.target.value as DeliveryMethod })}
            disabled={coverage.payerKind === 'organization'}
            helperText={
              coverage.payerKind === 'organization'
                ? 'Electronic invoicing is required for the organization — invoices are paid through the portal'
                : undefined
            }
            size="small"
            fullWidth
          >
            {(Object.keys(DELIVERY_METHOD_LABELS) as DeliveryMethod[]).map((method) => (
              <MenuItem key={method} value={method}>
                {DELIVERY_METHOD_LABELS[method]}
              </MenuItem>
            ))}
          </TextField>
        )}
        {coverage.payerKind === 'tpa' && (
          <TextField
            label={DELIVERY_CONTACT_LABELS[coverage.deliveryMethod]}
            value={coverage.deliveryContact}
            onChange={(event) => onChange({ ...coverage, deliveryContact: event.target.value })}
            required
            error={coverage.deliveryContact.trim() === ''}
            size="small"
            fullWidth
          />
        )}
      </Stack>
    </Box>
  );
};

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
    workersCompCoverage: billing.workersCompCoverage,
    occMedCoverage: billing.occMedCoverage,
    medicalClearanceCoverage: billing.medicalClearanceCoverage,
    otherCoverage: billing.otherCoverage,
  });
  const [addMethodKind, setAddMethodKind] = useState<'card' | 'ach' | undefined>(undefined);

  const isDirty = (Object.keys(form) as (keyof BillingSettings)[]).some((key) => form[key] !== billing[key]);

  const setField =
    (field: Exclude<keyof BillingSettings, 'faxEnabled' | 'mailEnabled'>) =>
    (event: ChangeEvent<HTMLInputElement>): void =>
      setForm((prev) => ({ ...prev, [field]: event.target.value }));

  const toggle = (field: 'autoPayEnabled' | 'faxEnabled' | 'mailEnabled') => (): void =>
    setForm((prev) => ({ ...prev, [field]: !prev[field] }));

  const filled = (value: string): boolean => value.trim() !== '';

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
    coverageComplete(form.workersCompCoverage) &&
    coverageComplete(form.occMedCoverage) &&
    coverageComplete(form.medicalClearanceCoverage) &&
    coverageComplete(form.otherCoverage);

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
      <Paper sx={{ p: 3, mb: 3, maxWidth: 1100 }}>
        <Typography variant="h5" color="primary.dark" sx={{ mb: 1 }}>
          Coverage
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Who pays for each category of services, and how that payer receives invoices. Turn off the categories your
          organization does not provide.
        </Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 4 }}>
          <CoverageSection
            title="Workers Compensation Services"
            coverage={form.workersCompCoverage}
            payerKinds={['organization', 'tpa', 'insurance']}
            onChange={(coverage) => setForm((prev) => ({ ...prev, workersCompCoverage: coverage }))}
          />
          <CoverageSection
            title="Occupational Medicine Services"
            coverage={form.occMedCoverage}
            payerKinds={['organization', 'tpa']}
            onChange={(coverage) => setForm((prev) => ({ ...prev, occMedCoverage: coverage }))}
          />
          <CoverageSection
            title="Medical Clearance Services"
            coverage={form.medicalClearanceCoverage}
            payerKinds={['organization', 'tpa', 'insurance', 'patient']}
            onChange={(coverage) => setForm((prev) => ({ ...prev, medicalClearanceCoverage: coverage }))}
          />
          <CoverageSection
            title="Other Services"
            coverage={form.otherCoverage}
            payerKinds={['organization', 'tpa', 'patient']}
            onChange={(coverage) => setForm((prev) => ({ ...prev, otherCoverage: coverage }))}
          />
        </Box>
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

        <SectionCard title="Payment Methods">
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Any number of cards and bank accounts can be saved; the default is used for automatic payments.
          </Typography>
          <Stack spacing={1.5}>
            {billing.paymentMethods.map((method) => (
              <Box
                key={method.id}
                sx={{
                  border: `1px solid ${otherColors.lightDivider}`,
                  borderRadius: 1,
                  p: 1.5,
                  px: 2,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1.5,
                }}
              >
                {method.kind === 'card' ? (
                  <CreditCardIcon sx={{ color: 'action.disabled' }} />
                ) : (
                  <AccountBalanceIcon sx={{ color: 'action.disabled' }} />
                )}
                <Box sx={{ flex: 1 }}>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>
                    {paymentMethodLabel(method)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {method.kind === 'card' ? method.name : method.accountHolder}
                  </Typography>
                </Box>
                {billing.defaultPaymentMethodId === method.id ? (
                  <Chip label="Default" size="small" color="primary" />
                ) : (
                  <Button size="small" onClick={() => billing.setDefaultPaymentMethod(method.id)}>
                    Make Default
                  </Button>
                )}
                <Tooltip
                  title={billing.paymentMethods.length === 1 ? 'At least one payment method is required' : 'Remove'}
                >
                  <span>
                    <IconButton
                      size="small"
                      aria-label="Remove payment method"
                      disabled={billing.paymentMethods.length === 1}
                      onClick={() => billing.removePaymentMethod(method.id)}
                    >
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
              </Box>
            ))}
          </Stack>
          <Stack direction="row" spacing={1} sx={{ mt: 2, mb: 1 }}>
            <Button variant="outlined" size="small" startIcon={<AddIcon />} onClick={() => setAddMethodKind('card')}>
              Add Card
            </Button>
            <Button variant="outlined" size="small" startIcon={<AddIcon />} onClick={() => setAddMethodKind('ach')}>
              Add Bank Account
            </Button>
          </Stack>
          <StripeNote />
        </SectionCard>
      </Box>
      <AddPaymentMethodDialog
        kind={addMethodKind}
        onClose={() => setAddMethodKind(undefined)}
        onAdd={billing.addPaymentMethod}
      />
    </Container>
  );
}
