import { WarningAmberOutlined } from '@mui/icons-material';
import { Box, Link } from '@mui/material';
import { DateTime } from 'luxon';
import { KeyboardEvent, MouseEvent, ReactElement } from 'react';
import { GenericToolTip } from 'src/components/GenericToolTip';
import { StatusChip } from 'src/components/StatusChip';
import { JournalItem } from 'utils/lib/types/api/provider-journal.types';
import { TaskAlertDisplay } from 'utils/lib/types/data/tasks/types';
import { formatAge, JOURNAL_COLORS, journalItemLink } from '../helpers/journalHelpers';

interface Props {
  item: JournalItem;
  now: DateTime;
  /** A task opens its task menu next to the to-do; Review & Sign opens its page. */
  onOpenTask: (item: JournalItem, anchor: HTMLElement) => void;
  /** Side column: the action wraps and is bolder. */
  inPanel?: boolean;
}

/** "Review CBC, resulted 2d 5h ago" — a task's name opens its menu; Review & Sign's opens the page in a new tab. */
export const JournalItemLink = ({ item, now, onOpenTask, inPanel }: Props): ReactElement => {
  const isTask = !!item.taskId;
  const stop = (e: MouseEvent): void => e.stopPropagation();
  const linkSx = {
    color: 'primary.main',
    cursor: 'pointer',
    fontWeight: inPanel ? 500 : undefined,
    px: '2px',
    py: '1px',
    borderRadius: '3px',
    textDecoration: 'none',
    '&:hover': { textDecoration: 'underline' },
  };
  return (
    // The name wraps so a long lab name stays in its column instead of running under the row's icons.
    <Box component="span">
      {isTask ? (
        // An inline span, not a <button>, so a long name wraps with the text after it in the side column.
        <Link
          component="span"
          role="button"
          tabIndex={0}
          sx={linkSx}
          aria-haspopup="menu"
          onClick={(e: MouseEvent<HTMLElement>) => {
            stop(e);
            onOpenTask(item, e.currentTarget);
          }}
          onKeyDown={(e: KeyboardEvent<HTMLElement>) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            e.stopPropagation();
            onOpenTask(item, e.currentTarget);
          }}
        >
          {item.label}
        </Link>
      ) : (
        <Link href={journalItemLink(item)} target="_blank" rel="noopener" sx={linkSx} onClick={stop}>
          {item.label}
        </Link>
      )}
      {item.alert && (
        // Same icon and hover as the Tasks page's alert.
        <GenericToolTip title={TaskAlertDisplay[item.alert] ?? item.alert} placement="top">
          <WarningAmberOutlined fontSize="small" color="warning" sx={{ ml: '5px', verticalAlign: 'middle' }} />
        </GenericToolTip>
      )}
      ,{' '}
      <Box
        component="span"
        sx={{ color: JOURNAL_COLORS.text2, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
      >
        {/* The age is the item's own (a result counts from when it came back), so the holder's name follows it. */}
        {item.assignedTo && item.when === 'assigned'
          ? `assigned to ${item.assignedTo} ${formatAge(item.since, now)} ago`
          : `${item.when} ${formatAge(item.since, now)} ago${
              item.assignedTo ? `, assigned to ${item.assignedTo}` : ''
            }`}
      </Box>
      {item.overdue && (
        // The Tasks page's chip for a referral task past its due date.
        <Box component="span" sx={{ display: 'inline-block', ml: 1, verticalAlign: 'middle' }}>
          <StatusChip status="Overdue" style="orange" />
        </Box>
      )}
    </Box>
  );
};
