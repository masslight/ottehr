import {
  Alert,
  Box,
  Button,
  Divider,
  IconButton,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, ReactNode, useMemo, useState } from 'react';
import {
  COPY_FORWARD_MAX_WEEKS,
  ProviderScheduleItem,
  ProviderScheduleProvider,
} from 'utils/lib/types/api/schedules/provider-schedule';
import { APIError, isApiError } from 'utils/lib/types/errors';
import { MinuteRange, rangesToMinutes, toScheduleTimeRanges } from 'utils/lib/utils/scheduleRanges';
import { DOW, ScheduleTimeRange } from 'utils/lib/utils/scheduleUtils';
import { useProviderScheduleViewQuery, useSaveProviderHoursMutation } from '../providerSchedule.queries';
import {
  browserShift,
  buildProviderDay,
  datesFrom,
  formatDate,
  formatRanges,
  formatShortDate,
  formatTime,
  hasBadRanges,
  mergeRanges,
  Now,
  PlacedVisit,
  rangesOnDate,
  sameMinuteRanges,
  scheduleLabel,
  scheduleOverlapWarnings,
  shiftRanges,
  visitsOutside,
} from '../scheduleModel';
import { HoursRangesEditor } from './HoursRangesEditor';

// Save stays enabled: clicking it with bad times saves nothing and turns this message red.
const badTimes = (tried: boolean): ReactElement => (
  <Alert severity={tried ? 'error' : 'warning'}>
    <b>Check the times.</b> Times go in 10-minute steps, each end must be after its start, and hours can't overlap.
  </Alert>
);

const weekdayOf = (date: string): DOW => DateTime.fromISO(date).toFormat('cccc').toLowerCase() as DOW;

// Hours show and are entered in the browser's timezone, and save in the location's.
const rangesOn = (schedule: ProviderScheduleItem, date: string): MinuteRange[] =>
  shiftRanges(rangesOnDate(schedule, date), browserShift(date, schedule.timezone));

const normalOn = (schedule: ProviderScheduleItem, date: string): MinuteRange[] =>
  shiftRanges(rangesToMinutes(schedule.normalWeek[weekdayOf(date)] ?? []), browserShift(date, schedule.timezone));

const toLocation = (schedule: ProviderScheduleItem, date: string, ranges: MinuteRange[]): ScheduleTimeRange[] =>
  toScheduleTimeRanges(shiftRanges(mergeRanges(ranges), -browserShift(date, schedule.timezone)));

const dayOf = (schedule: ProviderScheduleItem, date: string): ProviderScheduleItem['days'][number] | undefined =>
  schedule.days.find((d) => d.date === date);

export const appliesNote = (provider: ProviderScheduleProvider): string =>
  `Changes apply to ${provider.name} at ${
    provider.schedules[0]?.locationName ?? 'this location'
  } only. Patients booking online, and groups ${provider.name} belongs to, see the new hours right away.`;

function PanelShell({
  title,
  sub,
  onClose,
  children,
}: {
  title: string;
  sub?: string;
  onClose?: () => void;
  children: ReactNode;
}): ReactElement {
  return (
    <Stack spacing={1.5} sx={{ p: 2 }} data-testid="schedule-hours-panel">
      <Box>
        <Typography variant="h6" color="primary.dark">
          {title}
        </Typography>
        {sub && (
          <Typography variant="body2" color="text.secondary">
            {sub}
          </Typography>
        )}
      </Box>
      {children}
      {onClose && <Box />}
    </Stack>
  );
}

/** A disabled control with a short hover saying why (a disabled button gets no hover of its own). */
export const disabledHint = (disabled: boolean, why: string, button: ReactElement): ReactElement =>
  disabled ? (
    <Tooltip title={why}>
      <span>{button}</span>
    </Tooltip>
  ) : (
    button
  );

const showSaveError = (error: unknown): void => {
  enqueueSnackbar(
    isApiError(error) ? (error as APIError).message : 'Something went wrong! Schedule changes could not be saved.',
    {
      variant: 'error',
    }
  );
};

const outsideList = (visits: PlacedVisit[], withDate?: boolean): ReactElement => (
  <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
    {visits.slice(0, 6).map((v) => (
      <li key={v.visit.appointmentId}>
        {withDate ? `${formatShortDate(v.visit.start.slice(0, 10))} ` : ''}
        {formatTime(v.start)} {v.visit.patientName} ({v.end - v.start} min)
      </li>
    ))}
    {visits.length > 6 && <li>+{visits.length - 6} more</li>}
  </Box>
);

const overlapAlert = (warnings: string[]): ReactElement | false =>
  warnings.length > 0 && (
    <Alert severity="warning">
      {warnings.map((w, i) => (
        <div key={i}>{w}</div>
      ))}
    </Alert>
  );

export function HoursPanelEmpty({ provider }: { provider: ProviderScheduleProvider }): ReactElement {
  return (
    <PanelShell title="Edit hours">
      <Alert severity="info">{appliesNote(provider)}</Alert>
    </PanelShell>
  );
}

interface DayHoursPanelProps {
  provider: ProviderScheduleProvider;
  date: string;
  onClose: () => void;
}

/** Day editor (req 27–32). `provider` holds only the schedules at the one picked location. */
export function DayHoursPanel({ provider, date, onClose }: DayHoursPanelProps): ReactElement {
  const schedules = provider.schedules;
  // One set of rows per schedule when the provider has more than one here; each saves on its own (req 32).
  const together = schedules.length === 1;
  const [drafts, setDrafts] = useState<MinuteRange[][]>(() => schedules.map((s) => rangesOn(s, date)));
  const save = useSaveProviderHoursMutation();
  const day = useMemo(() => buildProviderDay(provider, date), [provider, date]);
  const targets = schedules.map((s) => [s]);
  const changed = schedules.some((s) => dayOf(s, date)?.changed);
  const allDraft = mergeRanges(drafts.flat());
  const bad = drafts.some(hasBadRanges);
  const [tried, setTried] = useState(false);
  const outside = visitsOutside(day.visits, allDraft);
  const normal = mergeRanges(schedules.flatMap((s) => normalOn(s, date)));
  const draftIsNormal = targets.every((group, i) => sameMinuteRanges(mergeRanges(drafts[i]), normalOn(group[0], date)));
  const notWorking = drafts.every((d) => d.length === 0);
  const weekday = DateTime.fromISO(date).toFormat('ccc');
  // Warn only (staff decide): a schedule being saved overlaps another one here; each pair once.
  const edited = (i: number): boolean => !sameMinuteRanges(rangesOn(schedules[i], date), mergeRanges(drafts[i]));
  const overlaps = schedules.flatMap((_, i) =>
    edited(i)
      ? scheduleOverlapWarnings(
          provider.name,
          drafts[i],
          schedules.flatMap((s, j) =>
            j === i || (j < i && edited(j)) ? [] : [{ label: scheduleLabel(s), ranges: drafts[j] }]
          )
        )
      : []
  );

  const onSave = async (): Promise<void> => {
    setTried(true);
    if (bad) return;
    try {
      for (let i = 0; i < targets.length; i++) {
        const current = rangesOn(targets[i][0], date);
        if (!together && sameMinuteRanges(current, mergeRanges(drafts[i])) && !(notWorking && current.length)) continue;
        await save.mutateAsync({
          action: 'set-date',
          scheduleId: targets[i][0].scheduleId,
          date,
          ranges: toLocation(targets[i][0], date, drafts[i]),
        });
      }
      enqueueSnackbar('Schedule changes saved successfully!', { variant: 'success' });
      onClose();
    } catch (error) {
      showSaveError(error);
    }
  };

  const onReset = async (): Promise<void> => {
    try {
      for (const s of schedules.filter((sc) => dayOf(sc, date)?.changed)) {
        await save.mutateAsync({ action: 'reset-date', scheduleId: s.scheduleId, date });
      }
      enqueueSnackbar(`${formatDate(date)} is back to the normal week.`, { variant: 'success' });
      onClose();
    } catch (error) {
      showSaveError(error);
    }
  };

  return (
    <PanelShell
      title={formatDate(date)}
      sub={`${provider.name} · normal ${weekday}: ${formatRanges(normal) || 'no scheduled hours'}`}
    >
      {targets.map((group, i) => (
        <Box key={group[0].scheduleId}>
          {!together && (
            <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
              {scheduleLabel(group[0])}
              <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                normal: {formatRanges(normalOn(group[0], date)) || 'no scheduled hours'}
              </Typography>
            </Typography>
          )}
          <HoursRangesEditor
            ranges={drafts[i]}
            onChange={(next) => setDrafts((prev) => prev.map((d, j) => (j === i ? next : d)))}
            onNotWorking={together ? () => setDrafts([[]]) : undefined}
          />
        </Box>
      ))}
      {!together && !notWorking && (
        <Box>
          <Button size="small" sx={{ textTransform: 'none' }} onClick={() => setDrafts(drafts.map(() => []))}>
            Not working
          </Button>
        </Box>
      )}
      {bad && badTimes(tried)}
      {overlapAlert(overlaps)}
      {outside.length > 0 && (
        <Alert severity="warning">
          <b>
            {outside.length} booked visit{outside.length > 1 ? 's' : ''} fall{outside.length > 1 ? '' : 's'} outside
            these hours.
          </b>{' '}
          They stay booked; staff can cancel or rebook them if needed.
          {outsideList(outside)}
        </Alert>
      )}
      {draftIsNormal ? (
        changed && <Alert severity="info">Matches the normal week, so saving removes the change.</Alert>
      ) : (
        <Alert severity="info">Saves as a change to this date only. The normal week stays the same.</Alert>
      )}
      <Alert severity="info" icon={false}>
        {appliesNote(provider)}
      </Alert>
      <Stack direction="row" spacing={1} alignItems="center">
        <Button
          variant="contained"
          loading={save.isPending}
          onClick={() => void onSave()}
          sx={{ borderRadius: 100, textTransform: 'none' }}
        >
          Save
        </Button>
        <Button onClick={onClose} sx={{ borderRadius: 100, textTransform: 'none' }}>
          Cancel
        </Button>
        {changed && (
          <Button
            onClick={() => void onReset()}
            disabled={save.isPending}
            sx={{ ml: 'auto !important', textTransform: 'none' }}
          >
            Reset to normal week
          </Button>
        )}
      </Stack>
    </PanelShell>
  );
}

interface WeekHoursPanelProps {
  provider: ProviderScheduleProvider;
  monday: string;
  now: Now;
  onClose: () => void;
}

/** Week editor with copy forward (req 33, 34). */
export function WeekHoursPanel({ provider, monday, now, onClose }: WeekHoursPanelProps): ReactElement {
  const dates = useMemo(() => datesFrom(monday, 7), [monday]);
  const schedules = provider.schedules;
  const editable = (_s: ProviderScheduleItem, d: string): boolean => d >= now.date;
  const together = schedules.length === 1;
  const [scheduleIndex, setScheduleIndex] = useState(0);
  const schedule = schedules[scheduleIndex];
  // One draft per schedule, so switching between the schedule buttons keeps unsaved edits.
  const [drafts, setDrafts] = useState<MinuteRange[][][]>(() => schedules.map((s) => dates.map((d) => rangesOn(s, d))));
  const draft = drafts[scheduleIndex];
  const setDraft = (update: (prev: MinuteRange[][]) => MinuteRange[][]): void =>
    setDrafts((all) => all.map((d, k) => (k === scheduleIndex ? update(d) : d)));
  const [copyWeeks, setCopyWeeks] = useState(4);
  const save = useSaveProviderHoursMutation();

  const pickSchedule = (index: number): void => setScheduleIndex(index);

  const scheduleProvider = { ...provider, schedules: [schedule] };
  const days = dates.map((d) => buildProviderDay(scheduleProvider, d));
  const editableIdx = dates.map((_, i) => i).filter((i) => editable(schedule, dates[i]));
  // The other schedules with unsaved edits; Save saves them too.
  const otherChanged = schedules
    .map((s, k) => k)
    .filter(
      (k) =>
        k !== scheduleIndex &&
        editableIdx.some((i) => !sameMinuteRanges(rangesOn(schedules[k], dates[i]), mergeRanges(drafts[k][i])))
    );
  const bad = [scheduleIndex, ...otherChanged].some((k) => editableIdx.some((i) => hasBadRanges(drafts[k][i])));
  const [tried, setTried] = useState(false);
  const outside = editableIdx.flatMap((i) => visitsOutside(days[i].visits, mergeRanges(draft[i])));
  const overlaps = editableIdx.flatMap((i) =>
    sameMinuteRanges(rangesOn(schedule, dates[i]), mergeRanges(draft[i]))
      ? []
      : scheduleOverlapWarnings(
          provider.name,
          draft[i],
          // The other schedules as they'd be saved: their unsaved edits too, since Save saves them together.
          schedules
            .map((s, k) => ({ label: scheduleLabel(s), ranges: mergeRanges(drafts[k][i]), k }))
            .filter(({ k }) => k !== scheduleIndex)
            .map(({ label, ranges }) => ({ label, ranges }))
        ).map((w) => `${formatShortDate(dates[i])}: ${w}`)
  );

  // The weeks a copy would reach, for the "kept / skipped / outside" list.
  const nextMonday = DateTime.fromISO(monday).plus({ weeks: 1 }).toISODate()!;
  const firstChunkWeeks = Math.min(copyWeeks, 6);
  const locationIds = [schedule.locationId];
  const firstChunk = useProviderScheduleViewQuery({
    startDate: nextMonday,
    endDate: DateTime.fromISO(nextMonday)
      .plus({ days: firstChunkWeeks * 7 - 1 })
      .toISODate()!,
    locationIds,
    scheduleOwnerIds: [provider.practitionerId],
  });
  const secondStart = DateTime.fromISO(nextMonday).plus({ weeks: 6 }).toISODate()!;
  const secondChunk = useProviderScheduleViewQuery(
    copyWeeks > 6
      ? {
          startDate: secondStart,
          endDate: DateTime.fromISO(secondStart)
            .plus({ days: (copyWeeks - 6) * 7 - 1 })
            .toISODate()!,
          locationIds,
          scheduleOwnerIds: [provider.practitionerId],
        }
      : undefined
  );
  const futureSchedules = [firstChunk.data, secondChunk.data].flatMap(
    (data) => data?.providers.find((p) => p.practitionerId === provider.practitionerId)?.schedules ?? []
  );
  const futureProvider: ProviderScheduleProvider = {
    ...provider,
    schedules: schedules.map((s) => ({
      ...s,
      days: futureSchedules.filter((f) => f.scheduleId === s.scheduleId).flatMap((f) => f.days),
    })),
  };
  const futureSchedule = futureProvider.schedules.find((s) => s.scheduleId === schedule.scheduleId)!;
  const targetWeeks = Array.from({ length: copyWeeks }, (_, w) => {
    const notes: string[] = [];
    let outsideCount = 0;
    dates.forEach((source, i) => {
      const target = DateTime.fromISO(source)
        .plus({ weeks: w + 1 })
        .toISODate()!;
      const targetDay = dayOf(futureSchedule, target);
      if (!targetDay) return;
      const sourceRanges = editable(schedule, source) ? mergeRanges(draft[i]) : rangesOn(schedule, source);
      // Saved as Not working (not the normal week): not copied.
      const sourceNotWorking =
        sourceRanges.length === 0 &&
        (editable(schedule, source) ? normalOn(schedule, source).length > 0 : !!dayOf(schedule, source)?.changed);
      if (sourceNotWorking) notes.push(`${formatShortDate(target)} skipped: ${formatShortDate(source)} is Not working`);
      else if (targetDay.changed && !targetDay.copied) notes.push(`${formatShortDate(target)} kept: already changed`);
      else {
        const targetVisits = buildProviderDay({ ...futureProvider, schedules: [futureSchedule] }, target).visits;
        outsideCount += visitsOutside(targetVisits, sourceRanges).length;
      }
    });
    return { monday: DateTime.fromISO(nextMonday).plus({ weeks: w }).toISODate()!, notes, outsideCount };
  });

  const onSave = async (copyForwardWeeks?: number): Promise<void> => {
    setTried(true);
    if (bad) return;
    if (!editableIdx.length && !copyForwardWeeks) return;
    try {
      const response = await save.mutateAsync({
        action: 'save-week',
        scheduleId: schedule.scheduleId,
        days: (editableIdx.length ? editableIdx : [0]).map((i) => ({
          date: dates[i],
          ranges: toLocation(schedule, dates[i], editableIdx.length ? draft[i] : rangesOn(schedule, dates[i])),
        })),
        ...(copyForwardWeeks && { copyForwardWeeks }),
      });
      for (const k of otherChanged) {
        await save.mutateAsync({
          action: 'save-week',
          scheduleId: schedules[k].scheduleId,
          days: editableIdx.map((i) => ({ date: dates[i], ranges: toLocation(schedules[k], dates[i], drafts[k][i]) })),
        });
      }
      if (copyForwardWeeks) {
        const sunday = dates[6];
        const set = response.savedDates.filter((d) => d > sunday).length;
        const skipped = response.skipped.filter((s) => s.date > sunday).length;
        const through = DateTime.fromISO(monday).plus({ weeks: copyForwardWeeks, days: 6 }).toISODate()!;
        enqueueSnackbar(
          `Copied to ${copyForwardWeeks} week${copyForwardWeeks > 1 ? 's' : ''} (through ${formatShortDate(
            through
          )}): ${set} days set, ${skipped} skipped.`,
          { variant: 'success' }
        );
      } else {
        enqueueSnackbar('Schedule changes saved successfully!', { variant: 'success' });
      }
      onClose();
    } catch (error) {
      showSaveError(error);
    }
  };

  const setDay = (i: number, ranges: MinuteRange[]): void =>
    setDraft((prev) => prev.map((d, j) => (j === i ? ranges : d)));

  return (
    <PanelShell title={`Week of ${formatShortDate(monday)}`}>
      {!together && (
        <ToggleButtonGroup
          size="small"
          exclusive
          value={scheduleIndex}
          onChange={(_, v) => v !== null && pickSchedule(v)}
          aria-label="Schedule"
        >
          {schedules.map((s, i) => (
            <ToggleButton key={s.scheduleId} value={i} sx={{ textTransform: 'none' }}>
              {scheduleLabel(s)}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      )}
      <Box>
        {dates.map((d, i) => {
          const normal = normalOn(schedule, d);
          return (
            <Box
              key={d}
              sx={{
                display: 'grid',
                gridTemplateColumns: '64px 1fr',
                gap: 1,
                py: 1,
                borderBottom: 1,
                borderColor: 'divider',
              }}
            >
              <Typography variant="body2" fontWeight={500}>
                {DateTime.fromISO(d).toFormat('ccc')}
                <Typography component="span" variant="caption" color="text.secondary" display="block">
                  {formatShortDate(d)}
                </Typography>
              </Typography>
              {d < now.date ? (
                <Typography variant="body2" color="text.disabled">
                  Past · {formatRanges(rangesOn(schedule, d)) || 'no scheduled hours'}
                </Typography>
              ) : (
                <HoursRangesEditor
                  dense
                  ranges={draft[i]}
                  onChange={(next) => setDay(i, next)}
                  addLabel="+ Hours"
                  onNotWorking={() => setDay(i, [])}
                  extraActions={
                    !sameMinuteRanges(mergeRanges(draft[i]), normal) && (
                      <Button size="small" sx={{ textTransform: 'none' }} onClick={() => setDay(i, normal)}>
                        Normal
                      </Button>
                    )
                  }
                />
              )}
            </Box>
          );
        })}
      </Box>
      {bad && badTimes(tried)}
      {overlapAlert(overlaps)}
      {outside.length > 0 && (
        <Alert severity="warning">
          <b>
            {outside.length} booked visit{outside.length > 1 ? 's' : ''} this week fall{outside.length > 1 ? '' : 's'}{' '}
            outside the new hours.
          </b>{' '}
          They stay booked.
          {outsideList(outside, true)}
        </Alert>
      )}
      <Alert severity="info" icon={false}>
        {appliesNote(scheduleProvider)}
      </Alert>
      <Stack direction="row" spacing={1} alignItems="center">
        {disabledHint(
          !editableIdx.length,
          'Every day of this week is past.',
          <Button
            variant="contained"
            disabled={!editableIdx.length}
            loading={save.isPending}
            onClick={() => void onSave()}
            sx={{ borderRadius: 100, textTransform: 'none' }}
          >
            Save week
          </Button>
        )}
        <Button onClick={onClose} sx={{ borderRadius: 100, textTransform: 'none' }}>
          Cancel
        </Button>
        <Button
          sx={{ ml: 'auto !important', textTransform: 'none' }}
          onClick={() =>
            setDraft(() => dates.map((d, i) => (editable(schedule, d) ? normalOn(schedule, d) : draft[i])))
          }
        >
          Reset week to normal
        </Button>
      </Stack>
      <Divider />
      <Typography variant="overline" color="primary.dark">
        Copy this week forward
      </Typography>
      <Stack direction="row" spacing={1} alignItems="center">
        <Typography variant="body2">To the next</Typography>
        {disabledHint(
          copyWeeks <= 1,
          'Copies at least 1 week.',
          <IconButton
            size="small"
            aria-label="Fewer weeks"
            disabled={copyWeeks <= 1}
            onClick={() => setCopyWeeks(copyWeeks - 1)}
          >
            −
          </IconButton>
        )}
        <Typography variant="body2" fontWeight={500} sx={{ minWidth: 20, textAlign: 'center' }}>
          {copyWeeks}
        </Typography>
        {disabledHint(
          copyWeeks >= COPY_FORWARD_MAX_WEEKS,
          `Copies up to ${COPY_FORWARD_MAX_WEEKS} weeks.`,
          <IconButton
            size="small"
            aria-label="More weeks"
            disabled={copyWeeks >= COPY_FORWARD_MAX_WEEKS}
            onClick={() => setCopyWeeks(copyWeeks + 1)}
          >
            +
          </IconButton>
        )}
        <Typography variant="body2">weeks</Typography>
      </Stack>
      <Box component="ul" sx={{ m: 0, pl: 2.5, typography: 'body2', color: 'text.secondary' }}>
        {targetWeeks.map((t) => (
          <li key={t.monday}>
            <Box component="span" sx={{ color: 'text.primary', fontWeight: 500 }}>
              Week of {formatShortDate(t.monday)}
            </Box>
            {t.notes.length > 0 && ` · ${t.notes.join(', ')}`}
            {t.outsideCount > 0 && ` · ${t.outsideCount} visit${t.outsideCount > 1 ? 's' : ''} outside`}
          </li>
        ))}
      </Box>
      <Box>
        <Button
          variant="outlined"
          loading={save.isPending}
          onClick={() => void onSave(copyWeeks)}
          sx={{ borderRadius: 100, textTransform: 'none' }}
        >
          Save and copy to {copyWeeks} week{copyWeeks > 1 ? 's' : ''}
        </Button>
      </Box>
    </PanelShell>
  );
}
