import { Autocomplete, Box, TextField, Typography } from '@mui/material';
import { ReactElement, ReactNode } from 'react';
import { formatBillingProviderLicense } from 'utils/lib/fhir/billing';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import { CreateBillingProviderInput, UpdateBillingProviderInput } from 'utils/lib/types/data/billing/billing.schemas';
import { BillingProviderOption } from 'utils/lib/types/data/billing/billing.types';
import { formatTaxId } from 'utils/lib/utils/convert';
import { updateBillingProvider } from '../api/api';
import {
  defaultProviderFormValues,
  ProviderForm,
  ProviderRole,
  providerToCreateInput,
  providerToUpdateInput,
} from '../constants/provider';
import { useApiClients } from '../hooks/useAppClients';
import { addressLines } from '../utils/address';
import { EditableSection, TitleWithSourceLink } from './claim/EditableSection';
import { ProviderAddressFields, ProviderFields } from './ProviderFields';

export function ProviderDetailSection({
  provider,
  role,
  onSaved,
}: {
  provider: BillingProviderOption;
  role: ProviderRole;
  onSaved: () => Promise<void>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();

  const handleSave = async (
    payload: CreateBillingProviderInput | UpdateBillingProviderInput
  ): Promise<string | null> => {
    if (!oystehrZambda) return 'Client not ready';
    try {
      if (!('providerId' in payload && payload.providerId)) {
        return 'Could not save provider, no ID provided';
      }
      await updateBillingProvider(oystehrZambda, payload);
    } catch (err) {
      return getApiError({ error: err, defaultError: 'Failed to save changes' });
    }
    await onSaved();
    return null;
  };

  return <ProviderDetailForm provider={provider} role={role} onSave={handleSave} />;
}

export function ProviderDetailForm({
  title,
  provider,
  role,
  onSave,
  onCancel,
  selector,
  showSourceLink,
  extras,
}: {
  title?: string;
  provider: BillingProviderOption | null;
  role: ProviderRole;
  onSave: (payload: CreateBillingProviderInput | UpdateBillingProviderInput) => Promise<string | null>;
  onCancel?: () => void;
  selector?: {
    options: BillingProviderOption[];
    selectedOption: BillingProviderOption | null;
    onSelectOption: (value: BillingProviderOption | null) => void;
    fetchOptions: (value?: string) => void;
  };
  showSourceLink?: boolean;
  /** Section-specific additions: `edit` renders above the provider selector, `read` below the summary. */
  extras?: { edit?: ReactNode; read?: ReactNode };
}): ReactElement {
  const rolesLabel = [provider?.renders ? 'Rendering' : '', provider?.bills ? 'Billing' : '']
    .filter(Boolean)
    .join(', ');
  const defaultValues = defaultProviderFormValues(role, provider);
  const handleSave = async (data: ProviderForm): Promise<string | null> => {
    if (!data.renders && !data.bills) return 'Provider must render or bill';
    return onSave(provider?.id ? providerToUpdateInput(data, provider.id) : providerToCreateInput(data));
  };
  const license =
    provider?.kind === 'individual' && provider.renders ? formatBillingProviderLicense(provider.license) : '';
  const detailSegments = [
    provider?.npi ? `NPI ${provider.npi}` : '',
    provider?.taxonomyCode ? `Taxonomy ${provider.taxonomyCode}` : '',
    provider?.taxId ? `Tax ID ${formatTaxId(provider.taxId)}` : '',
    license ? `License ${license}` : '',
    provider?.kind === 'organization' && provider.stripeAccountId ? `Stripe ${provider.stripeAccountId}` : '',
  ].filter(Boolean);
  const providerAddressLines = provider?.addressParts
    ? addressLines(provider.addressParts)
    : provider?.address
    ? [provider.address]
    : [];
  return (
    <EditableSection
      title={
        <TitleWithSourceLink
          title={title ?? 'Provider Details'}
          sourceId={showSourceLink ? provider?.workingCopyReferenceResourceId : undefined}
          sourceRouteBase={role === 'rendering' ? '/rendering-providers/' : '/billing-providers/'}
        />
      }
      defaultValues={defaultValues}
      onSave={handleSave}
      onCancel={onCancel}
      editForm={
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.25 }}>
          {extras?.edit}
          {selector ? (
            <Autocomplete
              size="small"
              options={selector.options}
              value={selector.selectedOption}
              onChange={(_, v) => selector.onSelectOption(v)}
              onInputChange={(_, val, reason) => {
                if (reason === 'input') selector.fetchOptions(val || undefined);
              }}
              onOpen={() => selector.fetchOptions()}
              filterOptions={(x) => x}
              getOptionLabel={(o) => o.name}
              renderOption={(props, o) => (
                <Box component="li" {...props} key={o.id}>
                  <Box>
                    <Typography variant="body2" fontWeight={500}>
                      {o.name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      NPI: {o.npi} | TIN: {o.taxId}
                    </Typography>
                  </Box>
                </Box>
              )}
              renderInput={(p) => (
                <TextField
                  {...p}
                  size="small"
                  label={provider ? `Replace ${role} provider` : `Choose ${role} provider`}
                />
              )}
              isOptionEqualToValue={(o, v) => o.id === v.id}
              sx={{ maxWidth: 480 }}
            />
          ) : (
            <></>
          )}
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr', gap: 2.25, maxWidth: 680 }}>
            <ProviderFields />
            <ProviderAddressFields />
          </Box>
        </Box>
      }
    >
      {provider ? (
        <>
          <Typography variant="body2" fontWeight={500}>
            {provider.name || '-'}
          </Typography>
          {detailSegments.length > 0 && (
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              {detailSegments.join(' · ')}
            </Typography>
          )}
          {providerAddressLines.length > 0 && (
            <Box sx={{ mt: 0.5 }}>
              {providerAddressLines.map((line) => (
                <Typography key={line} variant="body2">
                  {line}
                </Typography>
              ))}
            </Box>
          )}
          {rolesLabel && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
              {rolesLabel}
            </Typography>
          )}
        </>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ py: 0.5 }}>
          No provider selected
        </Typography>
      )}
      {extras?.read}
    </EditableSection>
  );
}
