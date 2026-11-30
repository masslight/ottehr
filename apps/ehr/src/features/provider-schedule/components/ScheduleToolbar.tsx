import AddIcon from '@mui/icons-material/Add';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import {
  Autocomplete,
  Box,
  Button,
  Checkbox,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { DatePicker } from '@mui/x-date-pickers';
import { AdapterLuxon } from '@mui/x-date-pickers/AdapterLuxon';
import { LocalizationProvider } from '@mui/x-date-pickers-pro';
import { DateTime } from 'luxon';
import { ReactElement, useEffect } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { LocationSelectInput } from 'src/components/input/LocationSelectInput';
import { FIND_ROOM_LENGTHS } from '../scheduleModel';

export type ScheduleView = 'day' | 'week' | 'month';
export type ScheduleMode = 'visits' | 'hours';

export interface ScheduleOption {
  /** Practitioner id or group HealthcareService id. */
  id: string;
  name: string;
  kind: 'group' | 'provider';
}

export const HOURS_ROLE_HINT = 'Only users with the Administrator, Manager or Customer Support role can edit hours.';

interface ScheduleToolbarProps {
  locationIds: string[];
  onLocationsChange: (ids: string[]) => void;
  /** Every location in the Location list, once loaded. */
  onLocationOptionsLoaded?: (ids: string[]) => void;
  view: ScheduleView;
  onViewChange: (view: ScheduleView) => void;
  date: string;
  onDateChange: (date: string) => void;
  /** Groups first, then providers by last name; nothing ticked = all of them. */
  scheduleOptions: ScheduleOption[];
  scheduleIds: string[];
  onSchedulesChange: (ids: string[]) => void;
  /** 0 = Off; else one of FIND_ROOM_LENGTHS or the picked type's usual length. */
  fitLength: number;
  onFitChange: (length: number) => void;
  /** Active services for the Find room "Service" pick (F2). */
  fitServices: { id: string; name: string; durationMinutes?: number }[];
  fitServiceId?: string;
  onFitServiceChange: (id?: string) => void;
  mode: ScheduleMode;
  showModeSwitch: boolean;
  canEditHours: boolean;
  onModeChange: (mode: ScheduleMode) => void;
}

const dateLabel = (view: ScheduleView): string => (view === 'day' ? 'Date' : view === 'week' ? 'Week of' : 'Month');

/** Location, date with ‹ › and Today, Provider, + Visit; Day/Week/Month, Find room for, Visits/Hours (req 2, 3, 17, 25). */
export function ScheduleToolbar(props: ScheduleToolbarProps): ReactElement {
  const { view, date, onDateChange, scheduleOptions, scheduleIds, fitLength, fitServices } = props;
  const { fitServiceId, mode } = props;
  const fitService = fitServices.find((s) => s.id === fitServiceId);
  // A type whose usual length isn't a button (15, 60) gets one more, pressed, until another length is picked.
  const fitLengths =
    fitLength && !FIND_ROOM_LENGTHS.includes(fitLength) ? [...FIND_ROOM_LENGTHS, fitLength] : FIND_ROOM_LENGTHS;
  const usualNote =
    fitService?.durationMinutes && fitLength && fitLength !== fitService.durationMinutes
      ? `${fitService.name} is usually ${fitService.durationMinutes} min`
      : undefined;
  const methods = useForm<{ location: { id: string }[] }>({
    defaultValues: { location: props.locationIds.map((id) => ({ id })) },
  });
  const { onLocationsChange } = props;
  useEffect(() => {
    const subscription = methods.watch((values) =>
      onLocationsChange((values.location ?? []).flatMap((l) => (l?.id ? [l.id] : [])))
    );
    return () => subscription.unsubscribe();
  }, [methods, onLocationsChange]);

  const unit = view === 'day' ? { days: 1 } : view === 'week' ? { weeks: 1 } : { months: 1 };
  const move = (sign: 1 | -1): void =>
    onDateChange(
      DateTime.fromISO(date)
        .plus({ [Object.keys(unit)[0]]: sign })
        .toISODate()!
    );
  const pickerValue =
    view === 'week'
      ? DateTime.fromISO(date).startOf('week')
      : view === 'month'
      ? DateTime.fromISO(date).startOf('month')
      : DateTime.fromISO(date);

  const modeSwitch = (
    <ToggleButtonGroup
      size="small"
      exclusive
      value={mode}
      onChange={(_, value) => value && props.onModeChange(value)}
      aria-label="Visits or hours"
    >
      <ToggleButton value="visits" sx={{ textTransform: 'none' }}>
        Visits
      </ToggleButton>
      <ToggleButton value="hours" sx={{ textTransform: 'none' }} disabled={!props.canEditHours}>
        Hours
      </ToggleButton>
    </ToggleButtonGroup>
  );

  return (
    <FormProvider {...methods}>
      <Paper sx={{ p: 2 }}>
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} useFlexGap>
            <Box sx={{ flex: 1.4, minWidth: 220 }}>
              <LocationSelectInput
                name="location"
                label="Location"
                size="medium"
                multiple
                withSelectAll
                limitTags={3}
                onOptionsLoaded={props.onLocationOptionsLoaded}
              />
            </Box>
            <Stack direction="row" spacing={0.5} alignItems="center" sx={{ flex: 1.2, minWidth: 300 }}>
              <IconButton aria-label="Previous" onClick={() => move(-1)}>
                <ChevronLeftIcon />
              </IconButton>
              <LocalizationProvider dateAdapter={AdapterLuxon}>
                <DatePicker
                  label={dateLabel(view)}
                  value={pickerValue}
                  views={view === 'month' ? ['year', 'month'] : ['year', 'month', 'day']}
                  openTo={view === 'month' ? 'month' : 'day'}
                  format={view === 'month' ? 'LLLL yyyy' : view === 'week' ? 'LLL d, yyyy' : 'ccc, LLL d, yyyy'}
                  onChange={(value) => value?.isValid && onDateChange(value.toISODate()!)}
                  slotProps={{ textField: { sx: { flex: 1 }, inputProps: { 'aria-label': dateLabel(view) } } }}
                />
              </LocalizationProvider>
              <IconButton aria-label="Next" onClick={() => move(1)}>
                <ChevronRightIcon />
              </IconButton>
              <Button
                variant="outlined"
                sx={{ textTransform: 'none' }}
                onClick={() => onDateChange(DateTime.now().toISODate()!)}
              >
                Today
              </Button>
            </Stack>
            <Autocomplete
              multiple
              options={scheduleOptions}
              value={scheduleOptions.filter((o) => scheduleIds.includes(o.id))}
              onChange={(_, value) => props.onSchedulesChange(value.map((o) => o.id))}
              groupBy={(o) => (o.kind === 'group' ? 'Groups' : 'Providers')}
              getOptionLabel={(o) => o.name}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              disableCloseOnSelect
              limitTags={3}
              renderOption={(optionProps, option, { selected }) => {
                const { key, ...rest } = optionProps as typeof optionProps & { key: string };
                return (
                  <li key={key} {...rest}>
                    <Checkbox size="small" sx={{ mr: 1 }} checked={selected} />
                    {option.name}
                  </li>
                );
              }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Schedules"
                  placeholder={scheduleIds.length ? undefined : 'All schedules'}
                />
              )}
              sx={{ flex: 1, minWidth: 220 }}
            />
            <Link to="/visits/add" style={{ display: 'contents' }}>
              <Button
                color="primary"
                variant="contained"
                sx={{ borderRadius: 100, textTransform: 'none', fontWeight: 600, whiteSpace: 'nowrap' }}
              >
                <AddIcon />
                <Typography fontWeight="bold">Visit</Typography>
              </Button>
            </Link>
          </Stack>
          <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={view}
              onChange={(_, value) => value && props.onViewChange(value)}
              aria-label="View"
            >
              <ToggleButton value="day" sx={{ textTransform: 'none' }}>
                Day
              </ToggleButton>
              <ToggleButton value="week" sx={{ textTransform: 'none' }}>
                Week
              </ToggleButton>
              <ToggleButton value="month" sx={{ textTransform: 'none' }}>
                Month
              </ToggleButton>
            </ToggleButtonGroup>
            <Box sx={{ flex: 1 }} />
            {mode !== 'hours' && (
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography variant="body2" color="text.secondary">
                  Find room for
                </Typography>
                <TextField
                  select
                  size="small"
                  id="schedule-fit-type"
                  label="Service"
                  value={fitServiceId ?? 'any'}
                  onChange={(e) => props.onFitServiceChange(e.target.value === 'any' ? undefined : e.target.value)}
                  sx={{ minWidth: 150 }}
                >
                  <MenuItem value="any">Any</MenuItem>
                  {fitServices.map((s) => (
                    <MenuItem key={s.id} value={s.id}>
                      {s.name}
                    </MenuItem>
                  ))}
                </TextField>
                <ToggleButtonGroup
                  size="small"
                  exclusive
                  value={fitLength}
                  onChange={(_, value) => value !== null && props.onFitChange(value)}
                  aria-label="Find room for"
                >
                  <ToggleButton value={0} sx={{ textTransform: 'none' }}>
                    Off
                  </ToggleButton>
                  {fitLengths.map((len) => (
                    <ToggleButton key={len} value={len} sx={{ textTransform: 'none' }}>
                      {len}m
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
                {usualNote && (
                  <Typography variant="caption" sx={{ color: '#8D6E00' }}>
                    {usualNote}
                  </Typography>
                )}
              </Stack>
            )}
            {props.showModeSwitch &&
              (props.canEditHours ? (
                modeSwitch
              ) : (
                <Tooltip title={HOURS_ROLE_HINT}>
                  <span>{modeSwitch}</span>
                </Tooltip>
              ))}
          </Stack>
        </Stack>
      </Paper>
    </FormProvider>
  );
}
