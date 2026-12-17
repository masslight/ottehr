import { Alert, Box, Button, Typography } from '@mui/material';
import { ReactElement, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import { NonInsuranceOrganizationItem } from 'utils/lib/types/data/billing/non-insurance-org.types';
import {
  formatNioAddress,
  nioFormToInput,
  nioItemToFormValues,
  nioOrganizationTypeLabel,
} from '../../constants/nonInsuranceOrg';
import { useApiClients } from '../../hooks/useAppClients';
import { Row } from '../Row';
import { BrandingImage } from './BrandingImageField';
import { NioBox, NioBoxGrid } from './NioBox';
import { updateNio } from './nioDirectory';
import { useNioPortalSettings, useNioPortalStore } from './nioPortalStore';
import { NioProfileFields, NioProfileForm } from './NioProfileFields';

/** The organization's four boxes; `editing` turns all of them into one form. */
export function NioProfileSection({
  item,
  editing,
  onClose,
  onSaved,
}: {
  item: NonInsuranceOrganizationItem;
  editing: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}): ReactElement {
  return editing ? (
    <NioProfileEditor item={item} onClose={onClose} onSaved={onSaved} />
  ) : (
    <NioProfileDisplay item={item} />
  );
}

function NioProfileDisplay({ item }: { item: NonInsuranceOrganizationItem }): ReactElement {
  const { profile } = useNioPortalSettings(item.id);
  return (
    <NioBoxGrid>
      <NioBox title="Details">
        <Row label="Name" value={item.name} />
        <Row label="Address" value={formatNioAddress(item.address)} />
        <Row label="Organization Type" value={nioOrganizationTypeLabel(item)} />
        <Row label="Internal Notes" value={item.notes ?? ''} preserveWhitespace hideBorder />
      </NioBox>
      <NioBox title="Branding">
        {(
          [
            ['Logo', profile.logoUrl, false],
            ['Icon', profile.iconUrl, true],
          ] as const
        ).map(([label, url, circular]) => (
          <Box key={label} sx={{ mb: 1.5 }}>
            <Typography variant="body2" color="primary.dark" sx={{ mb: 0.5 }}>
              {label}
            </Typography>
            {url ? (
              <BrandingImage url={url} alt={`${item.name} ${label.toLowerCase()}`} circular={circular} />
            ) : (
              <Typography variant="body2" color="text.secondary">
                Not uploaded
              </Typography>
            )}
          </Box>
        ))}
      </NioBox>
      <NioBox title="Communications">
        <Row label="Main Phone" value={profile.phone} />
        <Row label="Main Fax" value={profile.fax} />
        <Row label="Main Email" value={profile.email} />
        <Row label="Website" value={profile.website} />
        {item.contacts.length === 0 && <Row label="Contacts" value="" hideBorder />}
        {item.contacts.map((contact, index) => (
          <Row
            key={index}
            label={index === 0 ? 'Contacts' : ''}
            value={
              <>
                {[contact.name, contact.title].filter(Boolean).join(' — ')}
                {(contact.phone || contact.email) && (
                  <Typography component="span" variant="caption" color="text.secondary" display="block">
                    {[contact.phone, contact.email].filter(Boolean).join(' · ')}
                  </Typography>
                )}
              </>
            }
            hideBorder={index === item.contacts.length - 1}
          />
        ))}
      </NioBox>
      <NioBox title="Organization Profile">
        <Row label="Industry" value={profile.industry} />
        <Row label="Number of Employees" value={profile.employeeCount} hideBorder />
      </NioBox>
    </NioBoxGrid>
  );
}

function NioProfileEditor({
  item,
  onClose,
  onSaved,
}: {
  item: NonInsuranceOrganizationItem;
  onClose: () => void;
  onSaved: () => Promise<void>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();
  const { profile } = useNioPortalSettings(item.id);
  const updateSettings = useNioPortalStore((state) => state.update);
  const methods = useForm<NioProfileForm>({
    defaultValues: {
      organization: nioItemToFormValues(item),
      profile: profile,
    },
  });
  const { handleSubmit, formState } = methods;
  const [error, setError] = useState<string | null>(null);

  const save = async (data: NioProfileForm): Promise<void> => {
    if (!oystehrZambda) return;
    setError(null);
    try {
      await updateNio(oystehrZambda, { ...nioFormToInput(data.organization), nioId: item.id });
    } catch (err) {
      setError(getApiError({ error: err, defaultError: 'Failed to save changes' }));
      return;
    }
    updateSettings(item.id, { profile: data.profile });
    await onSaved();
    onClose();
  };

  return (
    <FormProvider {...methods}>
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      <NioProfileFields />
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1, mt: 2 }}>
        <Button onClick={onClose} disabled={formState.isSubmitting}>
          Cancel
        </Button>
        <Button variant="contained" onClick={handleSubmit(save)} disabled={formState.isSubmitting}>
          {formState.isSubmitting ? 'Saving...' : 'Save'}
        </Button>
      </Box>
    </FormProvider>
  );
}
