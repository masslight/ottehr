import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { ReactElement, useEffect, useMemo, useState } from 'react';
import { Controller, FormProvider, useForm, useFormContext } from 'react-hook-form';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import { NonInsuranceOrganizationItem } from 'utils/lib/types/data/billing/non-insurance-org.types';
import { REQUIRED_FIELD_ERROR_MESSAGE } from 'utils/lib/validation/constants';
import {
  NIO_INVOICE_CONTACT_LABELS,
  NIO_INVOICE_DELIVERY_LABELS,
  NIO_PAYER_KIND_LABELS,
  NIO_SERVICE_CATEGORIES,
  nioBillingFormValues,
  NioBillingTabForm,
  nioDefaultInvoicing,
  splitNioBillingForm,
} from '../../constants/nioPortal';
import { nioFormToInput, nioItemToFormValues } from '../../constants/nonInsuranceOrg';
import { useApiClients } from '../../hooks/useAppClients';
import { NioSelect } from '../NioSelect';
import { PayerSelect } from '../PayerSelect';
import { NioBox, NioBoxGrid } from './NioBox';
import { updateNio } from './nioDirectory';
import { NioInvoiceDeliveryFields } from './NioInvoiceDeliveryFields';
import { NioPaymentMethods } from './NioPaymentMethods';
import { useNioPortalSettings, useNioPortalStore } from './nioPortalStore';
import { NioTextField } from './NioTextField';

/** Who pays for each category of the organization's services, and how that payer is billed. */
export function NioBillingTab({
  item,
  onSaved,
}: {
  item: NonInsuranceOrganizationItem;
  onSaved: () => Promise<void>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();
  const { billing, invoicing, profile } = useNioPortalSettings(item.id);
  const updateSettings = useNioPortalStore((state) => state.update);
  const defaultValues = useMemo(
    () => ({ ...nioBillingFormValues(item, billing), invoicing: invoicing ?? nioDefaultInvoicing(item, profile) }),
    [item, billing, invoicing, profile]
  );
  const methods = useForm<NioBillingTabForm>({ defaultValues });
  const {
    control,
    handleSubmit,
    reset,
    formState: { isDirty, isSubmitting },
  } = methods;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => reset(defaultValues), [reset, defaultValues]);

  const save = async ({ invoicing: newInvoicing, ...form }: NioBillingTabForm): Promise<void> => {
    if (!oystehrZambda) return;
    setError(null);
    const { input, unstored } = splitNioBillingForm(item, form);
    const recordChanged = JSON.stringify(input) !== JSON.stringify(nioFormToInput(nioItemToFormValues(item)));
    try {
      if (recordChanged) await updateNio(oystehrZambda, { ...input, nioId: item.id });
    } catch (err) {
      setError(getApiError({ error: err, defaultError: 'Failed to save billing settings' }));
      return;
    }
    updateSettings(item.id, { billing: unstored, invoicing: newInvoicing });
    if (recordChanged) await onSaved();
  };

  return (
    <FormProvider {...methods}>
      <Card variant="outlined" sx={{ px: 2, py: 1, mb: 2, display: 'flex', alignItems: 'center' }}>
        <Controller
          name="invoicing.autoPay"
          control={control}
          render={({ field }) => (
            <FormControlLabel
              control={<Checkbox checked={field.value} onChange={(e) => field.onChange(e.target.checked)} />}
              label="Automatically pay invoices on due date"
            />
          )}
        />
        <Box sx={{ flexGrow: 1 }} />
        <Button variant="contained" disabled={!isDirty || isSubmitting} onClick={handleSubmit(save)}>
          {isSubmitting ? 'Saving...' : 'Save Billing'}
        </Button>
      </Card>
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      <Box sx={{ mb: 2 }}>
        <NioBox title="Coverage">
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Who pays for each category of services, and how that payer receives invoices. Turn off the categories the
            organization does not provide.
          </Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 4 }}>
            {NIO_SERVICE_CATEGORIES.map((category) => (
              <ServiceCategorySection key={category.key} category={category} />
            ))}
          </Box>
        </NioBox>
      </Box>
      <NioBoxGrid>
        <NioInvoiceDeliveryFields />
        <NioPaymentMethods nioId={item.id} />
      </NioBoxGrid>
    </FormProvider>
  );
}

type Category = (typeof NIO_SERVICE_CATEGORIES)[number];

function ServiceCategorySection({ category: { key, title, payerKinds } }: { category: Category }): ReactElement {
  const { control, watch } = useFormContext<NioBillingTabForm>();
  const { offered, payerKind, payerOption, deliveryMethod } = watch(key);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Controller
        name={`${key}.offered`}
        control={control}
        render={({ field }) => (
          <FormControlLabel
            control={<Switch size="small" checked={field.value} onChange={(e) => field.onChange(e.target.checked)} />}
            label={title}
            slotProps={{ typography: { variant: 'subtitle2', color: 'text.secondary' } }}
            sx={{ ml: -0.5 }}
          />
        )}
      />
      {!offered && (
        <Typography variant="body2" color="text.secondary">
          Not provided by the organization.
        </Typography>
      )}
      {offered && (
        <>
          <NioTextField name={`${key}.payerKind`} label="Who Pays for the Visit" select>
            {payerKinds.map((kind) => (
              <MenuItem key={kind} value={kind}>
                {NIO_PAYER_KIND_LABELS[kind]}
              </MenuItem>
            ))}
          </NioTextField>
          {payerKind === 'organization' && (
            <TextField
              label="Invoice Delivery"
              value={NIO_INVOICE_DELIVERY_LABELS.electronic}
              disabled
              size="small"
              fullWidth
              helperText="Electronic invoicing is required for the organization — invoices are paid through the portal"
            />
          )}
          {payerKind === 'insurance' && (
            <>
              <Controller
                name={`${key}.payerId`}
                control={control}
                render={({ field }) => (
                  <PayerSelect
                    multiple={false}
                    value={field.value}
                    onChange={field.onChange}
                    label="Insurance Payer"
                    initialOptions={payerOption ? [payerOption] : undefined}
                  />
                )}
              />
              <Typography variant="caption" color="text.secondary">
                Claims are submitted directly to the insurance — no invoicing.
              </Typography>
            </>
          )}
          {payerKind === 'tpa' && (
            <>
              <TpaFields category={key} />
              <NioTextField name={`${key}.deliveryMethod`} label="Invoice Delivery" select>
                {Object.entries(NIO_INVOICE_DELIVERY_LABELS).map(([method, label]) => (
                  <MenuItem key={method} value={method}>
                    {label}
                  </MenuItem>
                ))}
              </NioTextField>
              <NioTextField
                name={`${key}.deliveryContact`}
                label={NIO_INVOICE_CONTACT_LABELS[deliveryMethod]}
                required
              />
            </>
          )}
          {payerKind === 'patient' && (
            <Typography variant="caption" color="text.secondary">
              The patient pays the clinic directly — the organization is not invoiced.
            </Typography>
          )}
        </>
      )}
    </Box>
  );
}

function TpaFields({ category }: { category: Category['key'] }): ReactElement {
  const { control, watch } = useFormContext<NioBillingTabForm>();
  const notListed = watch(`${category}.tpaNotListed`);

  return (
    <>
      {!notListed && (
        <Controller
          name={`${category}.tpaId`}
          control={control}
          rules={{ required: REQUIRED_FIELD_ERROR_MESSAGE }}
          render={({ field, fieldState: { error } }) => (
            <NioSelect
              multiple={false}
              activeOnly
              tpaOnly
              value={field.value}
              onChange={field.onChange}
              label="Third Party Administrator *"
              error={!!error}
              helperText={error?.message}
              inputRef={field.ref}
            />
          )}
        />
      )}
      <Controller
        name={`${category}.tpaNotListed`}
        control={control}
        render={({ field }) => (
          <FormControlLabel
            control={<Checkbox size="small" checked={field.value} onChange={(e) => field.onChange(e.target.checked)} />}
            label="Not listed — enter organization details"
          />
        )}
      />
      {notListed && (
        <>
          <NioTextField name={`${category}.tpaName`} label="Organization Name" required />
          <Box sx={{ display: 'flex', gap: 2 }}>
            <NioTextField name={`${category}.tpaContactName`} label="Contact Name" />
            <NioTextField name={`${category}.tpaPhone`} label="Phone" />
          </Box>
          <NioTextField name={`${category}.tpaAddress`} label="Address" />
        </>
      )}
    </>
  );
}
