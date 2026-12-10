import {
  Alert,
  Box,
  FormControl,
  GridLegacy as Grid,
  MenuItem,
  Paper,
  Select,
  Typography,
  useTheme,
} from '@mui/material';
import { enqueueSnackbar } from 'notistack';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { dataTestIds } from 'src/constants/data-test-ids';
import { useChartData } from 'src/features/visits/shared/hooks/useChartData';
import { useGetAppointmentAccessibility } from 'src/features/visits/shared/hooks/useGetAppointmentAccessibility';
import { useOystehrAPIClient } from 'src/features/visits/shared/hooks/useOystehrAPIClient';
import { useAppointmentData } from 'src/features/visits/shared/stores/appointment/appointment.store';
import { ASQ_FIELD, ASQKeys, asqLabels } from 'utils/lib/types/api/chart-data/chart-data.constants';
import { ASQObservationDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { ObservationDTO } from 'utils/lib/types/data/screening-questions/types';

const isASQObservationDTO = (obs: ObservationDTO): obs is ASQObservationDTO => {
  return obs.field === ASQ_FIELD;
};

export const ASQ: React.FC = () => {
  const theme = useTheme();
  const apiClient = useOystehrAPIClient();
  const { encounter } = useAppointmentData();
  const { chartData, updateObservation, isLoading: isChartDataLoading } = useChartData();
  const [asqValue, setAsqValue] = useState<ASQKeys | ''>('');
  const [isUpdating, setIsUpdating] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [tempAsqValue, setTempAsqValue] = useState<ASQKeys | ''>('');
  const { isAppointmentReadOnly: isReadOnly } = useGetAppointmentAccessibility();

  // used for highlight select in the UI
  const [asqError, setAsqError] = useState<string>('');

  // used for scroll on error
  const asqRef = useRef<HTMLDivElement>(null);

  const currentASQObs = useMemo(() => chartData?.observations?.find((obs) => isASQObservationDTO(obs)), [chartData]);

  useEffect(() => {
    if (currentASQObs?.value) {
      setAsqValue(currentASQObs.value as ASQKeys);
    }
  }, [currentASQObs]);

  const handleSaveObservation = async (observation: ASQObservationDTO): Promise<void> => {
    setIsUpdating(true);

    try {
      const result = await apiClient?.saveChartData?.({
        encounterId: encounter?.id || '',
        observations: [observation],
      });

      if (result?.chartData?.observations?.[0]) {
        updateObservation(result.chartData.observations[0]);
      }
    } catch {
      enqueueSnackbar('An error occurred while saving the information. Please try again.', {
        variant: 'error',
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleASQChange = (value: ASQKeys): void => {
    if (value === ASQKeys.Positive) {
      setTempAsqValue(value);
      setIsModalOpen(true);
    } else {
      setAsqValue(value);
      void handleSaveObservation(
        (currentASQObs
          ? { ...currentASQObs, value: value as ASQKeys }
          : {
              field: ASQ_FIELD,
              value,
            }) as ASQObservationDTO
      );
    }
  };

  const handleModalClose = (): void => {
    setIsModalOpen(false);
    setTempAsqValue('');
  };

  const handleModalConfirm = (): void => {
    setAsqValue(tempAsqValue);
    void handleSaveObservation(
      currentASQObs
        ? ({ ...currentASQObs, value: tempAsqValue } as ASQObservationDTO)
        : ({ field: ASQ_FIELD, value: tempAsqValue } as ASQObservationDTO)
    );
    setIsModalOpen(false);
  };

  return (
    <Paper elevation={3} sx={{ p: 3, mt: 3, boxShadow: '0px 2px 4px -1px rgba(0,0,0,0.1)' }}>
      <Grid container>
        <Grid item xs={6}>
          <FormControl fullWidth sx={{ mb: 2 }} ref={asqRef}>
            <Typography
              sx={{
                color: theme.palette.primary.dark,
                mb: 1,
                fontWeight: 'bold',
              }}
            >
              ASQ
            </Typography>
            <Select
              data-testid={dataTestIds.screeningPage.asqQuestion}
              value={asqValue}
              onChange={(e) => {
                handleASQChange(e.target.value as ASQKeys);
                setAsqError('');
              }}
              displayEmpty
              disabled={isUpdating || isChartDataLoading || isReadOnly}
              renderValue={(selected) => (selected ? asqLabels[selected] : 'Select an option')}
              error={!!asqError}
            >
              <MenuItem value="">
                <em>Select an option</em>
              </MenuItem>
              {Object.values(ASQKeys).map((key) => (
                <MenuItem key={key} value={key}>
                  {asqLabels[key]}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          {asqValue === ASQKeys.Positive && (
            <Alert severity="error" sx={{ mb: 2 }}>
              Critical alert note about positive ASQ. Please verify and notify provider.
            </Alert>
          )}
        </Grid>
      </Grid>

      <AppDialog
        // A positive ASQ (suicide-risk screening) puts a red alert on the patient on the tracking board.
        variant="destructive"
        open={isModalOpen}
        onClose={handleModalClose}
        title="Confirm ASQ positive"
        primary={{
          label: 'Set as Positive',
          onClick: () => {
            handleModalConfirm();
            handleModalClose();
          },
        }}
      >
        <Box data-testid={dataTestIds.dialog.inPersonModalContent}>Are you sure you want to set ASQ as Positive?</Box>
      </AppDialog>
    </Paper>
  );
};
