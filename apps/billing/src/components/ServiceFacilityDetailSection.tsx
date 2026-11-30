import { Autocomplete, Box, TextField, Typography } from '@mui/material';
import { ReactElement } from 'react';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import { SaveServiceFacilityInput } from 'utils/lib/types/data/billing/billing.schemas';
import { ServiceFacilityItem } from 'utils/lib/types/data/billing/billing.types';
import { saveBillingServiceFacility } from '../api/api';
import {
  defaultServiceFacilityFormValues,
  ServiceFacilityForm,
  serviceFacilityToSaveInput,
} from '../constants/serviceFacility';
import { useApiClients } from '../hooks/useAppClients';
import { addressLines } from '../utils/address';
import { formatFacilityAddress, placeOfServiceLabel } from '../utils/format';
import { AddressFields } from './AddressFields';
import { EditableSection, TitleWithSourceLink } from './claim/EditableSection';
import { ServiceFacilityFields } from './ServiceFacilityFields';

export function ServiceFacilityDetailSection({
  facility,
  onSaved,
}: {
  facility: ServiceFacilityItem;
  onSaved: () => Promise<void>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();

  const handleSave = async (payload: SaveServiceFacilityInput): Promise<string | null> => {
    if (!oystehrZambda) return 'Client not ready';

    try {
      await saveBillingServiceFacility(oystehrZambda, payload);
    } catch (err) {
      return getApiError({
        error: err,
        defaultError: 'Failed to save changes',
      });
    }
    await onSaved();
    return null;
  };

  return <ServiceFacilityDetailForm facility={facility} onSave={handleSave} warnOnDuplicates />;
}

export function ServiceFacilityDetailForm({
  facility,
  onSave,
  onCancel,
  selector,
  showSourceLink,
  warnOnDuplicates,
}: {
  facility: ServiceFacilityItem | null;
  onSave: (payload: SaveServiceFacilityInput) => Promise<string | null>;
  onCancel?: () => void;
  selector?: {
    options: ServiceFacilityItem[];
    selectedOption: ServiceFacilityItem | null;
    onSelectOption: (value: ServiceFacilityItem | null) => void;
    fetchOptions: (value?: string) => void;
  };
  showSourceLink?: boolean;
  // Master-facility screens only; see ServiceFacilityFields' `duplicateCheck`.
  warnOnDuplicates?: boolean;
}): ReactElement {
  const defaultValues = defaultServiceFacilityFormValues(facility);
  const handleSave = async (data: ServiceFacilityForm): Promise<string | null> => {
    return onSave(serviceFacilityToSaveInput(data, facility?.id));
  };
  const posLabel = placeOfServiceLabel(facility?.posCode);
  const detailSegments = [
    facility?.npi ? `NPI ${facility.npi}` : '',
    facility?.clia ? `CLIA ${facility.clia}` : '',
    posLabel,
  ].filter(Boolean);
  const facilityAddressLines = facility
    ? addressLines({
        line1: facility.addressLine1,
        line2: facility.addressLine2,
        city: facility.city,
        state: facility.state,
        postalCode: facility.zip,
      })
    : [];
  return (
    <EditableSection
      title={
        <TitleWithSourceLink
          title={'Service Facility Details'}
          sourceId={showSourceLink ? facility?.workingCopyReferenceResourceId : undefined}
          sourceRouteBase="/service-facilities/"
        />
      }
      defaultValues={defaultValues}
      onSave={handleSave}
      onCancel={onCancel}
      editForm={
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.25 }}>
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
                      NPI: {o.npi} | {formatFacilityAddress(o)}
                    </Typography>
                  </Box>
                </Box>
              )}
              renderInput={(p) => (
                <TextField {...p} size="small" label={facility ? 'Replace facility' : 'Choose facility'} />
              )}
              isOptionEqualToValue={(o, v) => o.id === v.id}
              sx={{ maxWidth: 480 }}
            />
          ) : (
            <></>
          )}
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr', gap: 2.25, maxWidth: 680 }}>
            <ServiceFacilityFields duplicateCheck={warnOnDuplicates ? { facilityId: facility?.id } : undefined} />
            <AddressFields requireFullZip />
          </Box>
        </Box>
      }
    >
      {facility ? (
        <>
          <Typography variant="body2" fontWeight={500}>
            {facility.name || '-'}
          </Typography>
          {detailSegments.length > 0 && (
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              {detailSegments.join(' · ')}
            </Typography>
          )}
          {facilityAddressLines.length > 0 && (
            <Box sx={{ mt: 0.5 }}>
              {facilityAddressLines.map((line) => (
                <Typography key={line} variant="body2">
                  {line}
                </Typography>
              ))}
            </Box>
          )}
        </>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ py: 0.5 }}>
          No facility selected
        </Typography>
      )}
    </EditableSection>
  );
}
