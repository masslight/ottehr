import { Archive as ArchiveIcon, Search as SearchIcon, Unarchive as UnarchiveIcon } from '@mui/icons-material';
import { TabContext, TabList, TabPanel } from '@mui/lab';
import {
  Box,
  Button,
  Container,
  InputAdornment,
  Paper,
  Tab,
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
import { CLINIC_LOCATIONS } from '../state/invoices.store';
import { VISIT_TYPE_LABELS } from '../state/requests.store';
import { formatVisitDate, useVisitsStore, Visit } from '../state/visits.store';

const VisitsTable = ({ visits, archivedTab }: { visits: Visit[]; archivedTab: boolean }): ReactElement => {
  const navigate = useNavigate();
  const setArchived = useVisitsStore((state) => state.setArchived);
  return (
    <TableContainer component={Paper}>
      <Table>
        <TableHead>
          <TableRow>
            <TableCell>Employee</TableCell>
            <TableCell>Visit Type</TableCell>
            <TableCell>Location</TableCell>
            <TableCell>Visit Date</TableCell>
            <TableCell align="right" />
          </TableRow>
        </TableHead>
        <TableBody>
          {visits.map((visit) => (
            <TableRow key={visit.id} hover onClick={() => navigate(`/visits/${visit.id}`)} sx={{ cursor: 'pointer' }}>
              <TableCell>
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>
                    {visit.employeeName}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    DOB: {formatVisitDate(visit.employeeDob)}
                    {visit.employeeNumber !== '' && ` · ${visit.employeeNumber}`}
                  </Typography>
                </Box>
              </TableCell>
              <TableCell>{VISIT_TYPE_LABELS[visit.visitType]}</TableCell>
              <TableCell>{CLINIC_LOCATIONS[visit.locationId]?.name}</TableCell>
              <TableCell>{formatVisitDate(visit.visitDate)}</TableCell>
              <TableCell align="right" sx={{ width: 140 }}>
                <Button
                  variant="outlined"
                  size="small"
                  startIcon={archivedTab ? <UnarchiveIcon /> : <ArchiveIcon />}
                  onClick={(event) => {
                    event.stopPropagation();
                    setArchived(visit.id, !archivedTab);
                  }}
                >
                  {archivedTab ? 'Unarchive' : 'Archive'}
                </Button>
              </TableCell>
            </TableRow>
          ))}
          {visits.length === 0 && (
            <TableRow>
              <TableCell colSpan={5} align="center" sx={{ color: 'text.secondary', py: 4 }}>
                No visits
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </TableContainer>
  );
};

export default function Visits(): ReactElement {
  const visits = useVisitsStore((state) => state.visits);
  const [tab, setTab] = useState<'current' | 'archived'>('current');
  const [search, setSearch] = useState('');

  const visibleVisits = useMemo(() => {
    const query = search.trim().toLowerCase();
    return visits.filter((visit) => {
      if (query === '') {
        return true;
      }
      // Search by employee name, employee number, or birthday (ISO or MM/DD/YYYY).
      return (
        visit.employeeName.toLowerCase().includes(query) ||
        visit.employeeNumber.toLowerCase().includes(query) ||
        visit.employeeDob.includes(query) ||
        formatVisitDate(visit.employeeDob).includes(query)
      );
    });
  }, [visits, search]);

  return (
    <Container maxWidth="xl" sx={{ py: 4 }}>
      <Typography variant="h3" color="primary.dark" sx={{ mb: 1 }}>
        Visits
      </Typography>
      <TabContext value={tab}>
        <TabList onChange={(_event, value: 'current' | 'archived') => setTab(value)} sx={{ mb: 2 }}>
          <Tab label="Current" value="current" sx={{ textTransform: 'none', fontWeight: 500 }} />
          <Tab label="Archived" value="archived" sx={{ textTransform: 'none', fontWeight: 500 }} />
        </TabList>
        <TextField
          placeholder="Search by name, employee # or DOB"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          size="small"
          sx={{ mb: 2, width: 300 }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon fontSize="small" />
              </InputAdornment>
            ),
          }}
        />
        <TabPanel value="current" sx={{ p: 0 }}>
          <VisitsTable visits={visibleVisits.filter((visit) => !visit.archived)} archivedTab={false} />
        </TabPanel>
        <TabPanel value="archived" sx={{ p: 0 }}>
          <VisitsTable visits={visibleVisits.filter((visit) => visit.archived)} archivedTab />
        </TabPanel>
      </TabContext>
    </Container>
  );
}
