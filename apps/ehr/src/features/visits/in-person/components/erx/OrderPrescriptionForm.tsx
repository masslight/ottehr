import { Box, Stack, Typography, useTheme } from '@mui/material';
import { FC, useState } from 'react';
import { AccordionCard } from 'src/components/AccordionCard';
import { getFirstName } from 'utils/lib/fhir/patient';
import { formatPharmacyAddress } from 'utils/lib/helpers/erx-pharmacy';
import { formatPhoneNumberDisplay } from 'utils/lib/helpers/helpers';
import { ErxPharmacy } from 'utils/lib/types/api/erx-search.types';
import { useChartSection } from '../../../shared/hooks/useChartSection';
import { usePharmaciesByNcpdpId } from '../../../shared/hooks/useErxPharmacies';
import { useGetAppointmentAccessibility } from '../../../shared/hooks/useGetAppointmentAccessibility';
import { useAppointmentData } from '../../../shared/stores/appointment/appointment.store';
import { PopoverBlank, Sentence } from '../procedures/narrative/InlineBlanks';
import { PharmacySearch } from './PharmacySearch';

/** The eRx order form. So far it picks the pharmacy the visit's prescriptions go to. */
export const OrderPrescriptionForm: FC = () => {
  const theme = useTheme();
  const { patient, location } = useAppointmentData();
  // Searches list the pharmacies nearest the visit's location first.
  const nearZipCode = location?.address?.postalCode?.substring(0, 5);
  const { isAppointmentReadOnly: readOnly } = useGetAppointmentAccessibility();
  const { data: plan } = useChartSection('plan', {});

  // Until a pharmacy is picked, the line reads the saved one, when it can be e-prescribed to.
  const savedPharmacy = plan?.preferredPharmacies?.find((item) => item.primary) ?? plan?.preferredPharmacies?.[0];
  const [preferredPharmacy] = usePharmaciesByNcpdpId(savedPharmacy?.ncpdpId ? [savedPharmacy.ncpdpId] : []);
  const [pickedPharmacy, setPickedPharmacy] = useState<ErxPharmacy | null>(null);
  const pharmacy = pickedPharmacy ?? preferredPharmacy ?? null;
  const isPreferred = pharmacy != null && preferredPharmacy?.ncpdpId === pharmacy.ncpdpId;
  // The pharmacies this visit's Surescripts prescriptions went to, once each.
  const sentBefore = (plan?.prescribedMedications ?? []).flatMap((item, i, all) =>
    item.pharmacyNcpdpId && all.findIndex((other) => other.pharmacyNcpdpId === item.pharmacyNcpdpId) === i
      ? [{ ncpdpId: item.pharmacyNcpdpId }]
      : []
  );

  return (
    <AccordionCard>
      <Stack spacing={1.5} style={{ padding: '24px' }}>
        <Typography
          component="h3"
          sx={{
            fontSize: '12px',
            fontWeight: 500,
            textTransform: 'uppercase',
            color: theme.palette.primary.dark,
          }}
        >
          Pharmacy
        </Typography>
        <Sentence>
          Send to{' '}
          <PopoverBlank
            label="pharmacy"
            title="Pharmacy"
            // The search's own field says "Pharmacy".
            hideTitle
            value={pharmacy?.name}
            need
            readOnly={readOnly}
          >
            {(close) => (
              <PharmacySearch
                onPick={(next) => {
                  setPickedPharmacy(next);
                  close();
                }}
                onFile={
                  preferredPharmacy && {
                    firstName: patient && getFirstName(patient),
                    pharmacy: preferredPharmacy,
                  }
                }
                sentBefore={sentBefore}
                nearZipCode={nearZipCode}
              />
            )}
          </PopoverBlank>
          {pharmacy && (
            <>
              {isPreferred && ' (preferred)'},{' '}
              <Box component="span" sx={{ color: 'text.secondary' }}>
                {formatPharmacyAddress(pharmacy)} · {formatPhoneNumberDisplay(pharmacy.phone)}
              </Box>
            </>
          )}
          .
        </Sentence>
      </Stack>
    </AccordionCard>
  );
};
