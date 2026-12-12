import {
  Add as AddIcon,
  ArrowBack as ArrowBackIcon,
  DeleteOutline as DeleteOutlineIcon,
  Edit as EditIcon,
  ReceiptLongOutlined as ReceiptLongIcon,
  SendOutlined as SendIcon,
  StickyNote2Outlined as StickyNote2Icon,
} from '@mui/icons-material';
import { TabContext, TabList, TabPanel } from '@mui/lab';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  FormControlLabel,
  IconButton,
  Link as MuiLink,
  MenuItem,
  Select,
  Switch,
  Tab,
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
import { DateTime } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useCallback, useEffect, useMemo, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';
import { CLAIM_ATTACHMENT_REPORT_TYPE_CODES, DEFAULT_CLAIM_ATTACHMENT_REPORT_TYPE_CODE } from 'utils/lib/fhir/billing';
import { isCustomInsuranceOrgBusinessId } from 'utils/lib/helpers/helpers';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import { uploadObjectToZ3 } from 'utils/lib/helpers/presigned-file-url/helpers';
import {
  CLAIM_ACCIDENT_TYPE_DISPLAY_VALUES,
  CODE_SYSTEM_CLAIM_TYPE_CODE_NAMES,
  CODE_SYSTEM_SERVICE_CATEGORY_CODE_NAMES,
} from 'utils/lib/helpers/rcm/constants';
import { paymentStatusLabel } from 'utils/lib/helpers/rcm/payment-status';
import { VALUE_SETS } from 'utils/lib/ottehr-config/value-sets';
import { otherColors } from 'utils/lib/theme/billing-palette';
import {
  CLAIM_OTHER_PROVIDER_ROLE_LABELS,
  CLAIM_OTHER_PROVIDER_ROLES,
  ClaimOtherProviderRole,
  DrugUnitCode,
  MEDICARE_SECONDARY_REASON_OPTIONS,
} from 'utils/lib/types/data/billing/billing.constants';
import {
  CreateBillingProviderInput,
  SaveServiceFacilityInput,
  UpdateBillingPatientInput,
  UpdateBillingProviderInput,
  UpdateBillingResourceInput,
  UpdateBillingResourceInputSchema,
} from 'utils/lib/types/data/billing/billing.schemas';
import {
  BillingCoverageOption,
  BillingProviderOption,
  ClaimCoverageType,
  ClaimDetailResponse,
  ServiceFacilityItem,
} from 'utils/lib/types/data/billing/billing.types';
import {
  AR_STAGE,
  CLAIM_STATUS_FIELDS_BY_KEY,
  ClaimStatusFieldKey,
  formatAntCaseString,
  formatClaimStatusValue,
} from 'utils/lib/types/data/billing/claim-status';
import {
  NIO_COVERAGE_CATEGORY_LABELS,
  NonInsuranceOrganizationItem,
} from 'utils/lib/types/data/billing/non-insurance-org.types';
import {
  RULES_ENGINES,
  RulesEngineDef,
  RulesEngineSubmissionType,
  RulesEngineType,
} from 'utils/lib/types/data/billing/rules-engine.constants';
import { formatCurrency } from 'utils/lib/utils/convert';
import z from 'zod';
import {
  addClaimAttachment,
  createBillingCoverage,
  createBillingProvider,
  createTimelyFilingReport,
  deleteClaimAttachment,
  downloadClaimAttachment,
  exportClaimX12,
  getBillingClaimDetail,
  getPatientCoverages,
  renameClaimAttachment,
  runBillingRulesEngine,
  saveBillingServiceFacility,
  searchBillingNonInsuranceOrgs,
  tagBillingClaim,
  updateBillingCoverage,
  updateBillingPatient,
  updateBillingProvider,
  updateBillingResource,
} from '../api/api';
import { AccidentInfoFields } from '../components/AccidentInfoFields';
import { Amount } from '../components/Amount';
import { AttachmentsSection } from '../components/attachments/AttachmentsSection';
import { ClaimDownloadsMenu } from '../components/claim/ClaimDownloadsMenu';
import { ClaimHistory } from '../components/claim/ClaimHistory';
import { ClaimNotesDrawer } from '../components/claim/ClaimNotesDrawer';
import { ClaimStatusFields } from '../components/claim/ClaimStatusFields';
import { Cms1500Dialog } from '../components/claim/Cms1500Dialog';
import { DiagnosesEditor } from '../components/claim/DiagnosesEditor';
import { EditableSection, EditableSectionSkeleton } from '../components/claim/EditableSection';
import { EhrLinksButton } from '../components/claim/EhrLinksButton';
import { MedicationDetailDialog } from '../components/claim/MedicationDetailDialog';
import { OrderingProviderDialog } from '../components/claim/OrderingProviderDialog';
import { RemitHighlightProvider } from '../components/claim/RemitHighlight';
import { InsurancePaymentsSection, RemitsSection } from '../components/claim/RemitSections';
import { ServiceLineRow, ServiceLinesEditor } from '../components/claim/ServiceLinesEditor';
import { RemitTotals, ServiceLinesTable } from '../components/claim/ServiceLinesLedger';
import { ClaimInvoicesSection } from '../components/ClaimInvoicesSection';
import {
  ClaimSubmissionFields,
  ClaimSubmissionForm,
  ClaimSubmissionFormDefaults,
} from '../components/ClaimSubmissionFields';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CopyButton } from '../components/CopyButton';
import { CoverageFields } from '../components/CoverageFields';
import { DateInput } from '../components/DateInput';
import {
  ELIGIBILITY_CHIP_STYLES,
  EligibilityDetailsDialog,
  EligibilityStatusLabel,
} from '../components/EligibilityDetailsDialog';
import { ExportX12Dialog } from '../components/ExportX12Dialog';
import {
  InstitutionalClaimAdditionalFields,
  InstitutionalClaimAdditionalFieldsData,
} from '../components/InstitutionalClaimAdditionalFields';
import { NioOption, NioSelect } from '../components/NioSelect';
import { PatientIdMeta } from '../components/PatientIdMeta';
import { ProviderDetailForm } from '../components/ProviderDetailSection';
import { ReadOnlySection, thSx } from '../components/ReadOnlySection';
import { Row } from '../components/Row';
import { ServiceFacilityDetailForm } from '../components/ServiceFacilityDetailSection';
import { TagAdder } from '../components/TagAdder';
import { WriteOffsSection } from '../components/WriteOffsSection';
import { AccidentInfoData } from '../constants/accidentInfo';
import { claimStatusValueColor, provisionalBalanceHint } from '../constants/claimStatus';
import {
  CoverageForm,
  coverageToCreateInput,
  coverageToUpdateInput,
  defaultCoverageFormValues,
} from '../constants/coverage';
import { invoicePaymentMethodLabel } from '../constants/invoice';
import { useApiClients } from '../hooks/useAppClients';
import { useCoverage } from '../hooks/useCoverage';
import { useFacilityOptionsSearch, useProviderOptionsSearch } from '../hooks/useOptionSearch';
import { usePatient } from '../hooks/usePatient';
import { useProvider } from '../hooks/useProvider';
import { useServiceFacility } from '../hooks/useServiceFacility';
import { addressLines } from '../utils/address';
import { claimPayerNames } from '../utils/claimRemits';
import { downloadBase64File } from '../utils/downloadFile';
import { formatDate, formatDateTime } from '../utils/format';
import { PatientDemographicsSection } from './PatientDetail';

type UpdateFn = (
  resourceType: string,
  resourceId: string,
  fields: z.input<typeof UpdateBillingResourceInputSchema>['fields'],
  refetchClaim?: boolean
) => Promise<string | null>;

function applicableRulesEngine(claim: ClaimDetailResponse): RulesEngineDef | undefined {
  const arStage = claim.statuses.arStage;
  const insuranceARStatus = claim.statuses.insuranceArStatus;
  // For the purposes of the ClaimDetail page, only adjudicated Insurance AR claims run the post-adjudication rules engine.
  if (arStage === AR_STAGE.insurancePayer && insuranceARStatus === 'adjudicated')
    return RULES_ENGINES['post-adjudication'];
  if (arStage === AR_STAGE.insurancePayer) return RULES_ENGINES['claim-submission'];
  if (arStage === AR_STAGE.nonInsurancePayer) return RULES_ENGINES['non-insurance-payer-pre-invoice'];
  if (arStage === AR_STAGE.patient) return RULES_ENGINES['patient-ar-pre-invoice'];
  return undefined;
}

// The header's buttons keep their labels on one line, so they're all the same height.
const NO_WRAP = { whiteSpace: 'nowrap' } as const;

// EHR app base URL for the visit details / progress note backlinks
const EHR_URL = import.meta.env.VITE_APP_EHR_URL;

export default function ClaimDetail(): ReactElement {
  const { id } = useParams();
  const navigate = useNavigate();
  const { oystehrZambda } = useApiClients();

  const [claim, setClaim] = useState<ClaimDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState('1');
  const [exportOpen, setExportOpen] = useState(false);
  const [cms1500Open, setCms1500Open] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [buildingReport, setBuildingReport] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [editingHeader, setEditingHeader] = useState(false);
  const [savingHeader, setSavingHeader] = useState(false);
  const [headerError, setHeaderError] = useState<string | null>(null);
  const [serviceDate, setServiceDate] = useState('');
  const [claimType, setClaimType] = useState('');
  const [service, setService] = useState('');
  const submitMethods = useForm<ClaimSubmissionForm>({ defaultValues: ClaimSubmissionFormDefaults });
  const submissionType = submitMethods.watch('type');
  const [skipRules, setSkipRules] = useState(false);
  const rulesEngine = useMemo<RulesEngineType | undefined>(() => {
    if (!claim) return;
    return applicableRulesEngine(claim)?.type;
  }, [claim]);
  const [showCoverageMap, setShowCoverageMap] = useState<Record<string, boolean>>({
    primary: true,
    secondary: !!claim?.secondaryCoverageFhirId,
    tertiary: !!claim?.tertiaryCoverageFhirId,
    quaternary: !!claim?.quaternaryCoverageFhirId,
  });

  const fetchDetail = useCallback(async () => {
    if (!oystehrZambda || !id) return;
    setLoading(true);
    setError(null);
    try {
      const data = await getBillingClaimDetail(oystehrZambda, { claimId: id });
      setClaim(data);
    } catch (err) {
      setError(getApiError({ error: err, defaultError: 'Failed to load claim' }));
    } finally {
      setLoading(false);
    }
  }, [oystehrZambda, id]);

  useEffect(() => {
    void fetchDetail();
  }, [fetchDetail]);

  const onCreateTimelyFilingReport = useCallback(async () => {
    if (!oystehrZambda || !id) return;
    setBuildingReport(true);
    try {
      const { fileName, pdfBase64 } = await createTimelyFilingReport(oystehrZambda, {
        claimId: id,
      });
      downloadBase64File(fileName, pdfBase64, 'application/pdf');
    } catch (err) {
      enqueueSnackbar(
        getApiError({
          error: err,
          defaultError: 'Failed to create the timely filing report',
        }),
        { variant: 'error' }
      );
    } finally {
      setBuildingReport(false);
    }
  }, [oystehrZambda, id]);

  useEffect(() => {
    setShowCoverageMap({
      primary: true,
      secondary: !!claim?.secondaryCoverageFhirId,
      tertiary: !!claim?.tertiaryCoverageFhirId,
      quaternary: !!claim?.quaternaryCoverageFhirId,
    });
  }, [claim]);

  const updateResource = useCallback(
    async (
      resourceType: string,
      resourceId: string,
      fields: z.input<typeof UpdateBillingResourceInputSchema>['fields'],
      refetchClaim: boolean = true
    ): Promise<string | null> => {
      if (!oystehrZambda || !id) return 'Client not ready';
      try {
        await updateBillingResource(oystehrZambda, {
          resourceType,
          resourceId,
          claimId: id,
          fields,
        } as UpdateBillingResourceInput);
      } catch (err) {
        return getApiError({ error: err, defaultError: 'Failed to save changes' });
      }
      if (refetchClaim) {
        await fetchDetail();
      }
      return null;
    },
    [oystehrZambda, fetchDetail, id]
  );

  const handleTagAction = useCallback(
    async (action: 'add' | 'remove', tagName: string): Promise<void> => {
      if (!oystehrZambda || !id) return;
      try {
        await tagBillingClaim(oystehrZambda, { claimId: id, action, tagName });
      } catch (err) {
        setError(getApiError({ error: err, defaultError: 'Failed to update tag' }));
        return;
      }
      await fetchDetail();
    },
    [oystehrZambda, id, fetchDetail]
  );

  const updateStatus = useCallback(
    async (field: ClaimStatusFieldKey, value: string): Promise<void> => {
      if (!oystehrZambda || !id) return;
      try {
        // An empty selection clears the tag back to the field's default.
        await oystehrZambda.zambda.execute({
          id: 'set-billing-claim-status',
          claimId: id,
          field,
          value: value || null,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to update status');
        return;
      }
      await fetchDetail();
    },
    [oystehrZambda, id, fetchDetail]
  );

  const [confirmingSubmit, setConfirmingSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Submit claim / Prepare for invoice both run the claim's rules engine: it applies the configured
  // rules, then performs the engine's success effect — or holds the claim — in the background.
  const handleRunRulesEngine = useCallback(async (): Promise<void> => {
    if (!oystehrZambda || !id || !claim) return;
    if (!rulesEngine) {
      enqueueSnackbar('No rules engine applies to this claim, so the rules were not run.', { variant: 'error' });
      setConfirmingSubmit(false);
      return;
    }
    const engine = RULES_ENGINES[rulesEngine];
    setSubmitting(true);
    try {
      const values = submitMethods.getValues();
      await runBillingRulesEngine(
        oystehrZambda,
        rulesEngine === 'claim-submission'
          ? {
              claimIds: [id],
              skipRules,
              submissionType: values.type,
              submissionInsurance: values.insurance,
              payerClaimControlNumber: values.type === 'new' ? undefined : values.payerClaimControlNumber,
            }
          : {
              claimIds: [id],
              skipRules,
              submissionType: 'new',
              submissionInsurance: 'primary',
            }
      );
      const messageSegment = skipRules
        ? 'Claim submitted.'
        : `${engine.label} started — when every rule passes, ${engine.onPass}; a Hold keeps the claim for review.`;
      enqueueSnackbar(`${messageSegment} Refresh to see the result.`, { variant: 'info' });
    } catch (err) {
      enqueueSnackbar(
        getApiError({
          error: err,
          defaultError: skipRules ? 'Failed to submit claim' : 'Failed to start the rules engine',
        }),
        { variant: 'error' }
      );
    } finally {
      setSubmitting(false);
      setConfirmingSubmit(false);
      await fetchDetail();
    }
  }, [oystehrZambda, id, claim, rulesEngine, submitMethods, skipRules, fetchDetail]);

  if (loading && !claim) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '50vh' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (error || !claim) {
    return (
      <Box sx={{ p: 0 }}>
        <Alert severity="error">{error ?? 'Claim not found'}</Alert>
        <Button sx={{ mt: 2 }} onClick={() => navigate('/claims')}>
          Back to Claims
        </Button>
      </Box>
    );
  }

  const arStageCode = claim.statuses.arStage;
  const arStageLabel = formatClaimStatusValue(CLAIM_STATUS_FIELDS_BY_KEY.arStage, arStageCode);
  const dos = claim.dos;
  // Which engine the run button triggers for this claim (none -> no button).
  const runEngine = applicableRulesEngine(claim);
  const patientIdMeta = <PatientIdMeta friendlyId={claim.patientFriendlyId} uuid={claim.patientClinicalId} />;

  const startHeaderEdit = (): void => {
    setServiceDate(claim.serviceLines[0]?.serviceDate ?? claim.created);
    setClaimType(claim.type);
    setService(claim.service ?? '');
    setHeaderError(null);
    setEditingHeader(true);
  };

  const saveHeader = async (): Promise<void> => {
    const fields: { type?: 'professional' | 'institutional'; service?: string; serviceDate?: string } = {};
    if (claimType && claimType !== claim.type) fields.type = claimType as 'professional' | 'institutional';
    if (service && service !== claim.service) fields.service = service;
    if (serviceDate && serviceDate !== dos) fields.serviceDate = serviceDate;
    if (Object.keys(fields).length === 0) {
      setEditingHeader(false);
      return;
    }
    setSavingHeader(true);
    setHeaderError(null);
    const err = await updateResource('Claim', claim.id, fields);
    setSavingHeader(false);
    if (err) {
      setHeaderError(err);
      return;
    }
    setEditingHeader(false);
  };

  return (
    <Box sx={{ p: 0 }}>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, mb: 1 }}>
        <IconButton onClick={() => navigate(-1)} size="small" sx={{ mt: 0.5 }}>
          <ArrowBackIcon />
        </IconButton>
        <Box sx={{ flexGrow: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
            <Typography variant="h5" color="primary.dark" fontWeight={600}>
              {claim.patientName}
            </Typography>
            <Typography variant="body1" color="text.secondary" fontWeight={500}>
              DOB {claim.patientDob || '-'}
            </Typography>
            <Chip
              label={arStageLabel || 'No AR Stage'}
              color={arStageCode ? claimStatusValueColor(arStageCode) : 'default'}
              variant="outlined"
              size="small"
              sx={{ borderRadius: '4px' }}
            />
            {!editingHeader && (
              <Button size="small" startIcon={<EditIcon fontSize="small" />} onClick={startHeaderEdit}>
                Edit
              </Button>
            )}
          </Box>
          {!editingHeader ? (
            <Box sx={{ display: 'flex', gap: 3, mt: 0.5, flexWrap: 'wrap' }}>
              {patientIdMeta}
              <Meta label="Date of Service" value={dos} />
              <Meta label="Claim Type" value={formatAntCaseString(claim.type)} />
              <Meta label="Service" value={formatAntCaseString(claim.service)} />
              <Meta label="Claim ID" value={claim.id} copyable={true} truncate={true} />
              {claim.pcn && <Meta label="PCN" value={claim.pcn.toUpperCase()} copyable={true} />}
            </Box>
          ) : (
            <>
              <Box sx={{ display: 'flex', gap: 2.5, mt: 1, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                {patientIdMeta}
                <Box>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                    Date of Service
                  </Typography>
                  <DateInput size="small" value={serviceDate} onChange={(value) => setServiceDate(value)} />
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                    Claim Type
                  </Typography>
                  <Select
                    size="small"
                    value={claimType}
                    onChange={(e) => setClaimType(e.target.value)}
                    sx={{ width: 165 }}
                  >
                    {CODE_SYSTEM_CLAIM_TYPE_CODE_NAMES.map((code) => (
                      <MenuItem key={code} value={code}>
                        {formatAntCaseString(code)}
                      </MenuItem>
                    ))}
                  </Select>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                    Service
                  </Typography>
                  <Select
                    size="small"
                    displayEmpty
                    value={service}
                    onChange={(e) => setService(e.target.value)}
                    sx={{ width: 185 }}
                    renderValue={
                      service
                        ? undefined
                        : () => (
                            <Box component="span" sx={{ color: 'text.disabled' }}>
                              Select...
                            </Box>
                          )
                    }
                  >
                    {CODE_SYSTEM_SERVICE_CATEGORY_CODE_NAMES.map((code) => (
                      <MenuItem key={code} value={code}>
                        {formatAntCaseString(code)}
                      </MenuItem>
                    ))}
                  </Select>
                </Box>
                <Meta label="Claim ID" value={claim.id} truncate={true} />
                {claim.pcn && <Meta label="PCN" value={claim.pcn.toUpperCase()} />}
              </Box>
              {headerError && (
                <Alert severity="error" sx={{ mt: 1.5, maxWidth: 680 }}>
                  {headerError}
                </Alert>
              )}
              <Box sx={{ display: 'flex', gap: 1, mt: 1.5 }}>
                <Button size="small" onClick={() => setEditingHeader(false)} disabled={savingHeader}>
                  Cancel
                </Button>
                <Button size="small" variant="contained" onClick={saveHeader} disabled={savingHeader}>
                  {savingHeader ? 'Saving...' : 'Save'}
                </Button>
              </Box>
            </>
          )}
        </Box>

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0, mt: 0.25 }}>
          {EHR_URL && claim.appointmentId && (
            <EhrLinksButton ehrUrl={EHR_URL} appointmentId={claim.appointmentId} encounterId={claim.encounterId} />
          )}
          <Button
            size="small"
            variant="outlined"
            startIcon={<StickyNote2Icon />}
            onClick={() => setNotesOpen(true)}
            sx={NO_WRAP}
          >
            Notes
          </Button>
          <ClaimDownloadsMenu
            claimType={claim.type}
            onExportX12={() => setExportOpen(true)}
            onCms1500={() => setCms1500Open(true)}
            onProofOfTimelyFiling={() => void onCreateTimelyFilingReport()}
            buildingProof={buildingReport}
          />
          {runEngine && (
            <Button
              variant="contained"
              size="small"
              startIcon={runEngine.type === 'claim-submission' ? <SendIcon /> : <ReceiptLongIcon />}
              onClick={() => setConfirmingSubmit(true)}
              sx={NO_WRAP}
            >
              {runEngine.runButtonLabel}
            </Button>
          )}
        </Box>
      </Box>

      {oystehrZambda && (
        <ExportX12Dialog
          open={exportOpen}
          onClose={() => setExportOpen(false)}
          fileName={`claim-${claim.id}-${(claim.type === 'professional' ? '837P' : '837I').toLowerCase()}.txt`}
          type="claim"
          x12Provider={(params: ClaimSubmissionForm) =>
            exportClaimX12(oystehrZambda, {
              claimId: claim.id,
              submissionType: params.type,
              submissionInsurance: params.insurance,
              payerClaimControlNumber: params.type !== 'new' ? params.payerClaimControlNumber : undefined,
            }).then((data) => data.x12)
          }
          claim={claim}
        />
      )}
      <Cms1500Dialog open={cms1500Open} onClose={() => setCms1500Open(false)} claim={claim} />

      <ClaimNotesDrawer
        key={claim.id}
        open={notesOpen}
        onClose={() => setNotesOpen(false)}
        claimId={claim.id}
        onNoteAdded={() => setHistoryVersion((version) => version + 1)}
      />

      <Box sx={{ ml: 5, mb: 2, display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
        {claim.tags.map((tag) => (
          <Chip
            key={tag}
            label={tag}
            size="small"
            onDelete={() => void handleTagAction('remove', tag)}
            sx={{ borderRadius: '4px' }}
          />
        ))}
        <TagAdder
          existingTags={claim.tags}
          onAdd={async (tagName) => {
            if (!oystehrZambda) return;
            await tagBillingClaim(oystehrZambda, { claimId: claim.id, action: 'add', tagName });
            await fetchDetail();
          }}
        />
      </Box>

      <Box sx={{ ml: 5, mb: 2, display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'stretch' }}>
        <Card variant="outlined" sx={{ flex: '1 1 360px', minWidth: 0 }}>
          <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
            <ClaimStatusFields values={claim.statuses} onChange={updateStatus} compact={true} />
          </CardContent>
        </Card>

        <Card variant="outlined" sx={{ flex: '1 1 480px', minWidth: 0 }}>
          <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
            <Box sx={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <Amount label="Billed" value={claim.billed} />
              <Amount label="Allowed" value={claim.allowed} />
              <Amount label="Payments" sublabel="Insurance Paid" value={claim.insurancePaid} />
              <Amount label="Patient Paid" value={claim.patientPaid} />
              {claim.nioPaid > 0 ? <Amount label="NIO Paid" value={claim.nioPaid} /> : <></>}
              {claim.writeOffsTotal > 0 ? <Amount label="Write-offs" value={claim.writeOffsTotal} /> : <></>}
              <Amount label="Balance" value={claim.balance} hint={provisionalBalanceHint(claim)} />
              <Box>
                <Typography variant="caption" color="text.secondary">
                  Responsible Party
                </Typography>
                <Typography variant="body2" fontWeight={500}>
                  {claim.responsibleParty}
                </Typography>
              </Box>
            </Box>
          </CardContent>
        </Card>
      </Box>

      <Box sx={{ ml: 5 }}>
        <TabContext value={tab}>
          <TabList
            onChange={(_, v) => setTab(v)}
            sx={{
              borderBottom: `1px solid ${otherColors.lightDivider}`,
              '& .MuiTab-root': { textTransform: 'none', fontWeight: 500, fontSize: 14 },
            }}
          >
            <Tab label="Claim Properties" value="1" />
            <Tab label="Dx, Service Lines & Remits" value="2" />
            <Tab label="Attachments" value="3" />
            <Tab label="Payments & Write-offs" value="4" />
            <Tab label="Other Claims" value="5" />
            <Tab label="History" value="6" />
          </TabList>

          <TabPanel value="1" sx={{ px: 0, pt: 2 }}>
            <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'stretch' }}>
              <Box
                sx={{
                  flex: '1 1 420px',
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  // Stretch the last card to match the coverages column height.
                  '& > .MuiCard-root:last-of-type': { flexGrow: 1 },
                }}
              >
                <PatientSection claim={claim} />
                <NonInsurancePayerSection claim={claim} updateResource={updateResource} />
              </Box>
              <Box sx={{ flex: '1 1 420px', minWidth: 0 }}>
                <InsuranceSection
                  coverageType="primary"
                  claim={claim}
                  updateResource={updateResource}
                  getCoverageIdFromClaim={(claim: ClaimDetailResponse) => claim.coverageFhirId}
                  showAddButton={!showCoverageMap.secondary}
                  onAdd={() =>
                    setShowCoverageMap({
                      primary: true,
                      secondary: true,
                      tertiary: !!claim.tertiaryCoverageFhirId,
                      quaternary: !!claim.quaternaryCoverageFhirId,
                    })
                  }
                />
                {showCoverageMap.secondary ? (
                  <InsuranceSection
                    coverageType="secondary"
                    claim={claim}
                    updateResource={updateResource}
                    getCoverageIdFromClaim={(claim: ClaimDetailResponse) => claim.secondaryCoverageFhirId}
                    showAddButton={!showCoverageMap.tertiary}
                    onAdd={() =>
                      setShowCoverageMap({
                        primary: true,
                        secondary: true,
                        tertiary: true,
                        quaternary: !!claim.quaternaryCoverageFhirId,
                      })
                    }
                  />
                ) : (
                  <></>
                )}
                {showCoverageMap.tertiary ? (
                  <InsuranceSection
                    coverageType="tertiary"
                    claim={claim}
                    updateResource={updateResource}
                    getCoverageIdFromClaim={(claim: ClaimDetailResponse) => claim.tertiaryCoverageFhirId}
                    showAddButton={!showCoverageMap.quaternary}
                    onAdd={() =>
                      setShowCoverageMap({
                        primary: true,
                        secondary: true,
                        tertiary: true,
                        quaternary: true,
                      })
                    }
                  />
                ) : (
                  <></>
                )}
                {showCoverageMap.quaternary ? (
                  <InsuranceSection
                    coverageType="quaternary"
                    claim={claim}
                    updateResource={updateResource}
                    getCoverageIdFromClaim={(claim: ClaimDetailResponse) => claim.quaternaryCoverageFhirId}
                    showAddButton={false}
                    onAdd={() => {}}
                  />
                ) : (
                  <></>
                )}
              </Box>
            </Box>
            <MedicareSecondaryReasonSection claim={claim} updateResource={updateResource} />
            <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'stretch' }}>
              <Box
                sx={{
                  flex: '1 1 420px',
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  '& > .MuiCard-root': { flexGrow: 1 },
                }}
              >
                <RenderingProviderSection claim={claim} updateResource={updateResource} refetchClaim={fetchDetail} />
              </Box>
              <Box
                sx={{
                  flex: '1 1 420px',
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  '& > .MuiCard-root': { flexGrow: 1 },
                }}
              >
                <OtherProviderSection claim={claim} updateResource={updateResource} refetchClaim={fetchDetail} />
              </Box>
            </Box>
            <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'stretch' }}>
              <Box
                sx={{
                  flex: '1 1 420px',
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  '& > .MuiCard-root': { flexGrow: 1 },
                }}
              >
                <BillingProviderSection claim={claim} updateResource={updateResource} refetchClaim={fetchDetail} />
              </Box>
              <Box
                sx={{
                  flex: '1 1 420px',
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  '& > .MuiCard-root': { flexGrow: 1 },
                }}
              >
                <FacilitySection claim={claim} updateResource={updateResource} refetchClaim={fetchDetail} />
              </Box>
            </Box>
            <AccidentInfoSection claim={claim} updateResource={updateResource} />
            {claim.type === 'institutional' && (
              <InstitutionalClaimAdditionalFieldsSection claim={claim} updateResource={updateResource} />
            )}
          </TabPanel>

          <TabPanel value="2" sx={{ px: 0, pt: 2 }}>
            <RemitHighlightProvider>
              <DiagnosesSection claim={claim} updateResource={updateResource} />
              <ServiceLinesSection claim={claim} updateResource={updateResource} />
              <RemitsSection remits={claim.remits} claimPayers={claimPayerNames(claim)} />
              <InsurancePaymentsSection payments={claim.insurancePayments} />
            </RemitHighlightProvider>
          </TabPanel>

          <TabPanel value="3" sx={{ px: 0, pt: 2 }}>
            <ClaimAttachmentsSection claim={claim} refetchClaim={fetchDetail} />
          </TabPanel>

          <TabPanel value="4" sx={{ px: 0, pt: 2 }}>
            <ClaimInvoicesSection claim={claim} refetchClaim={fetchDetail} />
            {(claim.nonInsurancePayerFhirId || claim.nioPayments.length > 0) && (
              <NioPaymentsSection payments={claim.nioPayments} />
            )}
            <PatientPaymentsSection payments={claim.patientPayments} />
            <WriteOffsSection
              claimId={claim.id}
              refetchClaim={fetchDetail}
              writeOffs={claim.writeOffs}
              balance={claim.balance}
              payerName={claim.payerName}
              payerId={claim.payerId}
              secondaryPayerName={claim.secondaryPayerName}
              secondaryPayerId={claim.secondaryPayerId}
              tertiaryPayerName={claim.tertiaryPayerName}
              tertiaryPayerId={claim.tertiaryPayerId}
              quaternaryPayerName={claim.quaternaryPayerName}
              quaternaryPayerId={claim.quaternaryPayerId}
              nonInsurancePayerName={claim.nonInsurancePayerName}
              nonInsurancePayerFhirId={claim.nonInsurancePayerFhirId}
              arStage={claim.statuses.arStage}
            />
          </TabPanel>

          <TabPanel value="5" sx={{ px: 0, pt: 2 }}>
            <OtherClaimsSection claims={claim.otherClaims} navigate={navigate} />
          </TabPanel>

          <TabPanel value="6" sx={{ px: 0, pt: 2 }}>
            <ClaimHistory key={historyVersion} claimId={claim.id} />
          </TabPanel>
        </TabContext>
      </Box>

      {runEngine && (
        <ConfirmDialog
          open={confirmingSubmit}
          title={runEngine.runButtonLabel}
          confirmLabel={getSubmitClaimLabel(skipRules, rulesEngine, submissionType)}
          loading={submitting}
          onConfirm={() => void submitMethods.handleSubmit(handleRunRulesEngine)()}
          onCancel={() => setConfirmingSubmit(false)}
        >
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr', gap: 2.25, maxWidth: 680 }}>
            <Typography variant="body2">
              Run the {runEngine.label} on this claim? They apply the configured rules; when every rule passes,{' '}
              {runEngine.onPass} — or the claim is held if a rule applies the Hold tag.
            </Typography>
            {rulesEngine === 'claim-submission' ? (
              <FormProvider {...submitMethods}>
                <ClaimSubmissionFields claim={claim} />
              </FormProvider>
            ) : (
              <></>
            )}
            {rulesEngine !== 'post-adjudication' && (
              <FormControlLabel
                control={<Switch checked={skipRules} onChange={(_event, checked) => setSkipRules(checked)} />}
                label="Skip rules"
                slotProps={{
                  typography: {
                    variant: 'body2',
                  },
                }}
              />
            )}
          </Box>
        </ConfirmDialog>
      )}
    </Box>
  );
}

function getSubmitClaimLabel(
  skipRules: boolean,
  rulesEngine: RulesEngineType | undefined,
  submissionType: RulesEngineSubmissionType
): string {
  let action = 'Submit claim';
  switch (true) {
    case rulesEngine === 'non-insurance-payer-pre-invoice':
    case rulesEngine === 'patient-ar-pre-invoice':
      action = 'Prepare for invoice';
      break;
    case rulesEngine === 'post-adjudication':
      action = 'Run rules';
      break;
    case submissionType === 'new':
      action = 'Submit claim';
      break;
    case submissionType === 'correction':
      action = 'Correct claim';
      break;
    case submissionType === 'void':
      action = 'Void claim';
      break;
  }
  return skipRules ? `${action} (without running rules)` : 'Run rules';
}

function PatientSection({ claim }: { claim: ClaimDetailResponse }): ReactElement {
  const { oystehrZambda } = useApiClients();
  const [patient, refetchPatient] = usePatient({ id: claim.patientId });

  const handleSave = async (payload: UpdateBillingPatientInput): Promise<string | null> => {
    if (!oystehrZambda) return 'Client not ready';
    // claimId scopes the edit to this claim so it lands in the claim's history.
    await updateBillingPatient(oystehrZambda, { ...payload, claimId: claim.id });
    await refetchPatient();
    return null;
  };

  if (!patient) {
    return <EditableSectionSkeleton title="Patient" />;
  }

  return <PatientDemographicsSection patient={patient} onSave={handleSave} showSourceLink />;
}

const PLAN_TYPE_OPTIONS = VALUE_SETS.insuranceTypeOptions;
const planTypeLabel = (candidCode: string): string =>
  PLAN_TYPE_OPTIONS.find((option) => option.candidCode === candidCode)?.label ?? '';

const formatPersonName = (person: { firstName: string; middleName?: string; lastName: string }): string =>
  [person.firstName, person.middleName, person.lastName].filter(Boolean).join(' ').trim() || '-';

/**
 * This needs to support several cases:
 *  1. claim does not have insurance, user selects one and optionally makes edits, submit should add coverage w/ edits
 *  2. claim does not have insurance, user manually configures, submit should add coverage
 *  3. claim has insurance, user makes edits, submit should persist edits
 *  4. claim has insurance, user selects a different coverage and optionally makes edits, submit should persist edits
 *  5. claim has insurance but it no longer matches user's coverage list, user can still make edits
 */
export function InsuranceSection({
  coverageType,
  getCoverageIdFromClaim,
  claim,
  updateResource,
  showAddButton,
  onAdd,
}: {
  coverageType: ClaimCoverageType;
  getCoverageIdFromClaim: (claim: ClaimDetailResponse) => string | undefined;
  claim: ClaimDetailResponse;
  updateResource: UpdateFn;
  showAddButton: boolean;
  onAdd: () => void;
}): ReactElement {
  const { oystehrZambda } = useApiClients();
  const setLoading = useCallback(() => {}, []);
  const setError = useCallback(() => {}, []);
  const [coverage, refetchCoverage] = useCoverage({
    id: getCoverageIdFromClaim(claim),
    onLoading: setLoading,
    onError: setError,
  });

  const [coverageOptions, setCoverageOptions] = useState<BillingCoverageOption[]>([]);
  const [selectedCoverage, setSelectedCoverage] = useState<BillingCoverageOption | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [eligibilityOpen, setEligibilityOpen] = useState(false);

  // PROTOTYPE: eligibility status is hardcoded for every coverage (secondary → Ineligible, all
  // others → Eligible). Clicking the chip opens a mocked eligibility details dialog.
  const eligibilityStatus: EligibilityStatusLabel = coverageType === 'secondary' ? 'Ineligible' : 'Eligible';

  const resetFields = useCallback((): void => {
    setSelectedCoverage(null);
    // include claim to handle edits
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claim]);

  useEffect(() => {
    resetFields();
  }, [resetFields]);

  const defaultValues = useMemo(() => {
    if (selectedCoverage) {
      return defaultCoverageFormValues(selectedCoverage);
    }
    return defaultCoverageFormValues({ ...coverage, insuranceType: 'primary' } as BillingCoverageOption);
  }, [selectedCoverage, coverage]);

  const loadCoverages = useCallback((): void => {
    if (!oystehrZambda || !claim.patientOriginalId) return;
    void (async () => {
      const res = await getPatientCoverages(oystehrZambda, { patientId: claim.patientOriginalId });
      setCoverageOptions(res.coverages ?? []);
    })();
  }, [oystehrZambda, claim.patientOriginalId]);

  const handleSave = async (data: CoverageForm): Promise<string | null> => {
    if (!oystehrZambda) return null;
    try {
      // By default, update existing coverage below
      let coverageId = getCoverageIdFromClaim(claim);
      if (!coverageId) {
        if (selectedCoverage?.id) {
          // Selected from some base, add it to claim and update below
          await updateResource('Claim', claim.id, { coverageId: selectedCoverage.id, coverageType });
          const updatedClaim = await getBillingClaimDetail(oystehrZambda, { claimId: claim.id });
          coverageId = getCoverageIdFromClaim(updatedClaim);
        } else {
          // No base selected, make a new one and attach it
          const result = await createBillingCoverage(
            oystehrZambda,
            coverageToCreateInput({ ...data, insuranceType: undefined }, claim.patientId)
          );
          return updateResource('Claim', claim.id, { coverageId: result.id, coverageType });
        }
      }
      if (coverageType === 'primary') {
        // Handle updating claim-level payer ID and plan type if editing primary insurance
        // safe to look at this since it's a claim-level field
        if (data.payerId && data.payerId !== claim.payorFhirId) {
          const err = await updateResource('Claim', claim.id, { payerId: data.payerId });
          if (err) return err;
        }
      }
      if (!coverageId) {
        throw new Error('Coverage not correctly attached to claim, please try again');
      }
      await updateBillingCoverage(oystehrZambda, {
        ...coverageToUpdateInput({ ...data, insuranceType: undefined }, coverageId),
        claimId: claim.id,
      });
      // Clear medicare secondary reason, which is a claim property
      if (!isMedicarePlanType(data.planType)) {
        const err = await updateResource('Claim', claim.id, { medicareSecondaryReasonCode: '' });
        if (err) return err;
      }
      resetFields();
      await refetchCoverage();
      return null;
    } catch (err) {
      return getApiError({ error: err, defaultError: 'Failed to save changes' });
    }
  };

  const handleRemove = async (): Promise<void> => {
    setRemoving(true);
    setRemoveError(null);
    const err = await updateResource('Claim', claim.id, { removeCoverage: coverage?.id });
    setConfirmingRemove(false);
    setRemoving(false);
    if (err) setRemoveError(err);
  };

  return (
    <>
      {coverage ? (
        <EligibilityDetailsDialog
          open={eligibilityOpen}
          onClose={() => setEligibilityOpen(false)}
          statusLabel={eligibilityStatus}
          coverage={coverage}
          patientName={claim.patientName}
          patientDob={claim.patientDob}
          defaultServiceDate={claim.dos}
        />
      ) : (
        <></>
      )}
      <EditableSection
        title={`${coverageType[0].toUpperCase()}${coverageType.slice(1)} Insurance`}
        defaultValues={defaultValues}
        onSave={handleSave}
        onCancel={resetFields}
        editForm={
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.25 }}>
            <Autocomplete
              size="small"
              options={coverageOptions}
              value={selectedCoverage}
              onChange={(_, v) => setSelectedCoverage(v)}
              onOpen={loadCoverages}
              getOptionLabel={(o) => o.payorName || o.id || ''}
              renderOption={(props, o) => (
                <Box component="li" {...props} key={o.id}>
                  <Box>
                    <Typography variant="body2" fontWeight={500}>
                      {o.payorName || o.id}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Member ID: {o.subscriberId} | {o.status}
                    </Typography>
                  </Box>
                </Box>
              )}
              renderInput={(p) => (
                <TextField {...p} size="small" label={coverage ? 'Replace coverage' : 'Choose coverage'} />
              )}
              isOptionEqualToValue={(o, v) => o.id === v.id}
              sx={{ maxWidth: 480 }}
            />
            <CoverageFields unavailableTypes={[]} hideInsuranceType={true} />
          </Box>
        }
      >
        {coverage ? (
          <>
            <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, flexWrap: 'wrap' }}>
              <Typography variant="body2" fontWeight={500}>
                {coverage.payorId && coverage.payorFhirId ? (
                  <MuiLink
                    component={RouterLink}
                    to={
                      isCustomInsuranceOrgBusinessId(coverage.payorId)
                        ? `/insurance-organizations/${encodeURIComponent(coverage.payorFhirId)}`
                        : `/insurance-organizations/rcm/${encodeURIComponent(coverage.payorId)}`
                    }
                  >
                    {coverage.payorName || coverage.payorId}
                  </MuiLink>
                ) : (
                  coverage.payorName || '-'
                )}
              </Typography>
              {coverage.payorId ? (
                <Typography variant="body2" color="text.secondary">
                  · {coverage.payorId}
                </Typography>
              ) : (
                <></>
              )}
              <Chip
                label={eligibilityStatus}
                onClick={() => setEligibilityOpen(true)}
                sx={{
                  backgroundColor: ELIGIBILITY_CHIP_STYLES[eligibilityStatus].bgColor,
                  color: ELIGIBILITY_CHIP_STYLES[eligibilityStatus].textColor,
                  cursor: 'pointer',
                  borderRadius: '8px',
                  padding: '0 9px',
                  height: '24px',
                  '& .MuiChip-label': { padding: 0, fontWeight: 'bold', fontSize: '0.7rem' },
                  '&:hover': { backgroundColor: ELIGIBILITY_CHIP_STYLES[eligibilityStatus].bgColor },
                }}
              />
            </Box>
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              {[
                coverage.memberId ? `Member ${coverage.memberId}` : '',
                coverage.groupNumber ? `Group ${coverage.groupNumber}` : '',
                planTypeLabel(coverage.planType ?? ''),
              ]
                .filter(Boolean)
                .join(' · ') || '-'}
            </Typography>
            {coverage.relationship && coverage.relationship !== 'Self' && coverage.policyHolder ? (
              <Box sx={{ mt: 0.5 }}>
                <Typography variant="body2" color="text.secondary">
                  Policy holder ({coverage.relationship}): {formatPersonName(coverage.policyHolder)}
                </Typography>
                {addressLines(coverage.policyHolder.addressParts).map((line) => (
                  <Typography key={line} variant="body2" color="text.secondary">
                    {line}
                  </Typography>
                ))}
              </Box>
            ) : coverage.relationship ? (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {coverage.relationship}
              </Typography>
            ) : (
              <></>
            )}
          </>
        ) : (
          <Typography variant="body2" color="text.secondary" sx={{ py: 0.5 }}>
            No insurance
          </Typography>
        )}
        {coverage && (
          <Box sx={{ mt: 1.5 }}>
            {removeError && (
              <Alert severity="error" sx={{ mb: 1 }}>
                {removeError}
              </Alert>
            )}
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', justifyContent: 'space-between' }}>
              {confirmingRemove ? (
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                  <Typography variant="body2" color="text.secondary">
                    Remove coverage?
                  </Typography>
                  <Button size="small" onClick={() => setConfirmingRemove(false)} disabled={removing}>
                    Cancel
                  </Button>
                  <Button
                    size="small"
                    color="error"
                    variant="contained"
                    onClick={() => void handleRemove()}
                    disabled={removing}
                  >
                    {removing ? 'Removing...' : 'Confirm'}
                  </Button>
                </Box>
              ) : (
                <Button
                  size="small"
                  color="error"
                  startIcon={<DeleteOutlineIcon fontSize="small" />}
                  onClick={() => setConfirmingRemove(true)}
                >
                  Remove coverage
                </Button>
              )}
              {showAddButton ? (
                <Button variant="contained" size="small" startIcon={<AddIcon fontSize="small" />} onClick={onAdd}>
                  Add coverage
                </Button>
              ) : (
                <></>
              )}
            </Box>
          </Box>
        )}
      </EditableSection>
    </>
  );
}

function MedicareSecondaryReasonSection({
  claim,
  updateResource,
}: {
  claim: ClaimDetailResponse;

  updateResource: UpdateFn;
}): ReactElement {
  const [reason, setReason] = useState(claim.medicareSecondaryReasonCode ?? '');
  const setLoading = useCallback(() => {}, []);
  const setError = useCallback(() => {}, []);
  const [secondaryCoverage] = useCoverage({
    id: claim.secondaryCoverageFhirId,
    onLoading: setLoading,
    onError: setError,
  });
  const [tertiaryCoverage] = useCoverage({
    id: claim.tertiaryCoverageFhirId,
    onLoading: setLoading,
    onError: setError,
  });
  const [quaternaryCoverage] = useCoverage({
    id: claim.quaternaryCoverageFhirId,
    onLoading: setLoading,
    onError: setError,
  });
  const isMedicareSecondary = useMemo(
    () =>
      [secondaryCoverage?.planType, tertiaryCoverage?.planType, quaternaryCoverage?.planType].some(isMedicarePlanType),
    [secondaryCoverage, tertiaryCoverage, quaternaryCoverage]
  );
  const handleSave = useCallback(async () => {
    await updateResource('Claim', claim.id, { medicareSecondaryReasonCode: reason });
  }, [claim.id, reason, updateResource]);
  if (!isMedicareSecondary) {
    return <></>;
  }
  return (
    <EditableSection
      title="Medicare as Non-Primary Insurance Reason"
      defaultValues={{ reason: '' }}
      onSave={handleSave}
      onCancel={() => setReason(claim.medicareSecondaryReasonCode ?? '')}
      editForm={
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.25 }}>
          <Select size="small" value={reason} onChange={(e) => setReason(e.target.value)}>
            <MenuItem key={'none'} value={''}>
              <em>None</em>
            </MenuItem>
            {Object.entries(MEDICARE_SECONDARY_REASON_OPTIONS).map(([key, value]) => (
              <MenuItem key={key} value={key}>
                {value}
              </MenuItem>
            ))}
          </Select>
        </Box>
      }
    >
      <Row
        label="Reason"
        value={
          claim.medicareSecondaryReasonCode
            ? MEDICARE_SECONDARY_REASON_OPTIONS[claim.medicareSecondaryReasonCode]
            : undefined
        }
      />
    </EditableSection>
  );
}

export function NonInsurancePayerSection({
  claim,
  updateResource,
}: {
  claim: ClaimDetailResponse;
  updateResource: UpdateFn;
}): ReactElement {
  const { oystehrZambda } = useApiClients();
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  // NIO details (employer flag, coverage categories) are display-only enrichment.
  const [nio, setNio] = useState<NonInsuranceOrganizationItem | null>(null);
  useEffect(() => {
    setNio(null);
    if (!oystehrZambda || !claim.nonInsurancePayerFhirId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await searchBillingNonInsuranceOrgs(oystehrZambda, { nioId: claim.nonInsurancePayerFhirId });
        if (!cancelled) setNio(res.organizations[0] ?? null);
      } catch {
        // Leave the enrichment off; the payer name still renders.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [oystehrZambda, claim.nonInsurancePayerFhirId]);

  const currentPayer = useMemo<NioOption | null>(
    () =>
      claim.nonInsurancePayerFhirId
        ? {
            id: claim.nonInsurancePayerFhirId,
            name: claim.nonInsurancePayerName || claim.nonInsurancePayerFhirId,
          }
        : null,
    [claim.nonInsurancePayerFhirId, claim.nonInsurancePayerName]
  );
  const [selectedId, setSelectedId] = useState<string>(currentPayer?.id ?? '');
  useEffect(() => {
    setSelectedId(currentPayer?.id ?? '');
  }, [currentPayer]);

  const handleSave = async (): Promise<string | null> => {
    if (!selectedId) return 'Choose a non-insurance organization';
    return updateResource('Claim', claim.id, { nonInsurancePayer: { id: selectedId } });
  };

  const handleRemove = async (): Promise<void> => {
    setRemoving(true);
    setRemoveError(null);
    const err = await updateResource('Claim', claim.id, { nonInsurancePayer: null });
    setRemoving(false);
    setConfirmingRemove(false);
    if (err) setRemoveError(err);
  };

  const hasPayer = Boolean(claim.nonInsurancePayerFhirId || claim.nonInsurancePayerName);

  const coverageTypes = (nio?.covers ?? [])
    .map((coverage) =>
      coverage.category === 'other' && coverage.name ? coverage.name : NIO_COVERAGE_CATEGORY_LABELS[coverage.category]
    )
    .filter(Boolean)
    .join(' · ');

  return (
    <EditableSection
      title="Non-Insurance Coverage"
      onSave={handleSave}
      onCancel={() => setSelectedId(currentPayer?.id ?? '')}
      editForm={
        <Box sx={{ maxWidth: 480 }}>
          <NioSelect
            multiple={false}
            activeOnly
            value={selectedId}
            onChange={(v) => setSelectedId(typeof v === 'string' ? v : v[0] ?? '')}
            label={hasPayer ? 'Payer' : 'Choose payer'}
            initialOptions={currentPayer ? [currentPayer] : []}
          />
        </Box>
      }
    >
      {hasPayer ? (
        <>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            {claim.nonInsurancePayerFhirId ? (
              <MuiLink
                component={RouterLink}
                to={`/non-insurance-organizations/${claim.nonInsurancePayerFhirId}`}
                variant="body2"
                sx={{ fontWeight: 500 }}
              >
                {claim.nonInsurancePayerName || claim.nonInsurancePayerFhirId}
              </MuiLink>
            ) : (
              <Typography variant="body2" fontWeight={500}>
                {claim.nonInsurancePayerName}
              </Typography>
            )}
            {nio?.employer && (
              <Chip
                label="Employer"
                size="small"
                variant="outlined"
                sx={{ borderRadius: '4px', height: 20, '& .MuiChip-label': { px: 0.75, fontSize: '0.7rem' } }}
              />
            )}
          </Box>
          {coverageTypes && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>
              {coverageTypes}
            </Typography>
          )}
        </>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ py: 0.5 }}>
          No non-insurance coverage specified
        </Typography>
      )}
      {hasPayer && (
        <Box sx={{ mt: 1.5 }}>
          {removeError && (
            <Alert severity="error" sx={{ mb: 1 }}>
              {removeError}
            </Alert>
          )}
          {confirmingRemove ? (
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
              <Typography variant="body2" color="text.secondary">
                Remove payer?
              </Typography>
              <Button size="small" onClick={() => setConfirmingRemove(false)} disabled={removing}>
                Cancel
              </Button>
              <Button
                size="small"
                color="error"
                variant="contained"
                onClick={() => void handleRemove()}
                disabled={removing}
              >
                {removing ? 'Removing...' : 'Confirm'}
              </Button>
            </Box>
          ) : (
            <Button
              size="small"
              color="error"
              startIcon={<DeleteOutlineIcon fontSize="small" />}
              onClick={() => setConfirmingRemove(true)}
            >
              Remove payer
            </Button>
          )}
        </Box>
      )}
    </EditableSection>
  );
}

function RenderingProviderSection({
  claim,
  updateResource,
  refetchClaim,
}: {
  claim: ClaimDetailResponse;
  updateResource: UpdateFn;
  refetchClaim: () => Promise<void>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();

  const setLoading = useCallback(() => {}, []);
  const setError = useCallback(() => {}, []);
  const [claimProvider, refetchClaimProvider] = useProvider({
    type: 'rendering',
    id: claim.renderingProviderId,
    onLoading: setLoading,
    onError: setError,
  });

  const { options, search: searchProviders } = useProviderOptionsSearch('rendering');
  const [selectedProvider, setSelectedProvider] = useState<BillingProviderOption | null>(null);

  const resetFields = useCallback((): void => {
    setSelectedProvider(null);
    // include claim to handle edits
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claim]);

  useEffect(() => {
    resetFields();
  }, [resetFields]);

  const handleSave = async (
    payload: CreateBillingProviderInput | UpdateBillingProviderInput
  ): Promise<string | null> => {
    if (!oystehrZambda) return null;
    try {
      // A selected reference provider is an attach/swap — even when the claim already has one:
      // point the claim at a fresh working copy of the selection (recording the reference change,
      // with its link, in the claim history), then apply the form's fields to that copy below.
      // Without a selection, this is a field edit of the current working copy.
      let providerId =
        'providerId' in payload && payload.providerId && !selectedProvider ? payload.providerId : undefined;
      if (!providerId) {
        if (selectedProvider?.id) {
          const attachError = await updateResource(
            'Claim',
            claim.id,
            {
              renderingProvider: {
                id: selectedProvider.id,
                type: selectedProvider.kind === 'organization' ? 'Organization' : 'Practitioner',
              },
            },
            false
          );
          if (attachError) return attachError;
          const updatedClaim = await getBillingClaimDetail(oystehrZambda, { claimId: claim.id });
          providerId = updatedClaim.renderingProviderId;
          await updateBillingProvider(oystehrZambda, { ...payload, providerId, claimId: claim.id });
          await refetchClaim();
          resetFields();
          return null;
        } else {
          // No base selected, make a new one and attach it, returning early
          const result = await createBillingProvider(oystehrZambda, payload);
          return updateResource('Claim', claim.id, {
            renderingProvider: {
              id: result.id,
              type: payload.kind === 'individual' ? 'Practitioner' : 'Organization',
            },
          });
        }
      }
      // Update provider
      await updateBillingProvider(oystehrZambda, { ...payload, providerId, claimId: claim.id });
      resetFields();
      await refetchClaimProvider();
      return null;
    } catch (err) {
      return getApiError({ error: err, defaultError: 'Failed to save changes' });
    }
  };

  return (
    <ProviderDetailForm
      title="Rendering Provider"
      provider={selectedProvider ?? claimProvider}
      role="rendering"
      onSave={handleSave}
      onCancel={resetFields}
      selector={{
        options,
        selectedOption: selectedProvider,
        onSelectOption: setSelectedProvider,
        fetchOptions: searchProviders,
      }}
      showSourceLink
    />
  );
}

/**
 * Claim-level "other" care team provider (CMS-1500 item 17): an ordering, referring or supervising
 * provider. Mirrors the rendering provider section — pick from the same provider list or enter the
 * details by hand — plus the role picker.
 */
function OtherProviderSection({
  claim,
  updateResource,
  refetchClaim,
}: {
  claim: ClaimDetailResponse;
  updateResource: UpdateFn;
  refetchClaim: () => Promise<void>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();

  const setLoading = useCallback(() => {}, []);
  const setError = useCallback(() => {}, []);
  const [claimProvider, refetchClaimProvider] = useProvider({
    type: 'rendering',
    id: claim.otherProviderId,
    onLoading: setLoading,
    onError: setError,
  });

  const { options, search: searchProviders } = useProviderOptionsSearch('rendering');
  const [selectedProvider, setSelectedProvider] = useState<BillingProviderOption | null>(null);
  const [role, setRole] = useState<ClaimOtherProviderRole>('referring');
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const resetFields = useCallback((): void => {
    setSelectedProvider(null);
    setRole(claim.otherProviderRole || 'referring');
  }, [claim]);

  useEffect(() => {
    resetFields();
  }, [resetFields]);

  const handleSave = async (
    payload: CreateBillingProviderInput | UpdateBillingProviderInput
  ): Promise<string | null> => {
    if (!oystehrZambda) return null;
    try {
      // Same attach/swap semantics as the rendering provider, carrying the picked role along.
      let providerId =
        'providerId' in payload && payload.providerId && !selectedProvider ? payload.providerId : undefined;
      if (!providerId) {
        if (selectedProvider?.id) {
          const attachError = await updateResource(
            'Claim',
            claim.id,
            {
              otherProvider: {
                id: selectedProvider.id,
                type: selectedProvider.kind === 'organization' ? 'Organization' : 'Practitioner',
                role,
              },
            },
            false
          );
          if (attachError) return attachError;
          const updatedClaim = await getBillingClaimDetail(oystehrZambda, { claimId: claim.id });
          providerId = updatedClaim.otherProviderId;
          await updateBillingProvider(oystehrZambda, { ...payload, providerId, claimId: claim.id });
          await refetchClaim();
          resetFields();
          return null;
        } else {
          // No base selected, make a new one and attach it, returning early
          const result = await createBillingProvider(oystehrZambda, payload);
          return updateResource('Claim', claim.id, {
            otherProvider: {
              id: result.id,
              type: payload.kind === 'individual' ? 'Practitioner' : 'Organization',
              role,
            },
          });
        }
      }
      // Field edit of the current working copy; a role change is persisted on the claim first
      // (the backend keeps the working copy when the provider reference is unchanged).
      if (role !== claim.otherProviderRole) {
        const roleError = await updateResource(
          'Claim',
          claim.id,
          {
            otherProvider: {
              id: providerId,
              type: claim.otherProviderType === 'Organization' ? 'Organization' : 'Practitioner',
              role,
            },
          },
          false
        );
        if (roleError) return roleError;
      }
      await updateBillingProvider(oystehrZambda, { ...payload, providerId, claimId: claim.id });
      resetFields();
      await refetchClaimProvider();
      await refetchClaim();
      return null;
    } catch (err) {
      return getApiError({ error: err, defaultError: 'Failed to save changes' });
    }
  };

  const handleRemove = async (): Promise<void> => {
    setRemoving(true);
    setRemoveError(null);
    const err = await updateResource('Claim', claim.id, { otherProvider: null });
    setRemoving(false);
    setConfirmingRemove(false);
    if (err) setRemoveError(err);
  };

  const hasProvider = Boolean(claim.otherProviderId);

  return (
    <ProviderDetailForm
      title="Other Provider"
      provider={selectedProvider ?? claimProvider}
      role="rendering"
      onSave={handleSave}
      onCancel={resetFields}
      selector={{
        options,
        selectedOption: selectedProvider,
        onSelectOption: setSelectedProvider,
        fetchOptions: searchProviders,
      }}
      showSourceLink
      extras={{
        edit: (
          <TextField
            select
            size="small"
            label="Type"
            value={role}
            onChange={(e) => setRole(e.target.value as ClaimOtherProviderRole)}
            sx={{ width: 200 }}
          >
            {CLAIM_OTHER_PROVIDER_ROLES.map((roleOption) => (
              <MenuItem key={roleOption} value={roleOption}>
                {CLAIM_OTHER_PROVIDER_ROLE_LABELS[roleOption]}
              </MenuItem>
            ))}
          </TextField>
        ),
        read: (
          <>
            {claim.otherProviderRole && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                {CLAIM_OTHER_PROVIDER_ROLE_LABELS[claim.otherProviderRole]}
              </Typography>
            )}
            {hasProvider && (
              <Box sx={{ mt: 1.5 }}>
                {removeError && (
                  <Alert severity="error" sx={{ mb: 1 }}>
                    {removeError}
                  </Alert>
                )}
                {confirmingRemove ? (
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                    <Typography variant="body2" color="text.secondary">
                      Remove provider?
                    </Typography>
                    <Button size="small" onClick={() => setConfirmingRemove(false)} disabled={removing}>
                      Cancel
                    </Button>
                    <Button
                      size="small"
                      color="error"
                      variant="contained"
                      onClick={() => void handleRemove()}
                      disabled={removing}
                    >
                      {removing ? 'Removing...' : 'Confirm'}
                    </Button>
                  </Box>
                ) : (
                  <Button
                    size="small"
                    color="error"
                    startIcon={<DeleteOutlineIcon fontSize="small" />}
                    onClick={() => setConfirmingRemove(true)}
                  >
                    Remove provider
                  </Button>
                )}
              </Box>
            )}
          </>
        ),
      }}
    />
  );
}

function FacilitySection({
  claim,
  updateResource,
  refetchClaim,
}: {
  claim: ClaimDetailResponse;
  updateResource: UpdateFn;
  refetchClaim: () => Promise<void>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();

  const [serviceFacility, refetchServiceFacility] = useServiceFacility({
    id: claim.serviceFacilityId,
  });

  const { options, search: searchServiceFacilities } = useFacilityOptionsSearch();
  const [selected, setSelected] = useState<ServiceFacilityItem | null>(null);

  const resetFields = useCallback((): void => {
    setSelected(null);
  }, []);

  useEffect(() => {
    resetFields();
  }, [resetFields]);

  const handleSave = async (payload: SaveServiceFacilityInput): Promise<string | null> => {
    if (!oystehrZambda) return null;
    try {
      // A selected reference facility is an attach/swap — even when the claim already has one:
      // point the claim at a fresh working copy of the selection (recording the reference change,
      // with its link, in the claim history), then apply the form's fields to that copy below.
      // Without a selection, this is a field edit of the current working copy.
      let facilityId = payload.facilityId && !selected ? payload.facilityId : undefined;
      if (!facilityId) {
        if (selected?.id) {
          const attachError = await updateResource(
            'Claim',
            claim.id,
            {
              facilityId: selected.id,
            },
            false
          );
          if (attachError) return attachError;
          const updatedClaim = await getBillingClaimDetail(oystehrZambda, { claimId: claim.id });
          facilityId = updatedClaim.serviceFacilityId;
          await saveBillingServiceFacility(oystehrZambda, { ...payload, facilityId, claimId: claim.id });
          await refetchClaim();
          resetFields();
          return null;
        } else {
          // No base selected, make a new one and attach it, returning early
          const result = await saveBillingServiceFacility(oystehrZambda, payload);
          return updateResource('Claim', claim.id, {
            facilityId: result.id,
          });
        }
      }
      // Update provider
      await saveBillingServiceFacility(oystehrZambda, { ...payload, facilityId, claimId: claim.id });
      resetFields();
      await refetchServiceFacility();
      return null;
    } catch (err) {
      return getApiError({ error: err, defaultError: 'Failed to save changes' });
    }
  };

  return (
    <ServiceFacilityDetailForm
      facility={selected ?? serviceFacility}
      onSave={handleSave}
      onCancel={resetFields}
      selector={{
        options,
        selectedOption: selected,
        onSelectOption: setSelected,
        fetchOptions: searchServiceFacilities,
      }}
      showSourceLink
    />
  );
}

function BillingProviderSection({
  claim,
  updateResource,
  refetchClaim,
}: {
  claim: ClaimDetailResponse;
  updateResource: UpdateFn;
  refetchClaim: () => Promise<void>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();

  const setLoading = useCallback(() => {}, []);
  const setError = useCallback(() => {}, []);
  const [claimProvider, refetchClaimProvider] = useProvider({
    type: 'billing',
    id: claim.billingProviderFhirId,
    onLoading: setLoading,
    onError: setError,
  });

  const { options, search: searchProviders } = useProviderOptionsSearch('billing');
  const [selectedProvider, setSelectedProvider] = useState<BillingProviderOption | null>(null);

  const resetFields = useCallback((): void => {
    setSelectedProvider(null);
    // include claim to handle edits
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claim]);

  useEffect(() => {
    resetFields();
  }, [resetFields]);

  const handleSave = async (
    payload: CreateBillingProviderInput | UpdateBillingProviderInput
  ): Promise<string | null> => {
    if (!oystehrZambda) return null;
    try {
      // A selected reference provider is an attach/swap — even when the claim already has one:
      // point the claim at a fresh working copy of the selection (recording the reference change,
      // with its link, in the claim history), then apply the form's fields to that copy below.
      // Without a selection, this is a field edit of the current working copy.
      let providerId =
        'providerId' in payload && payload.providerId && !selectedProvider ? payload.providerId : undefined;
      if (!providerId) {
        if (selectedProvider?.id) {
          const attachError = await updateResource('Claim', claim.id, {
            billingProvider: {
              id: selectedProvider.id,
              type: selectedProvider.kind === 'organization' ? 'Organization' : 'Practitioner',
            },
          });
          if (attachError) return attachError;
          const updatedClaim = await getBillingClaimDetail(oystehrZambda, { claimId: claim.id });
          providerId = updatedClaim.billingProviderFhirId;
          await updateBillingProvider(oystehrZambda, { ...payload, providerId, claimId: claim.id });
          await refetchClaim();
          resetFields();
          return null;
        } else {
          // No base selected, make a new one and attach it, returning early
          const result = await createBillingProvider(oystehrZambda, payload);
          return updateResource('Claim', claim.id, {
            billingProvider: {
              id: result.id,
              type: payload.kind === 'individual' ? 'Practitioner' : 'Organization',
            },
          });
        }
      }
      // Update provider
      await updateBillingProvider(oystehrZambda, { ...payload, providerId, claimId: claim.id });
      resetFields();
      await refetchClaimProvider();
      return null;
    } catch (err) {
      return getApiError({ error: err, defaultError: 'Failed to save changes' });
    }
  };

  return (
    <ProviderDetailForm
      title="Billing Provider"
      provider={selectedProvider ?? claimProvider}
      role="billing"
      onSave={handleSave}
      onCancel={resetFields}
      selector={{
        options,
        selectedOption: selectedProvider,
        onSelectOption: setSelectedProvider,
        fetchOptions: searchProviders,
      }}
      showSourceLink
    />
  );
}

function AccidentInfoSection({
  claim,
  updateResource,
}: {
  claim: ClaimDetailResponse;
  updateResource: UpdateFn;
}): ReactElement {
  const handleSave = async (data: AccidentInfoData): Promise<string | null> => {
    try {
      const error = await updateResource('Claim', claim.id, {
        accidentType: data.accidentType,
        accidentState: data.accidentState,
        accidentDate: data.accidentDate,
      });
      if (error) return error;
      return null;
    } catch (err) {
      return getApiError({ error: err, defaultError: 'Failed to save changes' });
    }
  };

  const defaultValues = useMemo<AccidentInfoData>(() => {
    return {
      accidentType: claim.accidentType,
      accidentState: claim.accidentState,
      accidentDate: claim.accidentDate,
    };
  }, [claim]);

  return (
    <EditableSection
      title="Accident Info"
      defaultValues={defaultValues}
      onSave={handleSave}
      editForm={<AccidentInfoFields />}
    >
      <Row
        label="Accident Type"
        value={claim.accidentType.map((type) => CLAIM_ACCIDENT_TYPE_DISPLAY_VALUES[type]).join(', ')}
      />
      {claim.accidentType.includes('auto') ? <Row label="Accident State" value={claim.accidentState} /> : <></>}
      <Row label="Accident Date" value={claim.accidentDate ? formatDate(claim.accidentDate) : ''} />
    </EditableSection>
  );
}

function InstitutionalClaimAdditionalFieldsSection({
  claim,
  updateResource,
}: {
  claim: ClaimDetailResponse;
  updateResource: UpdateFn;
}): ReactElement {
  const handleSave = async (data: InstitutionalClaimAdditionalFieldsData): Promise<string | null> => {
    try {
      const error = await updateResource('Claim', claim.id, {
        billType: data.billType,
        patientDischargeStatusCode: data.patientDischargeStatusCode,
        admissionType: data.admissionType,
        admissionSource: data.admissionSource,
        admissionDate: DateTime.fromISO(data.admissionDate).toLocal().toISO() ?? data.admissionDate,
        dischargeDate: DateTime.fromISO(data.dischargeDate).toLocal().toISO() ?? data.dischargeDate,
      });
      if (error) return error;
      return null;
    } catch (err) {
      return getApiError({ error: err, defaultError: 'Failed to save changes' });
    }
  };

  const defaultValues = useMemo(() => {
    return {
      billType: claim.billType,
      patientDischargeStatusCode: claim.patientDischargeStatusCode,
      admissionType: claim.admissionType,
      admissionSource: claim.admissionSource,
      admissionDate: claim.admissionDate,
      dischargeDate: claim.dischargeDate,
    };
  }, [claim]);

  return (
    <EditableSection
      title="Additional Fields for Institutional Claims"
      defaultValues={defaultValues}
      onSave={handleSave}
      editForm={<InstitutionalClaimAdditionalFields />}
    >
      <Row label="Bill Type" value={claim.billType} />
      <Row label="Patient Discharge Status Code" value={claim.patientDischargeStatusCode} />
      <Row label="Admission Type" value={claim.admissionType} />
      <Row label="Point of Origin / Admission Source" value={claim.admissionSource} />
      <Row label="Admission Date" value={claim.admissionDate ? formatDateTime(claim.admissionDate) : ''} />
      <Row label="Discharge Date" value={claim.dischargeDate ? formatDateTime(claim.dischargeDate) : ''} />
    </EditableSection>
  );
}

function DiagnosesSection({
  claim,
  updateResource,
}: {
  claim: ClaimDetailResponse;
  updateResource: UpdateFn;
}): ReactElement {
  const toRows = useCallback(
    () => claim.diagnoses.map((dx) => ({ code: dx.code, display: dx.display === dx.code ? '' : dx.display })),
    [claim]
  );
  const [rows, setRows] = useState(toRows);

  const resetFields = useCallback((): void => setRows(toRows()), [toRows]);

  useEffect(() => {
    resetFields();
  }, [resetFields]);

  const handleSave = async (): Promise<string | null> => {
    if (rows.some((row) => !row.code.trim())) return 'Each diagnosis needs an ICD-10 code';
    return updateResource('Claim', claim.id, {
      diagnoses: rows.map((row) => ({
        code: row.code.trim(),
        ...(row.display.trim() ? { display: row.display.trim() } : {}),
      })),
    });
  };

  return (
    <EditableSection
      title="Diagnoses"
      onSave={handleSave}
      onCancel={resetFields}
      editForm={<DiagnosesEditor value={rows} onChange={setRows} />}
    >
      {claim.diagnoses.length > 0 ? (
        <>
          {claim.diagnoses.map((dx) => (
            <Row
              key={dx.sequence}
              label={`${dx.sequence}`}
              value={dx.display && dx.display !== dx.code ? `${dx.code} - ${dx.display}` : dx.code}
            />
          ))}
        </>
      ) : (
        <Typography variant="body2" color="text.secondary">
          No diagnoses
        </Typography>
      )}
    </EditableSection>
  );
}

function ServiceLinesSection({
  claim,
  updateResource,
}: {
  claim: ClaimDetailResponse;
  updateResource: UpdateFn;
}): ReactElement {
  const toRows = useCallback(
    (): ServiceLineRow[] =>
      claim.serviceLines.map((line) => ({
        cptCode: line.cptCode,
        modifiers: line.modifiers.join(', '),
        units: String(line.units),
        charges: String(line.charges),
        serviceDate: line.serviceDate,
        placeOfService: line.placeOfService,
        diagnosisPointers: line.diagnosisPointers,
        revenueCode: line.revenueCode,
        drug: line.drug
          ? { ndc: line.drug.ndc, quantity: String(line.drug.quantity), units: line.drug.units as DrugUnitCode }
          : null,
        orderingProvider: line.orderingProvider ?? null,
      })),
    [claim]
  );
  // memoized so the detail dialogs get a stable value and don't reset their fields on every render
  const claimRows = useMemo(toRows, [toRows]);
  const [rows, setRows] = useState<ServiceLineRow[]>(toRows);
  // indexes into claim.serviceLines for the read-only view's "edit one detail only" dialogs
  const [drugEditIndex, setDrugEditIndex] = useState<number | null>(null);
  const [providerEditIndex, setProviderEditIndex] = useState<number | null>(null);

  const resetFields = useCallback((): void => setRows(toRows()), [toRows]);

  useEffect(() => {
    resetFields();
  }, [resetFields]);

  const handleSave = async (): Promise<string | null> => {
    for (const row of rows) {
      if (!row.cptCode.trim()) return 'Each service line needs a CPT code';
      if (!row.serviceDate) return 'Each service line needs a date of service';
      if (!row.placeOfService.trim()) return 'Each service line needs a place of service';
      if (!(Number(row.units) > 0)) return 'Units must be a positive number';
      if (row.charges.trim() === '' || !Number.isFinite(Number(row.charges))) return 'Charges must be a number';
    }
    return saveRows(rows);
  };

  const saveRows = (nextRows: ServiceLineRow[]): Promise<string | null> =>
    updateResource('Claim', claim.id, {
      serviceLines: nextRows.map((row) => {
        const modifiers = row.modifiers
          .split(/[,\s]+/)
          .map((m) => m.trim())
          .filter(Boolean);
        return {
          cptCode: row.cptCode.trim(),
          units: Number(row.units),
          charges: Number(row.charges),
          serviceDate: row.serviceDate,
          placeOfService: row.placeOfService.trim(),
          ...(modifiers.length ? { modifiers } : {}),
          ...(row.diagnosisPointers.length ? { diagnosisPointers: row.diagnosisPointers } : {}),
          revenueCode: row.revenueCode,
          ...(row.drug
            ? { drug: { ndc: row.drug.ndc, quantity: Number(row.drug.quantity), units: row.drug.units } }
            : {}),
          ...(row.orderingProvider ? { orderingProvider: row.orderingProvider } : {}),
        };
      }),
    });

  // Saves one line's medication or ordering-provider detail from the read-only view, keeping all lines as-is.
  // The whole serviceLines array is rewritten from the current claim snapshot, so the dialog stays open (and
  // modal) until the save and refetch finish; otherwise a second edit could overwrite the first with stale lines.
  const [savingLineExtras, setSavingLineExtras] = useState(false);
  const saveLineExtras = async (
    index: number,
    patch: Partial<Pick<ServiceLineRow, 'drug' | 'orderingProvider'>>
  ): Promise<void> => {
    if (savingLineExtras) return;
    setSavingLineExtras(true);
    const error = await saveRows(claimRows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
    setSavingLineExtras(false);
    if (error) {
      enqueueSnackbar(error, { variant: 'error' });
      return;
    }
    setDrugEditIndex(null);
    setProviderEditIndex(null);
  };
  const drugEditRow = drugEditIndex !== null ? claimRows[drugEditIndex] : undefined;
  const providerEditRow = providerEditIndex !== null ? claimRows[providerEditIndex] : undefined;

  return (
    <EditableSection
      title="Service Lines"
      onSave={handleSave}
      onCancel={resetFields}
      editForm={
        <ServiceLinesEditor
          value={rows}
          onChange={setRows}
          diagnoses={claim.diagnoses}
          defaultServiceDate={claim.created}
          claimType={claim.type}
        />
      }
    >
      {claim.serviceLines.length > 0 ? (
        <ServiceLinesTable claim={claim} onDrugClick={setDrugEditIndex} onProviderClick={setProviderEditIndex} />
      ) : (
        <Typography variant="body2" color="text.secondary">
          No service lines
        </Typography>
      )}
      {claim.remits.length > 0 && <RemitTotals claim={claim} />}
      {drugEditIndex !== null && (
        <MedicationDetailDialog
          open
          value={drugEditRow?.drug ?? null}
          onSave={(drug) => void saveLineExtras(drugEditIndex, { drug })}
          onRemove={drugEditRow?.drug ? () => void saveLineExtras(drugEditIndex, { drug: null }) : undefined}
          onClose={() => setDrugEditIndex(null)}
          saving={savingLineExtras}
        />
      )}
      {providerEditIndex !== null && (
        <OrderingProviderDialog
          open
          value={providerEditRow?.orderingProvider ?? null}
          onSave={(orderingProvider) => void saveLineExtras(providerEditIndex, { orderingProvider })}
          onRemove={
            providerEditRow?.orderingProvider
              ? () => void saveLineExtras(providerEditIndex, { orderingProvider: null })
              : undefined
          }
          onClose={() => setProviderEditIndex(null)}
          saving={savingLineExtras}
        />
      )}
    </EditableSection>
  );
}

const CLAIM_ATTACHMENT_ACCEPT = { 'image/*': ['.jpeg', '.jpg', '.png'], 'application/pdf': ['.pdf'] };

// The claim's attachments (sent with the claim as PWK documentation), on the shared attachments card.
function ClaimAttachmentsSection({
  claim,
  refetchClaim,
}: {
  claim: ClaimDetailResponse;
  refetchClaim: () => Promise<void>;
}): ReactElement {
  const { oystehrZambda } = useApiClients();
  if (!oystehrZambda) return <></>;
  const claimId = claim.id;
  return (
    <AttachmentsSection
      attachments={claim.attachments}
      reportTypeCodes={CLAIM_ATTACHMENT_REPORT_TYPE_CODES}
      defaultReportTypeCode={DEFAULT_CLAIM_ATTACHMENT_REPORT_TYPE_CODE}
      accept={CLAIM_ATTACHMENT_ACCEPT}
      onUpload={async ({ name, file, reportTypeCode }) => {
        const { uploadUrl, documentReferenceId } = await addClaimAttachment(oystehrZambda, {
          claimId,
          name,
          fileName: file.name,
          reportTypeCode,
          ...(file.type ? { mimeType: file.type } : {}),
        });
        try {
          await uploadObjectToZ3(file, uploadUrl, file.type);
        } catch (err) {
          // don't leave an attachment pointing at a file that never arrived
          if (documentReferenceId) {
            await deleteClaimAttachment(oystehrZambda, { claimId, documentReferenceId }).catch(() => undefined);
          }
          throw err;
        } finally {
          await refetchClaim();
        }
      }}
      onRename={async (documentReferenceId, name) => {
        await renameClaimAttachment(oystehrZambda, { documentReferenceId, name });
        await refetchClaim();
      }}
      onDelete={async (documentReferenceId) => {
        await deleteClaimAttachment(oystehrZambda, { claimId, documentReferenceId });
        await refetchClaim();
      }}
      getDownloadUrl={async (documentReferenceId) =>
        (await downloadClaimAttachment(oystehrZambda, { claimId, documentReferenceId })).downloadUrl
      }
    />
  );
}

function OtherClaimsSection({
  claims,
  navigate,
}: {
  claims: ClaimDetailResponse['otherClaims'];
  navigate: (path: string) => void;
}): ReactElement {
  if (claims.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary">
        No other claims for this patient
      </Typography>
    );
  }
  return (
    <Card variant="outlined">
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={thSx}>Claim ID</TableCell>
              <TableCell sx={thSx}>Service Date</TableCell>
              <TableCell sx={thSx}>Payer</TableCell>
              <TableCell sx={thSx}>AR Stage</TableCell>
              <TableCell sx={thSx} align="right">
                Billed
              </TableCell>
              <TableCell sx={thSx}>CPT Codes</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {claims.map((oc) => (
              <TableRow
                key={oc.id}
                sx={{ cursor: 'pointer', '&:hover': { bgcolor: otherColors.apptHover } }}
                onClick={() => navigate(`/claims/${oc.id}`)}
              >
                <TableCell>{oc.id.slice(0, 8)}</TableCell>
                <TableCell>{oc.serviceDate}</TableCell>
                <TableCell>{oc.payerName}</TableCell>
                <TableCell>
                  {oc.arStage ? (
                    <Chip
                      label={formatClaimStatusValue(CLAIM_STATUS_FIELDS_BY_KEY.arStage, oc.arStage)}
                      color={claimStatusValueColor(oc.arStage)}
                      variant="outlined"
                      size="small"
                      sx={{ borderRadius: '4px' }}
                    />
                  ) : (
                    '—'
                  )}
                </TableCell>
                <TableCell align="right">{formatCurrency(oc.billed)}</TableCell>
                <TableCell>{oc.cptCodes.join(', ')}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Card>
  );
}

function PatientPaymentsSection({ payments }: { payments: ClaimDetailResponse['patientPayments'] }): ReactElement {
  return (
    <ReadOnlySection title="Patient Payments">
      {payments.length === 0 ? (
        'No patient payments yet'
      ) : (
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={thSx}>Date</TableCell>
                <TableCell sx={thSx}>Method</TableCell>
                <TableCell sx={thSx}>Description</TableCell>
                <TableCell sx={thSx}>Check Number</TableCell>
                <TableCell sx={thSx}>Status</TableCell>
                <TableCell sx={thSx} align="right">
                  Amount
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {payments.map((payment) => (
                <TableRow key={payment.paymentNoticeId}>
                  <TableCell>{formatDate(payment.paymentDate) || '-'}</TableCell>
                  <TableCell>{payment.method || '-'}</TableCell>
                  <TableCell>{payment.description || '-'}</TableCell>
                  <TableCell>{payment.checkNumber || '-'}</TableCell>
                  <TableCell>{paymentStatusLabel(payment) || '-'}</TableCell>
                  <TableCell align="right">{formatCurrency(payment.amount)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </ReadOnlySection>
  );
}

function NioPaymentsSection({ payments }: { payments: ClaimDetailResponse['nioPayments'] }): ReactElement {
  return (
    <ReadOnlySection title="NIO Payments">
      {payments.length === 0 ? (
        'No NIO payments yet'
      ) : (
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={thSx}>Date</TableCell>
                <TableCell sx={thSx}>Method</TableCell>
                <TableCell sx={thSx}>Reference #</TableCell>
                <TableCell sx={thSx}>Invoice</TableCell>
                <TableCell sx={thSx}>Status</TableCell>
                <TableCell sx={thSx} align="right">
                  Amount
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {payments.map((payment) => (
                <TableRow key={payment.paymentNoticeId}>
                  <TableCell>{formatDate(payment.paymentDate) || '-'}</TableCell>
                  <TableCell>{invoicePaymentMethodLabel(payment.method) || '-'}</TableCell>
                  <TableCell>{payment.reference || '-'}</TableCell>
                  <TableCell>
                    {payment.invoiceId ? (
                      <MuiLink component={RouterLink} to={`/invoices/${payment.invoiceId}`} underline="hover">
                        View invoice
                      </MuiLink>
                    ) : (
                      '-'
                    )}
                  </TableCell>
                  <TableCell>{paymentStatusLabel(payment) || '-'}</TableCell>
                  <TableCell align="right">{formatCurrency(payment.amount)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </ReadOnlySection>
  );
}

function truncateMiddle(value: string, visibleChars = 8): string {
  if (value.length <= visibleChars * 2 + 1) return value;
  return `${value.slice(0, visibleChars)}…${value.slice(-visibleChars)}`;
}

export function Meta({
  label,
  value,
  copyable,
  truncate,
}: {
  label: string;
  value: string;
  copyable?: boolean;
  truncate?: boolean;
}): ReactElement {
  const shownValue = truncate && value ? truncateMiddle(value) : value;
  let displayedValue = (
    <Typography variant="body2" fontWeight={500}>
      {shownValue || '-'}
    </Typography>
  );
  if (shownValue !== value) {
    displayedValue = <Tooltip title={value}>{displayedValue}</Tooltip>;
  }

  return (
    <Box>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      {copyable && value ? (
        <CopyButton value={value} label={label}>
          {displayedValue}
        </CopyButton>
      ) : (
        displayedValue
      )}
    </Box>
  );
}

function isMedicarePlanType(type?: string): boolean {
  return ['MA', 'MB'].includes(type ?? '');
}
