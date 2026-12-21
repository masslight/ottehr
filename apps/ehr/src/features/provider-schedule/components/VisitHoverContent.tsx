import { Box, Typography } from '@mui/material';
import { ReactElement } from 'react';
import { formatTime, LaidOutVisit } from '../scheduleModel';

interface VisitHoverContentProps {
  visit: LaidOutVisit;
  providerName: string;
  serviceName?: string;
}

/** Hover card on a visit (req 9). */
export function VisitHoverContent({ visit, providerName, serviceName }: VisitHoverContentProps): ReactElement {
  const { patientName, reasonForVisit } = visit.visit;
  const length = visit.end - visit.start;
  return (
    <Box sx={{ p: 0.5 }}>
      <Typography variant="subtitle2">{patientName}</Typography>
      <Typography variant="body2" fontWeight={500}>
        {[serviceName, reasonForVisit].filter(Boolean).join(' · ')}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {formatTime(visit.start)} – {formatTime(visit.end)} · {length} min
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {providerName} · {visit.schedule.locationName}
      </Typography>
      {visit.doubleBooked && (
        <Typography variant="body2" color="warning.dark">
          Double-booked
        </Typography>
      )}
    </Box>
  );
}
