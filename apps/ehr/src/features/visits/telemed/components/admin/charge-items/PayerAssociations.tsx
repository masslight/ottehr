import AddIcon from '@mui/icons-material/Add';
import BusinessIcon from '@mui/icons-material/Business';
import CheckIcon from '@mui/icons-material/Check';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteIcon from '@mui/icons-material/Delete';
import SearchIcon from '@mui/icons-material/Search';
import ShieldIcon from '@mui/icons-material/Shield';
import {
  Box,
  Button,
  Checkbox,
  CircularProgress,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Paper,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { ChargeItemDefinition, Organization } from 'fhir/r4b';
import { enqueueSnackbar } from 'notistack';
import React, { ReactElement, useMemo } from 'react';
import { AppDialog } from 'src/components/dialogs/AppDialog';
import { FEATURE_FLAGS } from 'src/constants/feature-flags';
import {
  useCmAssociatePayerMutation,
  useCmDisassociatePayerMutation,
} from 'src/rcm/state/charge-masters/charge-master.queries';
import { useEmployersQuery } from 'src/rcm/state/employers/employers.queries';
import {
  useAssociatePayerMutation,
  useDisassociatePayerMutation,
} from 'src/rcm/state/fee-schedules/fee-schedule.queries';
import { extractPayerIdFromUrl, isPayerUrl } from 'utils/lib/helpers/helpers';
import { ORG_TYPE_CODE_SYSTEM, ORG_TYPE_PAYER_CODE } from 'utils/lib/types/constants';
import { useInsurancesQuery } from '../admin.queries';
import { ChargeItemMode } from '../ChargeItemList';

const PAYER_ID_SYSTEM = 'http://terminology.hl7.org/CodeSystem/v2-0203';
const PAYER_ID_CODE = 'XX';

function getPayerId(org: Organization | undefined): string {
  if (!org) return '';
  const identifier = org.identifier?.find(
    (id) => id.type?.coding?.some((c) => c.system === PAYER_ID_SYSTEM && c.code === PAYER_ID_CODE)
  );
  return identifier?.value || '';
}

function isInsurancePayer(org: Organization): boolean {
  return (
    org.type?.some((t) => t.coding?.some((c) => c.system === ORG_TYPE_CODE_SYSTEM && c.code === ORG_TYPE_PAYER_CODE)) ??
    false
  );
}

function OrgTypeIcon({ org }: { org: Organization }): ReactElement {
  if (isInsurancePayer(org)) {
    return (
      <Tooltip title="Insurance Payer">
        <ShieldIcon fontSize="small" sx={{ color: 'primary.main' }} />
      </Tooltip>
    );
  }
  return (
    <Tooltip title="Employer">
      <BusinessIcon fontSize="small" sx={{ color: 'text.secondary' }} />
    </Tooltip>
  );
}

interface PayerAssociationsProps {
  feeSchedule: ChargeItemDefinition | undefined;
  isFetching: boolean;
  mode?: ChargeItemMode;
}

export default function PayerAssociations({
  feeSchedule,
  isFetching,
  mode = 'fee-schedule',
}: PayerAssociationsProps): ReactElement {
  const isChargeMaster = mode === 'charge-master';
  const queryKey = isChargeMaster ? 'charge-masters' : 'fee-schedules';
  const [searchText, setSearchText] = React.useState('');
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [selectedOrgs, setSelectedOrgs] = React.useState<Organization[]>([]);
  const [associateSubmitted, setAssociateSubmitted] = React.useState(false);
  const [dialogSearch, setDialogSearch] = React.useState('');
  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  const queryClient = useQueryClient();
  const { data: allInsuranceOrgs, isPending: insuranceOrgsLoading } = useInsurancesQuery(undefined, true);
  // In custom-organizations mode employers never associate with fee schedules or charge masters,
  // so they aren't loaded or offered here at all.
  const employersEnabled = !FEATURE_FLAGS.CUSTOM_ORGANIZATIONS_ENABLED;
  const { data: allEmployerOrgs, isPending: employerOrgsLoading } = useEmployersQuery({ enabled: employersEnabled });
  const orgsLoading = insuranceOrgsLoading || (employersEnabled && employerOrgsLoading);

  // Merge insurance orgs and active employers into one list
  const allOrgs = useMemo(() => {
    const insurers = allInsuranceOrgs ?? [];
    const employers = employersEnabled ? (allEmployerOrgs ?? []).filter((e) => e.active !== false) : [];
    const merged = [...insurers];
    for (const emp of employers) {
      if (!merged.some((o) => o.id === emp.id)) {
        merged.push(emp);
      }
    }
    return merged;
  }, [allInsuranceOrgs, allEmployerOrgs, employersEnabled]);

  const fsAssociate = useAssociatePayerMutation();
  const fsDisassociate = useDisassociatePayerMutation();
  const cmAssociate = useCmAssociatePayerMutation();
  const cmDisassociate = useCmDisassociatePayerMutation();
  const { mutateAsync: associatePayer, isPending: associating } = isChargeMaster ? cmAssociate : fsAssociate;
  const { mutateAsync: disassociatePayer, isPending: disassociating } = isChargeMaster
    ? cmDisassociate
    : fsDisassociate;

  // Extract currently associated org IDs from useContext
  const associatedOrgIds = useMemo(() => {
    if (!feeSchedule?.useContext) return [];
    return feeSchedule.useContext
      .filter(
        (uc) => uc.valueReference?.reference?.startsWith('Organization/') || isPayerUrl(uc.valueReference?.reference)
      )
      .map(
        (uc) =>
          extractPayerIdFromUrl(uc.valueReference?.reference) ??
          uc.valueReference!.reference!.replace('Organization/', '')
      );
  }, [feeSchedule?.useContext]);

  // Build list of associated orgs with names from the merged orgs list
  const associatedOrgs = useMemo(() => {
    return associatedOrgIds.map((orgId) => {
      const org = allOrgs?.find((o) => o.id === orgId);
      return {
        id: orgId,
        name: org?.name,
        payerId: getPayerId(org),
        org,
      };
    });
  }, [associatedOrgIds, allOrgs]);

  // Filter associated orgs by search text
  const filteredOrgs = useMemo(() => {
    if (!searchText) return associatedOrgs;
    const lower = searchText.toLowerCase();
    return associatedOrgs.filter(
      (o) =>
        (o.name || o.id).toLowerCase().includes(lower) ||
        o.id.toLowerCase().includes(lower) ||
        o.payerId.toLowerCase().includes(lower)
    );
  }, [associatedOrgs, searchText]);

  // Available orgs for the dialog (active, not already associated)
  const availableOrgs = useMemo(() => {
    if (!allOrgs) return [];
    return allOrgs.filter((org) => org.active !== false && org.id && !associatedOrgIds.includes(org.id));
  }, [allOrgs, associatedOrgIds]);

  // Filter available orgs by dialog search text
  const filteredAvailableOrgs = useMemo(() => {
    if (!dialogSearch) return availableOrgs;
    const lower = dialogSearch.toLowerCase();
    return availableOrgs.filter((o) => {
      const name = (o.name || '').toLowerCase();
      const pid = getPayerId(o).toLowerCase();
      return name.includes(lower) || pid.includes(lower);
    });
  }, [availableOrgs, dialogSearch]);

  const toggleOrg = (org: Organization): void => {
    setSelectedOrgs((prev) => {
      const isSelected = prev.some((o) => o.id === org.id);
      return isSelected ? prev.filter((o) => o.id !== org.id) : [...prev, org];
    });
  };

  const handleAssociate = async (): Promise<void> => {
    setAssociateSubmitted(true);
    if (!feeSchedule?.id || selectedOrgs.length === 0) return;
    try {
      for (const org of selectedOrgs) {
        if (!org.id) continue;
        const idParam = isChargeMaster
          ? { chargeMasterId: feeSchedule.id, organizationId: org.id }
          : { feeScheduleId: feeSchedule.id, organizationId: org.id };
        await associatePayer(idParam as any);
      }
      await queryClient.invalidateQueries({ queryKey: [queryKey] });
      const names = selectedOrgs.map((o) => o.name || o.id).join(', ');
      enqueueSnackbar(`Associated ${names}`, { variant: 'success' });
      setDialogOpen(false);
      setSelectedOrgs([]);
    } catch {
      enqueueSnackbar('Error associating payer(s). Please try again.', { variant: 'error' });
    }
  };

  const handleDisassociate = async (orgId: string, orgName: string): Promise<void> => {
    if (!feeSchedule?.id) return;
    try {
      const idParam = isChargeMaster
        ? { chargeMasterId: feeSchedule.id, organizationId: orgId }
        : { feeScheduleId: feeSchedule.id, organizationId: orgId };
      await disassociatePayer(idParam as any);
      await queryClient.invalidateQueries({ queryKey: [queryKey] });
      enqueueSnackbar(`Removed ${orgName}`, { variant: 'success' });
    } catch {
      enqueueSnackbar('Error removing payer association. Please try again.', { variant: 'error' });
    }
  };

  if (isFetching) {
    return <Skeleton height={300} sx={{ marginY: -5 }} />;
  }

  if (!feeSchedule) {
    return <></>;
  }

  return (
    <>
      <Paper sx={{ padding: 3 }}>
        <Typography variant="h4" color="primary.dark" sx={{ fontWeight: '600 !important', mb: 1 }}>
          Payer Associations
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Associate insurance payers or employers with this fee schedule. When a payer is associated, this fee schedule
          will be used for billing that payer.
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 2 }}>
          <TextField
            size="small"
            placeholder="Search associated payers..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            InputProps={{
              startAdornment: <SearchIcon fontSize="small" sx={{ mr: 0.5, color: 'text.secondary' }} />,
            }}
            sx={{ flex: 1 }}
          />
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            sx={{ textTransform: 'none', whiteSpace: 'nowrap', borderRadius: 28 }}
            onClick={() => {
              setAssociateSubmitted(false);
              setDialogOpen(true);
            }}
          >
            Add payer
          </Button>
        </Box>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 600 }}>Payer Name</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Type</TableCell>
                <TableCell sx={{ fontWeight: 600 }}>Payer ID</TableCell>
                <TableCell sx={{ fontWeight: 600, width: 60 }} />
              </TableRow>
            </TableHead>
            <TableBody>
              {filteredOrgs.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                    {associatedOrgs.length === 0
                      ? 'No payer associations yet. Click "Add payer" to associate a payer with this fee schedule.'
                      : 'No matching payers found.'}
                  </TableCell>
                </TableRow>
              ) : (
                filteredOrgs.map((org) => (
                  <TableRow key={org.id} hover>
                    <TableCell
                      onClick={async () => {
                        try {
                          if (!navigator.clipboard || !navigator.clipboard.writeText) {
                            enqueueSnackbar('Clipboard API is not available in this browser.', {
                              variant: 'error',
                            });
                            return;
                          }
                          await navigator.clipboard.writeText(org.id);
                          setCopiedId(org.id);
                          setTimeout(() => setCopiedId(null), 2000);
                        } catch {
                          enqueueSnackbar('Failed to copy payer ID to clipboard.', {
                            variant: 'error',
                          });
                        }
                      }}
                      sx={{ cursor: 'pointer', userSelect: 'none' }}
                    >
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                        {orgsLoading && !org.name ? (
                          <Skeleton width={180} />
                        ) : (
                          <>
                            {org.name || org.id}
                            {copiedId === org.id ? (
                              <CheckIcon sx={{ fontSize: 14, color: 'success.main' }} />
                            ) : (
                              <ContentCopyIcon sx={{ fontSize: 14, color: 'text.disabled' }} />
                            )}
                          </>
                        )}
                      </Box>
                    </TableCell>
                    <TableCell>
                      {org.org ? (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                          <OrgTypeIcon org={org.org} />
                          <Typography variant="body2">
                            {isInsurancePayer(org.org) ? 'Insurance' : 'Employer'}
                          </Typography>
                        </Box>
                      ) : orgsLoading ? (
                        <Skeleton width={80} />
                      ) : null}
                    </TableCell>
                    <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>
                      {orgsLoading && !org.payerId ? <Skeleton width={120} /> : org.payerId}
                    </TableCell>
                    <TableCell>
                      <Tooltip title="Remove association">
                        <IconButton
                          size="small"
                          color="error"
                          onClick={() => handleDisassociate(org.id, org.name || org.id)}
                          disabled={disassociating}
                        >
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>

      <AppDialog
        variant="form"
        size="m"
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title="Associate payers"
        primary={{
          label: `Associate${selectedOrgs.length > 0 ? ` (${selectedOrgs.length})` : ''}`,
          onClick: handleAssociate,
          loading: associating,
        }}
        dismiss={{
          onClick: () => {
            setDialogOpen(false);
            setSelectedOrgs([]);
            setDialogSearch('');
          },
        }}
      >
        {/* AppDialog has no fixed-height option; this keeps the old 70vh dialog with the list scrolling inside. */}
        <Box sx={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', height: 'calc(70vh - 152px)' }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Select active insurance organizations or employers to associate with this fee schedule.
            {selectedOrgs.length > 0 && <strong> ({selectedOrgs.length} selected)</strong>}
          </Typography>
          <TextField
            size="small"
            placeholder="Filter by name or payer ID..."
            value={dialogSearch}
            onChange={(e) => setDialogSearch(e.target.value)}
            InputProps={{
              startAdornment: <SearchIcon fontSize="small" sx={{ mr: 0.5, color: 'text.secondary' }} />,
            }}
            sx={{ mb: 1 }}
          />
          {orgsLoading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
              <CircularProgress size={28} />
            </Box>
          ) : filteredAvailableOrgs.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
              {dialogSearch ? 'No matching active organizations.' : 'No available organizations.'}
            </Typography>
          ) : (
            <List
              dense
              sx={{ flex: 1, overflow: 'auto', border: '1px solid', borderColor: 'divider', borderRadius: 1 }}
            >
              {filteredAvailableOrgs.map((org) => {
                const isSelected = selectedOrgs.some((o) => o.id === org.id);
                const typeLabel = isInsurancePayer(org) ? 'Insurance' : 'Employer';
                return (
                  <ListItemButton key={org.id} onClick={() => toggleOrg(org)} dense>
                    <ListItemIcon sx={{ minWidth: 36 }}>
                      <Checkbox edge="start" checked={isSelected} disableRipple size="small" />
                    </ListItemIcon>
                    <ListItemIcon sx={{ minWidth: 32 }}>
                      <OrgTypeIcon org={org} />
                    </ListItemIcon>
                    <ListItemText
                      primary={org.name}
                      secondary={`${typeLabel} · Payer ID: ${getPayerId(org) || 'N/A'}`}
                      primaryTypographyProps={{ variant: 'body2' }}
                      secondaryTypographyProps={{ variant: 'caption' }}
                    />
                  </ListItemButton>
                );
              })}
            </List>
          )}
          {associateSubmitted && selectedOrgs.length === 0 && (
            <Typography variant="body2" color="error" sx={{ mt: 1 }}>
              Select at least one payer
            </Typography>
          )}
        </Box>
      </AppDialog>
    </>
  );
}
