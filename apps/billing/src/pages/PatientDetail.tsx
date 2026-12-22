import { Add as AddIcon, ArrowBack as ArrowBackIcon, DeleteOutline as DeleteOutlineIcon } from '@mui/icons-material';
import { TabContext, TabList, TabPanel } from '@mui/lab';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  IconButton,
  Tab,
  Typography,
} from '@mui/material';
import { QueryObserverResult } from '@tanstack/react-query';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { DataTableColumn } from 'ui-components/lib/components/data-table/types';
import { checkBillingCoverageOptionMatchesDetails, commaFormattedName } from 'utils/lib/fhir/billing';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import { VALUE_SETS } from 'utils/lib/ottehr-config/value-sets';
import { otherColors } from 'utils/lib/theme/billing-palette';
import { CoverageCheckWithDetails } from 'utils/lib/types/api/patient-account';
import { BillingInsuranceType, UpdateBillingPatientInput } from 'utils/lib/types/data/billing/billing.schemas';
import {
  BILLING_INSURANCE_TYPE_OPTIONS,
  BILLING_INSURANCE_TYPE_TITLES,
  BillingCoverageOption,
  PatientDetailResponse,
} from 'utils/lib/types/data/billing/billing.types';
import { formatAntCaseString } from 'utils/lib/types/data/billing/claim-status';
import { mapEligibilityCheckResultToSimpleStatus } from 'utils/lib/types/data/telemed/eligibility.types';
import { formatCurrency } from 'utils/lib/utils/convert';
import { deleteBillingCoverage, getPatientCoverages, updateBillingCoverage, updateBillingPatient } from '../api/api';
import { AddCoverageDialog } from '../components/AddCoverageDialog';
import { AddressFields } from '../components/AddressFields';
import { BillingDataTable } from '../components/BillingDataTable';
import { EditableSection, TitleWithSourceLink } from '../components/claim/EditableSection';
import { CoverageFields } from '../components/CoverageFields';
import { DemographicFields } from '../components/DemographicFields';
import { EligibilityChip, EligibilityDetailsDialog } from '../components/EligibilityDetailsDialog';
import { PatientPaymentsTab } from '../components/PatientPaymentsTab';
import { Row } from '../components/Row';
import { CLAIM_STATUS_COLORS, formatPatientResp } from '../constants/claimStatus';
import { CoverageForm, coverageToUpdateInput, defaultCoverageFormValues } from '../constants/coverage';
import { defaultPatientFormValues, PatientForm, patientToUpdateInput } from '../constants/patient';
import { useApiClients } from '../hooks/useAppClients';
import { CheckEligibilityMutationParams, useCheckEligibility } from '../hooks/useCheckEligibility';
import { useGetEligibilityChecks } from '../hooks/useGetEligibilityChecks';
import { usePatient } from '../hooks/usePatient';

const INSURANCE_TYPE_ORDER: BillingInsuranceType[] = BILLING_INSURANCE_TYPE_OPTIONS.map((o) => o.value);
const insuranceTypeRank = (type: BillingInsuranceType | undefined): number => {
  const idx = type ? INSURANCE_TYPE_ORDER.indexOf(type) : -1;
  return idx === -1 ? INSURANCE_TYPE_ORDER.length : idx;
};

const PATIENT_TABS = ['demographics', 'insurance', 'claims', 'payments'] as const;
type PatientTab = (typeof PATIENT_TABS)[number];
const isPatientTab = (value: string | null): value is PatientTab => PATIENT_TABS.includes(value as PatientTab);

const PLAN_TYPE_OPTIONS = VALUE_SETS.insuranceTypeOptions;
const planTypeLabel = (candidCode: string): string =>
  PLAN_TYPE_OPTIONS.find((option) => option.candidCode === candidCode)?.label ?? '';

const claimColumns: DataTableColumn[] = [
  { field: 'serviceDate', headerName: 'Date of Service', width: 130 },
  {
    field: 'status',
    headerName: 'Status',
    width: 130,
    renderCell: ({ value }) => {
      const color = CLAIM_STATUS_COLORS[value as string] ?? 'default';
      return (
        <Chip
          label={formatAntCaseString(value as string)}
          color={color}
          variant="outlined"
          size="small"
          sx={{ borderRadius: '4px', fontSize: 12 }}
        />
      );
    },
  },
  { field: 'payerName', headerName: 'Payer Name', flex: 1, minWidth: 160 },
  {
    field: 'billed',
    headerName: 'Billed',
    width: 110,
    align: 'right',
    headerAlign: 'right',
    valueFormatter: (value: number) => formatCurrency(value),
  },
  {
    field: 'insurancePaid',
    headerName: 'Insurance Paid',
    width: 120,
    align: 'right',
    headerAlign: 'right',
    valueFormatter: (value: number) => formatCurrency(value),
  },
  {
    field: 'patientResp',
    headerName: 'Patient Resp',
    width: 120,
    align: 'right',
    headerAlign: 'right',
    valueFormatter: (value: number | null) => formatPatientResp(value),
  },
  {
    field: 'patientPaid',
    headerName: 'Patient Paid',
    width: 110,
    align: 'right',
    headerAlign: 'right',
    valueFormatter: (value: number) => formatCurrency(value),
  },
  {
    field: 'writeOffsTotal',
    headerName: 'Write-offs',
    width: 110,
    align: 'right',
    headerAlign: 'right',
    valueFormatter: (value: number) => formatCurrency(value),
  },
  {
    field: 'claimBalance',
    headerName: 'Balance',
    width: 110,
    align: 'right',
    headerAlign: 'right',
    valueFormatter: (value: number) => formatCurrency(value),
  },
];

export default function PatientDetail(): ReactElement {
  const { id } = useParams();
  const navigate = useNavigate();
  const { oystehrZambda } = useApiClients();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // kept in the URL so returning from a payment's details page lands back on the Payments tab
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const tab: PatientTab = isPatientTab(tabParam) ? tabParam : 'demographics';
  const setTab = (next: PatientTab): void => setSearchParams({ tab: next }, { replace: true });
  const [patient, refetch] = usePatient({ id: id!, onLoading: setLoading, onError: setError });

  // Patient-level eligibility checks
  const [eligibilityChecks, refetchEligibilityChecks] = useGetEligibilityChecks({
    patientId: id,
    onError: (err) =>
      enqueueSnackbar(
        getApiError({
          error: err,
          defaultError: 'Failed to get eligibility checks',
        }),
        { variant: 'error' }
      ),
  });

  const savePatient = useCallback(
    async (payload: Record<string, unknown>): Promise<string | null> => {
      if (!oystehrZambda || !id) return 'Client not ready';
      try {
        await updateBillingPatient(oystehrZambda, { patientId: id, ...payload } as UpdateBillingPatientInput);
      } catch (err) {
        return getApiError({ error: err, defaultError: 'Failed to save changes' });
      }
      await refetch();
      return null;
    },
    [oystehrZambda, id, refetch]
  );

  if (loading && !patient) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '50vh' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (error || !patient) {
    return (
      <Box sx={{ p: 0 }}>
        <Alert severity="error">{error ?? 'Patient not found'}</Alert>
        <Button sx={{ mt: 2 }} onClick={() => navigate('/patients')}>
          Back to Patients
        </Button>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 0 }}>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, mb: 1 }}>
        <IconButton onClick={() => navigate('/patients')} size="small" sx={{ mt: 0.5 }}>
          <ArrowBackIcon />
        </IconButton>
        <Box>
          <Typography variant="h5" color="primary.dark" fontWeight={600}>
            {commaFormattedName(patient)}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            DOB {patient.dob} | MRN {patient.clinicalId}
            {patient.clinicalFriendlyId ? ` | ID ${patient.clinicalFriendlyId}` : ''}
          </Typography>
        </Box>
      </Box>

      <Card variant="outlined" sx={{ mb: 2, ml: 5 }}>
        <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
          <Box sx={{ display: 'flex', gap: 4 }}>
            <BalanceItem label="Current Balance" value={formatCurrency(patient.balance.currentBalance)} />
            <BalanceItem label="Claims with Patient Balance" value={String(patient.balance.claimsWithPatientBalance)} />
            <BalanceItem label="Pending Payments" value={formatCurrency(patient.balance.pendingPayments)} />
          </Box>
        </CardContent>
      </Card>

      <Box sx={{ ml: 5 }}>
        <TabContext value={tab}>
          <TabList
            onChange={(_, v) => setTab(v)}
            sx={{
              borderBottom: `1px solid ${otherColors.lightDivider}`,
              '& .MuiTab-root': { textTransform: 'none', fontWeight: 500, fontSize: 14 },
            }}
          >
            <Tab label="Demographics" value="demographics" />
            <Tab label="Insurance" value="insurance" />
            <Tab label="Claims" value="claims" />
            <Tab label="Payments" value="payments" />
          </TabList>

          <TabPanel value="demographics" sx={{ px: 0, pt: 2 }}>
            <PatientDemographicsSection patient={patient} onSave={savePatient} />
          </TabPanel>

          <TabPanel value="insurance" sx={{ px: 0, pt: 2 }}>
            <InsuranceTab
              patientId={patient.id}
              eligibilityChecks={eligibilityChecks}
              refetchEligibilityChecks={refetchEligibilityChecks}
            />
          </TabPanel>

          <TabPanel value="claims" sx={{ px: 0, pt: 2 }}>
            <BillingDataTable
              rows={patient.claims}
              columns={claimColumns}
              onRowClick={(params) => navigate(`/claims/${params.id}`)}
              autoHeight
              pageSizeOptions={[25, 50]}
              initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
            />
          </TabPanel>

          <TabPanel value="payments" sx={{ px: 0, pt: 2 }}>
            <PatientPaymentsTab
              key={patient.id}
              patientId={patient.id}
              clinicalPatientId={patient.clinicalId || undefined}
              onPaymentAdded={refetch}
            />
          </TabPanel>
        </TabContext>
      </Box>
    </Box>
  );
}

export function PatientDemographicsSection({
  title,
  patient,
  onSave,
  showSourceLink,
}: {
  title?: string;
  patient: PatientDetailResponse;
  onSave: (payload: UpdateBillingPatientInput) => Promise<string | null>;
  showSourceLink?: boolean;
}): ReactElement {
  const defaultValues = useMemo<PatientForm>(() => defaultPatientFormValues(patient), [patient]);

  const handleSave = async (data: PatientForm): Promise<string | null> => {
    return onSave(patientToUpdateInput(data, patient.id));
  };

  return (
    <EditableSection
      title={
        <TitleWithSourceLink
          title={title ?? 'Demographics'}
          sourceId={showSourceLink ? patient.workingCopyReferenceResourceId : undefined}
          sourceRouteBase="/patients/"
        />
      }
      defaultValues={defaultValues}
      onSave={handleSave}
      editForm={
        <Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr', gap: 2.25, maxWidth: 1280 }}>
            <DemographicFields />
            <AddressFields />
          </Box>
        </Box>
      }
    >
      <Row label="Patient" value={commaFormattedName(patient)} />
      <Row label="DOB" value={patient.dob} />
      <Row label="Gender" value={patient.gender} />
      <Row label="Phone" value={patient.phone} />
      <Row label="Email" value={patient.email} />
      <Row label="Address" value={patient.address} hideBorder />
    </EditableSection>
  );
}

function InsuranceTab({
  patientId,
  eligibilityChecks,
  refetchEligibilityChecks,
}: {
  patientId: string;
  eligibilityChecks: CoverageCheckWithDetails[] | null;
  refetchEligibilityChecks: () => Promise<QueryObserverResult<CoverageCheckWithDetails[], Error>>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();
  const [coverages, setCoverages] = useState<BillingCoverageOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  const fetchCoverages = useCallback(async (): Promise<void> => {
    if (!oystehrZambda) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getPatientCoverages(oystehrZambda, { patientId });
      // Order primary, then secondary, then workers' comp; unknown types sort last.
      const sorted = [...res.coverages].sort(
        (a, b) => insuranceTypeRank(a.insuranceType) - insuranceTypeRank(b.insuranceType)
      );
      setCoverages(sorted);
    } catch (err) {
      setError(getApiError({ error: err, defaultError: 'Failed to load coverages' }));
    } finally {
      setLoading(false);
    }
  }, [oystehrZambda, patientId]);

  useEffect(() => {
    void fetchCoverages();
  }, [fetchCoverages]);

  // Insurance types already held by active coverages — one coverage per type.
  const takenTypes = coverages.map((c) => c.insuranceType).filter((t): t is BillingInsuranceType => t !== undefined);
  // Default a new coverage to the first type that isn't taken yet.
  const defaultType: BillingInsuranceType = INSURANCE_TYPE_ORDER.find((t) => !takenTypes.includes(t)) ?? 'primary';

  if (loading && coverages.length === 0) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 2 }}>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAddOpen(true)}>
          Add coverage
        </Button>
      </Box>
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      {coverages.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          No insurance coverages on file.
        </Typography>
      ) : (
        coverages.map((coverage) => (
          <CoverageCard
            key={coverage.id}
            patientId={patientId}
            coverage={coverage}
            unavailableTypes={takenTypes.filter((t) => t !== coverage.insuranceType)}
            onChanged={fetchCoverages}
            eligibilityCheck={eligibilityChecks?.find((check) =>
              checkBillingCoverageOptionMatchesDetails(coverage, check)
            )}
            refetchEligibilityChecks={refetchEligibilityChecks}
          />
        ))
      )}
      <AddCoverageDialog
        open={addOpen}
        patientId={patientId}
        defaultType={defaultType}
        unavailableTypes={takenTypes}
        onClose={() => setAddOpen(false)}
        onCreated={() => void fetchCoverages()}
      />
    </Box>
  );
}

export function CoverageCard({
  patientId,
  coverage,
  unavailableTypes,
  onChanged,
  eligibilityCheck,
  refetchEligibilityChecks,
}: {
  patientId: string;
  coverage: BillingCoverageOption;
  unavailableTypes: BillingInsuranceType[];
  onChanged: () => Promise<void>;
  eligibilityCheck?: CoverageCheckWithDetails;
  refetchEligibilityChecks: () => Promise<QueryObserverResult<CoverageCheckWithDetails[], Error>>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showEligibilityDetails, setShowEligibilityDetails] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [_, checkEligibility, checkEligibilityMutation] = useCheckEligibility({
    patientId,
    coverageType: coverage.insuranceType,
  });

  const resetForm = useCallback((): void => {
    setConfirming(false);
    setDeleteError(null);
  }, []);

  useEffect(() => {
    resetForm();
  }, [resetForm]);

  const handleSave = async (data: CoverageForm): Promise<string | null> => {
    if (!oystehrZambda || !coverage.id) return 'Client not ready';
    try {
      await updateBillingCoverage(oystehrZambda, coverageToUpdateInput(data, coverage.id));
    } catch (err) {
      return getApiError({ error: err, defaultError: 'Failed to save coverage' });
    }
    await onChanged();
    return null;
  };

  const handleDelete = async (): Promise<void> => {
    if (!oystehrZambda || !coverage.id) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteBillingCoverage(oystehrZambda, { coverageId: coverage.id });
    } catch (err) {
      setDeleteError(getApiError({ error: err, defaultError: 'Failed to remove coverage' }));
      setDeleting(false);
      return;
    }
    await onChanged();
  };

  const titleText = BILLING_INSURANCE_TYPE_TITLES[coverage.insuranceType ?? 'primary'];
  const policyHolderName = commaFormattedName(coverage.policyHolder);
  const eligibilityCheckStatus = eligibilityCheck
    ? mapEligibilityCheckResultToSimpleStatus(eligibilityCheck).status
    : 'UNKNOWN';

  return (
    <>
      <EditableSection
        title={
          <Box sx={{ display: 'flex', flexDirection: 'row', gap: '1em' }}>
            <Typography variant="h6" color="primary.dark" fontWeight={600} fontSize={16}>
              {titleText}
            </Typography>
            <EligibilityChip status={eligibilityCheckStatus} onClick={() => setShowEligibilityDetails(true)} />
          </Box>
        }
        onSave={handleSave}
        onCancel={resetForm}
        defaultValues={defaultCoverageFormValues(coverage)}
        editForm={<CoverageFields unavailableTypes={unavailableTypes} />}
      >
        <Row label="Payer" value={coverage.payorName} />
        <Row label="Payer ID" value={coverage.payorId} />
        <Row label="Member ID" value={coverage.memberId ?? coverage.subscriberId} />
        <Row label="Group Number" value={coverage.groupNumber} />
        {coverage.planType ? <Row label="Plan type" value={planTypeLabel(coverage.planType)} /> : <></>}
        <Row label="Relationship to insured" value={coverage.relationship ?? ''} hideBorder={!policyHolderName} />
        {policyHolderName && <Row label="Policy holder" value={policyHolderName} hideBorder />}
        <Box sx={{ mt: 1.5 }}>
          {deleteError && (
            <Alert severity="error" sx={{ mb: 1 }}>
              {deleteError}
            </Alert>
          )}
          {confirming ? (
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
              <Typography variant="body2" color="text.secondary">
                Permanently delete this coverage? This cannot be undone.
              </Typography>
              <Button size="small" onClick={() => setConfirming(false)} disabled={deleting}>
                Cancel
              </Button>
              <Button
                size="small"
                color="error"
                variant="contained"
                onClick={() => void handleDelete()}
                disabled={deleting}
              >
                {deleting ? 'Removing...' : 'Confirm remove'}
              </Button>
            </Box>
          ) : (
            <Button
              size="small"
              color="error"
              startIcon={<DeleteOutlineIcon fontSize="small" />}
              onClick={() => setConfirming(true)}
            >
              Remove coverage
            </Button>
          )}
        </Box>
      </EditableSection>
      <EligibilityDetailsDialog
        open={showEligibilityDetails}
        onClose={() => setShowEligibilityDetails(false)}
        eligibilityCheck={eligibilityCheck}
        runEligibilityCheck={async (params: CheckEligibilityMutationParams) => {
          const elig = await checkEligibility(params);
          await refetchEligibilityChecks();
          return elig;
        }}
        simpleStatus={eligibilityCheckStatus}
        eligibilityCheckMutation={checkEligibilityMutation}
      />
    </>
  );
}

function BalanceItem({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body1" fontWeight={600}>
        {value}
      </Typography>
    </Box>
  );
}
