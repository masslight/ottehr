import { Search as SearchIcon } from '@mui/icons-material';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  CircularProgress,
  InputAdornment,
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
import { Link } from 'react-router-dom';
import { BillingChargeItemDefinitionProcedureCode } from 'utils/lib/types/data/billing/billing.types';
import { formatCurrency } from 'utils/lib/utils/convert';
import { useNonInsuranceChargeMaster } from '../../hooks/useNonInsuranceChargeMaster';
import { useNioPortalSettings, useNioPortalStore } from './nioPortalStore';

// A code can be listed once per modifier.
const serviceKey = ({ code, modifier }: BillingChargeItemDefinitionProcedureCode): string =>
  modifier ? `${code}|${modifier}` : code;

const serviceName = ({ code, description }: BillingChargeItemDefinitionProcedureCode): string => description || code;

/** Which of the clinic's non-insurance services the organization's users can select from. */
export function NioServicesTab({ nioId }: { nioId: string }): ReactElement {
  const { chargeMaster, loading, error } = useNonInsuranceChargeMaster();
  const { enabledServices } = useNioPortalSettings(nioId);
  const updateSettings = useNioPortalStore((state) => state.update);
  const [draft, setDraft] = useState<ReadonlySet<string>>(() => new Set(enabledServices));
  const [search, setSearch] = useState('');

  const services = useMemo(
    () => [...(chargeMaster?.procedureCodes ?? [])].sort((a, b) => serviceName(a).localeCompare(serviceName(b))),
    [chargeMaster]
  );
  const query = search.trim().toLowerCase();
  const visible = services.filter((service) =>
    `${service.code} ${service.description ?? ''}`.toLowerCase().includes(query)
  );
  const visibleSelected = visible.filter((service) => draft.has(serviceKey(service))).length;
  const allVisibleSelected = visible.length > 0 && visibleSelected === visible.length;
  const isDirty = draft.size !== enabledServices.length || enabledServices.some((key) => !draft.has(key));

  const setSelected = (changed: BillingChargeItemDefinitionProcedureCode[], selected: boolean): void =>
    setDraft((prev) => {
      const next = new Set(prev);
      changed.map(serviceKey).forEach((key) => (selected ? next.add(key) : next.delete(key)));
      return next;
    });

  if (loading) return <CircularProgress size={24} />;
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!chargeMaster) {
    return (
      <Alert severity="info">
        Services come from the charge master that is the default for non-insurance payers, and none is set up yet.{' '}
        <Link to="/charge-masters">Go to Charge Masters</Link>
      </Alert>
    );
  }

  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 2 }}>
        <TextField
          size="small"
          placeholder="Search services"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          sx={{ width: 320 }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon fontSize="small" color="action" />
              </InputAdornment>
            ),
          }}
        />
        <Typography variant="body2" color="text.secondary">
          {draft.size} enabled · from <Link to={`/charge-masters/${chargeMaster.id}`}>{chargeMaster.name}</Link>
        </Typography>
        <Box sx={{ flexGrow: 1 }} />
        <Button
          variant="contained"
          disabled={!isDirty}
          onClick={() => updateSettings(nioId, { enabledServices: [...draft] })}
        >
          Save Services
        </Button>
      </Box>
      <TableContainer component={Card} variant="outlined" sx={{ maxHeight: 520 }}>
        <Table stickyHeader size="small">
          <TableHead>
            <TableRow>
              <TableCell padding="checkbox">
                <Checkbox
                  size="small"
                  checked={allVisibleSelected}
                  indeterminate={visibleSelected > 0 && !allVisibleSelected}
                  disabled={visible.length === 0}
                  onChange={() => setSelected(visible, !allVisibleSelected)}
                  inputProps={{ 'aria-label': 'Enable all listed services' }}
                />
              </TableCell>
              <TableCell>Service</TableCell>
              <TableCell>Code</TableCell>
              <TableCell align="right">Price</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {visible.map((service) => {
              const key = serviceKey(service);
              return (
                <TableRow key={key} hover>
                  <TableCell padding="checkbox">
                    <Checkbox
                      size="small"
                      checked={draft.has(key)}
                      onChange={(e) => setSelected([service], e.target.checked)}
                      inputProps={{ 'aria-label': `Enable ${serviceName(service)}` }}
                    />
                  </TableCell>
                  <TableCell>{serviceName(service)}</TableCell>
                  <TableCell>{[service.code, service.modifier].filter(Boolean).join(' ')}</TableCell>
                  <TableCell align="right">{formatCurrency(service.amount)}</TableCell>
                </TableRow>
              );
            })}
            {visible.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} align="center" sx={{ color: 'text.secondary', py: 4 }}>
                  {query ? `No services match “${search.trim()}”` : 'This charge master has no services yet'}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
    </>
  );
}
