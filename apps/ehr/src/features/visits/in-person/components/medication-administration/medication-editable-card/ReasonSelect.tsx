import { FormControl, FormHelperText, InputLabel, MenuItem, Select, Stack, TextField } from '@mui/material';
import { MutableRefObject, useEffect, useState } from 'react';
import { UpdateMedicationOrderInput } from 'utils/lib/types/api/medication-administration.types';
import { ReasonListCodes, reasonListValues } from '../medicationTypes';

export const ReasonSelect: React.FC<{
  updateRequestInputRef: MutableRefObject<UpdateMedicationOrderInput | null>;
  setIsReasonSelected: React.Dispatch<React.SetStateAction<boolean>>;
  dataTestId: string;
  /** Mark what is missing; set once the user has tried to confirm without a reason. */
  showErrors?: boolean;
}> = ({ updateRequestInputRef, setIsReasonSelected, dataTestId, showErrors }) => {
  const [selectedReason, setSelectedReason] = useState<ReasonListCodes | ''>('');
  const [otherReason, setOtherReason] = useState('');

  useEffect(() => {
    setIsReasonSelected(!selectedReason || (selectedReason === ReasonListCodes.OTHER && !otherReason.trim()));
  }, [selectedReason, otherReason, setIsReasonSelected]);

  const reasonError = Boolean(showErrors) && !selectedReason;
  const otherReasonError = Boolean(showErrors) && !otherReason.trim();

  const handleReasonChange = (value: ReasonListCodes): void => {
    setSelectedReason(value);
    if (updateRequestInputRef.current?.orderData) {
      updateRequestInputRef.current.orderData.reason = value;
      if (value !== ReasonListCodes.OTHER) {
        updateRequestInputRef.current.orderData.otherReason = '';
        setOtherReason('');
      }
    }
  };

  const handleOtherReasonChange = (value: string): void => {
    setOtherReason(value);
    if (updateRequestInputRef.current?.orderData) {
      updateRequestInputRef.current.orderData.otherReason = value;
    }
  };

  return (
    <Stack spacing={2} sx={{ mt: 2 }}>
      <FormControl fullWidth error={reasonError}>
        <InputLabel>Reason</InputLabel>
        <Select
          value={selectedReason}
          onChange={(e) => handleReasonChange(e.target.value as ReasonListCodes)}
          label="Reason"
          data-testid={dataTestId}
        >
          {Object.entries(reasonListValues).map(([code, label]) => (
            <MenuItem key={code} value={code}>
              {label}
            </MenuItem>
          ))}
        </Select>
        {reasonError && <FormHelperText>Reason is required</FormHelperText>}
      </FormControl>

      {selectedReason === ReasonListCodes.OTHER && (
        <TextField
          fullWidth
          label="Specify reason"
          value={otherReason}
          onChange={(e) => handleOtherReasonChange(e.target.value)}
          error={otherReasonError}
          helperText={otherReasonError ? 'Specify the reason' : undefined}
        />
      )}
    </Stack>
  );
};
