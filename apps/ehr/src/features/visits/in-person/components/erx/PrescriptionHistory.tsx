import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowRightIcon from '@mui/icons-material/KeyboardArrowRight';
import { Box, IconButton, Link, Tooltip } from '@mui/material';
import { Practitioner } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { FC, Fragment, ReactElement, ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { PrescribedMedicationDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { formatDateToMDYWithTime } from 'utils/lib/utils/date';
import { compoundDetailsText, quantityText } from './prescriptionLines';
import {
  erxEventText,
  isApprovedChangeRequest,
  isApprovedRefillRequest,
  prescriptionRefills,
} from './prescriptionStatus';

// From the approved order history mockup (erx-order-history.html); the caret from erx-row-details-mockups.html
const EDGE = '#DFE5E9';
const MUTED = 'rgba(0,0,0,.6)';
const FAINT = 'rgba(0,0,0,.45)';
const PANEL_SX = {
  border: `1px solid ${EDGE}`,
  borderRadius: '8px',
  boxShadow: '0 8px 24px rgba(15,52,124,.14)',
  background: '#FFFFFF',
  padding: '14px 16px',
};

// The rail's dot: green when accepted or filled, orange for a cancellation, blue otherwise.
const OK_CODES = ['accepted', 'dispensed', 'partiallydispensed'];
const CANCEL_CODES = ['cancelrequested', 'cancelled', 'canceldenied'];
const dotColor = (code: string): string =>
  OK_CODES.includes(code) ? '#2E7D32' : CANCEL_CODES.includes(code) ? '#ED6C02' : '#1976D2';

const TIMELINE_SX = {
  display: 'flex',
  flexDirection: 'column',
  fontSize: '13.5px',
  color: 'rgba(0,0,0,.87)',
  '& .ev': { display: 'grid', gridTemplateColumns: '128px 14px minmax(0,1fr)', gap: '10px' },
  '& .when': {
    color: MUTED,
    textAlign: 'right',
    padding: '5px 0',
    whiteSpace: 'nowrap',
    fontVariantNumeric: 'tabular-nums',
  },
  '& .rail': { position: 'relative' },
  '& .rail::before': {
    content: '""',
    position: 'absolute',
    left: '6px',
    top: 0,
    bottom: 0,
    width: '2px',
    background: EDGE,
  },
  '& .ev:first-of-type .rail::before': { top: '11px' },
  '& .ev:last-of-type .rail::before': { bottom: 'calc(100% - 11px)' },
  '& .rail::after': {
    content: '""',
    position: 'absolute',
    left: '2px',
    top: '8px',
    width: '10px',
    height: '10px',
    borderRadius: '50%',
    background: 'var(--dot)',
  },
  '& .what': { padding: '5px 0' },
  '& .who': { color: FAINT, fontSize: '12px', marginLeft: '6px' },
};

/** The visit on screen, for the details' Visit line: its date, type and reason, linked. */
export interface PrescriptionVisit {
  encounterId?: string;
  label: string;
  to: string;
}

interface PrescriptionTimelineProps {
  prescription: PrescribedMedicationDTO;
  practitionerName: (practitioner?: Practitioner) => string | undefined;
  practitioners?: Practitioner[];
  visit?: PrescriptionVisit;
}

/** The prescription's eRx events and each time staff marked it active or inactive, oldest first, with who did it and
 * when; the events in the service's own words. */
export const PrescriptionTimeline: FC<PrescriptionTimelineProps> = ({
  prescription,
  practitionerName,
  practitioners,
}) => {
  const items = (prescription.events ?? []).map((event) => ({
    recorded: event.recorded,
    text: erxEventText(event),
    who:
      practitionerName(practitioners?.find((practitioner) => practitioner.id === event.agentPractitionerId)) ??
      event.agent,
    dot: dotColor(event.code),
  }));
  for (const change of prescription.statement?.statusChanges ?? []) {
    const at = items.findIndex(({ recorded }) => recorded && recorded > change.at);
    items.splice(at === -1 ? items.length : at, 0, {
      recorded: change.at,
      text: change.status === 'active' ? 'Marked active' : 'Marked inactive',
      who: change.by,
      dot: dotColor(''),
    });
  }
  if (items.length === 0) return <Box sx={{ fontSize: '13.5px' }}>No history yet</Box>;
  return (
    <Box component="ol" sx={{ ...TIMELINE_SX, listStyle: 'none', m: 0, p: 0 }}>
      {items.map(({ recorded, text, who, dot }, index) => (
        <Box component="li" key={index} className="ev" sx={{ '--dot': dot }}>
          <span className="when">{recorded && DateTime.fromISO(recorded).toLocal().toFormat('MM/dd h:mm a')}</span>
          <span className="rail" />
          <span className="what">
            {text}
            {who && <span className="who">{who}</span>}
          </span>
        </Box>
      ))}
    </Box>
  );
};

/** The order as sent, one labelled line per field it has. An order made outside the visit on screen has no visit, nor
 * does an approved refill or change request, which the eRx service keeps on the original's visit. */
const PrescriptionDetails: FC<PrescriptionTimelineProps> = ({
  prescription,
  practitionerName,
  practitioners,
  visit,
}) => {
  const order = prescription.order ?? {};
  const sent = formatDateToMDYWithTime(prescription.sent, DateTime.local().zoneName);
  const rows: [string, ReactNode][] = [
    [
      'Medication',
      order.compound ? `Compound: ${prescription.name} · ${compoundDetailsText(order.compound)}` : prescription.name,
    ],
    ['Directions', prescription.instructions],
    ['Quantity', quantityText(order.quantityValue, order.quantityUnit)],
    ['Days supply', order.daysSupply?.toString()],
    ['Refills', prescriptionRefills(prescription)?.toString()],
    [
      'Substitution',
      order.substitutionAllowed === undefined ? undefined : order.substitutionAllowed ? 'Allowed' : 'Not allowed',
    ],
    ['Note to pharmacy', order.noteToPharmacy],
    ['Diagnosis', [order.diagnosisCode, order.diagnosisDescription].filter(Boolean).join(' ') || undefined],
    ['Pharmacy', prescription.pharmacyName],
    ['Sent', sent && `${sent.date} ${sent.time}`],
    ['Ordered by', practitionerName(practitioners?.find((practitioner) => practitioner.id === prescription.provider))],
    [
      'Visit',
      visit &&
        (isApprovedRefillRequest(prescription) ? (
          'None (approved refill request)'
        ) : isApprovedChangeRequest(prescription) ? (
          'None (approved change request)'
        ) : prescription.encounterId && prescription.encounterId === visit.encounterId ? (
          <Link component={RouterLink} to={visit.to}>
            {visit.label}
          </Link>
        ) : (
          'None'
        )),
    ],
  ];
  return (
    <Box
      component="dl"
      sx={{
        display: 'grid',
        gridTemplateColumns: '128px minmax(0,1fr)',
        gap: '4px 10px',
        m: 0,
        fontSize: '13.5px',
        color: 'rgba(0,0,0,.87)',
      }}
    >
      {rows
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <Fragment key={label}>
            <Box component="dt" sx={{ color: MUTED }}>
              {label}
            </Box>
            <Box component="dd" sx={{ m: 0 }}>
              {value}
            </Box>
          </Fragment>
        ))}
    </Box>
  );
};

const HEADING_SX = {
  fontSize: '12px',
  fontWeight: 500,
  textTransform: 'uppercase',
  letterSpacing: '.04em',
  color: '#0F347C',
  mb: '6px',
};

/** The order as sent beside its eRx history: the row's open section and the caret's hover card. */
export const PrescriptionDetailsAndHistory: FC<PrescriptionTimelineProps> = (props) => (
  <Box
    component="section"
    aria-label={`Details and history · ${props.prescription.name}`}
    sx={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.2fr) minmax(0,1fr)', gap: '24px' }}
  >
    <Box>
      <Box sx={HEADING_SX}>Details</Box>
      <PrescriptionDetails {...props} />
    </Box>
    <Box>
      <Box sx={HEADING_SX}>History</Box>
      <PrescriptionTimeline {...props} />
    </Box>
  </Box>
);

/** Hovering the row's medication shows its details and history in a card while the row is closed. */
export const PrescriptionDetailsTooltip: FC<
  PrescriptionTimelineProps & { expanded: boolean; children: ReactElement }
> = ({ expanded, children, ...props }) => (
  <Tooltip
    title={expanded ? '' : <PrescriptionDetailsAndHistory {...props} />}
    componentsProps={{ tooltip: { sx: { ...PANEL_SX, maxWidth: 720, width: 720 } } }}
  >
    {children}
  </Tooltip>
);

/** The row's expander: a click opens or closes its details and history under the row. Right closed, down open, as
 * on Ottehr's other expandable tables. */
export const PrescriptionDetailsToggle: FC<{ expanded: boolean; onToggle: () => void }> = ({ expanded, onToggle }) => (
  <IconButton aria-label="Details" aria-expanded={expanded} size="small" onClick={onToggle}>
    {expanded ? <KeyboardArrowDownIcon fontSize="small" /> : <KeyboardArrowRightIcon fontSize="small" />}
  </IconButton>
);
