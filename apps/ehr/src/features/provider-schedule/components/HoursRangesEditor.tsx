import { Close } from '@mui/icons-material';
import { Box, IconButton, Stack, Typography } from '@mui/material';
import { DateTime, Duration } from 'luxon';
import { Fragment, ReactElement, ReactNode, useEffect, useState } from 'react';
import {
  BlankButton,
  ClockTimeBlank,
  Sentence,
  TimeBlankPickerProps,
} from 'src/features/visits/in-person/components/procedures/narrative/InlineBlanks';
import { MinuteRange } from 'utils/lib/utils/scheduleRanges';
import { badTimes, STEP } from '../scheduleModel';

const DAY = 24 * 60;

/** A new 2-hour stretch an hour after the last one, or a whole day (8:30–5:00) on an empty day. */
export const nextRange = (ranges: MinuteRange[]): MinuteRange => {
  const last = ranges[ranges.length - 1];
  if (!last) return { start: 8 * 60 + 30, end: 17 * 60 };
  const start = Math.min(last.end + 60, 22 * 60);
  return { start, end: Math.min(start + 120, DAY) };
};

/** Minutes ↔ the time blank's "HH:mm". Midnight (1440) opens its picker at 12:00 AM. */
const toClockTime = (minutes: number): string => Duration.fromObject({ minutes: minutes % DAY }).toFormat('hh:mm');
const toMinutes = (clock: string): number => {
  const [hours, minutes] = clock.split(':').map(Number);
  return hours * 60 + minutes;
};

const STEP_PROPS: TimeBlankPickerProps = { minutesStep: STEP, timeSteps: { minutes: STEP } };
const UNTIL_MIDNIGHT = [{ label: 'Until midnight', getValue: () => DateTime.now().startOf('day') }];

interface HoursRangesEditorProps {
  ranges: MinuteRange[];
  onChange: (ranges: MinuteRange[]) => void;
  /** Label of the add link, "+ Hours" by default. */
  addLabel?: string;
  /** Shows "Not working" next to the add link when the day has hours. */
  onNotWorking?: () => void;
  extraActions?: ReactElement | false;
  dense?: boolean;
  disabled?: boolean;
  /** One line instead of a sentence per stretch: "[lead]: from [start] to [end] ✕, from … ✕." (overrides). */
  lead?: ReactNode;
}

/** "From [start] to [end]." per stretch in 10-minute steps, with ✕ per sentence and "+ Hours" (req 27, 36). */
export function HoursRangesEditor({
  ranges,
  onChange,
  addLabel = '+ Hours',
  onNotWorking,
  extraActions,
  dense,
  disabled,
  lead,
}: HoursRangesEditorProps): ReactElement {
  // End's picker is controlled so "midnight", which the picker can't show, can open it: the click swaps in
  // the field first, then opens the picker once the field is there to anchor it.
  const [endPicker, setEndPicker] = useState<{ index: number; open: boolean } | null>(null);
  useEffect(() => {
    if (endPicker && !endPicker.open) setEndPicker({ ...endPicker, open: true });
  }, [endPicker]);

  const set = (index: number, field: keyof MinuteRange, minutes: number): void =>
    onChange(ranges.map((r, i) => (i === index ? { ...r, [field]: minutes } : r)));
  const update = (index: number, field: keyof MinuteRange, clock: string | undefined): void => {
    // A cleared or half-typed time isn't kept. An off-step time (8:22) is, so "Check the times" shows and Save
    // stays off until it's fixed.
    if (clock) set(index, field, toMinutes(clock));
  };

  const readOnly = Boolean(disabled);
  // Bad times are outlined in red as soon as they're entered, and clear once fixed.
  const bad = badTimes(ranges);
  const remove = (index: number): void => onChange(ranges.filter((__, j) => j !== index));
  const times = (range: MinuteRange, i: number): ReactElement => (
    <>
      <ClockTimeBlank
        label="Start"
        value={toClockTime(range.start)}
        onChange={(clock) => update(i, 'start', clock)}
        readOnly={readOnly}
        need
        invalid={bad[i].start}
        pickerProps={STEP_PROPS}
      />{' '}
      to{' '}
      {range.end === DAY && endPicker?.index !== i ? (
        <Box
          component="span"
          data-invalid={bad[i].end || undefined}
          sx={bad[i].end ? { outline: (theme) => `1px solid ${theme.palette.error.main}`, borderRadius: '3px' } : {}}
        >
          <BlankButton
            label="End"
            value="midnight"
            readOnly={readOnly}
            invalid={bad[i].end}
            onClick={() => setEndPicker({ index: i, open: false })}
          />
        </Box>
      ) : (
        <ClockTimeBlank
          label="End"
          value={toClockTime(range.end)}
          onChange={(clock) => update(i, 'end', clock)}
          readOnly={readOnly}
          need
          invalid={bad[i].end}
          pickerProps={{
            ...STEP_PROPS,
            shortcuts: UNTIL_MIDNIGHT,
            open: endPicker?.index === i && endPicker.open,
            onOpen: () => setEndPicker({ index: i, open: true }),
            onClose: () => setEndPicker(null),
            // Only the shortcut means midnight: a typed 12:00 AM (even on the way to 12:30) stays 12:00 AM.
            onAccept: (_, context) => context.shortcut && set(i, 'end', DAY),
          }}
        />
      )}
    </>
  );
  return (
    <Stack spacing={dense ? 0.5 : 1}>
      {lead !== undefined ? (
        <Box sx={{ width: 'fit-content', maxWidth: '100%' }}>
          <Sentence>
            {lead}:{' '}
            {ranges.length === 0 ? (
              <Box component="span" sx={{ color: 'text.secondary' }}>
                not working.
              </Box>
            ) : (
              <>
                {ranges.map((range, i) => (
                  <Fragment key={i}>
                    {i > 0 && ' '}
                    {/* A stretch never breaks inside: the line wraps only between stretches. */}
                    <Box component="span" sx={{ whiteSpace: 'nowrap' }}>
                      from {times(range, i)}
                      {!readOnly && (
                        // Each ✕ removes the stretch right before it.
                        <IconButton
                          size="small"
                          aria-label="Remove these hours"
                          onClick={() => remove(i)}
                          sx={{ p: '2px', ml: '-2px', verticalAlign: 'middle' }}
                        >
                          <Close fontSize="small" />
                        </IconButton>
                      )}
                      {i < ranges.length - 1 ? ',' : '.'}
                    </Box>
                  </Fragment>
                ))}
              </>
            )}
          </Sentence>
        </Box>
      ) : (
        <>
          {ranges.length === 0 && (
            <Typography variant="body2" color="text.secondary">
              Not working
            </Typography>
          )}
          {ranges.map((range, i) => (
            // As wide as its words, so the ✕ sits right after the sentence instead of at the card's far edge.
            // One line always, like an override's stretch: the box can end up narrower than its words.
            <Box key={i} sx={{ width: 'fit-content', maxWidth: '100%', whiteSpace: 'nowrap' }}>
              <Sentence onRemove={readOnly ? undefined : () => remove(i)} removeLabel="Remove these hours">
                From {times(range, i)}.
              </Sentence>
            </Box>
          ))}
        </>
      )}
      <Typography
        component="div"
        variant="body2"
        sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}
      >
        {!readOnly && (
          <BlankButton
            ghost
            label={addLabel}
            readOnly={false}
            onClick={() => onChange([...ranges, nextRange(ranges)])}
          />
        )}
        {!readOnly && onNotWorking && ranges.length > 0 && (
          <BlankButton ghost label="Not working" readOnly={false} onClick={onNotWorking} />
        )}
        {extraActions}
      </Typography>
    </Stack>
  );
}
