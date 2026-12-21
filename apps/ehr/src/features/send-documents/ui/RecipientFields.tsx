import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { Box, Checkbox, FormControlLabel, IconButton, Radio, RadioGroup, Tooltip, Typography } from '@mui/material';
import { FC } from 'react';
import { Controller, useFormContext, useWatch } from 'react-hook-form';
import { PhoneInput } from 'src/components/input/PhoneInput';
import { TextInput } from 'src/components/input/TextInput';
import { dataTestIds } from 'src/constants/data-test-ids';
import { FEATURE_FLAGS } from 'src/constants/feature-flags';
import { AddressBookPicker } from 'src/features/address-book/AddressBookPicker';
import { useContactFields } from 'src/features/address-book/useContactFields';
import { isPacketEmailValid, RECIPIENT_CREDENTIAL_NEEDS_NAME_MESSAGE } from 'utils/lib/types/api/document-packet.types';
import { DeliveryChannel, SendDocumentsFormValues } from '../model/types';

interface RecipientFieldsProps {
  index: number;
  /** Whether this recipient is the one that will be saved as the patient's PCP (radio across the list). */
  isPcp: boolean;
  /** Present only for the original single-visit flow, which is the only flow that manages the PCP. */
  onSaveAsPcpChange?: (value: boolean) => void;
  onRemove?: () => void;
  /** Shown under the email field: how an emailed recipient receives the documents. */
  emailNote?: string;
}

/** One recipient row. Text/phone fields bind to the parent react-hook-form context by name. */
export const RecipientFields: FC<RecipientFieldsProps> = ({ index, isPcp, onSaveAsPcpChange, onRemove, emailNote }) => {
  const { control, getValues } = useFormContext<SendDocumentsFormValues>();
  const channel = useWatch({ control, name: `recipients.${index}.channel` });

  const field = (
    key: 'name' | 'credential' | 'organization' | 'channel' | 'faxNumber' | 'email' | 'phoneNumber'
  ): `recipients.${number}.${typeof key}` => `recipients.${index}.${key}`;

  // The credential has its own field, so the name stays a plain name; the cover sheet joins them.
  const { onSelect, toContact } = useContactFields({
    organizationName: field('organization'),
    name: field('name'),
    credential: field('credential'),
    fax: field('faxNumber'),
    email: field('email'),
    phone: field('phoneNumber'),
  });

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mb: 2 }}>
      {onRemove && (
        <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
          <IconButton
            aria-label="Remove recipient"
            color="error"
            onClick={onRemove}
            data-testid={`${dataTestIds.sendDocumentsDialog.removeRecipient}-${index}`}
          >
            <DeleteOutlineIcon />
          </IconButton>
        </Box>
      )}
      <AddressBookPicker
        name={field('organization')}
        label="Organization"
        dataTestId={`${dataTestIds.sendDocumentsDialog.organization}-${index}`}
        onSelect={onSelect}
        toContact={toContact}
      />
      <Box sx={{ display: 'flex', gap: 2 }}>
        <Box sx={{ flex: '2 1 0', minWidth: 0 }}>
          <TextInput
            name={field('name')}
            label="Recipient's name"
            dataTestId={`${dataTestIds.sendDocumentsDialog.recipientName}-${index}`}
          />
        </Box>
        <Box sx={{ flex: '1 1 0', minWidth: 0 }}>
          <TextInput
            name={field('credential')}
            label="Credential"
            placeholder="MD, DO, NP"
            validate={(value) =>
              !value.trim() || !!getValues(field('name'))?.trim() || RECIPIENT_CREDENTIAL_NEEDS_NAME_MESSAGE
            }
            dataTestId={`${dataTestIds.sendDocumentsDialog.credential}-${index}`}
          />
        </Box>
      </Box>

      <Controller
        name={field('channel')}
        control={control}
        render={({ field }) => (
          <RadioGroup
            row
            value={field.value}
            aria-label="Send by"
            data-testid={`${dataTestIds.sendDocumentsDialog.channel}-${index}`}
            // Both addresses stay in the form while the user switches; only the chosen channel's is sent.
            onChange={(event) => field.onChange(event.target.value as DeliveryChannel)}
          >
            <FormControlLabel value="fax" control={<Radio size="small" />} label="Fax" />
            <Tooltip
              title={FEATURE_FLAGS.SENDGRID_ENABLED ? '' : 'Email sending feature is not enabled'}
              placement="top"
              describeChild
            >
              <FormControlLabel
                value="email"
                control={<Radio size="small" />}
                label="Email"
                disabled={!FEATURE_FLAGS.SENDGRID_ENABLED}
              />
            </Tooltip>
          </RadioGroup>
        )}
      />

      {channel === 'email' ? (
        <Box>
          <TextInput
            name={field('email')}
            label="Recipient Email"
            required
            validate={(value) => isPacketEmailValid(value) || 'Enter a valid email address'}
            dataTestId={`${dataTestIds.sendDocumentsDialog.email}-${index}`}
          />
          {emailNote && (
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', mt: 0.5 }}
              data-testid={`${dataTestIds.sendDocumentsDialog.emailNote}-${index}`}
            >
              {emailNote}
            </Typography>
          )}
        </Box>
      ) : (
        <PhoneInput
          name={field('faxNumber')}
          label="Recipient Fax"
          required
          dataTestId={`${dataTestIds.sendDocumentsDialog.faxNumber}-${index}`}
        />
      )}
      <PhoneInput
        name={field('phoneNumber')}
        label="Phone number (for follow-up)"
        dataTestId={`${dataTestIds.sendDocumentsDialog.phoneNumber}-${index}`}
      />

      {onSaveAsPcpChange && channel === 'fax' && (
        <FormControlLabel
          control={
            <Checkbox
              size="small"
              checked={isPcp}
              onChange={(event) => onSaveAsPcpChange(event.target.checked)}
              data-testid={`${dataTestIds.sendDocumentsDialog.saveAsPcp}-${index}`}
            />
          }
          label="Save as patient's PCP"
        />
      )}
    </Box>
  );
};
