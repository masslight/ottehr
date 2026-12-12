import { Add as AddIcon, Search as SearchIcon } from '@mui/icons-material';
import {
  Box,
  Button,
  Container,
  InputAdornment,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { ReactElement, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MultiSelectFilter } from '../components/MultiSelectFilter';
import { RequestStatusChip } from '../components/RequestStatusChip';
import { CLINIC_LOCATIONS } from '../state/invoices.store';
import {
  formatRequestDate,
  REQUEST_STATUS_LABELS,
  RequestStatus,
  useRequestsStore,
  VISIT_TYPE_LABELS,
  VisitType,
} from '../state/requests.store';

export default function Requests(): ReactElement {
  const navigate = useNavigate();
  const requests = useRequestsStore((state) => state.requests);
  const [search, setSearch] = useState('');
  const [visitTypes, setVisitTypes] = useState<VisitType[]>([]);
  const [locationIds, setLocationIds] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<RequestStatus[]>([]);

  const visibleRequests = useMemo(() => {
    const query = search.trim().toLowerCase();
    return requests.filter((request) => {
      if (visitTypes.length > 0 && !visitTypes.includes(request.visitType as VisitType)) {
        return false;
      }
      if (locationIds.length > 0 && !locationIds.includes(request.locationId)) {
        return false;
      }
      if (statuses.length > 0 && !statuses.includes(request.status)) {
        return false;
      }
      if (query === '') {
        return true;
      }
      // Search by employee name, employee number, or birthday (ISO or MM/DD/YYYY).
      return (
        request.employeeName.toLowerCase().includes(query) ||
        request.employeeNumber.toLowerCase().includes(query) ||
        (request.employeeDob !== '' &&
          (request.employeeDob.includes(query) || formatRequestDate(request.employeeDob).includes(query)))
      );
    });
  }, [requests, search, visitTypes, locationIds, statuses]);

  return (
    <Container maxWidth="xl" sx={{ py: 4 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 3 }}>
        <Typography variant="h3" color="primary.dark">
          Requests
        </Typography>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => navigate('/requests/new')}>
          New Request
        </Button>
      </Stack>
      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
        <TextField
          placeholder="Search by name, employee # or DOB"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          size="small"
          sx={{ width: 300 }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon fontSize="small" />
              </InputAdornment>
            ),
          }}
        />
        <MultiSelectFilter
          label="Visit Type"
          options={(Object.keys(VISIT_TYPE_LABELS) as VisitType[]).map((type) => ({
            value: type,
            label: VISIT_TYPE_LABELS[type],
          }))}
          value={visitTypes}
          onChange={setVisitTypes}
          minWidth={200}
        />
        <MultiSelectFilter
          label="Location"
          options={Object.values(CLINIC_LOCATIONS).map((location) => ({
            value: location.id,
            label: location.name,
          }))}
          value={locationIds}
          onChange={setLocationIds}
          minWidth={240}
        />
        <MultiSelectFilter
          label="Status"
          options={(Object.keys(REQUEST_STATUS_LABELS) as RequestStatus[]).map((candidate) => ({
            value: candidate,
            label: REQUEST_STATUS_LABELS[candidate],
          }))}
          value={statuses}
          onChange={setStatuses}
          minWidth={200}
          renderChip={(option, tagProps) => <RequestStatusChip status={option.value as RequestStatus} {...tagProps} />}
        />
      </Stack>
      <TableContainer component={Paper}>
        <Table>
          <TableHead>
            <TableRow>
              <TableCell>Employee</TableCell>
              <TableCell>Visit Type</TableCell>
              <TableCell>Location</TableCell>
              <TableCell>Request Date</TableCell>
              <TableCell>Due Date</TableCell>
              <TableCell>Status</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {visibleRequests.map((request) => (
              <TableRow
                key={request.id}
                hover
                onClick={() => navigate(`/requests/${request.id}`)}
                sx={{ cursor: 'pointer' }}
              >
                <TableCell>
                  <Box>
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>
                      {request.employeeName || '—'}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {request.employeeDob !== '' ? `DOB: ${formatRequestDate(request.employeeDob)}` : 'DOB: —'}
                      {request.employeeNumber !== '' && ` · ${request.employeeNumber}`}
                    </Typography>
                  </Box>
                </TableCell>
                <TableCell>{request.visitType !== '' ? VISIT_TYPE_LABELS[request.visitType] : '—'}</TableCell>
                <TableCell>{CLINIC_LOCATIONS[request.locationId]?.name ?? '—'}</TableCell>
                <TableCell>{formatRequestDate(request.requestDate)}</TableCell>
                <TableCell>{formatRequestDate(request.dueDate)}</TableCell>
                <TableCell>
                  <Box>
                    <RequestStatusChip status={request.status} />
                    {request.statusDate && (request.status === 'scheduled' || request.status === 'completed') && (
                      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>
                        {formatRequestDate(request.statusDate)}
                      </Typography>
                    )}
                  </Box>
                </TableCell>
              </TableRow>
            ))}
            {visibleRequests.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} align="center" sx={{ color: 'text.secondary', py: 4 }}>
                  No requests match the current filters
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
    </Container>
  );
}
