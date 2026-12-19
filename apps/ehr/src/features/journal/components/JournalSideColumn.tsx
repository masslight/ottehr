import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown';
import PhoneIcon from '@mui/icons-material/Phone';
import { Box, Button, ButtonGroup, Link, Menu, MenuItem, Tooltip, Typography } from '@mui/material';
import { DateTime } from 'luxon';
import { ReactElement, ReactNode, useState } from 'react';
import { PatientDateOfBirth } from 'src/components/PatientDateOfBirth';
import { RoundedButton } from 'src/components/RoundedButton';
import { DEFAULT_TOOLTIP_PROPS } from 'src/components/WithTooltip';
import { JournalItem, JournalKind, JournalRow, JournalVisit } from 'utils/lib/types/api/provider-journal.types';
import { FAX_TASK } from 'utils/lib/types/data/tasks/types';
import { JournalAction, SIDE_BUTTON_ORDER } from '../helpers/journalActions';
import {
  countTodayVisits,
  formatAge,
  formatSeenAgo,
  getChartVisit,
  inProgressLabel,
  isFlaggedReason,
  isInProgress,
  isReadyInToday,
  JOURNAL_COLORS,
  journalItemLink,
  JournalRowRef,
  lookaheadLabel,
  rowRole,
  sideColumnPhones,
  visitHeading,
} from '../helpers/journalHelpers';
import { JournalItemLink } from './JournalItemLink';
import { FlaggedReason } from './JournalRow';

interface Props {
  selected: JournalRowRef | undefined;
  kind: JournalKind;
  now: DateTime;
  actions: JournalAction[];
  onOpenChat: (row: JournalRow, item: JournalItem) => void;
  onAddendum: (row: JournalRow, visit: JournalVisit) => void;
  /** Whether a to-do gets a Complete button (none: undefined), and why it's disabled. */
  taskCompletion?: (item: JournalItem) => { disabledReason?: string } | undefined;
  onCompleteTask?: (item: JournalItem) => Promise<void>;
}

const PANEL_SX = {
  bgcolor: 'background.paper',
  border: `1px solid ${JOURNAL_COLORS.line}`,
  borderRadius: '8px',
  p: 2,
  display: 'flex',
  flexDirection: 'column',
  gap: '12px',
  minWidth: 0,
};
const LINE_SX = { fontSize: '13.5px', lineHeight: 1.45 };
const META_SX = { color: JOURNAL_COLORS.text2, fontSize: '13px' };
const TODO_SX = {
  display: 'flex',
  flexDirection: 'column',
  gap: '1px',
  padding: '6px 8px',
  border: `1px solid ${JOURNAL_COLORS.line}`,
  borderRadius: '6px',
};
const SECTION_HEADING_SX = {
  fontSize: '12px',
  fontWeight: 500,
  textTransform: 'uppercase',
  letterSpacing: '.04em',
  color: JOURNAL_COLORS.text2,
  margin: '2px 0 -4px',
};
const BUTTON_SX = {
  height: 34,
  padding: '0 14px 0 10px',
  borderRadius: '17px',
  fontSize: '13.5px',
  fontWeight: 500,
  textTransform: 'none',
  whiteSpace: 'nowrap',
  gap: '6px',
  '& svg': { width: 17, height: 17 },
  '&.Mui-disabled': { borderColor: JOURNAL_COLORS.disabledLine, color: JOURNAL_COLORS.disabledText },
};

const Panel = ({ children }: { children: ReactNode }): ReactElement => <Box sx={PANEL_SX}>{children}</Box>;

const Dot = (): ReactElement => (
  <Box component="span" sx={META_SX}>
    {' · '}
  </Box>
);

const SideButton = ({ action, primary }: { action: JournalAction; primary?: boolean }): ReactElement => {
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const disabled = !!action.disabledReason;
  const main = (
    <Button
      variant={primary ? 'contained' : 'outlined'}
      size="small"
      startIcon={action.icon}
      disabled={disabled}
      sx={BUTTON_SX}
      {...(action.href && !disabled
        ? { component: 'a', href: action.href, target: '_blank', rel: 'noopener' }
        : { onClick: action.onClick })}
    >
      {action.label}
    </Button>
  );
  // A split button, like the Progress Note's Discharge: the main part does what the plain button does.
  const button =
    action.menu && !disabled ? (
      <>
        <ButtonGroup variant="outlined" size="small" sx={{ '& .MuiButtonGroup-grouped': { minWidth: 0 } }}>
          {main}
          <Button
            aria-label={`${action.label} options`}
            onClick={(e) => setMenuAnchor(e.currentTarget)}
            sx={{ ...BUTTON_SX, padding: '0 6px' }}
          >
            <ArrowDropDownIcon fontSize="small" />
          </Button>
        </ButtonGroup>
        <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={() => setMenuAnchor(null)}>
          {action.menu.map((item) => {
            const menuItem = (
              <MenuItem
                key={item.label}
                disabled={!!item.disabledReason}
                onClick={() => {
                  setMenuAnchor(null);
                  item.onClick();
                }}
              >
                {item.label}
              </MenuItem>
            );
            // A disabled item gets no pointer events; its wrapper does, so its hover says why.
            return item.disabledReason ? (
              <Tooltip key={item.label} {...DEFAULT_TOOLTIP_PROPS} title={item.disabledReason}>
                <span>{menuItem}</span>
              </Tooltip>
            ) : (
              menuItem
            );
          })}
        </Menu>
      </>
    ) : (
      main
    );
  return disabled ? (
    <Tooltip {...DEFAULT_TOOLTIP_PROPS} title={action.disabledReason}>
      <span>{button}</span>
    </Tooltip>
  ) : (
    button
  );
};

const AddendumLink = ({ onClick }: { onClick: () => void }): ReactElement => (
  <Link
    component="button"
    type="button"
    onClick={onClick}
    sx={{
      ml: 'auto',
      fontSize: '13px',
      fontWeight: 500,
      whiteSpace: 'nowrap',
      textDecoration: 'none',
      '&:hover': { textDecoration: 'underline' },
    }}
  >
    + Addendum
  </Link>
);

/** Everything a row does not show, with the icons as buttons. */
/** The Tasks page's Complete, one per task, so a row with several tasks completes each on its own. */
const CompleteTaskButton = ({
  label,
  disabledReason,
  onComplete,
}: {
  /** Names the task, since a row can hold several Complete buttons. */
  label: string;
  disabledReason?: string;
  onComplete: () => Promise<void>;
}): ReactElement => {
  const [completing, setCompleting] = useState(false);
  const button = (
    <RoundedButton
      variant="contained"
      size="small"
      disabled={!!disabledReason}
      loading={completing}
      onClick={async () => {
        setCompleting(true);
        try {
          await onComplete();
        } finally {
          setCompleting(false);
        }
      }}
      aria-label={`Complete '${label}'`}
      sx={{ flexShrink: 0, height: 28, fontSize: '13px' }}
    >
      Complete
    </RoundedButton>
  );
  // A disabled button gets no pointer events; its wrapper does, so its hover says why.
  return disabledReason ? (
    <Tooltip {...DEFAULT_TOOLTIP_PROPS} title={disabledReason}>
      <Box component="span" sx={{ flexShrink: 0 }}>
        {button}
      </Box>
    </Tooltip>
  ) : (
    button
  );
};

/** The phone that booked the row's visit, or the account phones when staff booked it or there is no visit. */
const Phones = ({ numbers }: { numbers: string[] }): ReactElement => (
  <>
    <Box sx={SECTION_HEADING_SX}>Phones</Box>
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
      {numbers.map((number) => (
        <Box
          key={number}
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            fontSize: '13.5px',
            color: JOURNAL_COLORS.text2,
            userSelect: 'all',
          }}
        >
          <PhoneIcon sx={{ width: 13, height: 13 }} />
          <Box component="b" sx={{ fontWeight: 500, color: 'text.primary', fontVariantNumeric: 'tabular-nums' }}>
            {number}
          </Box>
        </Box>
      ))}
    </Box>
  </>
);

export const JournalSideColumn = ({
  selected,
  kind,
  now,
  actions,
  onOpenChat,
  onAddendum,
  taskCompletion,
  onCompleteTask,
}: Props): ReactElement => {
  if (!selected) {
    return (
      <Panel>
        <Box sx={{ color: JOURNAL_COLORS.text2, fontSize: '13.5px', textAlign: 'center', padding: '28px 8px' }}>
          Select a row
        </Box>
      </Panel>
    );
  }
  const { row, section } = selected;
  const patient = row.patient;
  const phoneNumbers = sideColumnPhones(selected);

  const buttons = (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, borderTop: `1px solid ${JOURNAL_COLORS.divider}`, pt: 1.5 }}>
      {SIDE_BUTTON_ORDER.map((key) => actions.find((a) => a.key === key))
        .filter((a): a is JournalAction => !!a)
        .map((action) => (
          <SideButton key={action.key} action={action} />
        ))}
    </Box>
  );

  // An item with no patient (an unmatched fax, eRx notifications): the to-do and an Open button
  // (Match for an unmatched fax, as on the Tasks page).
  if (!patient) {
    const item = row.items[0];
    if (!item) return <Panel>Select a row</Panel>;
    const buttonLabel =
      item.kind === 'fax' && item.code === FAX_TASK.code.matchInboundFax && item.communicationId ? 'Match' : 'Open';
    return (
      <Panel>
        <Typography component="h3" sx={{ fontSize: 18, fontWeight: 600, color: 'primary.dark' }}>
          {item.label}
        </Typography>
        <Box sx={{ ...LINE_SX, color: JOURNAL_COLORS.text2, fontVariantNumeric: 'tabular-nums' }}>
          {item.when} {formatAge(item.since, now)} ago
        </Box>
        <Box
          sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, borderTop: `1px solid ${JOURNAL_COLORS.divider}`, pt: 1.5 }}
        >
          <SideButton
            primary
            action={{
              key: 'record',
              label: buttonLabel,
              tooltip: buttonLabel,
              icon: null,
              href: journalItemLink(item),
            }}
          />
        </Box>
      </Panel>
    );
  }

  // A flagged reason reads as the tracking board shows it, in every section.
  const reasonText = (reason: string): ReactNode =>
    isFlaggedReason(reason) ? <FlaggedReason reason={reason} /> : reason;
  const visitLine = (visit: JournalVisit): ReactElement => (
    <Box sx={{ ...LINE_SX, display: 'flex', alignItems: 'baseline', gap: 1 }}>
      <span>{visitHeading(visit, now)}</span>
      {visit.hasProgressNote && <AddendumLink onClick={() => onAddendum(row, visit)} />}
    </Box>
  );
  const todo = (item: JournalRow['items'][number]): ReactElement => {
    const completion = onCompleteTask && taskCompletion?.(item);
    const link = <JournalItemLink item={item} now={now} onOpenChat={(item) => onOpenChat(row, item)} inPanel />;
    return (
      <Box
        key={item.id}
        sx={item.assignedTo ? { ...TODO_SX, border: `1px dashed ${JOURNAL_COLORS.rowLineDash}` } : TODO_SX}
      >
        {completion ? (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>{link}</Box>
            <CompleteTaskButton
              label={item.title ?? item.label}
              disabledReason={completion.disabledReason}
              onComplete={() => onCompleteTask(item)}
            />
          </Box>
        ) : (
          link
        )}
      </Box>
    );
  };
  // Tasks on this provider's visits that someone else holds sit apart, under their own heading.
  const ownItems = row.items.filter((item) => !item.assignedTo);
  const othersItems = row.items.filter((item) => item.assignedTo);

  // Every Today row (in room, ready, with to-dos, nothing to do) names a second visit today.
  const todayVisits = section === 'td' || section === 'tdd' ? countTodayVisits(row, now) : 0;
  let meta: string | undefined = todayVisits > 1 ? `${todayVisits} visits today` : undefined;
  let body: ReactNode;
  if (section === 'np') {
    meta = 'No recent visit';
    body = ownItems.map(todo);
  } else if (section === 'cu' && row.visit) {
    const reason = row.visit.reasonForVisit;
    body = (
      <>
        {visitLine(row.visit)}
        <Box sx={LINE_SX}>
          {row.lookahead || !row.waitingSince ? (
            lookaheadLabel(rowRole(row, kind))
          ) : (
            <>
              Waiting{' '}
              <Box component="span" sx={{ color: JOURNAL_COLORS.text2, fontVariantNumeric: 'tabular-nums' }}>
                {formatAge(row.waitingSince, now)}
              </Box>
              {row.room ? ` in room ${row.room}` : ''}
            </>
          )}
          {reason && (
            <>
              <Dot />
              {reasonText(reason)}
            </>
          )}
        </Box>
        {ownItems.map(todo)}
      </>
    );
  } else if (
    section === 'tdd' ||
    section === 'pa' ||
    (section === 'td' && (isInProgress(row, kind) || isReadyInToday(selected)))
  ) {
    const visit = row.visit;
    body = (
      <>
        {visit && visitLine(visit)}
        {visit?.reasonForVisit && <Box sx={LINE_SX}>{reasonText(visit.reasonForVisit)}</Box>}
        <Box sx={LINE_SX}>
          {section !== 'td' ? (
            'Nothing to do'
          ) : isReadyInToday(selected) && row.waitingSince ? (
            <>
              Ready for provider, waiting{' '}
              <Box component="span" sx={{ color: JOURNAL_COLORS.text2, fontVariantNumeric: 'tabular-nums' }}>
                {formatAge(row.waitingSince, now)}
              </Box>
              {row.room ? ` in room ${row.room}` : ''}
            </>
          ) : (
            inProgressLabel(rowRole(row, kind))
          )}
        </Box>
        {ownItems.map(todo)}
      </>
    );
  } else {
    // The visit Progress Note opens (on Today, today's visit), then every to-do, as on the row.
    const visit = getChartVisit(selected);
    if (section !== 'td' && row.lastSeen) {
      meta = `Seen ${formatSeenAgo(row.lastSeen, now)} ago`;
    }
    body = (
      <>
        {visit && visitLine(visit)}
        {visit?.reasonForVisit && <Box sx={LINE_SX}>{reasonText(visit.reasonForVisit)}</Box>}
        {ownItems.map(todo)}
      </>
    );
  }

  return (
    <Panel>
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, flexWrap: 'wrap' }}>
        <Typography component="h3" sx={{ fontSize: 18, fontWeight: 600, color: 'primary.dark' }}>
          {patient.name}
        </Typography>
        {patient.birthDate && <PatientDateOfBirth dateOfBirth={patient.birthDate} />}
        {meta && <Box sx={{ ...META_SX, ml: 'auto' }}>{meta}</Box>}
      </Box>
      {body}
      {othersItems.length > 0 && (
        <>
          <Box sx={SECTION_HEADING_SX}>Assigned to others</Box>
          {othersItems.map(todo)}
        </>
      )}
      {phoneNumbers.length > 0 && <Phones numbers={phoneNumbers} />}
      {buttons}
    </Panel>
  );
};
