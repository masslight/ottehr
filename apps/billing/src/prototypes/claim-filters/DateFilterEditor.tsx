import { Box, Stack, Typography } from '@mui/material';
import { AdapterLuxon } from '@mui/x-date-pickers/AdapterLuxon';
import {
  DateCalendar,
  DateField,
  DateRange,
  DateRangeCalendar,
  LocalizationProvider,
  MultiInputDateRangeField,
} from '@mui/x-date-pickers-pro';
import { DateTime } from 'luxon';
import { ReactElement, useEffect, useState } from 'react';
import { DISPLAY_DATE_FORMAT } from 'utils/lib/utils/dateUtils';
import { ConditionToggle } from './ConditionToggle';
import { DATE_CONDITIONS, DateCondition, FilterDef } from './filterCatalog';
import { DateFilterValue } from './filterValues';
import { useFocusOnMount } from './useFocusOnMount';

const parseIso = (iso: string): DateTime | null => {
  const date = iso ? DateTime.fromISO(iso) : null;
  return date?.isValid ? date : null;
};

const toIso = (date: DateTime | null): string => (date?.isValid ? date.toISODate() ?? '' : '');

// A half-typed date reaches us as an invalid DateTime; the calendars only take whole ones.
const whole = (date: DateTime | null): DateTime | null => (date?.isValid ? date : null);

// The calendars are 320px wide by default; the popover gives them exactly that, less its padding.
const CALENDAR_SX = {
  width: '100%',
  height: 'auto',
  maxHeight: 'none',
  '& .MuiPickersCalendarHeader-root': { mt: 0.5, mb: 0.5, px: 1 },
  '& .MuiDayCalendar-slideTransition': { minHeight: 232 },
  '& .MuiDateRangeCalendar-monthContainer': { width: '100%' },
} as const;

interface DateFilterEditorProps {
  def: FilterDef;
  value: DateFilterValue;
  onChange: (value: DateFilterValue) => void;
}

// Editor for a Date filter: on / before / after take one date, between takes From and To. Each is a
// typed field over the matching stock calendar, so a date can be typed or clicked.
export function DateFilterEditor({ def, value, onChange }: DateFilterEditorProps): ReactElement {
  // What the pickers hold, half-typed dates included. The filter value only ever gets whole dates.
  const [range, setRange] = useState<DateRange<DateTime>>([parseIso(value.from), parseIso(value.to)]);
  const isBetween = value.condition === 'between';
  const inputRef = useFocusOnMount();

  // Switching to or from "between" swaps the fields; carry the keyboard over to the new first one.
  useEffect(() => {
    inputRef.current?.focus();
  }, [isBetween, inputRef]);

  const update = (next: DateRange<DateTime>, condition: DateCondition = value.condition): void => {
    setRange(next);
    onChange({
      kind: 'date',
      condition,
      from: toIso(next[0]),
      to: condition === 'between' ? toIso(next[1]) : '',
    });
  };

  const incomplete = isBetween && Boolean(value.from) !== Boolean(value.to);

  return (
    <LocalizationProvider dateAdapter={AdapterLuxon}>
      <Stack spacing={1.5}>
        <ConditionToggle
          label={`${def.label} condition`}
          value={value.condition}
          options={DATE_CONDITIONS}
          onChange={(condition) => update(range, condition)}
        />

        {isBetween ? (
          <>
            <MultiInputDateRangeField
              value={range}
              onChange={(next) => update(next)}
              format={DISPLAY_DATE_FORMAT}
              slotProps={{
                textField: ({ position }) => ({
                  size: 'small',
                  label: position === 'start' ? 'From' : 'To',
                  inputRef: position === 'start' ? inputRef : undefined,
                }),
              }}
            />
            <Box sx={{ mx: -1 }}>
              <DateRangeCalendar
                calendars={1}
                value={[whole(range[0]), whole(range[1])]}
                onChange={(next) => update(next)}
                sx={CALENDAR_SX}
              />
            </Box>
          </>
        ) : (
          <>
            <DateField
              inputRef={inputRef}
              fullWidth
              size="small"
              label="Date"
              value={range[0]}
              onChange={(next) => update([next, range[1]])}
              format={DISPLAY_DATE_FORMAT}
            />
            <Box sx={{ mx: -1 }}>
              <DateCalendar value={whole(range[0])} onChange={(next) => update([next, range[1]])} sx={CALENDAR_SX} />
            </Box>
          </>
        )}

        {incomplete && (
          <Typography variant="caption" color="text.secondary">
            Choose both a From and a To date.
          </Typography>
        )}
      </Stack>
    </LocalizationProvider>
  );
}
