import CloseIcon from '@mui/icons-material/Close';
import { Box, Button, IconButton, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { ReactElement } from 'react';
import { MinuteRange } from 'utils/lib/utils/scheduleRanges';
import { formatTimeOption, STEP } from '../scheduleModel';

const TIME_OPTIONS = Array.from({ length: (24 * 60) / STEP + 1 }, (_, i) => i * STEP);

/** A new stretch after the last one (or 8:30–10:30 on an empty day). */
export const nextRange = (ranges: MinuteRange[]): MinuteRange => {
  const last = ranges[ranges.length - 1];
  const start = last ? Math.min(last.end + 60, 22 * 60) : 8 * 60 + 30;
  return { start, end: Math.min(start + 120, 24 * 60) };
};

interface HoursRangesEditorProps {
  ranges: MinuteRange[];
  onChange: (ranges: MinuteRange[]) => void;
  /** Label of the add button: "+ Add hours" (day editor, Admin) or "+ Hours" (week editor). */
  addLabel?: string;
  /** Shows "Not working" next to the add button when the day has hours. */
  onNotWorking?: () => void;
  extraActions?: ReactElement | false;
  dense?: boolean;
  disabled?: boolean;
}

/** Start–end rows in 10-minute steps, "+ Add hours" and ✕ per row (req 27, 36). */
export function HoursRangesEditor({
  ranges,
  onChange,
  addLabel = '+ Add hours',
  onNotWorking,
  extraActions,
  dense,
  disabled,
}: HoursRangesEditorProps): ReactElement {
  const update = (index: number, field: keyof MinuteRange, value: number): void =>
    onChange(ranges.map((r, i) => (i === index ? { ...r, [field]: value } : r)));

  const select = (index: number, field: keyof MinuteRange, label: string): ReactElement => (
    <TextField
      select
      size="small"
      label={dense ? undefined : label}
      value={ranges[index][field]}
      onChange={(e) => update(index, field, Number(e.target.value))}
      disabled={disabled}
      inputProps={{ 'aria-label': label }}
      SelectProps={{ MenuProps: { PaperProps: { sx: { maxHeight: 320 } } } }}
      sx={{ minWidth: dense ? 116 : 140 }}
    >
      {TIME_OPTIONS.map((m) => (
        <MenuItem key={m} value={m}>
          {formatTimeOption(m)}
        </MenuItem>
      ))}
    </TextField>
  );

  return (
    <Stack spacing={1}>
      {ranges.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          Not working
        </Typography>
      )}
      {ranges.map((_, i) => (
        <Stack key={i} direction="row" spacing={1} alignItems="center">
          {select(i, 'start', 'Start')}
          <Typography variant="body2">to</Typography>
          {select(i, 'end', 'End')}
          <IconButton
            aria-label="Remove these hours"
            size="small"
            disabled={disabled}
            onClick={() => onChange(ranges.filter((__, j) => j !== i))}
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </Stack>
      ))}
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        <Button
          size="small"
          sx={{ textTransform: 'none' }}
          disabled={disabled}
          onClick={() => onChange([...ranges, nextRange(ranges)])}
        >
          {addLabel}
        </Button>
        {onNotWorking && ranges.length > 0 && (
          <Button size="small" sx={{ textTransform: 'none' }} disabled={disabled} onClick={onNotWorking}>
            Not working
          </Button>
        )}
        {extraActions}
      </Box>
    </Stack>
  );
}
