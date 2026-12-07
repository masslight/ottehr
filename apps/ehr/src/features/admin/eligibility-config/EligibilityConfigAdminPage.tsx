import { otherColors } from '@ehrTheme/colors';
import SearchIcon from '@mui/icons-material/Search';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  InputAdornment,
  Paper,
  Radio,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
  useTheme,
} from '@mui/material';
import { ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import { CopaySummary } from 'src/features/visits/shared/components/patient/CopaySummary';
import { PatientPaymentBenefits } from 'src/features/visits/shared/components/patient/CopayWidget';
import { useEligibilityConfig, useUpdateEligibilityConfig } from 'src/hooks/useEligibilityConfig';
import {
  EligibilityConfig,
  MAX_ELIGIBILITY_SHORT_LIST_CODES,
} from 'utils/lib/types/api/eligibility-config/eligibility-config.types';
import {
  ELIGIBILITY_SERVICE_TYPES,
  EligibilityServiceType,
  getEligibilityServiceTypeDescription,
} from 'utils/lib/types/data/telemed/eligibility-service-types';
import { formatCurrency } from 'utils/lib/utils/convert';
import {
  buildPreviewBenefits,
  draftToConfig,
  EligibilityConfigDraft,
  isDraftDirty,
  PREVIEW_IN_NETWORK_COPAY_USD,
  PREVIEW_PERIOD_DESCRIPTION,
  setPrimaryCode,
  toggleShortListCode,
} from './eligibilityConfigDraft';

const PREVIEW_CARRIER = 'Example Health Plan';

export default function EligibilityConfigAdminPage(): ReactElement {
  const { data: savedConfig, isError } = useEligibilityConfig();
  const updateConfig = useUpdateEligibilityConfig();
  const [draft, setDraft] = useState<EligibilityConfigDraft | undefined>();
  const [search, setSearch] = useState('');

  const baselineRef = useRef<EligibilityConfig>();

  useEffect(() => {
    if (!savedConfig) return;
    const baseline = baselineRef.current;
    setDraft((current) => (!current || !baseline || !isDraftDirty(current, baseline) ? savedConfig : current));
    baselineRef.current = savedConfig;
  }, [savedConfig]);

  if (!savedConfig || !draft) {
    return isError ? (
      <Alert severity="error">Failed to load the eligibility configuration.</Alert>
    ) : (
      <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
        <CircularProgress />
      </Box>
    );
  }

  const configToSave = draftToConfig(draft);
  const isDirty = isDraftDirty(draft, savedConfig);

  return (
    <Paper sx={{ p: 3 }}>
      <Typography color="text.secondary">
        Select up to {MAX_ELIGIBILITY_SHORT_LIST_CODES} service types to show in the patient payment summary of the
        eligibility check, and mark one as Primary — its copay drives Payment Considerations on the Visit Details
        screen.
      </Typography>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '7fr 5fr' }, gap: 3, mt: 2 }}>
        <ServiceTypeTable draft={draft} search={search} onSearchChange={setSearch} onDraftChange={setDraft} />
        <ConfigPreview draft={draft} />
      </Box>

      <Box sx={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 2, mt: 3 }}>
        {!configToSave && <Typography color="error">Select at least one service type.</Typography>}
        {isDirty && configToSave && <Typography color="text.secondary">You have unsaved changes.</Typography>}
        <Button
          variant="contained"
          disabled={!isDirty || !configToSave || updateConfig.isPending}
          onClick={() => configToSave && updateConfig.mutate(configToSave)}
        >
          {updateConfig.isPending ? 'Saving…' : 'Save'}
        </Button>
      </Box>
    </Paper>
  );
}

interface ServiceTypeTableProps {
  draft: EligibilityConfigDraft;
  search: string;
  onSearchChange: (search: string) => void;
  onDraftChange: (draft: EligibilityConfigDraft) => void;
}

function ServiceTypeTable({ draft, search, onSearchChange, onDraftChange }: ServiceTypeTableProps): ReactElement {
  const atLimit = draft.shortListCodes.length >= MAX_ELIGIBILITY_SHORT_LIST_CODES;

  const { selectedRows, otherRows } = useMemo(() => {
    const query = search.trim().toLowerCase();
    const matches = ({ code, description }: EligibilityServiceType): boolean =>
      !query || code.toLowerCase().includes(query) || description.toLowerCase().includes(query);
    return {
      selectedRows: ELIGIBILITY_SERVICE_TYPES.filter(({ code }) => draft.shortListCodes.includes(code)),
      otherRows: ELIGIBILITY_SERVICE_TYPES.filter(
        (serviceType) => !draft.shortListCodes.includes(serviceType.code) && matches(serviceType)
      ),
    };
  }, [draft.shortListCodes, search]);

  const renderRow = ({ code, description }: EligibilityServiceType, selected: boolean): ReactElement => (
    <TableRow key={code} hover selected={selected}>
      <TableCell padding="checkbox">
        <Checkbox
          checked={selected}
          disabled={!selected && atLimit}
          onChange={() => onDraftChange(toggleShortListCode(draft, code))}
          inputProps={{ 'aria-label': `Show ${description}` }}
        />
      </TableCell>
      <TableCell padding="checkbox">
        <Radio
          name="eligibility-primary-service-type"
          value={code}
          checked={draft.primaryCode === code}
          disabled={!selected}
          onChange={() => onDraftChange(setPrimaryCode(draft, code))}
          inputProps={{ 'aria-label': `Make ${description} primary` }}
        />
      </TableCell>
      <TableCell>{code}</TableCell>
      <TableCell>{description}</TableCell>
    </TableRow>
  );

  return (
    <Box>
      <Alert severity="info" sx={{ mb: 2 }}>
        {draft.shortListCodes.length} of {MAX_ELIGIBILITY_SHORT_LIST_CODES} selected.
      </Alert>
      <TextField
        fullWidth
        size="small"
        label="Search by code or description"
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        InputProps={{
          endAdornment: (
            <InputAdornment position="end">
              <SearchIcon />
            </InputAdornment>
          ),
        }}
        sx={{ mb: 1 }}
      />
      <TableContainer sx={{ maxHeight: 480 }}>
        <Table stickyHeader size="small" aria-label="Service types">
          <TableHead>
            <TableRow>
              <TableCell padding="checkbox" sx={{ fontWeight: 'bold' }}>
                Show
              </TableCell>
              <TableCell padding="checkbox" sx={{ fontWeight: 'bold' }}>
                Primary
              </TableCell>
              <TableCell sx={{ fontWeight: 'bold', width: '15%' }}>Code</TableCell>
              <TableCell sx={{ fontWeight: 'bold' }}>Description</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {selectedRows.map((serviceType) => renderRow(serviceType, true))}
            {otherRows.map((serviceType) => renderRow(serviceType, false))}
            {search.trim() && otherRows.length === 0 && (
              <TableRow>
                <TableCell colSpan={4}>
                  <Typography color="text.secondary">
                    No {selectedRows.length ? 'other ' : ''}service types match “{search.trim()}”.
                  </Typography>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}

function ConfigPreview({ draft }: { draft: EligibilityConfigDraft }): ReactElement {
  const theme = useTheme();
  const previewBenefits = useMemo(() => buildPreviewBenefits(draft), [draft]);
  const primaryDescription = draft.primaryCode && getEligibilityServiceTypeDescription(draft.primaryCode);

  return (
    <Box>
      <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 1 }}>
        Payment Considerations preview
      </Typography>
      <Box sx={{ backgroundColor: otherColors.apptHover, borderRadius: 1, p: 1.5 }}>
        <Typography variant="h6" color={theme.palette.primary.dark} sx={{ mb: 1 }}>
          Payment Considerations
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
          <Box sx={{ minWidth: 120 }}>
            <Typography variant="caption" color="text.secondary">
              Carrier
            </Typography>
            <Typography variant="body2" fontWeight={600}>
              {PREVIEW_CARRIER}
            </Typography>
          </Box>
          {primaryDescription && (
            <CopaySummary
              amount={formatCurrency(PREVIEW_IN_NETWORK_COPAY_USD)}
              periodDescription={PREVIEW_PERIOD_DESCRIPTION}
              serviceTypeDescription={primaryDescription}
            />
          )}
        </Box>
      </Box>

      <Typography variant="subtitle2" color="text.secondary" sx={{ mt: 3, mb: 1 }}>
        Eligibility check preview
      </Typography>
      <PatientPaymentBenefits benefits={previewBenefits} />
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
        Example only — amounts are illustrative.
      </Typography>
    </Box>
  );
}
