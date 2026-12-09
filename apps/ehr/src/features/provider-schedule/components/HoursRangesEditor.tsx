import { Box, Stack, Typography } from '@mui/material';
import { DateTime, Duration } from 'luxon';
import { ReactElement, useEffect, useState } from 'react';
import {
  BlankButton,
  ClockTimeBlank,
  Sentence,
  TimeBlankPickerProps,
} from 'src/features/visits/in-person/components/procedures/narrative/InlineBlanks';
import { MinuteRange } from 'utils/lib/utils/scheduleRanges';
import { STEP } from '../scheduleModel';

const DAY = 24 * 60;

/** A new stretch after the last one (or 8:30–10:30 on an empty day). */
export const nextRange = (ranges: MinuteRange[]): MinuteRange => {
  const last = ranges[ranges.length - 1];
  const start = last ? Math.min(last.end + 60, 22 * 60) : 8 * 60 + 30;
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
  /** Label of the add link: "+ hours" (day editor, Admin) or "+ Hours" (week editor). */
  addLabel?: string;
  /** Shows "Not working" next to the add link when the day has hours. */
  onNotWorking?: () => void;
  extraActions?: ReactElement | false;
  dense?: boolean;
  disabled?: boolean;
}

/** "From [start] to [end]." per stretch in 10-minute steps, with ✕ per sentence and "+ hours" (req 27, 36). */
export function HoursRangesEditor({
  ranges,
  onChange,
  addLabel = '+ hours',
  onNotWorking,
  extraActions,
  dense,
  disabled,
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
    // A cleared, half-typed or off-step time isn't saved; the field shows it as invalid until it's fixed.
    if (clock && toMinutes(clock) % STEP === 0) set(index, field, toMinutes(clock));
  };

  const readOnly = Boolean(disabled);
  return (
    <Stack spacing={dense ? 0.5 : 1}>
      {ranges.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          Not working
        </Typography>
      )}
      {ranges.map((range, i) => (
        // As wide as its words, so the ✕ sits right after the sentence instead of at the card's far edge.
        <Box key={i} sx={{ width: 'fit-content', maxWidth: '100%' }}>
          <Sentence
            onRemove={readOnly ? undefined : () => onChange(ranges.filter((__, j) => j !== i))}
            removeLabel="Remove these hours"
          >
            From{' '}
            <ClockTimeBlank
              label="Start"
              value={toClockTime(range.start)}
              onChange={(clock) => update(i, 'start', clock)}
              readOnly={readOnly}
              need
              pickerProps={STEP_PROPS}
            />{' '}
            to{' '}
            {range.end === DAY && endPicker?.index !== i ? (
              <BlankButton
                label="End"
                value="midnight"
                readOnly={readOnly}
                onClick={() => setEndPicker({ index: i, open: false })}
              />
            ) : (
              <ClockTimeBlank
                label="End"
                value={toClockTime(range.end)}
                onChange={(clock) => update(i, 'end', clock)}
                readOnly={readOnly}
                need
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
            .
          </Sentence>
        </Box>
      ))}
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
