import { Box, Link } from '@mui/material';
import { DateTime } from 'luxon';
import { KeyboardEvent, MouseEvent, ReactElement } from 'react';
import { JournalItem } from 'utils/lib/types/api/provider-journal.types';
import { formatAge, JOURNAL_COLORS, journalItemLink, opensTaskNotes } from '../helpers/journalHelpers';

interface Props {
  item: JournalItem;
  now: DateTime;
  /** Text-message items and unread Support Chat requests open the chat, and general tasks their Task notes, instead of a page. */
  onOpenChat: (item: JournalItem) => void;
  /** Side column: the action wraps and is bolder. */
  inPanel?: boolean;
}

/** "Review CBC, resulted 2d 5h ago" — the action is the link, opening in a new tab. */
export const JournalItemLink = ({ item, now, onOpenChat, inPanel }: Props): ReactElement => {
  const isChat = opensTaskNotes(item);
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
      {isChat ? (
        // An inline span, not a <button>, so a long name wraps with the text after it in the side column.
        <Link
          component="span"
          role="button"
          tabIndex={0}
          sx={linkSx}
          onClick={(e: MouseEvent) => {
            stop(e);
            onOpenChat(item);
          }}
          onKeyDown={(e: KeyboardEvent) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            e.stopPropagation();
            onOpenChat(item);
          }}
        >
          {item.label}
        </Link>
      ) : (
        <Link href={journalItemLink(item)} target="_blank" rel="noopener" sx={linkSx} onClick={stop}>
          {item.label}
        </Link>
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
    </Box>
  );
};
