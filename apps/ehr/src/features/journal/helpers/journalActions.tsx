import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import DescriptionIcon from '@mui/icons-material/Description';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import PersonIcon from '@mui/icons-material/Person';
import { ReactNode } from 'react';
import { JournalKind, JournalRow } from 'utils/lib/types/api/provider-journal.types';
import { getChartVisit, JournalRowRef, patientRecordUrl, reviewAndSignUrl, visitDetailsUrl } from './journalHelpers';

export type JournalActionKey = 'record' | 'progress' | 'details' | 'text';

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
}

export interface JournalActionHandlers {
  onText: (row: JournalRow) => void;
  onSelect: (key: string) => void;
}

/** Row icon order: the first three, a separator, then the rest. */
export const ROW_ICON_ORDER: JournalActionKey[] = ['record', 'progress', 'details', 'text'];
export const ROW_ICON_SEPARATOR_AFTER: JournalActionKey = 'details';
export const SIDE_BUTTON_ORDER: JournalActionKey[] = ['record', 'progress', 'details', 'text'];

export const buildJournalActions = (
  ref: JournalRowRef,
  kind: JournalKind,
  handlers: JournalActionHandlers
): JournalAction[] => {
  const { row } = ref;
  const patient = row.patient;
  if (!patient) return [];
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
  actions.push({
    key: 'text',
    label: 'Text',
    tooltip: 'Text the patient',
    icon: <ChatBubbleOutlineIcon />,
    onClick: () => handlers.onText(row),
    disabledReason: patient.phones.length ? undefined : 'No phone number on file',
  });
  return actions;
};
