import { Paper, Stack, Typography } from '@mui/material';
import { ReactElement } from 'react';
import { Flowsheets } from './Flowsheets';
import { FlowsheetUnitToggle, useFlowsheetUnitSystem } from './FlowsheetUnitToggle';

export const PatientFlowsheets = ({ patientId }: { patientId: string }): ReactElement => {
  const [unitSystem, setUnitSystem] = useFlowsheetUnitSystem();
  return (
    <Paper sx={{ mt: 2, p: 3 }}>
      <Stack spacing={2}>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Typography variant="h4" component="h2" color="primary.dark">
            Flowsheets
          </Typography>
          <FlowsheetUnitToggle value={unitSystem} onChange={setUnitSystem} />
        </Stack>
        <Flowsheets patientId={patientId} includeFutureVisits unitSystem={unitSystem} />
      </Stack>
    </Paper>
  );
};
