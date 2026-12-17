import {
  Box,
  Button,
  capitalize,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { Location } from 'fhir/r4b';
import { ReactElement } from 'react';
import { PatientDateOfBirth } from 'src/components/PatientDateOfBirth';
import {
  ACTION_WIDTH_MIN,
  NOTES_WIDTH,
  PATIENT_AND_REASON_WIDTH_MIN,
  TIME_WIDTH_MIN,
  TRACKING_BOARD_TABLE_WIDTH_MIN,
  TYPE_WIDTH_MIN,
} from 'src/constants';
import { dataTestIds } from 'src/constants/data-test-ids';
import { formatPatientName } from 'src/helpers/formatPatientName';
import { useApiClients } from 'src/hooks/useAppClients';
import { useServiceCategoryAbbreviationResolver } from 'src/hooks/useServiceCategoryAbbreviation';
import { REASON_FOR_VISIT_SEPARATOR } from 'utils/lib/types/constants';
import { RequestedStatusChip } from './RequestedStatusChip';
import { formatDaysFromNow, getRequestedServices, RequestedVisit } from './requestedVisits';
import { useArriveRequestedVisit } from './useArriveRequestedVisit';

const COLUMNS = [
  { label: 'Type & Status', width: TYPE_WIDTH_MIN },
  { label: 'Time', width: TIME_WIDTH_MIN },
  { label: 'Patient & Reason', width: PATIENT_AND_REASON_WIDTH_MIN },
  { label: 'Requested by', width: '160px' },
  { label: 'Requested Services', width: '300px' },
  { label: 'Notes', width: NOTES_WIDTH },
  { label: 'Actions', width: ACTION_WIDTH_MIN },
];

interface RequestedVisitsTableProps {
  requests: RequestedVisit[];
  /** Where the visit is created when the patient arrives. */
  locationId: string | undefined;
  updateAppointments: () => void;
}

export default function RequestedVisitsTable({
  requests,
  locationId,
  updateAppointments,
}: RequestedVisitsTableProps): ReactElement {
  const { oystehr } = useApiClients();
  const resolveServiceCategoryAbbr = useServiceCategoryAbbreviationResolver();
  const { arrive, arrivingId } = useArriveRequestedVisit(updateAppointments);
  const { data: location } = useQuery({
    queryKey: ['requested-visits-location', locationId],
    queryFn: () => oystehr!.fhir.get<Location>({ resourceType: 'Location', id: locationId! }),
    enabled: !!oystehr && !!locationId,
  });

  return (
    <>
      <Box sx={{ py: 2 }}>{requests.length > 0 && <RequestedStatusChip count={requests.length} />}</Box>
      <Paper>
        <TableContainer sx={{ overflow: 'auto' }} data-testid={dataTestIds.dashboard.appointmentsTable('requested')}>
          <Table sx={{ width: '100%', minWidth: TRACKING_BOARD_TABLE_WIDTH_MIN, '& .MuiTableCell-root': { px: 1.5 } }}>
            <TableHead>
              <TableRow>
                {COLUMNS.map(({ label, width }) => (
                  <TableCell key={label} sx={{ width }} align={label === 'Actions' ? 'center' : 'left'}>
                    <Typography variant="subtitle2" sx={{ fontSize: '14px', fontWeight: 600 }}>
                      {label}
                    </Typography>
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {requests.map((request) => (
                <TableRow
                  key={request.id}
                  data-testid={dataTestIds.dashboard.tableRowWrapper(request.id)}
                  sx={{ '&:last-child td': { border: 0 }, '& .MuiTableCell-root': { py: 1 } }}
                >
                  <TableCell>
                    <Typography variant="body2">
                      In Person | {resolveServiceCategoryAbbr(request.serviceCategory)}
                    </Typography>
                    <Typography variant="body2">{location?.name ?? ''}</Typography>
                    <Box mt={0.5}>
                      <RequestedStatusChip />
                    </Box>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">Not scheduled</Typography>
                    <Typography variant="body2" color="text.secondary">
                      Due {formatDaysFromNow(request.dueInDays)}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Stack spacing={0.5}>
                      <Typography
                        variant="subtitle2"
                        sx={{ fontSize: '16px', color: '#000' }}
                        data-testid={dataTestIds.dashboard.patientName}
                      >
                        {formatPatientName(request.patient)}
                      </Typography>
                      <Stack direction="row" spacing={0.75} alignItems="center">
                        <Typography color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                          {capitalize(request.patient.sex)} |
                        </Typography>
                        <PatientDateOfBirth dateOfBirth={request.patient.dateOfBirth} />
                      </Stack>
                      <Typography sx={{ fontSize: '14px' }}>
                        {`${request.reason}${REASON_FOR_VISIT_SEPARATOR}${request.reasonAdditional}`}
                      </Typography>
                    </Stack>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">{request.organizationName}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {formatDaysFromNow(-request.requestedDaysAgo)}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">
                      {getRequestedServices(request)
                        .map((service) => service.display)
                        .join(', ')}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">{request.notes}</Typography>
                  </TableCell>
                  <TableCell align="center">
                    <Button
                      data-testid={dataTestIds.dashboard.arrivedButton}
                      onClick={() => void arrive(request, locationId)}
                      loading={arrivingId === request.id}
                      disabled={!!arrivingId}
                      variant="contained"
                      sx={{ borderRadius: 8, textTransform: 'none', fontSize: '15px', fontWeight: 500 }}
                    >
                      Arrived
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {requests.length === 0 && (
                <TableRow>
                  <TableCell colSpan={COLUMNS.length} align="center">
                    <Typography variant="body2" color="text.secondary">
                      No requested visits
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>
    </>
  );
}
