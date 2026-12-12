import { Add as AddIcon, Search as SearchIcon } from '@mui/icons-material';
import { TabContext, TabList, TabPanel } from '@mui/lab';
import {
  Box,
  Button,
  Checkbox,
  Container,
  InputAdornment,
  List,
  ListItem,
  ListItemText,
  Paper,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  Typography,
} from '@mui/material';
import { ReactElement, useMemo, useState } from 'react';
import { ProtocolDialog } from '../components/ProtocolDialog';
import {
  ChargeMasterService,
  formatServiceAmount,
  getServiceById,
  NON_INSURANCE_CHARGE_MASTER,
  Protocol,
  useServicesStore,
} from '../state/services.store';

type SortKey = 'enabled' | 'description' | 'amount';
type SortDirection = 'asc' | 'desc';

const ProtocolCard = ({ protocol, onEdit }: { protocol: Protocol; onEdit: () => void }): ReactElement => {
  const services = protocol.serviceIds
    .map(getServiceById)
    .filter((service): service is ChargeMasterService => service !== undefined)
    .sort((a, b) => a.description.localeCompare(b.description));
  const total = services.reduce((sum, service) => sum + service.amount, 0);

  return (
    <Paper onClick={onEdit} sx={{ p: 3, cursor: 'pointer', '&:hover': { boxShadow: 3 } }}>
      <Typography variant="h6" color="primary.dark">
        {protocol.name}
      </Typography>
      <List dense disablePadding sx={{ my: 1 }}>
        {services.map((service) => (
          <ListItem key={service.id} disableGutters sx={{ py: 0.25 }}>
            <ListItemText primary={service.description} primaryTypographyProps={{ fontSize: 14 }} />
            <Typography variant="body2" color="text.secondary">
              {formatServiceAmount(service.amount)}
            </Typography>
          </ListItem>
        ))}
      </List>
      <Stack
        direction="row"
        justifyContent="space-between"
        sx={{ borderTop: '1px solid', borderColor: 'divider', pt: 1 }}
      >
        <Typography variant="body2" sx={{ fontWeight: 500 }}>
          {services.length} services
        </Typography>
        <Typography variant="body2" sx={{ fontWeight: 500 }}>
          {formatServiceAmount(total)}
        </Typography>
      </Stack>
    </Paper>
  );
};

export default function Services(): ReactElement {
  const [tab, setTab] = useState('all-services');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('description');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const { enabledServiceIds, setEnabledServiceIds, protocols, addProtocol, updateProtocol } = useServicesStore();
  const [draftEnabled, setDraftEnabled] = useState<Record<string, boolean>>(enabledServiceIds);
  const [addProtocolOpen, setAddProtocolOpen] = useState(false);
  const [editProtocol, setEditProtocol] = useState<Protocol | undefined>(undefined);

  const isDirty = NON_INSURANCE_CHARGE_MASTER.some(
    (service) => !!draftEnabled[service.id] !== !!enabledServiceIds[service.id]
  );

  const toggleDraftService = (id: string): void => setDraftEnabled((prev) => ({ ...prev, [id]: !prev[id] }));

  const handleSort = (key: SortKey): void => {
    if (sortKey === key) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDirection(key === 'enabled' ? 'desc' : 'asc');
    }
  };

  const visibleServices = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = query
      ? NON_INSURANCE_CHARGE_MASTER.filter((service) => service.description.toLowerCase().includes(query))
      : [...NON_INSURANCE_CHARGE_MASTER];

    const compare = (a: ChargeMasterService, b: ChargeMasterService): number => {
      switch (sortKey) {
        case 'enabled':
          return Number(!!draftEnabled[a.id]) - Number(!!draftEnabled[b.id]);
        case 'amount':
          return a.amount - b.amount;
        default:
          return a.description.localeCompare(b.description);
      }
    };
    filtered.sort((a, b) => {
      const result = compare(a, b);
      // Stable, readable ties: fall back to the description.
      const tieBroken = result !== 0 ? result : a.description.localeCompare(b.description);
      return sortDirection === 'asc' ? tieBroken : result !== 0 ? -result : tieBroken;
    });
    return filtered;
  }, [search, sortKey, sortDirection, draftEnabled]);

  const sortLabel = (key: SortKey, label: string): ReactElement => (
    <TableSortLabel
      active={sortKey === key}
      direction={sortKey === key ? sortDirection : 'asc'}
      onClick={() => handleSort(key)}
    >
      {label}
    </TableSortLabel>
  );

  const visibleCheckedCount = visibleServices.filter((service) => !!draftEnabled[service.id]).length;
  const allVisibleChecked = visibleServices.length > 0 && visibleCheckedCount === visibleServices.length;

  const toggleAllVisible = (): void =>
    setDraftEnabled((prev) => ({
      ...prev,
      ...Object.fromEntries(visibleServices.map((service) => [service.id, !allVisibleChecked])),
    }));

  return (
    <Container maxWidth="xl" sx={{ py: 4 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
        <Typography variant="h3" color="primary.dark">
          Services
        </Typography>
        {tab === 'all-services' && (
          <Button variant="contained" disabled={!isDirty} onClick={() => setEnabledServiceIds(draftEnabled)}>
            Save Changes
          </Button>
        )}
      </Stack>
      <TabContext value={tab}>
        <TabList onChange={(_event, value: string) => setTab(value)} sx={{ mb: 2 }}>
          <Tab label="All Services" value="all-services" sx={{ textTransform: 'none', fontWeight: 500 }} />
          <Tab label="Protocols" value="protocols" sx={{ textTransform: 'none', fontWeight: 500 }} />
        </TabList>
        <TabPanel value="all-services" sx={{ p: 0 }}>
          <TextField
            placeholder="Search services"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            size="small"
            sx={{ mb: 2, width: 320 }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
            }}
          />
          <TableContainer component={Paper} sx={{ maxHeight: 'calc(100vh - 360px)' }}>
            <Table stickyHeader size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ width: 130, whiteSpace: 'nowrap' }}>
                    <Checkbox
                      size="small"
                      checked={allVisibleChecked}
                      indeterminate={visibleCheckedCount > 0 && !allVisibleChecked}
                      onChange={toggleAllVisible}
                      inputProps={{ 'aria-label': 'Select all services' }}
                      sx={{ mr: 0.5, ml: -1 }}
                    />
                    {sortLabel('enabled', 'Enabled')}
                  </TableCell>
                  <TableCell>{sortLabel('description', 'Description')}</TableCell>
                  <TableCell align="right">{sortLabel('amount', 'Price')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {visibleServices.map((service) => (
                  <TableRow key={service.id} hover>
                    <TableCell padding="checkbox" sx={{ pl: 2 }}>
                      <Checkbox
                        checked={!!draftEnabled[service.id]}
                        onChange={() => toggleDraftService(service.id)}
                        inputProps={{ 'aria-label': `Enable ${service.description}` }}
                      />
                    </TableCell>
                    <TableCell>{service.description}</TableCell>
                    <TableCell align="right">{formatServiceAmount(service.amount)}</TableCell>
                  </TableRow>
                ))}
                {visibleServices.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={3} align="center" sx={{ color: 'text.secondary', py: 4 }}>
                      No services match “{search}”
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </TabPanel>
        <TabPanel value="protocols" sx={{ p: 0 }}>
          <Stack direction="row" justifyContent="flex-end" sx={{ mb: 2 }}>
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAddProtocolOpen(true)}>
              Add Protocol
            </Button>
          </Stack>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
              gap: 3,
              alignItems: 'start',
            }}
          >
            {protocols.map((protocol) => (
              <ProtocolCard key={protocol.id} protocol={protocol} onEdit={() => setEditProtocol(protocol)} />
            ))}
          </Box>
          <ProtocolDialog open={addProtocolOpen} onClose={() => setAddProtocolOpen(false)} onSubmit={addProtocol} />
          <ProtocolDialog
            open={editProtocol !== undefined}
            protocol={editProtocol}
            onClose={() => setEditProtocol(undefined)}
            onSubmit={(updates) => editProtocol && updateProtocol(editProtocol.id, updates)}
          />
        </TabPanel>
      </TabContext>
    </Container>
  );
}
