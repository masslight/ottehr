import { Box, Stack, Typography } from '@mui/material';
import { AdapterLuxon } from '@mui/x-date-pickers/AdapterLuxon';
import { DateCalendar } from '@mui/x-date-pickers/DateCalendar';
import { DateField } from '@mui/x-date-pickers/DateField';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { DateTime } from 'luxon';
import { KeyboardEvent, ReactElement, useEffect, useState } from 'react';
import { RangeCalendar } from 'ui-components/lib/components/RangeCalendar';
import { ClaimDateFilterOp } from 'utils/lib/types/data/billing/claim-filters.schemas';
import { DISPLAY_DATE_FORMAT } from 'utils/lib/utils/dateUtils';
import { ConditionToggle } from './ConditionToggle';
import { DATE_OPS, FilterDef } from './filterCatalog';
import { DateFilterValue, isFilterApplicable } from './filterValues';
import { useFocusOnMount } from './useFocusOnMount';

type DateRange = [from: DateTime | null, to: DateTime | null];

const parseIso = (iso: string): DateTime | null => {
  const date = iso ? DateTime.fromISO(iso) : null;
  return date?.isValid ? date : null;
};

// A half-typed date reaches us as an invalid DateTime, or as a valid one in the year 0002 or 0202 while
// "2026" is being typed. Only whole dates go to the calendars and the filter.
const MIN_YEAR = 1900;
const whole = (date: DateTime | null): DateTime | null => (date?.isValid && date.year >= MIN_YEAR ? date : null);

const toIso = (date: DateTime | null): string => whole(date)?.toISODate() ?? '';

// The calendars are 320px wide by default; the popover gives them exactly that, less its padding.
const CALENDAR_SX = {
  mx: -1,
  '& .MuiDateCalendar-root': { width: '100%', height: 'auto', maxHeight: 'none' },
  '& .MuiPickersCalendarHeader-root': { mt: 0.5, mb: 0.5, px: 1 },
  '& .MuiDayCalendar-slideTransition': { minHeight: 232 },
} as const;

interface DateFilterEditorProps {
  def: FilterDef;
  value: DateFilterValue;
  onChange: (value: DateFilterValue) => void;
  // Enter, pressed in a date field.
  onSubmit: () => void;
}

// Editor for a Date filter: on / before / after take one date, between takes From and To. Each is a
// typed field over a calendar, so a date can be typed or clicked.
export function DateFilterEditor({ def, value, onChange, onSubmit }: DateFilterEditorProps): ReactElement {
  // What the fields hold, half-typed dates included. The filter value only ever gets whole dates.
  const [range, setRange] = useState<DateRange>([parseIso(value.from), parseIso(value.to)]);
  const isBetween = value.op === 'between';
  const inputRef = useFocusOnMount();

  // Switching to or from "between" swaps the fields; carry the keyboard over to the new first one.
  useEffect(() => {
    inputRef.current?.focus();
  }, [isBetween, inputRef]);

  const update = (next: DateRange, op: ClaimDateFilterOp = value.op): void => {
    setRange(next);
    onChange({ kind: 'date', op, from: toIso(next[0]), to: op === 'between' ? toIso(next[1]) : '' });
  };

  const submitOnEnter = (event: KeyboardEvent): void => {
    if (event.key === 'Enter') onSubmit();
  };

  return (
    <LocalizationProvider dateAdapter={AdapterLuxon}>
      <Stack spacing={1.5}>
        <ConditionToggle
          label={`${def.label} condition`}
          value={value.op}
          options={DATE_OPS}
          onChange={(op) => update(range, op)}
        />

        {isBetween ? (
          <>
            <Stack direction="row" spacing={1}>
              <DateField
                inputRef={inputRef}
                fullWidth
                size="small"
                label="From"
                value={range[0]}
                onChange={(next) => update([next, range[1]])}
                onKeyDown={submitOnEnter}
                format={DISPLAY_DATE_FORMAT}
              />
              <DateField
                fullWidth
                size="small"
                label="To"
                value={range[1]}
                onChange={(next) => update([range[0], next])}
                onKeyDown={submitOnEnter}
                format={DISPLAY_DATE_FORMAT}
              />
            </Stack>
            <Box sx={CALENDAR_SX}>
              <RangeCalendar
                value={[whole(range[0]), whole(range[1])]}
                rangeMode
                onComplete={(from, to) => update([from, to])}
              />
            </Box>
            <Typography variant="caption" color={isFilterApplicable(value) ? 'text.secondary' : 'error'}>
              {isFilterApplicable(value)
                ? 'Both dates count. Leave one empty for an open-ended range.'
                : 'The To date is before the From date.'}
            </Typography>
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
              onKeyDown={submitOnEnter}
              format={DISPLAY_DATE_FORMAT}
            />
            <Box sx={CALENDAR_SX}>
              <DateCalendar value={whole(range[0])} onChange={(next) => update([next, range[1]])} />
            </Box>
          </>
        )}
      </Stack>
    </LocalizationProvider>
  );
}
