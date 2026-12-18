import { Box, Link } from '@mui/material';
import { DateTime } from 'luxon';
import { MouseEvent, ReactElement } from 'react';
import { JournalItem } from 'utils/lib/types/api/provider-journal.types';
import { formatAge, JOURNAL_COLORS, journalItemLink } from '../helpers/journalHelpers';

interface Props {
  item: JournalItem;
  now: DateTime;
  /** Side column: the action wraps and is bolder. */
  inPanel?: boolean;
}

/** "Review CBC, resulted 2d 5h ago" — the action is the link, opening in a new tab. */
export const JournalItemLink = ({ item, now, inPanel }: Props): ReactElement => {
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
      <Link href={journalItemLink(item)} target="_blank" rel="noopener" sx={linkSx} onClick={stop}>
        {item.label}
      </Link>
      ,{' '}
      <Box
        component="span"
        sx={{ color: JOURNAL_COLORS.text2, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
      >
        {`${item.when} ${formatAge(item.since, now)} ago`}
      </Box>
    </Box>
  );
};
