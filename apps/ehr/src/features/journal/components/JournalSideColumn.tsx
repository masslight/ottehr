import PhoneIcon from '@mui/icons-material/Phone';
import { Box, Button, Skeleton, Tooltip, Typography } from '@mui/material';
import { DateTime } from 'luxon';
import { ReactElement, ReactNode } from 'react';
import { PatientDateOfBirth } from 'src/components/PatientDateOfBirth';
import { DEFAULT_TOOLTIP_PROPS } from 'src/components/WithTooltip';
import { JournalKind, JournalPatient, JournalVisit } from 'utils/lib/types/api/provider-journal.types';
import { JournalAction, SIDE_BUTTON_ORDER } from '../helpers/journalActions';
import {
  countTodayVisits,
  formatAge,
  inProgressLabel,
  isFlaggedReason,
  isInProgress,
  isReadyInToday,
  JOURNAL_COLORS,
  JournalRowRef,
  lookaheadLabel,
  rowRole,
  visitHeading,
} from '../helpers/journalHelpers';
import { useJournalPhoneLabels } from '../hooks/useJournalPhoneLabels';
import { FlaggedReason } from './JournalRow';

interface Props {
  selected: JournalRowRef | undefined;
  kind: JournalKind;
  now: DateTime;
  actions: JournalAction[];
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

const SideButton = ({ action }: { action: JournalAction }): ReactElement => {
  const disabled = !!action.disabledReason;
  const main = (
    <Button
      variant="outlined"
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
  return disabled ? (
    <Tooltip {...DEFAULT_TOOLTIP_PROPS} title={action.disabledReason}>
      <span>{main}</span>
    </Tooltip>
  ) : (
    main
  );
};

/** Everything a row does not show, with the icons as buttons. */
/** Account phones; each phone's consent signer loads when the patient is shown. */
const Phones = ({ patient }: { patient: JournalPatient }): ReactElement => {
  const { data, isLoading } = useJournalPhoneLabels(patient.patientId);
  return (
    <>
      <Box sx={SECTION_HEADING_SX}>Phones</Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        {patient.phones.map((phone, index) => {
          const signer = data?.labels.find((l) => l.recipientResourceUri === phone.recipientResourceUri)?.signer;
          return (
            <Box
              key={`${phone.recipientResourceUri}-${index}`}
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
              {isLoading ? (
                <Skeleton variant="text" width={96} aria-label="Loading who signed for this phone" />
              ) : (
                signer && <span>{signer}</span>
              )}
              <Box component="b" sx={{ fontWeight: 500, color: 'text.primary', fontVariantNumeric: 'tabular-nums' }}>
                {phone.number}
              </Box>
            </Box>
          );
        })}
      </Box>
    </>
  );
};

export const JournalSideColumn = ({ selected, kind, now, actions }: Props): ReactElement => {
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

  const buttons = (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, borderTop: `1px solid ${JOURNAL_COLORS.divider}`, pt: 1.5 }}>
      {SIDE_BUTTON_ORDER.map((key) => actions.find((a) => a.key === key))
        .filter((a): a is JournalAction => !!a)
        .map((action) => (
          <SideButton key={action.key} action={action} />
        ))}
    </Box>
  );

  // A flagged reason reads as the tracking board shows it, in every section.
  const reasonText = (reason: string): ReactNode =>
    isFlaggedReason(reason) ? <FlaggedReason reason={reason} /> : reason;
  const visitLine = (visit: JournalVisit): ReactElement => (
    <Box sx={{ ...LINE_SX, display: 'flex', alignItems: 'baseline', gap: 1 }}>
      <span>{visitHeading(visit, now)}</span>
    </Box>
  );
  // Every Today row (in room, ready, with to-dos, nothing to do) names a second visit today.
  const todayVisits = section === 'td' || section === 'tdd' ? countTodayVisits(row, now) : 0;
  const meta = todayVisits > 1 ? `${todayVisits} visits today` : undefined;
  let body: ReactNode;
  if (section === 'cu' && row.visit) {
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
      {patient.phones.length > 0 && <Phones patient={patient} />}
      {buttons}
    </Panel>
  );
};
