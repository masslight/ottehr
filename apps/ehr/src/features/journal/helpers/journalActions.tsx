import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import DescriptionIcon from '@mui/icons-material/Description';
import EditIcon from '@mui/icons-material/Edit';
import EventRepeatIcon from '@mui/icons-material/EventRepeat';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import PersonIcon from '@mui/icons-material/Person';
import PlayCircleIcon from '@mui/icons-material/PlayCircle';
import PostAddIcon from '@mui/icons-material/PostAdd';
import VideocamIcon from '@mui/icons-material/Videocam';
import { ReactNode } from 'react';
import { getChiefComplaintUrl } from 'src/features/visits/in-person/routing/helpers';
import { sidebarMenuIcons } from 'src/features/visits/shared/components/sidebarMenuIcons';
import { JournalKind, JournalRow, JournalVisit } from 'utils/lib/types/api/provider-journal.types';
import {
  erxUrl,
  followUpUrl,
  getChartVisit,
  getRowVisit,
  isReadyInToday,
  itemVisits,
  JournalRowRef,
  patientRecordUrl,
  reviewAndSignUrl,
  rowRole,
  visitDetailsUrl,
} from './journalHelpers';

export type JournalActionKey =
  | 'record'
  | 'progress'
  | 'details'
  | 'start'
  | 'join'
  | 'text'
  | 'note'
  | 'addendum'
  | 'followup'
  | 'rx';

export interface JournalAction {
  key: JournalActionKey;
  /** Side column button text. */
  label: string;
  /** Row icon hover text. */
  tooltip: string;
  icon: ReactNode;
  /** Opens in a new tab. */
  href?: string;
  onClick?: () => void;
  /** Set when the control is disabled; shown as its hover text. */
  disabledReason?: string;
  /** Side column only: the button's ▾ menu; an item with a disabledReason shows it as its hover text. */
  menu?: { label: string; onClick: () => void; disabledReason?: string }[];
}

export interface JournalActionHandlers {
  onStart: (row: JournalRow) => void;
  onText: (row: JournalRow) => void;
  onNote: (row: JournalRow) => void;
  onAddendum: (row: JournalRow, visit: JournalVisit) => void;
  onSelect: (key: string) => void;
  /** Set only when the signed-in user is looking at a colleague's journal. */
  onMakeMeProvider?: (visit: JournalVisit) => void;
  /** Assign Chart to Me is disabled for someone who can't be a provider, as in the command palette. */
  iAmProvider?: boolean;
  /** The signed-in user: Assign Chart to Me is disabled on visits they already hold. */
  myPractitionerId?: string;
}

/** Row icon order: the first three, a separator, then the rest. */
export const ROW_ICON_ORDER: JournalActionKey[] = [
  'record',
  'progress',
  'details',
  'start',
  'join',
  'text',
  'note',
  'addendum',
  'followup',
  'rx',
];
export const ROW_ICON_SEPARATOR_AFTER: JournalActionKey = 'details';
export const SIDE_BUTTON_ORDER: JournalActionKey[] = [
  'start',
  'join',
  'record',
  'progress',
  'details',
  'text',
  'note',
  'followup',
  'rx',
];

export const NO_PROGRESS_NOTE_REASON = 'No Progress Note yet';
export const NOT_CHARTED_REASON = "This visit hasn't been charted yet";
export const NOT_A_PROVIDER_REASON = 'Only a provider can take over a visit';
export const ALREADY_PROVIDER_REASON = 'You are already the provider for this chart.';

export const buildJournalActions = (
  ref: JournalRowRef,
  kind: JournalKind,
  handlers: JournalActionHandlers
): JournalAction[] => {
  const { row, section } = ref;
  const patient = row.patient;
  if (!patient) return [];
  const visit = getRowVisit(ref);
  const chartVisit = getChartVisit(ref);
  const actions: JournalAction[] = [
    {
      key: 'record',
      label: 'Patient Record',
      tooltip: 'Patient Record',
      icon: <PersonIcon />,
      href: patientRecordUrl(patient.patientId),
    },
  ];
  if (chartVisit) {
    actions.push(
      {
        key: 'progress',
        label: 'Progress Note',
        tooltip: 'Progress Note',
        icon: <DescriptionIcon />,
        href: reviewAndSignUrl(chartVisit),
        menu:
          kind === 'provider' && handlers.onMakeMeProvider
            ? [
                {
                  label: 'Assign Chart to Me and open note',
                  onClick: () => handlers.onMakeMeProvider?.(chartVisit),
                  disabledReason: !handlers.iAmProvider
                    ? NOT_A_PROVIDER_REASON
                    : handlers.myPractitionerId && chartVisit.attenderId === handlers.myPractitionerId
                    ? ALREADY_PROVIDER_REASON
                    : undefined,
                },
              ]
            : undefined,
      },
      {
        key: 'details',
        label: 'Visit Details',
        tooltip: 'Visit Details',
        icon: <InfoOutlinedIcon />,
        href: visitDetailsUrl(chartVisit),
      }
    );
  }
  if (row.visit && ((section === 'cu' && !row.lookahead) || isReadyInToday(ref))) {
    const role = rowRole(row, kind);
    // The tracking board's actions: on a virtual visit ready for the provider, Start Provider only opens the chart.
    if (row.visit.isTelemed && role === 'provider') {
      actions.push({
        key: 'join',
        label: 'Start Provider',
        tooltip: 'Start Provider (opens the chart in a new tab)',
        icon: <VideocamIcon />,
        href: getChiefComplaintUrl(row.visit.appointmentId),
      });
    } else {
      const label = role === 'provider' ? 'Start Provider' : 'Start Intake';
      actions.push({
        key: 'start',
        label,
        tooltip: `${label} (opens the chart in a new tab)`,
        icon: <PlayCircleIcon />,
        onClick: () => handlers.onStart(row),
      });
    }
  }
  actions.push(
    {
      key: 'text',
      label: 'Text',
      tooltip: 'Text the patient',
      icon: <ChatBubbleOutlineIcon />,
      onClick: () => handlers.onText(row),
      disabledReason: patient.phones.length ? undefined : 'No phone number on file',
    },
    {
      key: 'note',
      label: 'Free Form Note',
      tooltip: 'Add Free Form Note',
      icon: <EditIcon />,
      onClick: () => handlers.onNote(row),
    }
  );
  if (visit) {
    // The addendum goes on the visit Progress Note opens and the side column shows. Without a note there, a single
    // to-do visit with a note; with several, there's no one visit to pick, so it's disabled until this one is charted.
    const noteVisits = itemVisits(row).filter((v) => v.hasProgressNote);
    const target = chartVisit?.hasProgressNote
      ? chartVisit
      : noteVisits.length === 1
      ? noteVisits[0]
      : noteVisits.length === 0 && visit.hasProgressNote
      ? visit
      : undefined;
    // Before intake nothing is charted yet, so there is nothing to add an addendum to.
    const anyNote = noteVisits.some((v) => v.hasProgressNote) || visit.hasProgressNote || !!row.visit?.hasProgressNote;
    actions.push({
      key: 'addendum',
      label: 'Addendum',
      tooltip: 'Add Addendum',
      icon: <PostAddIcon />,
      disabledReason: !anyNote ? NO_PROGRESS_NOTE_REASON : target ? undefined : NOT_CHARTED_REASON,
      onClick: target ? () => handlers.onAddendum(row, target) : undefined,
    });
  }
  actions.push({
    key: 'followup',
    label: 'Follow-up',
    tooltip: 'Add Follow-up Visit',
    icon: <EventRepeatIcon />,
    href: followUpUrl(patient.patientId, chartVisit?.encounterId),
  });
  if (chartVisit) {
    actions.push({
      key: 'rx',
      label: 'eRX',
      tooltip: 'eRX',
      icon: sidebarMenuIcons['eRX'],
      href: erxUrl(chartVisit),
    });
  }
  return actions;
};
