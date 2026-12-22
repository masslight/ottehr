import { otherColors } from '@ehrTheme/colors';
import { TabContext, TabList, TabPanel } from '@mui/lab';
import {
  Box,
  Button,
  capitalize,
  Checkbox,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Tab,
  Typography,
} from '@mui/material';
import Alert, { AlertColor } from '@mui/material/Alert';
import Snackbar from '@mui/material/Snackbar';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import React, { ReactElement, useMemo } from 'react';
import { UpdateScheduleParams } from 'utils/lib/types/api/schedules';
import { APIError, isApiError } from 'utils/lib/types/errors';
import { effectiveDayRanges, MinuteRange, toScheduleTimeRanges } from 'utils/lib/utils/scheduleRanges';
import { DailySchedule, DOW, HourOfDay, ScheduleDTO } from 'utils/lib/utils/scheduleUtils';
import { ProviderWorkingHours } from '../../features/provider-schedule/components/ProviderWorkingHours';
import { useSaveProviderHoursMutation } from '../../features/provider-schedule/providerSchedule.queries';
import { hasBadRanges, mergeRanges } from '../../features/provider-schedule/scheduleModel';
import { Weekday } from '../../types/types';
import { ScheduleCapacity } from './ScheduleCapacity';
import { ScheduleOverridesComponent, UpdateOverridesInput } from './ScheduleOverridesComponent';

interface InfoForDayProps {
  day: Weekday;
  setDay: (day: Weekday) => void;
  dayOfWeek: string;
  updateItem: (event: React.FormEvent<HTMLFormElement>) => Promise<void>;
  loading: boolean;
  ownerType?: string;
}

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

export const DEFAULT_CAPACITY = 20; // default capacity

export const dayToDayCode: {
  [day: string]: 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
} = {
  Monday: 'mon',
  Tuesday: 'tue',
  Wednesday: 'wed',
  Thursday: 'thu',
  Friday: 'fri',
  Saturday: 'sat',
  Sunday: 'sun',
};

export const allWorkingDays = ['sun', 'sat', 'fri', 'mon', 'tue', 'wed', 'thu'];
export function getTimeFromString(time: string): number {
  const timeHour = time.substring(0, 2);
  return Number(timeHour);
}

function InfoForDay({ day, setDay, updateItem, loading, ownerType }: InfoForDayProps): ReactElement {
  const [open, setOpen] = React.useState<number>(day.open);
  const [openingBuffer, setOpeningBuffer] = React.useState<number>(day.openingBuffer);
  const [close, setClose] = React.useState<number>(day.close ?? 24);
  const [closingBuffer, setClosingBuffer] = React.useState<number>(day.closingBuffer);
  const [workingDay, setWorkingDay] = React.useState<boolean>(day.workingDay);

  const timeMenuItems = useMemo(
    () =>
      Array.from({ length: 24 }, (_, i) => (
        <MenuItem key={i} value={i}>
          {i % 12 || 12} {i < 12 ? 'AM' : 'PM'}
        </MenuItem>
      )),
    []
  );

  function createOpenCloseSelectField(type: 'Open' | 'Close', day: Weekday): ReactElement {
    const typeLowercase = type.toLocaleLowerCase();
    return (
      <FormControl sx={{ marginRight: 2 }}>
        <InputLabel id={`${typeLowercase}-label`}>{type}</InputLabel>
        <Select
          labelId={`${typeLowercase}-label`}
          id={typeLowercase}
          value={type === 'Open' ? open : close}
          label={type}
          disabled={!workingDay}
          onChange={(newTime) => {
            const updatedTime = Number(newTime.target.value);
            if (type === 'Open') {
              setOpen(updatedTime);
              setDay({ ...day, open: updatedTime as HourOfDay });
            } else if (type === 'Close') {
              setClose(updatedTime);
              // `close` can be 24 (midnight-next-day) for 24/7 schedules; the
              // Close menu offers it explicitly. Canonical ScheduleDay.close
              // is typed `HourOfDay | 24`, so the cast must allow 24 or we
              // type-launder away a legitimate value downstream.
              setDay({ ...day, close: updatedTime as HourOfDay | 24 });
            }
          }}
          sx={{
            width: 200,
            maxWidth: '100%',
            flexShrink: 1,
          }}
          MenuProps={{
            PaperProps: {
              sx: {
                '& .MuiMenuItem-root:hover': {
                  backgroundColor: otherColors.selectMenuHover,
                },
              },
            },
          }}
        >
          {type === 'Open' && <MenuItem value={0}>12 AM</MenuItem>}
          {timeMenuItems}
          {type === 'Close' && <MenuItem value={24}>12 AM</MenuItem>}
        </Select>
      </FormControl>
    );
  }

  function createOpenCloseBufferSelectField(type: 'Open' | 'Close', day: Weekday): ReactElement {
    const typeVerb = type === 'Close' ? 'Closing' : 'Opening';
    const typeLowercase = typeVerb.toLocaleLowerCase();
    const bufferValue = type === 'Open' ? openingBuffer ?? '' : closingBuffer ?? '';

    return (
      <FormControl sx={{ marginRight: 2 }}>
        <InputLabel id={`${typeLowercase}-buffer-label`}>{typeVerb} Buffer</InputLabel>
        <Select
          labelId={`${typeLowercase}-buffer-label`}
          id={`${typeLowercase}-buffer`}
          value={bufferValue}
          defaultValue={bufferValue}
          label={`${typeVerb} Buffer`}
          disabled={!workingDay}
          onChange={(newNumber) => {
            const updatedNumber = Number(newNumber.target.value);
            if (type === 'Open') {
              setOpeningBuffer(updatedNumber);
              setDay({ ...day, openingBuffer: updatedNumber });
            } else if (type === 'Close') {
              setClosingBuffer(updatedNumber);
              setDay({ ...day, closingBuffer: updatedNumber });
            }
          }}
          sx={{
            width: 200,
            maxWidth: '100%',
            flexShrink: 1,
          }}
          MenuProps={{
            PaperProps: {
              sx: {
                '& .MuiMenuItem-root:hover': {
                  backgroundColor: otherColors.selectMenuHover,
                },
              },
            },
          }}
        >
          <MenuItem value={0}>0 mins</MenuItem>
          <MenuItem value={15}>15 mins</MenuItem>
          <MenuItem value={30}>30 mins</MenuItem>
          <MenuItem value={60}>60 mins</MenuItem>
          <MenuItem value={90}>90 mins</MenuItem>
        </Select>
      </FormControl>
    );
  }

  return (
    <Box>
      <>
        {/* Working Hours */}
        <Typography variant="h4" color="primary.dark" marginBottom={3} marginTop={-1}>
          Working Hours
        </Typography>

        {/* Working Hours Form */}

        <Box sx={{ display: 'flex', flexDirection: 'row' }} alignItems="center">
          {/* Checkbox */}
          <FormControlLabel
            control={
              <Checkbox
                checked={workingDay}
                onChange={(event) => {
                  setDay({ ...day, workingDay: event.target.checked });
                  setWorkingDay(event.target.checked);
                }}
              />
            }
            label="Working Day"
          />

          {createOpenCloseSelectField('Open', day)}
          {createOpenCloseBufferSelectField('Open', day)}

          {createOpenCloseSelectField('Close', day)}
          {createOpenCloseBufferSelectField('Close', day)}
        </Box>

        {/* Capacity */}
        <form onSubmit={updateItem}>
          {workingDay && (
            <Box>
              <Box sx={{ display: 'inline-flex', alignItems: 'center' }} marginBottom={3} marginTop={6}>
                <Typography variant="h4" color="primary.dark">
                  Capacity
                </Typography>
              </Box>

              <ScheduleCapacity
                day={day}
                // ScheduleCapacity's setDay surfaces a Day-shaped update
                // (capacity edits only touch hours; it doesn't know about
                // workingDay). Merge with the current `day` (Weekday) to
                // preserve workingDay before forwarding to the parent's
                // Weekday-typed setDay.
                setDay={(d) => setDay({ ...day, ...d })}
                openingHour={open}
                closingHour={close}
                openingBuffer={openingBuffer}
                closingBuffer={closingBuffer}
                ownerType={ownerType}
              />
            </Box>
          )}
          {/* save changes and cancel buttons */}
          <Box marginTop={3} display="flex" flexDirection="row">
            <Button
              variant="contained"
              sx={{
                borderRadius: '50px',
                textTransform: 'none',
                height: 36,
                fontWeight: 'bold',
              }}
              type="submit"
              loading={loading}
            >
              Save Changes
            </Button>
          </Box>
        </form>
      </>
    </Box>
  );
}

interface ScheduleProps {
  item: ScheduleDTO;
  id: string;
  loading: boolean;
  update: (scheduleData: UpdateScheduleParams) => Promise<void>;
  hideOverrides?: boolean;
}

export default function ScheduleComponent({
  item,
  update,
  loading,
  hideOverrides = false,
}: ScheduleProps): ReactElement {
  const today = DateTime.now().toLocaleString({ weekday: 'long' }).toLowerCase();
  const [dayOfWeek, setDayOfWeek] = React.useState(today);
  const [days, setDays] = React.useState<DailySchedule | undefined>(item.schema.schedule);
  // A provider's Working Hours edited this session, by weekday, kept across weekday buttons and saved together
  // with the overrides by the tab's one Save Changes.
  const isProvider = item.owner.type === 'PractitionerRole';
  const [weekEdits, setWeekEdits] = React.useState<Partial<Record<DOW, MinuteRange[]>>>({});
  const saveHours = useSaveProviderHoursMutation();
  // Reconcile local `days` when the upstream `item` changes (e.g., after a
  // refetch). Without this, the tab UI keeps showing the value captured at
  // mount and divergence between server truth and rendered state is invisible
  // until the page is reloaded.
  React.useEffect(() => {
    setDays(item.schema.schedule);
    setWeekEdits({});
  }, [item.schema.schedule]);
  const [toastMessage, setToastMessage] = React.useState<string | undefined>(undefined);
  const [toastType, setToastType] = React.useState<AlertColor | undefined>(undefined);
  const [snackbarOpen, setSnackbarOpen] = React.useState<boolean>(false);
  const [savingOverrides, setSavingOverrides] = React.useState<boolean>(false);

  const handleTabChange = (event: React.SyntheticEvent, newDayOfWeek: string): void => {
    setDayOfWeek(newDayOfWeek);
  };

  const handleScheduleUpdate = async (event: any): Promise<void> => {
    event.preventDefault();
    //console.log('handling update', event.target, new FormData(event.target), days);
    await update({ scheduleId: item.id, schedule: days });
  };

  const saveOverrides = async (overrides: UpdateOverridesInput): Promise<void> => {
    setSavingOverrides(true);
    console.log('handling overrides', overrides);
    try {
      // A provider's edited weekdays go first, in one call; if that fails nothing else is saved.
      if (isProvider && Object.keys(weekEdits).length > 0) {
        try {
          await saveHours.mutateAsync({
            action: 'set-normal-week',
            scheduleId: item.id,
            week: Object.fromEntries(
              Object.entries(weekEdits).map(([dow, ranges]) => [dow, toScheduleTimeRanges(mergeRanges(ranges))])
            ),
          });
        } catch (error) {
          enqueueSnackbar(
            isApiError(error)
              ? (error as APIError).message
              : 'Something went wrong! Schedule changes could not be saved.',
            { variant: 'error' }
          );
          return;
        }
      }
      await update({ scheduleId: item.id, ...overrides });
    } finally {
      setSavingOverrides(false);
    }
  };

  // Save Changes stopped by bad times: stay on the weekday shown if it has them, else go to the first that does.
  const showBadWeekday = (): void => {
    const isBad = (day: string): boolean => {
      const ranges = weekEdits[day as DOW];
      return !!ranges && hasBadRanges(ranges);
    };
    if (isBad(dayOfWeek)) return;
    const firstBad = WEEKDAYS.find(isBad);
    if (firstBad) setDayOfWeek(firstBad);
  };

  const handleSnackBarClose = (): void => {
    setSnackbarOpen(false);
  };

  return (
    <>
      <TabContext value={dayOfWeek}>
        {/* seven buttons, one for each day of the week */}
        <Paper>
          <Box paddingTop={1}>
            <Box marginX={3} marginTop={2}>
              <TabList
                TabIndicatorProps={{ style: { backgroundColor: 'transparent' } }}
                sx={{
                  '& .MuiButtonBase-root': {
                    '&:first-of-type': {
                      borderTopLeftRadius: '8px',
                      borderBottomLeftRadius: '8px',
                      borderLeft: '1px solid #2169F5',
                    },

                    '&:last-child': {
                      borderTopRightRadius: '8px',
                      borderBottomRightRadius: '8px',
                    },
                  },
                }}
                onChange={handleTabChange}
                aria-label="Weekdays for the schedule"
              >
                {WEEKDAYS.map((day) => (
                  <Tab
                    sx={{
                      textTransform: 'none',
                      borderRight: '1px solid #2169F5',
                      borderTop: '1px solid #2169F5',
                      borderBottom: '1px solid #2169F5',
                      color: '#2169F5',
                      width: 'fit-content',
                      height: '36px',
                      minHeight: '36px',
                      fontWeight: 500,
                      '&.Mui-selected': {
                        color: '#FFFFFF',
                        background: '#2169F5',
                      },
                    }}
                    label={capitalize(day)}
                    value={day}
                    key={day}
                  ></Tab>
                ))}
              </TabList>
            </Box>
            {days &&
              Object.keys(days).map((day) => (
                <TabPanel value={day} key={day}>
                  {isProvider ? (
                    <ProviderWorkingHours
                      ranges={
                        weekEdits[day as DOW] ??
                        (days[day as DOW].workingDay ? effectiveDayRanges(days[day as DOW]) : [])
                      }
                      onChange={(ranges) => setWeekEdits((prev) => ({ ...prev, [day as DOW]: ranges }))}
                    />
                  ) : (
                    <InfoForDay
                      day={days[day as DOW]}
                      setDay={(dayTemp: Weekday) => {
                        setDays((prev) => {
                          if (!prev) return prev;
                          return {
                            ...prev,
                            [day as DOW]: {
                              ...dayTemp,
                              open: dayTemp.open as HourOfDay,
                              // ScheduleDay.close is `HourOfDay | 24`; cast
                              // must allow 24 so midnight-close persists.
                              close: dayTemp.close as HourOfDay | 24,
                            },
                          };
                        });
                      }}
                      dayOfWeek={dayOfWeek}
                      updateItem={handleScheduleUpdate}
                      loading={loading}
                      ownerType={item.owner.type}
                    ></InfoForDay>
                  )}
                </TabPanel>
              ))}
          </Box>
        </Paper>
        <Snackbar
          // anchorOrigin={{ vertical: snackbarOpen.vertical, horizontal: snackbarOpen.horizontal }}
          open={snackbarOpen}
          // autoHideDuration={6000}
          onClose={handleSnackBarClose}
          message={toastMessage}
        >
          <Alert onClose={handleSnackBarClose} severity={toastType} sx={{ width: '100%' }}>
            {toastMessage}
          </Alert>
        </Snackbar>
      </TabContext>
      {!hideOverrides && (
        <ScheduleOverridesComponent
          loading={savingOverrides}
          model={item.schema}
          dayOfWeek={dayOfWeek}
          update={saveOverrides}
          setToastMessage={setToastMessage}
          setToastType={setToastType}
          setSnackbarOpen={setSnackbarOpen}
          ownerType={item.owner.type}
          badWorkingHours={isProvider && Object.values(weekEdits).some(hasBadRanges)}
          onBadWorkingHours={showBadWeekday}
          hoursChanged={Object.keys(weekEdits).length > 0}
        />
      )}
    </>
  );
}
