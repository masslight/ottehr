import { Add } from '@mui/icons-material';
import { Box, Button, Stack, Typography } from '@mui/material';
import { enqueueSnackbar } from 'notistack';
import React, { useState } from 'react';
import { dataTestIds } from 'src/constants/data-test-ids';
import { useRecordExternalImmunization } from 'src/features/visits/in-person/hooks/useImmunization';
import { useGetAppointmentAccessibility } from 'src/features/visits/shared/hooks/useGetAppointmentAccessibility';
import { useAppointmentData } from 'src/features/visits/shared/stores/appointment/appointment.store';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import {
  emptyExternalLine,
  ExternalImmunizationLine,
  externalLineErrors,
  externalLineToRequest,
  orderButtonLabel,
} from './externalImmunizationLine';
import { ExternalImmunizationSentences } from './ExternalImmunizationSentences';
import { OrderHistoryTable } from './OrderHistoryTable';

/** The Screening page's external doses, under "Has the patient received vaccinations?": the patient's immunization
 * history, and the same external lines as the order page, recorded with their own button. */
export const ScreeningExternalImmunizations: React.FC = () => {
  const {
    resources: { encounter, patient },
  } = useAppointmentData();
  const { isAppointmentReadOnly: isReadOnly } = useGetAppointmentAccessibility();
  const { mutateAsync: recordExternal } = useRecordExternalImmunization();
  const [lines, setLines] = useState<ExternalImmunizationLine[]>([]);
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const encounterId = encounter?.id ?? '';

  // Each dose is recorded in turn and leaves the page once saved, so after a failure part-way only the unsaved ones
  // are left to try again, as on the order page.
  const record = async (): Promise<void> => {
    setAttempted(true);
    if (lines.some((line) => externalLineErrors(line).length > 0)) return;
    setSaving(true);
    let recorded = 0;
    try {
      for (const line of lines) {
        await recordExternal(externalLineToRequest(line, encounterId));
        recorded += 1;
        setLines((current) => current.filter((item) => item.key !== line.key));
      }
      setAttempted(false);
    } catch (error) {
      const message = getApiError({ error, defaultError: 'An error occurred while recording the immunizations.' });
      const saved = recorded ? `${recorded} of ${lines.length} external immunizations recorded. ` : '';
      enqueueSnackbar(`${saved}${message}`, { variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack spacing={1.5} sx={{ mt: 2 }} data-testid={dataTestIds.screeningPage.externalImmunizations}>
      <Typography variant="subtitle2" color="primary.dark" sx={{ fontWeight: 'bold' }}>
        Immunization history
      </Typography>
      {patient?.id && (
        <OrderHistoryTable
          showActions={false}
          administeredOnly
          immunizationInput={{ patientId: patient.id }}
          canDeleteExternal={!isReadOnly}
        />
      )}
      {lines.map((line, index) => (
        <ExternalImmunizationSentences
          key={line.key}
          line={line}
          index={index}
          onChange={(next) => setLines((current) => current.map((item) => (item.key === line.key ? next : item)))}
          onRemove={() => setLines((current) => current.filter((item) => item.key !== line.key))}
          errors={attempted ? externalLineErrors(line) : []}
          readOnly={isReadOnly}
        />
      ))}
      {!isReadOnly && (
        <Stack direction="row" justifyContent="space-between" alignItems="center">
          <Box>
            <Button
              size="small"
              startIcon={<Add />}
              sx={{ textTransform: 'none' }}
              onClick={() => setLines((current) => [...current, emptyExternalLine()])}
              data-testid={dataTestIds.screeningPage.addExternalImmunizationButton}
            >
              Add an externally administered immunization
            </Button>
          </Box>
          {lines.length > 0 && (
            <Button
              variant="contained"
              loading={saving}
              sx={{ borderRadius: '20px', textTransform: 'none' }}
              onClick={() => void record()}
              data-testid={dataTestIds.screeningPage.recordExternalImmunizationsButton}
            >
              {orderButtonLabel(lines)}
            </Button>
          )}
        </Stack>
      )}
    </Stack>
  );
};
