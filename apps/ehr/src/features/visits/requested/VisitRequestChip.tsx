import { Box, Chip, GridLegacy as Grid, Stack, Typography } from '@mui/material';
import { ReactElement, ReactNode } from 'react';
import { GenericToolTip } from 'src/components/GenericToolTip';
import { REASON_FOR_VISIT_SEPARATOR } from 'utils/lib/types/constants';
import { formatDaysFromNow, getServiceName, RequestedVisit, ServiceId, useVisitRequest } from './requestedVisits';

const Section = ({ title, children }: { title: string; children: ReactNode }): ReactElement => (
  <Box>
    <Typography variant="body2" fontWeight={600}>
      {title}
    </Typography>
    {children}
  </Box>
);

const ServiceList = ({ serviceIds }: { serviceIds: ServiceId[] }): ReactElement => (
  <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
    {serviceIds.map((id) => (
      <Typography key={id} component="li" variant="body2">
        {getServiceName(id)}
      </Typography>
    ))}
  </Box>
);

const RequestDetails = ({ request }: { request: RequestedVisit }): ReactElement => (
  <Stack spacing={1} sx={{ p: 0.5 }}>
    <Section title={`Requested by ${request.organizationName}`}>
      <Typography variant="body2">
        {`${request.reason}${REASON_FOR_VISIT_SEPARATOR}${request.reasonAdditional}`}
      </Typography>
      <Typography variant="body2">
        Requested {formatDaysFromNow(-request.requestedDaysAgo)}, due {formatDaysFromNow(request.dueInDays)}
      </Typography>
    </Section>
    {request.protocols.map(({ name, serviceIds }) => (
      <Section key={name} title={`Protocol: ${name}`}>
        <ServiceList serviceIds={serviceIds} />
      </Section>
    ))}
    {request.serviceIds.length > 0 && (
      <Section title={request.protocols.length > 0 ? 'Additional services' : 'Services'}>
        <ServiceList serviceIds={request.serviceIds} />
      </Section>
    )}
    {request.notes && (
      <Section title="Notes">
        <Typography variant="body2">{request.notes}</Typography>
      </Section>
    )}
  </Stack>
);

/** View-only details of the organization's request, for the visit's top bar. */
export const VisitRequestChip = ({ encounterId }: { encounterId: string | undefined }): ReactElement | null => {
  const visitRequest = useVisitRequest(encounterId);
  if (!visitRequest) return null;

  return (
    <Grid item>
      <GenericToolTip title={<RequestDetails request={visitRequest.request} />} placement="bottom" customWidth={400}>
        <Chip label="Request" size="small" tabIndex={0} sx={{ backgroundColor: '#FFE0B2', color: '#8A3D00' }} />
      </GenericToolTip>
    </Grid>
  );
};
