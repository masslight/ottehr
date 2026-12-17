import { Paper, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { ReactElement } from 'react';
import { RequestedStatusChip } from './RequestedStatusChip';
import { REQUESTABLE_SERVICES, useVisitRequest } from './requestedVisits';

const LABELS = { tests: 'Test', medications: 'Medication' } as const;

interface RequestedItemsCardProps {
  encounterId: string | undefined;
  type: keyof typeof LABELS;
}

/**
 * The tests or medications an organization asked for, on visits started from the Requested tab. They are
 * not orders yet: ordering needs the visit's provider, who isn't assigned when the patient arrives.
 */
export const RequestedItemsCard = ({ encounterId, type }: RequestedItemsCardProps): ReactElement | null => {
  const visitRequest = useVisitRequest(encounterId);
  const items = visitRequest?.[type] ?? [];
  if (!visitRequest || items.length === 0) return null;

  return (
    <Paper sx={{ mb: 2 }}>
      <Typography variant="subtitle2" color="primary.dark" sx={{ fontSize: '16px', px: 2, pt: 2 }}>
        {`${LABELS[type]}s requested by ${visitRequest.request.organizationName}`}
      </Typography>
      <Table>
        <TableHead>
          <TableRow>
            {[LABELS[type], 'Requested Service', 'Status'].map((label) => (
              <TableCell key={label} sx={{ fontWeight: 500 }}>
                {label}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {items.map(({ name, serviceId }) => {
            const service = REQUESTABLE_SERVICES.find(({ id }) => id === serviceId);
            return (
              <TableRow key={`${serviceId}-${name}`} sx={{ '&:last-child td': { border: 0 } }}>
                <TableCell>{name}</TableCell>
                <TableCell>{service && `${service.code} ${service.display}`}</TableCell>
                <TableCell>
                  <RequestedStatusChip />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Paper>
  );
};
