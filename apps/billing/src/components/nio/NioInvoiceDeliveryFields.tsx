import { Box, Checkbox, FormControlLabel } from '@mui/material';
import { ReactElement, ReactNode } from 'react';
import { Controller, useFormContext } from 'react-hook-form';
import { NioBillingTabForm } from '../../constants/nioPortal';
import { EmailInput } from '../input/EmailInput';
import { PhoneInput } from '../input/PhoneInput';
import { NioAddressFields } from './NioAddressFields';
import { NioBox } from './NioBox';
import { NioTextField } from './NioTextField';

const OptionFields = ({ children }: { children: ReactNode }): ReactElement => (
  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pl: 4, pt: 1, pb: 2 }}>{children}</Box>
);

function OptionalDelivery({
  name,
  label,
  children,
}: {
  name: 'invoicing.faxEnabled' | 'invoicing.mailEnabled';
  label: string;
  children: ReactNode;
}): ReactElement {
  const { control, watch } = useFormContext<NioBillingTabForm>();
  return (
    <>
      <Controller
        name={name}
        control={control}
        render={({ field }) => (
          <FormControlLabel
            control={<Checkbox checked={field.value} onChange={(e) => field.onChange(e.target.checked)} />}
            label={label}
            sx={{ display: 'flex' }}
          />
        )}
      />
      {watch(name) && <OptionFields>{children}</OptionFields>}
    </>
  );
}

/** How the organization itself receives its invoices. */
export function NioInvoiceDeliveryFields(): ReactElement {
  return (
    <NioBox title="Invoice Delivery">
      <FormControlLabel control={<Checkbox checked disabled />} label="Electronic Invoice (required)" />
      <OptionFields>
        <NioTextField name="invoicing.electronicRecipient" label="Recipient / Entity Name" />
        <EmailInput name="invoicing.electronicEmail" label="Invoice Email" />
      </OptionFields>
      <OptionalDelivery name="invoicing.faxEnabled" label="Fax">
        <NioTextField name="invoicing.faxRecipient" label="Fax Recipient / Entity Name" />
        <PhoneInput name="invoicing.faxNumber" label="Invoice Fax Number" fieldLabel="Fax number" />
      </OptionalDelivery>
      <OptionalDelivery name="invoicing.mailEnabled" label="Mail">
        <NioTextField name="invoicing.mailAttention" label="ATTN Line" />
        <NioAddressFields prefix="invoicing.mailAddress" />
      </OptionalDelivery>
    </NioBox>
  );
}
