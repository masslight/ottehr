import { Box, Tooltip, Typography } from '@mui/material';
import { DateTime } from 'luxon';
import { memo, ReactElement, ReactNode, useMemo } from 'react';
import { FlaggedReasonIcon } from 'src/components/FlaggedReasonIcon';
import { PatientDateOfBirth } from 'src/components/PatientDateOfBirth';
import { DEFAULT_TOOLTIP_PROPS } from 'src/components/WithTooltip';
import { FLAGGED_REASON_FOR_VISIT_TOOLTIP } from 'src/constants';
import { JournalItem, JournalKind, JournalRow as JournalRowData } from 'utils/lib/types/api/provider-journal.types';
import { buildJournalActions, JournalActionHandlers, ROW_ICON_ORDER } from '../helpers/journalActions';
import {
  formatAge,
  formatVisitDay,
  inProgressLabel,
  isFlaggedReason,
  isInProgress,
  isReadyInToday,
  JOURNAL_COLORS,
  JournalRowRef,
  lookaheadLabel,
  ROW_ACTIONS_CLASS,
  ROW_ICON_GAP,
  ROW_ICON_SIZE,
  rowRole,
} from '../helpers/journalHelpers';
import { DotColor, JournalDot } from './JournalDot';
import { JournalItemLink } from './JournalItemLink';
import { JournalRowActions } from './JournalRowActions';

interface Props {
  rowRef: JournalRowRef;
  kind: JournalKind;
  now: DateTime;
  selected: boolean;
  /** Must not change between renders, or every row redraws. */
  handlers: JournalActionHandlers;
  onSelect: (key: string) => void;
  onOpenTask: (row: JournalRowData, item: JournalItem, anchor: HTMLElement) => void;
}

/*
 * Lists too narrow for the name, 160px of to-dos and every icon on one line put the to-dos under the name. The list's
 * width, not the window's: next to the side column the list is far narrower than the window. An icon takes 40px, its
 * 34px and the gap. 266px is the rest of the line: the section's and the row's padding and border, the dot, the name
 * and the gaps.
 */
const NARROW_LIST_QUERY = `@container (max-width: ${266 + 160 + ROW_ICON_ORDER.length * 40}px)`;

export const QUIET_SX = { color: JOURNAL_COLORS.text2, fontSize: '13.5px' };
export const FLAG_SX = { color: JOURNAL_COLORS.red, fontSize: '13px', fontWeight: 500, whiteSpace: 'nowrap' };

/** The tracking board's flagged-reason icon and hover; with a reason, the reason follows in red. */
export const FlaggedReason = ({ reason }: { reason?: string }): ReactElement => (
  <Tooltip {...DEFAULT_TOOLTIP_PROPS} title={FLAGGED_REASON_FOR_VISIT_TOOLTIP}>
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', ...(reason && FLAG_SX) }}>
      <FlaggedReasonIcon />
      {reason}
    </Box>
  </Tooltip>
);

const dotColor = (ref: JournalRowRef, kind: JournalKind): DotColor => {
  switch (ref.section) {
    case 'cu':
      return ref.row.lookahead ? 'none' : 'blue';
    case 'td':
      if (isReadyInToday(ref)) return 'blue';
      return isInProgress(ref.row, kind) ? 'purple' : 'orange';
    case 'tdd':
    case 'pa':
      return 'green';
    default:
      return 'orange';
  }
};

/** Goes inside the piece before it, right after its text, so it never wraps onto a line of its own. */
export const ItemSeparator = (): ReactElement => (
  <Box component="span" sx={{ color: JOURNAL_COLORS.line, ml: '6px' }}>
    |
  </Box>
);

/** Memoized: a journal can have hundreds of rows, and picking one should redraw only the two that change. */
export const JournalRow = memo(function JournalRow({
  rowRef,
  kind,
  now,
  selected,
  handlers,
  onSelect,
  onOpenTask,
}: Props): ReactElement {
  const { row, section } = rowRef;
  const actions = useMemo(() => buildJournalActions(rowRef, kind, handlers), [rowRef, kind, handlers]);
  const items = row.items.map((item, index) => (
    <Box component="span" key={item.id}>
      <JournalItemLink item={item} now={now} onOpenTask={(item, anchor) => onOpenTask(row, item, anchor)} />
      {index < row.items.length - 1 && <ItemSeparator />}
    </Box>
  ));

  let todo: ReactNode;
  if (section === 'cu') {
    // The reason shows in the side column, a flag on the row too; open to-dos follow, so the provider walks in knowing.
    todo = (
      <>
        {isFlaggedReason(row.visit?.reasonForVisit) && <FlaggedReason />}
        <Box component="span" sx={QUIET_SX}>
          {row.lookahead || !row.waitingSince ? (
            lookaheadLabel(rowRole(row, kind))
          ) : (
            <>
              Waiting{' '}
              <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {formatAge(row.waitingSince, now)}
              </Box>
              {row.room ? ` in room ${row.room}` : ''}
            </>
          )}
          {items.length > 0 && <ItemSeparator />}
        </Box>
        {items}
      </>
    );
  } else if (section === 'tdd') {
    todo = (
      <Box component="span" sx={QUIET_SX}>
        Nothing to do
      </Box>
    );
  } else if (section === 'pa') {
    todo = (
      <Box component="span" sx={QUIET_SX}>
        {row.visit ? `${formatVisitDay(row.visit.start)} · ` : ''}Nothing to do
      </Box>
    );
  } else if (isReadyInToday(rowRef) && row.waitingSince) {
    todo = (
      <>
        <Box component="span" sx={QUIET_SX}>
          Ready for provider, waiting{' '}
          <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums' }}>
            {formatAge(row.waitingSince, now)}
          </Box>
          {row.room ? ` in room ${row.room}` : ''}
          {items.length > 0 && <ItemSeparator />}
        </Box>
        {items}
      </>
    );
  } else if (section === 'td' && isInProgress(row, kind)) {
    todo = (
      <>
        <Box component="span" sx={QUIET_SX}>
          {inProgressLabel(rowRole(row, kind))}
          {items.length > 0 && <ItemSeparator />}
        </Box>
        {items}
      </>
    );
  } else {
    todo = items;
  }

  const lookahead = section === 'cu' && !!row.lookahead;
  return (
    <Box
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={() => onSelect(rowRef.key)}
      onKeyDown={(e) => {
        // The row's own keys only: its icons and links get theirs.
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(rowRef.key);
        }
      }}
      sx={(theme) => ({
        display: 'grid',
        // 170px fits the widest name-column line, the date of birth ("DOB: 08/28/2024 (23 m)" is 162px in 14px Rubik).
        gridTemplateColumns: '10px 170px minmax(0, 1fr) auto',
        columnGap: '12px',
        alignItems: 'center',
        minHeight: 40,
        padding: '3px 6px 3px 10px',
        border: lookahead ? `1.5px dashed ${JOURNAL_COLORS.rowLineDash}` : `1px solid ${JOURNAL_COLORS.rowLine}`,
        borderRadius: '6px',
        cursor: 'pointer',
        '&:hover': { bgcolor: JOURNAL_COLORS.hover },
        // Transparent rather than removed: the to-dos don't move when the icons appear, and keyboard and screen
        // reader users still reach them. Only keyboard focus keeps them up: a clicked icon keeps focus (and a closed
        // dialog hands it back), which would leave its row's icons showing.
        [`& .${ROW_ACTIONS_CLASS}`]: { opacity: 0 },
        [`&:hover .${ROW_ACTIONS_CLASS}, &:has(:focus-visible) .${ROW_ACTIONS_CLASS}`]: { opacity: 1 },
        ...(selected && {
          borderColor: theme.palette.primary.main,
          bgcolor: JOURNAL_COLORS.selected,
          boxShadow: `inset 3px 0 0 ${theme.palette.primary.main}`,
          '&:hover': { bgcolor: JOURNAL_COLORS.selected },
        }),
        [NARROW_LIST_QUERY]: {
          gridTemplateColumns: '10px minmax(170px, 1fr) auto',
          rowGap: '2px',
          py: '6px',
          '& .journal-todo': { gridColumn: 2, gridRow: 2 },
          // Beside both lines: icons that wrap would otherwise make the name's line as tall as they are. At most five
          // to a line, for two even lines that leave the to-dos room; 1ch is for the separator, which is narrower.
          [`& .${ROW_ACTIONS_CLASS}`]: {
            gridColumn: 3,
            gridRow: '1 / span 2',
            maxWidth: `calc(${5 * (ROW_ICON_SIZE + ROW_ICON_GAP)}px + 1ch)`,
          },
        },
      })}
    >
      <JournalDot color={dotColor(rowRef, kind)} />
      {row.patient ? (
        <Box sx={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <Typography
            component="span"
            sx={{
              fontWeight: 600,
              fontSize: 14,
              minWidth: 0,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {row.patient.name}
          </Typography>
          {row.patient.birthDate && <PatientDateOfBirth dateOfBirth={row.patient.birthDate} />}
        </Box>
      ) : (
        <span />
      )}
      <Box
        className="journal-todo"
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '2px 6px',
          alignItems: 'center',
          minWidth: 0,
          fontSize: '13.5px',
        }}
      >
        {todo}
      </Box>
      <JournalRowActions actions={actions} />
    </Box>
  );
});
