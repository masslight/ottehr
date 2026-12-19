import DescriptionIcon from '@mui/icons-material/Description';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import PersonIcon from '@mui/icons-material/Person';
import { ReactNode } from 'react';
import { getChartVisit, JournalRowRef, patientRecordUrl, reviewAndSignUrl, visitDetailsUrl } from './journalHelpers';

export type JournalActionKey = 'record' | 'progress' | 'details';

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

/** Row icon order: the first three, a separator, then the rest. */
export const ROW_ICON_ORDER: JournalActionKey[] = ['record', 'progress', 'details'];
export const ROW_ICON_SEPARATOR_AFTER: JournalActionKey = 'details';
export const SIDE_BUTTON_ORDER: JournalActionKey[] = ['record', 'progress', 'details'];

export const buildJournalActions = (ref: JournalRowRef): JournalAction[] => {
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
  return actions;
};
