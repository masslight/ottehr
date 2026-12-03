import {
  ArrowBack as ArrowBackIcon,
  EditOutlined as EditOutlinedIcon,
  FileDownloadOutlined as FileDownloadIcon,
  MoreVert as MoreVertIcon,
  Search as SearchIcon,
} from '@mui/icons-material';
import { TabContext, TabList, TabPanel } from '@mui/lab';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  InputAdornment,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Popover,
  Stack,
  Tab,
  TextField,
  Typography,
} from '@mui/material';
import { DataGridPro, GridColDef } from '@mui/x-data-grid-pro';
import { ReactElement, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import { otherColors } from 'utils/lib/theme/billing-palette';
import { ERA_SOURCE } from 'utils/lib/types/data/billing/billing.constants';
import { EraClaimListItem, EraDetailResponse, EraPayee } from 'utils/lib/types/data/billing/billing.types';
import { ERA_SOURCE_LABELS, paymentMethodLabel } from 'utils/lib/types/data/billing/era';
import { formatCurrency, formatTaxId } from 'utils/lib/utils/convert';
import {
  downloadEraAttachment,
  getBillingEraDetail,
  tagBillingEra,
  unmatchClaimResponse,
  voidBillingEra,
} from '../api/api';
import { AttachmentsSection } from '../components/attachments/AttachmentsSection';
import { dataGridSlots, dataGridSx } from '../components/BillingDataGrid';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ExportX12Dialog } from '../components/ExportX12Dialog';
import { MatchClaimDialog } from '../components/MatchClaimDialog';
import { ReadOnlySection } from '../components/ReadOnlySection';
import { Row } from '../components/Row';
import { TagAdder } from '../components/TagAdder';
import { formatPatientResp } from '../constants/claimStatus';
import { useApiClients } from '../hooks/useAppClients';
import { formatDate } from '../utils/format';

const payeeRows = (payee: EraPayee): { label: string; value: string }[] =>
  [
    { label: 'Name', value: payee.name },
    { label: 'NPI', value: payee.npi },
    { label: 'Tax ID', value: payee.taxId ? formatTaxId(payee.taxId) : '' },
  ].filter((row) => row.value);

const currencyCol = (field: string, headerName: string, width: number): GridColDef => ({
  field,
  headerName,
  width,
  align: 'right',
  headerAlign: 'right',
  valueFormatter: (value: number) => formatCurrency(value),
});

export default function ERADetail(): ReactElement {
  const { id } = useParams();
  const navigate = useNavigate();
  const { oystehrZambda } = useApiClients();

  const [era, setEra] = useState<EraDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState('1');
  const [claimSearch, setClaimSearch] = useState('');
  const [claimToMatch, setClaimToMatch] = useState<{ claimResponseId: string; eraClaim: EraClaimListItem } | null>(
    null
  );
  const [claimResponsesToUnmatch, setClaimResponsesToUnmatch] = useState<string[] | null>(null);
  const [unmatching, setUnmatching] = useState(false);
  const [moreActionsPopoverData, setMoreActionsPopoverData] = useState<{
    element: HTMLButtonElement;
    claimResponseIds: string[];
  } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [voidError, setVoidError] = useState<string | null>(null);
  const voided = era?.status === 'voided';

  const claimColumns: GridColDef[] = [
    {
      field: 'claimId',
      headerName: 'Claim ID',
      width: 320,
      display: 'flex',
      renderCell: ({ value, row }) => {
        if (!row.matched) {
          if (voided) return '—';
          return (
            <Button
              onClick={(e) => {
                e.stopPropagation();
                setClaimToMatch({ claimResponseId: row.claimResponseIds[0], eraClaim: row });
              }}
            >
              Match
            </Button>
          );
        } else {
          return <>{value}</>;
        }
      },
    },
    { field: 'patientName', headerName: 'Patient', flex: 1, minWidth: 150 },
    { field: 'dos', headerName: 'Date of Service', width: 130 },
    currencyCol('billed', 'Billed', 100),
    currencyCol('allowed', 'Allowed', 100),
    currencyCol('paid', 'Ins Paid', 110),
    currencyCol('posted', 'Posted', 100),
    {
      ...currencyCol('patientResp', 'Patient Resp', 110),
      valueFormatter: (value: number | null) => formatPatientResp(value),
    },
    {
      // whether the remit claim is matched to a claim in the system; the FHIR outcome every ERA
      // carries ("complete") means nothing to billers
      field: 'matched',
      headerName: 'Status',
      width: 140,
      valueGetter: (_value: unknown, row: EraClaimListItem) => (row.matched ? 'Matched' : 'Unmatched'),
      display: 'flex',
      renderCell: ({ row }) => (
        <Stack direction="row" justifyContent="space-between" alignItems="center">
          <Chip
            label={row.matched ? 'Matched' : 'Unmatched'}
            color={row.matched ? 'success' : 'warning'}
            variant="outlined"
            size="small"
            sx={{ borderRadius: '4px', fontSize: 12 }}
          />
          {row.matched && !voided && (
            <IconButton
              aria-label="Claim actions"
              onClick={(e) => {
                e.stopPropagation();
                setMoreActionsPopoverData({ element: e.currentTarget, claimResponseIds: row.claimResponseIds });
              }}
            >
              <MoreVertIcon fontSize="medium" />
            </IconButton>
          )}
        </Stack>
      ),
    },
  ];

  const fetchDetail = useCallback(async () => {
    if (!oystehrZambda || !id) return;
    setLoading(true);
    setError(null);
    setVoidError(null);
    try {
      const data = await getBillingEraDetail(oystehrZambda, { eraId: id });
      setEra(data);
    } catch (err) {
      setError(getApiError({ error: err, defaultError: 'Failed to load ERA' }));
    } finally {
      setLoading(false);
    }
  }, [oystehrZambda, id]);

  useEffect(() => {
    void fetchDetail();
  }, [fetchDetail]);

  const [tagError, setTagError] = useState<string | null>(null);
  const removeTag = useCallback(
    async (tagName: string): Promise<void> => {
      if (!oystehrZambda || !id) return;
      setTagError(null);
      try {
        await tagBillingEra(oystehrZambda, { eraId: id, action: 'remove', tagName });
      } catch (err) {
        setTagError(getApiError({ error: err, defaultError: 'Failed to remove tag' }));
        return;
      }
      await fetchDetail();
    },
    [oystehrZambda, id, fetchDetail]
  );
  const addTag = useCallback(
    async (tagName: string): Promise<void> => {
      if (!oystehrZambda || !id) return;
      await tagBillingEra(oystehrZambda, { eraId: id, action: 'add', tagName });
      await fetchDetail();
    },
    [oystehrZambda, id, fetchDetail]
  );

  const filteredClaims = useMemo(() => {
    if (!era) return [];
    let claims = era.claims;
    if (claimSearch) {
      const q = claimSearch.toLowerCase();
      claims = claims.filter((c) => c.patientName.toLowerCase().includes(q) || c.claimId.toLowerCase().includes(q));
    }
    return claims;
  }, [era, claimSearch]);

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '50vh' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (error || !era) {
    return (
      <Box sx={{ p: 0 }}>
        <Alert severity="error">{error ?? 'ERA not found'}</Alert>
        <Button sx={{ mt: 2 }} onClick={() => navigate('/eras')}>
          Back to ERAs
        </Button>
      </Box>
    );
  }

  const manual = era.source === ERA_SOURCE.manual;
  // a manual remit's details as keyed in, and who keyed it
  const entry = era.manualEntry;

  return (
    <Box sx={{ p: 0 }}>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, mb: 2 }}>
        <IconButton onClick={() => navigate('/eras')} size="small" sx={{ mt: 0.5 }}>
          <ArrowBackIcon />
        </IconButton>
        <Box sx={{ flexGrow: 1 }}>
          <Box sx={{ display: 'flex', gap: 4, alignItems: 'baseline' }}>
            <HeaderField label="Check number" value={era.checkNumber} />
            <HeaderField label="Check date" value={formatDate(era.checkDate)} />
            <HeaderField label="Check amount" value={formatCurrency(era.checkAmount)} bold />
            <HeaderField label="Created" value={formatDate(era.createdDate)} />
            <HeaderField label="Payer" value={era.payerName} />
          </Box>
        </Box>
        <Chip
          label={ERA_SOURCE_LABELS[era.source] ?? era.source}
          color={era.source === ERA_SOURCE.clearingHouse ? 'default' : 'primary'}
          variant="outlined"
          sx={{ borderRadius: '4px', mt: 0.5 }}
        />
        {voided && <Chip label="Voided" color="error" variant="outlined" sx={{ borderRadius: '4px', mt: 0.5 }} />}
        {manual && !voided && (
          <Button
            size="small"
            variant="contained"
            startIcon={<EditOutlinedIcon />}
            sx={{ mt: 0.5 }}
            onClick={() => navigate(`/eras/${era.id}/edit`)}
          >
            Edit
          </Button>
        )}
        {!voided && (
          <Button
            size="small"
            variant="outlined"
            color="error"
            disabled={voiding}
            sx={{ mt: 0.5 }}
            onClick={() => {
              setVoidError(null);
              setVoidOpen(true);
            }}
          >
            Void ERA
          </Button>
        )}
        {era.x12 && (
          <Button
            size="small"
            variant="outlined"
            startIcon={<FileDownloadIcon />}
            sx={{ mt: 0.5 }}
            onClick={() => setExportOpen(true)}
          >
            Export X12
          </Button>
        )}
      </Box>

      <Box sx={{ ml: 5, mb: 2, display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
        {era.tags.map((tag) => (
          <Chip key={tag} label={tag} size="small" onDelete={() => void removeTag(tag)} sx={{ borderRadius: '4px' }} />
        ))}
        <TagAdder existingTags={era.tags} onAdd={addTag} includeSystemTags={false} />
        {tagError && (
          <Typography variant="caption" color="error">
            {tagError}
          </Typography>
        )}
      </Box>

      <Box sx={{ ml: 5 }}>
        {voided && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            This ERA is voided. It is excluded from claim balances and from reports when they are refreshed.
          </Alert>
        )}
        {voidError && (
          <Alert
            severity="error"
            sx={{ mb: 2 }}
            action={<Button onClick={() => void fetchDetail()}>Reload ERA</Button>}
          >
            {voidError}
          </Alert>
        )}
        <TabContext value={tab}>
          <TabList
            onChange={(_, v) => setTab(v)}
            sx={{
              borderBottom: `1px solid ${otherColors.lightDivider}`,
              '& .MuiTab-root': { textTransform: 'none', fontWeight: 500, fontSize: 14 },
            }}
          >
            <Tab label="Details & Claims" value="1" />
          </TabList>

          <TabPanel value="1" sx={{ px: 0, pt: 2 }}>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, mb: 3 }}>
              {era.paymentMethod && (
                <Row label="Payment method" value={paymentMethodLabel(era.paymentMethod)} hideBorder />
              )}
              {entry && (
                <>
                  <Row label="Remit date" value={formatDate(entry.header.remitDate)} hideBorder />
                  {entry.header.depositDate && (
                    <Row label="Deposit date" value={formatDate(entry.header.depositDate)} hideBorder />
                  )}
                  <Row
                    label="Entered by"
                    value={`${entry.enteredBy} on ${formatDate(entry.enteredAt.slice(0, 10))}`}
                    hideBorder
                  />
                  {entry.header.notes && <Row label="Notes" value={entry.header.notes} hideBorder />}
                </>
              )}
            </Box>

            {era.attachments.length > 0 && oystehrZambda && (
              <AttachmentsSection
                readOnly
                attachments={era.attachments}
                getDownloadUrl={async (documentReferenceId) =>
                  (await downloadEraAttachment(oystehrZambda, { eraId: era.id, documentReferenceId })).downloadUrl
                }
              />
            )}

            {era.payee && (
              <ReadOnlySection title="Payee">
                {/* payers commonly identify the payee by NPI alone, so skip what this ERA omits */}
                {payeeRows(era.payee).map(({ label, value }, idx, rows) => (
                  <Row key={label} label={label} value={value} hideBorder={idx === rows.length - 1} />
                ))}
              </ReadOnlySection>
            )}

            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
              <Typography variant="h6" color="primary.dark" fontWeight={600}>
                Claims ({era.totalClaims})
              </Typography>
            </Box>

            <Box sx={{ display: 'flex', gap: 2, mb: 2, flexWrap: 'wrap', alignItems: 'center' }}>
              <TextField
                size="small"
                placeholder="Search by patient name or claim ID"
                value={claimSearch}
                onChange={(e) => setClaimSearch(e.target.value)}
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon fontSize="small" color="action" />
                    </InputAdornment>
                  ),
                }}
                sx={{ flex: 1, minWidth: 280, maxWidth: 480 }}
              />
              {claimSearch && (
                <Button
                  variant="text"
                  size="small"
                  onClick={() => {
                    setClaimSearch('');
                  }}
                >
                  Clear filters
                </Button>
              )}
            </Box>

            <DataGridPro
              rows={filteredClaims}
              columns={claimColumns}
              getRowId={(row) => row.claimId}
              onRowClick={(params) => navigate(`/eras/${id}/claims/${params.id}`)}
              disableRowSelectionOnClick
              disableColumnMenu
              autoHeight
              pageSizeOptions={[25, 50]}
              initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
              slots={dataGridSlots()}
              sx={{ ...dataGridSx }}
            />
          </TabPanel>
        </TabContext>
      </Box>
      {voidOpen && !voided && (
        <ConfirmDialog
          open
          title="Void ERA?"
          confirmLabel="Void ERA"
          confirmColor="error"
          loading={voiding}
          onCancel={() => setVoidOpen(false)}
          onConfirm={async () => {
            if (!oystehrZambda || voiding) return;
            setVoiding(true);
            try {
              await voidBillingEra(oystehrZambda, { eraId: era.id });
              setEra((current) => (current?.id === era.id ? { ...current, status: 'voided' } : current));
            } catch (err) {
              setVoidError(getApiError({ error: err, defaultError: 'Failed to void ERA' }));
            } finally {
              setVoiding(false);
              setVoidOpen(false);
            }
          }}
        >
          Void ERA {era.checkNumber || era.id}? This cannot be undone. Its payments and adjustments will no longer count
          toward claim balances. Reports will reflect the change after refresh. Existing invoices, patient payments, and
          claim statuses will not change.
        </ConfirmDialog>
      )}
      {!voided && claimToMatch && (
        <MatchClaimDialog
          claimResponseId={claimToMatch.claimResponseId}
          eraClaim={claimToMatch.eraClaim}
          onMatched={() => fetchDetail()}
          onClose={() => setClaimToMatch(null)}
        />
      )}
      {!voided && claimResponsesToUnmatch && (
        <ConfirmDialog
          open={true}
          title="Unmatch"
          confirmLabel="Unmatch"
          loading={unmatching}
          onConfirm={async () => {
            if (!oystehrZambda) return;
            setUnmatching(true);
            try {
              for (const claimResponseId of claimResponsesToUnmatch) {
                await unmatchClaimResponse(oystehrZambda, {
                  claimResponseId,
                });
              }
            } finally {
              setUnmatching(false);
              setClaimResponsesToUnmatch(null);
              await fetchDetail();
            }
          }}
          onCancel={() => setClaimResponsesToUnmatch(null)}
        >
          Do you really want to unmatch?
        </ConfirmDialog>
      )}
      {!voided && moreActionsPopoverData ? (
        <Popover
          open={true}
          anchorEl={moreActionsPopoverData.element}
          onClose={() => setMoreActionsPopoverData(null)}
          anchorOrigin={{
            vertical: 'bottom',
            horizontal: 'left',
          }}
        >
          <List>
            <ListItem disablePadding>
              <ListItemButton
                onClick={async () => {
                  setMoreActionsPopoverData(null);
                  setClaimResponsesToUnmatch(moreActionsPopoverData.claimResponseIds);
                }}
              >
                <ListItemText primary="Unmatch" />
              </ListItemButton>
            </ListItem>
          </List>
        </Popover>
      ) : null}

      {oystehrZambda && (
        <ExportX12Dialog
          open={exportOpen}
          onClose={() => setExportOpen(false)}
          fileName={`era-${era.id}.txt`}
          type="era"
          x12Provider={() => Promise.resolve(era.x12)}
        />
      )}
    </Box>
  );
}

function HeaderField({ label, value, bold }: { label: string; value: string; bold?: boolean }): ReactElement {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11 }}>
        {label}
      </Typography>
      <Typography variant="body1" fontWeight={bold ? 700 : 600}>
        {value || '—'}
      </Typography>
    </Box>
  );
}
