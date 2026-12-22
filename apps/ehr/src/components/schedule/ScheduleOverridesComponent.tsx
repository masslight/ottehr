import DeleteIcon from '@mui/icons-material/Delete';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import {
  Alert,
  AlertColor,
  Box,
  Button,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { DateTime } from 'luxon';
import React, { Fragment, ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import {
  effectiveDayRanges,
  makeProviderOverrideDay,
  MinuteRange,
  parseRangeTime,
  sameRanges,
} from 'utils/lib/utils/scheduleRanges';
import { HourOfDay, ScheduleExtension, ScheduleOverrideDay, ScheduleOverrides } from 'utils/lib/utils/scheduleUtils';
import { HoursRangesEditor } from '../../features/provider-schedule/components/HoursRangesEditor';
import { BAD_TIMES_DETAIL, hasBadRanges, mergeRanges } from '../../features/provider-schedule/scheduleModel';
import {
  BlankButton,
  DateTimeBlank,
  Sentence,
} from '../../features/visits/in-person/components/procedures/narrative/InlineBlanks';
import { datesCompareFn, OVERRIDE_DATE_FORMAT } from '../../helpers/formatDateTime';
import { Closure, ClosureType, Day, DOW } from '../../types/types';
import DateSearch from '../DateSearch';
import OfficeClosures from './OfficeClosures';
import { ScheduleCapacity } from './ScheduleCapacity';
import ScheduleOverridesDialog from './ScheduleOverridesDialog';

export interface UpdateOverridesInput {
  scheduleOverrides: ScheduleOverrides;
  closures: Closure[];
}

/** The most days one provider override line may cover. */
export const MAX_OVERRIDE_RANGE_DAYS = 366;
const BAD_TIMES_MESSAGE = `Check the times. ${BAD_TIMES_DETAIL}`;
const MISSING_DATE_MESSAGE = 'Please select a date for each schedule override';

/** "Monday", "Monday and Wednesday", "Monday, Wednesday and Friday". */
const formatList = (items: string[]): string =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/** Next to "Save Changes" when bad times or override problems stopped it. */
export const fixToSaveText = (weekdays: string[], overrides: boolean): string =>
  weekdays.length > 0
    ? `Fix the times on ${formatList([...weekdays, ...(overrides ? ['the overrides'] : [])])} to save.`
    : 'Fix the overrides to save.';

/** Which date fields of a line are outlined in red. */
interface DateMarks {
  start?: boolean;
  end?: boolean;
}

/** One kind of override problem: its warning, the lines' date fields it outlines, and whether it's a missing date. */
interface OverrideProblem {
  message: string;
  marks: Record<number, DateMarks>;
  missingDate?: boolean;
}

/**
 * One line of a provider's overrides: a date, or a run of dates from `start` to `end` with the same hours.
 * Storage stays one override per date; a line writes its hours to every date it covers.
 */
interface OverrideLine {
  /** Stable React key: a line keeps its row while its date is typed. */
  id: number;
  /** Override key (M/d/yyyy); '' until a date is picked. */
  start: string;
  /** Last date of a range line (M/d/yyyy; '' until picked). Unset on a one-day line. */
  end?: string;
  day: ScheduleOverrideDay;
}

let nextLineId = 0;

const toKey = (date: DateTime): string => date.toFormat(OVERRIDE_DATE_FORMAT);
const fromKey = (key: string): DateTime => DateTime.fromFormat(key, OVERRIDE_DATE_FORMAT);

/** Calendar days a line covers (1 for a one-day line); NaN while a date is missing. */
const lineLength = (line: OverrideLine): number =>
  line.end === undefined ? 1 : fromKey(line.end).diff(fromKey(line.start), 'days').days + 1;

/** The dates a line covers, start to end inclusive. */
const lineDates = (line: OverrideLine): string[] => {
  const start = fromKey(line.start);
  const end = line.end ? fromKey(line.end) : start;
  const out: string[] = [];
  for (let d = start; d.isValid && end.isValid && d <= end; d = d.plus({ days: 1 })) out.push(toKey(d));
  return out;
};

/** Stored overrides as lines: consecutive dates with identical hours read as one "From … to …" line. */
const linesFromOverrides = (overrides: ScheduleOverrides | undefined): OverrideLine[] => {
  const lines: OverrideLine[] = [];
  for (const key of Object.keys(overrides ?? {}).sort(datesCompareFn(OVERRIDE_DATE_FORMAT))) {
    const day = overrides![key];
    const last = lines[lines.length - 1];
    if (
      last &&
      toKey(fromKey(last.end ?? last.start).plus({ days: 1 })) === key &&
      sameRanges(effectiveDayRanges(last.day), effectiveDayRanges(day))
    ) {
      last.end = key;
    } else {
      lines.push({ id: nextLineId++, start: key, day });
    }
  }
  return lines;
};

/** By start date; a line whose date isn't picked yet comes last. */
const byStartDate = (a: OverrideLine, b: OverrideLine): number => {
  const [startA, startB] = [fromKey(a.start), fromKey(b.start)];
  if (!startA.isValid || !startB.isValid) return Number(!startA.isValid) - Number(!startB.isValid);
  return startA.toMillis() - startB.toMillis();
};
interface ScheduleOverridesProps {
  model: ScheduleExtension;
  dayOfWeek: string;
  loading: boolean;
  update: (data: UpdateOverridesInput) => Promise<void>;
  setToastMessage: React.Dispatch<React.SetStateAction<string | undefined>>;
  setToastType: React.Dispatch<React.SetStateAction<AlertColor | undefined>>;
  setSnackbarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  ownerType?: string;
  /** Changed provider weekdays with bad times, Monday to Sunday ("Monday"): Save Changes saves nothing until fixed. */
  badWeekdays?: string[];
  /** Save Changes was stopped by `badWeekdays`: show the admin a weekday with bad times. */
  onBadWorkingHours?: () => void;
  /** A provider's Working Hours were changed this session, so Save Changes has something to save. */
  hoursChanged?: boolean;
}

export function ScheduleOverridesComponent({
  model,
  loading,
  update,
  setToastMessage,
  setToastType,
  setSnackbarOpen,
  ownerType,
  badWeekdays = [],
  onBadWorkingHours,
  hoursChanged,
}: ScheduleOverridesProps): ReactElement {
  const [isScheduleOverridesDialogOpen, setIsScheduleOverridesDialogOpen] = useState<boolean>(false);
  const [overridesOpen, setOverridesOpen] = React.useState<{ [index: string]: boolean }>({});
  const [overrides, setOverrides] = React.useState<ScheduleOverrides | undefined>(model.scheduleOverrides);
  const [closures, setClosures] = React.useState<Closure[] | undefined>(model.closures ?? []);
  // Provider schedules use the start–end rows of Edit hours (10-minute steps), no whole hours or capacity (req 36),
  // edited as lines that may cover a date range, and no Closed Dates (a day off is an override with no hours).
  const isProvider = ownerType === 'PractitionerRole';
  const [lines, setLines] = React.useState<OverrideLine[]>(() => linesFromOverrides(model.scheduleOverrides));
  const providerDay = (ranges: MinuteRange[]): ScheduleOverrideDay => makeProviderOverrideDay(mergeRanges(ranges));
  // The rows as typed, including one whose end isn't after its start yet (checked on save).
  const rowsOf = (day: ScheduleOverrideDay): MinuteRange[] =>
    day.ranges?.map((r) => ({ start: parseRangeTime(r.start) ?? 0, end: parseRangeTime(r.end) ?? 0 })) ??
    effectiveDayRanges(day);

  const sectionRef = useRef<HTMLDivElement>(null);
  // A missing date is outlined once "Save Changes" or "+ override" is clicked, and its warning shows once
  // "Save Changes" is, so a new line isn't red before the admin picks a date.
  const [missingDateOutlined, setMissingDateOutlined] = useState(false);
  const [missingDateWarned, setMissingDateWarned] = useState(false);
  // "Save Changes" was stopped by a problem, or clicked with nothing to save.
  const [saveStopped, setSaveStopped] = useState(false);
  const [nothingToSave, setNothingToSave] = useState(false);

  useEffect(() => {
    setOverrides(model.scheduleOverrides);
    setLines(linesFromOverrides(model.scheduleOverrides));
    setClosures(model.closures ?? []);
    setMissingDateOutlined(false);
    setMissingDateWarned(false);
    setSaveStopped(false);
    setNothingToSave(false);
  }, [model]);

  const setToastWarning = (message: string): void => {
    setToastMessage(message);
    setToastType('warning');
    setSnackbarOpen(true);
  };

  const timeMenuItems = useMemo(
    () =>
      Array.from({ length: 24 }, (_, i) => (
        <MenuItem key={i} value={i}>
          {i % 12 || 12} {i < 12 ? 'AM' : 'PM'}
        </MenuItem>
      )),
    []
  );

  // Moving an override to another date starts it from that weekday's normal hours.
  const changeDate = (dateString: string, date: DateTime | null): void => {
    const overridesTemp = { ...overrides };
    // A year still being typed ("2" on the way to "2026") is a valid date to the picker; wait for the whole year,
    // because a new key remounts the row and the rest of the typing would be lost.
    const dateFormatted = date?.isValid && date.year >= 1900 ? date.toLocaleString(DateTime.DATE_SHORT) : undefined;
    if (dateFormatted) {
      const schedule = model.schedule;
      const currentDayOfWeek = date?.toFormat('cccc').toLowerCase() as DOW;
      const currentDayInfo = currentDayOfWeek && schedule?.[currentDayOfWeek as DOW];
      if (currentDayInfo) {
        overridesTemp[dateFormatted] = {
          open: currentDayInfo.open,
          close: currentDayInfo.close,
          openingBuffer: currentDayInfo.openingBuffer,
          closingBuffer: currentDayInfo.closingBuffer,
          hours: currentDayInfo.hours || [],
        };
      } else {
        overridesTemp[dateFormatted] = overridesTemp[dateString];
      }
      delete overridesTemp[dateString];
    }
    setOverrides(overridesTemp);
  };

  const removeOverride = (dateString: string): void => {
    const overridesTemp = { ...overrides };
    delete overridesTemp[dateString];
    setOverrides(overridesTemp);
  };

  const addOverride = (): void => {
    const overridesTemp = { ...overrides };
    if (overridesTemp['override-new']) {
      setToastWarning('Pick a date for the new override first');
    } else {
      overridesTemp['override-new'] = {
        open: 8,
        close: 17,
        openingBuffer: 0,
        closingBuffer: 0,
        hours: [],
      };
    }
    setOverrides(overridesTemp);
  };

  const sortedDates = Object.keys(overrides ?? {}).sort(datesCompareFn(OVERRIDE_DATE_FORMAT));

  // ── Provider override lines ──────────────────────────────────────────────
  const updateLine = (id: number, change: Partial<OverrideLine>): void =>
    setLines((prev) => prev.map((line) => (line.id === id ? { ...line, ...change } : line)));
  const removeLine = (id: number): void => setLines((prev) => prev.filter((line) => line.id !== id));
  const addLine = (): void => {
    if (lines.some((line) => !line.start)) {
      setMissingDateOutlined(true);
      setToastWarning('Pick a date for the new override first');
    } else setLines([...lines, { id: nextLineId++, start: '', day: providerDay([]) }]);
  };
  // Moving a one-day override to another date starts it from that weekday's normal hours; a range line keeps
  // its hours and covers its new dates.
  const changeLineDate = (line: OverrideLine, field: 'start' | 'end', date: DateTime | null): void => {
    // A year still being typed ("2" on the way to "2026") is a valid date to the picker; wait for the whole year.
    if (!date?.isValid || date.year < 1900) return;
    const change: Partial<OverrideLine> = { [field]: toKey(date) };
    if (field === 'start' && line.end === undefined) {
      const normal = model.schedule?.[date.toFormat('cccc').toLowerCase() as DOW];
      change.day = providerDay(normal?.workingDay ? effectiveDayRanges(normal) : []);
    }
    updateLine(line.id, change);
  };

  // Every override problem, in the order the warning names them; checked on every edit.
  const overrideProblems = ((): OverrideProblem[] => {
    if (!isProvider) return [];
    const bothDates = (l: OverrideLine): DateMarks => ({ start: true, end: l.end !== undefined });
    const marking = (hit: OverrideLine[], mark: (l: OverrideLine) => DateMarks): Record<number, DateMarks> =>
      Object.fromEntries(hit.map((l) => [l.id, mark(l)]));
    const missing = lines.filter((l) => !fromKey(l.start).isValid || (l.end !== undefined && !fromKey(l.end).isValid));
    const tooShort = lines.filter((l) => lineLength(l) < 1);
    const tooLong = lines.filter((l) => lineLength(l) > MAX_OVERRIDE_RANGE_DAYS);
    const dateCounts = new Map<string, number>();
    lines.flatMap(lineDates).forEach((d) => dateCounts.set(d, (dateCounts.get(d) ?? 0) + 1));
    const overlapping = lines.filter((l) => lineDates(l).some((d) => (dateCounts.get(d) ?? 0) > 1));
    const problems: (OverrideProblem | false)[] = [
      missing.length > 0 && {
        message: MISSING_DATE_MESSAGE,
        missingDate: true,
        marks: marking(missing, (l) => ({
          start: !fromKey(l.start).isValid,
          end: l.end !== undefined && !fromKey(l.end).isValid,
        })),
      },
      // Bad times are outlined by the time fields themselves.
      lines.some((l) => hasBadRanges(rowsOf(l.day))) && { message: BAD_TIMES_MESSAGE, marks: {} },
      tooShort.length > 0 && {
        message: 'Override end date must be after start date',
        marks: marking(tooShort, bothDates),
      },
      tooLong.length > 0 && {
        message: `An override can cover at most ${MAX_OVERRIDE_RANGE_DAYS} days`,
        marks: marking(tooLong, bothDates),
      },
      overlapping.length > 0 && {
        message: 'Schedule overrides cannot overlap',
        marks: marking(overlapping, bothDates),
      },
    ];
    return problems.filter((p): p is OverrideProblem => !!p);
  })();
  const overrideWarning = overrideProblems.find((p) => !p.missingDate || missingDateWarned)?.message;
  const dateMarks = (id: number): DateMarks =>
    overrideProblems
      .filter((p) => !p.missingDate || missingDateOutlined)
      .reduce<DateMarks>(
        (all, p) => ({ start: all.start || p.marks[id]?.start, end: all.end || p.marks[id]?.end }),
        {}
      );
  const hasProblems = badWeekdays.length > 0 || overrideProblems.length > 0;

  // A provider's lines become one override per date. Legacy whole-hour overrides stay as they are until edited (A3).
  const providerOverrides = (from: OverrideLine[]): Record<string, ScheduleOverrideDay> =>
    Object.fromEntries(
      from.flatMap((line) => {
        const o = line.day;
        const day = o.ranges ? { ...providerDay(rowsOf(o)), ...(o.copiedFrom && { copiedFrom: o.copiedFrom }) } : o;
        return lineDates(line).map((date) => [date, day]);
      })
    );
  const sameOverrides = (a: Record<string, ScheduleOverrideDay>, b: Record<string, ScheduleOverrideDay>): boolean =>
    JSON.stringify(Object.entries(a).sort(([x], [y]) => x.localeCompare(y))) ===
    JSON.stringify(Object.entries(b).sort(([x], [y]) => x.localeCompare(y)));

  // Something for Save Changes to save. Closed Dates left from before still count: saving clears them.
  const providerHasChanges =
    isProvider &&
    (!!hoursChanged ||
      !!model.closures?.length ||
      !sameOverrides(providerOverrides(lines), providerOverrides(linesFromOverrides(model.scheduleOverrides))));

  // Once every problem is fixed the text goes back to "You have unsaved changes."; once something changes,
  // "No changes to save." goes.
  useEffect(() => {
    if (!hasProblems) setSaveStopped(false);
  }, [hasProblems]);
  useEffect(() => {
    if (providerHasChanges) setNothingToSave(false);
  }, [providerHasChanges]);

  const handleOverridesSave = (event: any): void => {
    event.preventDefault();

    if (isProvider) {
      setMissingDateOutlined(true);
      setMissingDateWarned(true);
      if (hasProblems) {
        setSaveStopped(true);
        // Bad times go to a weekday that has them; otherwise the problem is in Schedule Overrides.
        if (badWeekdays.length > 0) onBadWorkingHours?.();
        else sectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        return;
      }
      if (!providerHasChanges) {
        setNothingToSave(true);
        return;
      }
      setIsScheduleOverridesDialogOpen(true);
      return;
    }

    // validate overrides; an override is keyed by its date, so a row with no date picked (or a
    // partially typed one) is keyed by a placeholder that never matches a day and would be saved
    // as dead data
    if (Object.keys(overrides ?? {}).some((date) => !DateTime.fromFormat(date, OVERRIDE_DATE_FORMAT).isValid)) {
      setToastWarning('Please select a date for each schedule override');
      return;
    }

    // validate closures
    if (closures) {
      if (closures.some((closure) => !closure.start)) {
        setToastWarning('Please select a start date for each closed date');
        return;
      }

      const startDates = closures.map((closure) => closure.start);
      const startDatesSet = new Set(startDates);
      if (startDates.length !== startDatesSet.size) {
        setToastWarning('Closed times cannot start on the same day');
        return;
      }

      for (const closure of closures) {
        if (closure.type === ClosureType.Period && !closure.end) {
          setToastWarning('Please select an end date for each closed period');
          return;
        }
        if (
          closure.type === ClosureType.Period &&
          DateTime.fromFormat(closure.end, OVERRIDE_DATE_FORMAT) <
            DateTime.fromFormat(closure.start, OVERRIDE_DATE_FORMAT)
        ) {
          setToastWarning('Closed time end date must be after start date');
          return;
        }
      }
    }

    // confirm schedule changes before saving
    setIsScheduleOverridesDialogOpen(true);
  };

  const createOpenCloseSelectField = (type: 'Open' | 'Close', override: string): ReactElement => {
    return (
      <FormControl sx={{ width: '100%' }}>
        {type === 'Open' ? (
          <InputLabel id="open-label">Open</InputLabel>
        ) : (
          <InputLabel id="close-label">Close</InputLabel>
        )}
        <Select
          id={type === 'Open' ? 'open' : 'close'}
          labelId={type === 'Open' ? 'open-label' : 'close-label'}
          label={type === 'Open' ? 'Open' : 'Close'}
          required
          value={type === 'Open' ? overrides?.[override].open : overrides?.[override].close}
          onChange={(updatedFrom) => {
            const overridesTemp = { ...overrides };
            if (type === 'Open') {
              overridesTemp[override].open = Number(updatedFrom.target.value) as HourOfDay;
            } else if (type === 'Close') {
              overridesTemp[override].close = Number(updatedFrom.target.value) as HourOfDay;
            }
            setOverrides(overridesTemp);
          }}
          size="small"
        >
          {type === 'Open' && <MenuItem value={0}>12 AM</MenuItem>}
          {timeMenuItems}
          {type === 'Close' && <MenuItem value={24}>12 AM</MenuItem>}
        </Select>
      </FormControl>
    );
  };

  const saveButton = (
    <Button
      variant="contained"
      type="submit"
      sx={{
        borderRadius: '50px',
        textTransform: 'none',
        height: 36,
        fontWeight: 'bold',
      }}
    >
      Save Changes
    </Button>
  );
  const saveNote =
    saveStopped && hasProblems ? (
      <Typography variant="body2" color="error">
        {fixToSaveText(badWeekdays, overrideProblems.length > 0)}
      </Typography>
    ) : providerHasChanges ? (
      <Typography variant="body2" color="text.secondary">
        You have unsaved changes.
      </Typography>
    ) : (
      nothingToSave && (
        <Typography variant="body2" color="text.secondary">
          No changes to save.
        </Typography>
      )
    );
  const saveRow = (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
      {saveButton}
      {isProvider && saveNote}
    </Box>
  );

  return (
    <>
      <Paper ref={sectionRef}>
        <form onSubmit={handleOverridesSave}>
          <Box paddingY={2} paddingX={3} marginTop={4}>
            {/* Schedule overrides title */}
            <Typography variant="h4" color="primary.dark">
              Schedule Overrides
            </Typography>

            {/* Schedule overrides subtext */}
            <Typography variant="body1" color="black" marginTop={2}>
              {isProvider
                ? 'One-time changes to the working hours on a date.'
                : 'One-time deviations from standing working hours. Any changes made will override the standard working hours set above for the date(s) selected.'}
            </Typography>
            {/* Schedule overrides table */}
            {/* Headers: Date, From, Opening buffer, To, Closing Buffer, Capacity, Trash */}

            {isProvider ? (
              // Provider overrides read as one sentence each, like their hours: "On [date]: from … to … ✕, from … ✕."
              // or, over a range, "From [date] to [date]: …".
              <Stack spacing={3} sx={{ marginTop: 3 }} data-testid="provider-overrides">
                {lines.length === 0 && (
                  <Typography variant="body1" color="text.secondary">
                    No overrides.
                  </Typography>
                )}
                {[...lines].sort(byStartDate).map((line) => {
                  const start = fromKey(line.start);
                  const isRange = line.end !== undefined;
                  const marks = dateMarks(line.id);
                  const dateBlank = (field: 'start' | 'end', label: string): ReactElement => {
                    const value = fromKey(line[field] ?? '');
                    return (
                      <DateTimeBlank
                        kind="date"
                        label={label}
                        value={value.isValid ? value : null}
                        onChange={(next) => changeLineDate(line, field, next)}
                        readOnly={false}
                        invalid={!!marks[field]}
                      />
                    );
                  };
                  const lead = isRange ? (
                    <>
                      From {dateBlank('start', 'Start date')} to {dateBlank('end', 'End date')}
                    </>
                  ) : (
                    <>On {dateBlank('start', 'Date')}</>
                  );
                  const removeLink = (
                    <BlankButton ghost label="Remove override" readOnly={false} onClick={() => removeLine(line.id)} />
                  );
                  // No hours until a date is picked: picking one fills in that weekday's normal hours.
                  if (!start.isValid)
                    return (
                      <Stack key={`override-${line.id}`} spacing={0.5}>
                        <Box sx={{ width: 'fit-content', maxWidth: '100%' }}>
                          <Sentence>{lead}.</Sentence>
                        </Box>
                        <Typography component="div" variant="body2">
                          {removeLink}
                        </Typography>
                      </Stack>
                    );
                  return (
                    <HoursRangesEditor
                      key={`override-${line.id}`}
                      dense
                      lead={lead}
                      ranges={rowsOf(line.day)}
                      onChange={(next) => updateLine(line.id, { day: makeProviderOverrideDay(next) })}
                      onNotWorking={() => updateLine(line.id, { day: makeProviderOverrideDay([]) })}
                      extraActions={
                        <>
                          {removeLink}
                          {isRange ? (
                            // Back to the start date's override only.
                            <BlankButton
                              ghost
                              label="One day"
                              readOnly={false}
                              onClick={() => updateLine(line.id, { end: undefined })}
                            />
                          ) : (
                            <BlankButton
                              ghost
                              label="+ end date"
                              readOnly={false}
                              onClick={() => updateLine(line.id, { end: '' })}
                            />
                          )}
                        </>
                      }
                    />
                  );
                })}
              </Stack>
            ) : (
              <Table sx={{ marginTop: 3, tableLayout: 'fixed' }}>
                <TableHead>
                  {
                    <TableRow key="headRow" sx={{ height: '40px' }}>
                      <TableCell sx={{ fontWeight: 'bold', width: '19%' }}>Date</TableCell>
                      <TableCell sx={{ fontWeight: 'bold', width: '14%' }}>Open</TableCell>
                      <TableCell sx={{ fontWeight: 'bold', width: '14%' }}>Opening buffer</TableCell>
                      <TableCell sx={{ fontWeight: 'bold', width: '14%' }}>Close</TableCell>
                      <TableCell sx={{ fontWeight: 'bold', width: '14%' }}>Closing buffer</TableCell>
                      <TableCell sx={{ fontWeight: 'bold', width: '17%' }}>Capacity</TableCell>
                      <TableCell sx={{ fontWeight: 'bold', width: '6%' }}>Delete</TableCell>
                    </TableRow>
                  }
                </TableHead>
                <TableBody>
                  {overrides &&
                    sortedDates.map((dateString) => (
                      <Fragment key={`override-${dateString}`}>
                        <TableRow>
                          <TableCell>
                            {/* Date Select */}
                            <DateSearch
                              date={DateTime.fromFormat(dateString, 'D')}
                              setDate={(date) => changeDate(dateString, date)}
                              required
                              closeOnSelect
                              small
                            ></DateSearch>
                          </TableCell>
                          <TableCell>
                            {/* Open Select */}
                            {createOpenCloseSelectField('Open', dateString)}
                          </TableCell>
                          {
                            <>
                              <TableCell>
                                {/* Opening Buffer Select */}
                                <FormControl sx={{ width: '100%' }}>
                                  <InputLabel id="opening-buffer-label">Opening buffer</InputLabel>
                                  <Select
                                    labelId="opening-buffer-label"
                                    label="Opening buffer"
                                    id="opening-buffer"
                                    value={overrides[dateString].openingBuffer}
                                    onChange={(updatedFrom) => {
                                      const overridesTemp = { ...overrides };
                                      overridesTemp[dateString].openingBuffer = Number(updatedFrom.target.value);
                                      setOverrides(overridesTemp);
                                    }}
                                    sx={{
                                      display: 'flex',
                                      height: '40px',
                                      flexShrink: 1,
                                    }}
                                    size="small"
                                  >
                                    <MenuItem value={0}>0 mins</MenuItem>
                                    <MenuItem value={15}>15 mins</MenuItem>
                                    <MenuItem value={30}>30 mins</MenuItem>
                                    <MenuItem value={60}>60 mins</MenuItem>
                                    <MenuItem value={90}>90 mins</MenuItem>
                                  </Select>
                                </FormControl>
                              </TableCell>
                              <TableCell>
                                {/* Close Select */}
                                {createOpenCloseSelectField('Close', dateString)}
                              </TableCell>
                              <TableCell>
                                {/* closing buffer select */}
                                <FormControl sx={{ width: '100%' }}>
                                  <InputLabel id="closing-buffer-label">Closing buffer</InputLabel>
                                  <Select
                                    labelId="closing-buffer-label"
                                    label="Closing buffer"
                                    id="closing-buffer"
                                    value={overrides[dateString].closingBuffer}
                                    onChange={(updatedClosing) => {
                                      const overridesTemp = { ...overrides };
                                      overridesTemp[dateString].closingBuffer = Number(updatedClosing.target.value);
                                      setOverrides(overridesTemp);
                                    }}
                                    size="small"
                                  >
                                    <MenuItem value={0}>0 mins</MenuItem>
                                    <MenuItem value={15}>15 mins</MenuItem>
                                    <MenuItem value={30}>30 mins</MenuItem>
                                    <MenuItem value={60}>60 mins</MenuItem>
                                    <MenuItem value={90}>90 mins</MenuItem>
                                  </Select>
                                </FormControl>
                              </TableCell>
                              <TableCell>
                                {/* button that opens the override capacity section */}
                                <Button
                                  variant="text"
                                  color="primary"
                                  endIcon={<ExpandMoreIcon />}
                                  sx={{
                                    borderRadius: '50px',
                                    textTransform: 'none',
                                    height: 36,
                                    fontWeight: 'bold',
                                    display: 'inline-flex',
                                  }}
                                  onClick={() => {
                                    const overridesOpenTemp = { ...overridesOpen };
                                    overridesOpenTemp[dateString] = !overridesOpenTemp[dateString];
                                    setOverridesOpen(overridesOpenTemp);
                                  }}
                                >
                                  Override capacity
                                </Button>
                              </TableCell>
                            </>
                          }
                          <TableCell>
                            <IconButton color="error" onClick={() => removeOverride(dateString)}>
                              <DeleteIcon />
                            </IconButton>
                          </TableCell>
                        </TableRow>

                        {overridesOpen[dateString] && (
                          <TableRow>
                            <TableCell colSpan={7}>
                              <ScheduleCapacity
                                day={overrides[dateString]}
                                setDay={(dayTemp: Day) => {
                                  // Functional setState — otherwise per-hour
                                  // edits race each other: every CapacityCell
                                  // captures `day` from last render, and
                                  // without an `overrides` reference change
                                  // here there's no re-render to refresh that
                                  // prop. Each subsequent edit then rebuilds
                                  // hours from the stale day.hours, silently
                                  // dropping prior edits. This used to be
                                  // masked by ScheduleCapacity mutating
                                  // day.hours in place; once that was made
                                  // immutable, this regression surfaced.
                                  setOverrides((prev) => ({
                                    ...(prev ?? {}),
                                    [dateString]: {
                                      ...dayTemp,
                                      open: dayTemp.open as HourOfDay,
                                      close: dayTemp.close as HourOfDay,
                                    },
                                  }));
                                }}
                                openingHour={overrides[dateString].open}
                                closingHour={overrides[dateString].close}
                                openingBuffer={overrides[dateString].openingBuffer}
                                closingBuffer={overrides[dateString].closingBuffer}
                                ownerType={ownerType}
                              />
                            </TableCell>
                          </TableRow>
                        )}
                      </Fragment>
                    ))}
                </TableBody>
              </Table>
            )}

            {/* Add new override button */}
            {isProvider ? (
              <>
                <Typography component="div" variant="body2" marginTop={2}>
                  <BlankButton ghost label="+ override" readOnly={false} onClick={addLine} />
                </Typography>
                {overrideWarning && (
                  <Alert severity="warning" sx={{ mt: 2 }} data-testid="override-warning">
                    {overrideWarning}
                  </Alert>
                )}
              </>
            ) : (
              <Button
                variant="outlined"
                color="primary"
                sx={{
                  borderRadius: '50px',
                  textTransform: 'none',
                  height: 36,
                  fontWeight: 'bold',
                  marginTop: 3,
                }}
                onClick={addOverride}
              >
                Add override rule
              </Button>
            )}

            {!isProvider && <OfficeClosures closures={closures} setClosures={setClosures} />}

            {/* save changes and cancel buttons */}
            <Box marginTop={5}>{saveRow}</Box>
          </Box>
        </form>
        <ScheduleOverridesDialog
          loading={loading}
          handleClose={() => setIsScheduleOverridesDialogOpen(false)}
          open={isScheduleOverridesDialogOpen}
          handleConfirm={() => {
            // A provider's closures are cleared (none are shown).
            const scheduleOverrides = isProvider ? providerOverrides(lines) : overrides ?? {};
            void update({ scheduleOverrides, closures: isProvider ? [] : closures ?? [] });
            setIsScheduleOverridesDialogOpen(false);
          }}
        />
      </Paper>
    </>
  );
}
