import AddIcon from '@mui/icons-material/Add';
import {
  Box,
  Button,
  CircularProgress,
  MenuItem,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Address } from 'fhir/r4b';
import { ReactElement, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BooleanStateChip } from 'src/components/BooleanStateChip';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { useCreateLocationMutation, useLocationsListQuery } from './location.queries';

const addressString = (address: Address): string =>
  [address.line?.join(', '), address.city, address.state, address.postalCode].filter(Boolean).join(', ');

type StatusFilter = 'all' | 'active' | 'inactive';

/**
 * Lists every Location — schedule-owning or not — and links to its config page.
 * Unlike the Schedules "Locations" tab (which only surfaces schedule owners), this
 * reaches anchor-only Locations too, since Location config is now independent of
 * whether a Location owns a schedule.
 */
export default function LocationsListPage(): ReactElement {
  const { data: locations, isLoading } = useLocationsListQuery();
  const navigate = useNavigate();
  const createMutation = useCreateLocationMutation();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  // The name error shows only once Create has been tried, and is forgotten when the dialog closes.
  const [createAttempted, setCreateAttempted] = useState(false);
  const nameError = createAttempted && !newName.trim() ? 'Name is required' : undefined;
  const closeAdd = (): void => {
    setAddOpen(false);
    setCreateAttempted(false);
  };

  const handleCreate = (): void => {
    const name = newName.trim();
    setCreateAttempted(true);
    if (!name) return;
    createMutation.mutate(
      { name },
      {
        onSuccess: (created) => {
          closeAdd();
          setNewName('');
          if (created.id) navigate(`/admin/locations/${created.id}`);
        },
      }
    );
  };

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (locations ?? []).filter((location) => {
      const isActive = location.status === 'active';
      if (statusFilter === 'active' && !isActive) return false;
      if (statusFilter === 'inactive' && isActive) return false;
      if (term && !`${location.name ?? ''} ${location.id ?? ''}`.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [locations, search, statusFilter]);

  if (isLoading) {
    return <CircularProgress />;
  }

  return (
    // Self-contained scroll region so the filters + header stay pinned regardless of
    // ancestor `overflow` (which would otherwise hijack `position: sticky`). The table
    // body scrolls inside this Paper; the page itself does not need to scroll.
    <Paper sx={{ display: 'flex', flexDirection: 'column', maxHeight: 'calc(100vh - 180px)' }}>
      <Box
        sx={{
          display: 'flex',
          gap: 2,
          p: 2,
          flexWrap: 'wrap',
          flexShrink: 0,
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        <TextField
          size="small"
          label="Search name or ID"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          sx={{ minWidth: 260 }}
        />
        <TextField
          select
          size="small"
          label="Status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          sx={{ minWidth: 160 }}
        >
          <MenuItem value="all">All</MenuItem>
          <MenuItem value="active">Active only</MenuItem>
          <MenuItem value="inactive">Inactive only</MenuItem>
        </TextField>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAddOpen(true)} sx={{ ml: 'auto' }}>
          Add location
        </Button>
      </Box>
      <TableContainer sx={{ overflow: 'auto' }}>
        <Table stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell>Name</TableCell>
              <TableCell>Address</TableCell>
              <TableCell>Status</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {filtered.map((location) => (
              <TableRow
                key={location.id}
                hover
                onClick={() => navigate(`/admin/locations/${location.id}`)}
                sx={{ cursor: 'pointer' }}
              >
                <TableCell>
                  <Typography variant="body2">{location.name || '-'}</Typography>
                  <Typography variant="caption" color="text.secondary" display="block">
                    {location.id}
                  </Typography>
                </TableCell>
                <TableCell>{location.address ? addressString(location.address) : '—'}</TableCell>
                <TableCell>
                  <BooleanStateChip
                    state={location.status === 'active'}
                    label={location.status === 'active' ? 'Active' : 'Inactive'}
                  />
                </TableCell>
              </TableRow>
            ))}
            {filtered.length === 0 && (
              <TableRow>
                <TableCell colSpan={3}>
                  <Typography color="text.secondary">No locations match the current filters.</Typography>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>

      <AppDialog
        variant="form"
        size="s"
        open={addOpen}
        onClose={closeAdd}
        title="Add location"
        primary={{
          label: 'Create',
          onClick: handleCreate,
          loading: createMutation.isPending,
        }}
      >
        <TextField
          autoFocus
          label="Name"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleCreate();
            }
          }}
          fullWidth
          error={Boolean(nameError)}
          helperText={nameError}
          sx={{ mt: 1 }}
        />
        <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
          Creates an active, in-person location with a slug derived from the name — configure address, modes, and the
          rest on the next page.
        </Typography>
      </AppDialog>
    </Paper>
  );
}
