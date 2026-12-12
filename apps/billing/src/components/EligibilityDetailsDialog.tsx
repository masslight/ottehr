// PROTOTYPE (UI only): eligibility details for a claim coverage. All eligibility data shown here is
// mocked in this file — nothing is fetched or persisted, and "Rerun eligibility check" only simulates
// a check by refreshing the "last checked" timestamp.
import { Close as CloseIcon, RefreshRounded as RefreshIcon } from '@mui/icons-material';
import { TabContext, TabList, TabPanel } from '@mui/lab';
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  Paper,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
  useTheme,
} from '@mui/material';
import { DateTime } from 'luxon';
import { Fragment, ReactElement, useState } from 'react';
import { otherColors } from 'utils/lib/theme/billing-palette';
import { BillingCoverageOption } from 'utils/lib/types/data/billing/billing.types';
import { DateInput } from './DateInput';

export type EligibilityStatusLabel = 'Eligible' | 'Ineligible';

export const ELIGIBILITY_CHIP_STYLES: Record<EligibilityStatusLabel, { bgColor: string; textColor: string }> = {
  Eligible: { bgColor: '#C8E6C9', textColor: '#1B5E20' },
  Ineligible: { bgColor: '#FECDD2', textColor: '#B71C1C' },
};

interface MockFinancialDetail {
  name: string;
  paid: number | undefined;
  total: number | undefined;
  remaining: number | undefined;
}

interface MockBenefitRow {
  code: string;
  description: string;
  type: string;
  network: 'Y' | 'N' | 'W';
  amount: string;
  period: string;
  notes?: string;
}

// PROTOTYPE mock data: deductible trackers matching the visit details page widgets.
const MOCK_FINANCIAL_DETAILS: MockFinancialDetail[] = [
  { name: 'Deductible (Individual)', paid: 350, total: 1500, remaining: 1150 },
  { name: 'Deductible (Family)', paid: 900, total: 3000, remaining: 2100 },
  { name: 'Out-of-Pocket (Stop Loss)', paid: 1200, total: 6000, remaining: 4800 },
];

interface MockPlanEntity {
  planName?: string;
  entityName?: string;
  entityType?: string;
  payerID?: string;
  phone?: string;
  insuranceType?: string;
}

// PROTOTYPE mock data: plan / MCO entities matching the visit details page widget and the
// "Additional Organizations" table on the EHR eligibility check details dialog.
const MOCK_MCO_PLANS: MockPlanEntity[] = [
  {
    planName: 'Medicaid Managed Care',
    entityName: 'Sunshine State Health Plan',
    entityType: 'Managed Care Organization (MCO)',
    payerID: '68069',
    phone: '(866) 555-0199',
    insuranceType: 'MC - Medicaid Managed Care',
  },
  {
    planName: 'Fee-for-Service',
    entityName: 'State Medicaid Agency',
    entityType: 'Plan',
    payerID: 'SKFL0',
    insuranceType: 'MA - Medicaid',
  },
];

// PROTOTYPE mock data: benefit rows for the payment benefits tabs.
const MOCK_COPAY_BENEFITS: MockBenefitRow[] = [
  {
    code: 'UC',
    description: 'Urgent Care',
    type: 'Co-Payment',
    network: 'Y',
    amount: '$50.00',
    period: 'Visit',
  },
  {
    code: '98',
    description: 'Professional (Physician) Visit - Office',
    type: 'Co-Payment',
    network: 'Y',
    amount: '$25.00',
    period: 'Visit',
  },
];

const MOCK_COINSURANCE_BENEFITS: MockBenefitRow[] = [
  {
    code: '30',
    description: 'Health Benefit Plan Coverage',
    type: 'Co-Insurance',
    network: 'Y',
    amount: '20%',
    period: 'Calendar Year',
  },
  {
    code: 'UC',
    description: 'Urgent Care',
    type: 'Co-Insurance',
    network: 'N',
    amount: '40%',
    period: 'Calendar Year',
    notes: 'Out-of-network after deductible',
  },
];

const MOCK_BENEFIT_CONTEXT: MockBenefitRow[] = [
  ...MOCK_COPAY_BENEFITS,
  ...MOCK_COINSURANCE_BENEFITS,
  {
    code: '30',
    description: 'Health Benefit Plan Coverage',
    type: 'Deductible',
    network: 'Y',
    amount: '$1,500.00',
    period: 'Calendar Year',
    notes: 'Individual, in-network',
  },
];

const valueOrDash = (value?: string): string => (value && value.trim() !== '' ? value : '—');

const formatMoney = (value: number | undefined): string => {
  if (value === undefined) return 'Unknown';
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
};

const formatNetworkStatus = (code: 'Y' | 'N' | 'W'): string => {
  switch (code) {
    case 'Y':
      return 'In Network';
    case 'N':
      return 'Out of Network';
    default:
      return 'Not Applicable';
  }
};

const networkChipColors = (code: 'Y' | 'N' | 'W'): { backgroundColor: string; color: string } => {
  switch (code) {
    case 'Y':
      return { backgroundColor: otherColors.outreachSuccessBg, color: '#1B5E20' };
    case 'N':
      return { backgroundColor: otherColors.outreachErrorBg, color: otherColors.outreachErrorText };
    default:
      return { backgroundColor: otherColors.outreachNeutralBg, color: otherColors.outreachNeutralText };
  }
};

// Deductible tracker widget, matching BenefitProgressDetails on the EHR visit details page.
function BenefitProgressDetails({ detail }: { detail: MockFinancialDetail }): ReactElement {
  const theme = useTheme();
  return (
    <>
      <Typography variant="body1" color={theme.palette.primary.dark}>
        {detail.name}
      </Typography>
      {detail.total !== undefined && detail.paid !== undefined && (
        <LinearProgress
          variant="determinate"
          value={detail.total === 0 ? 0 : (detail.paid / detail.total) * 100}
          color="primary"
          sx={{ marginTop: 1, marginBottom: 1 }}
        />
      )}
      <Typography variant="body2" color={theme.palette.primary.dark}>
        Paid: {formatMoney(detail.paid)}
      </Typography>
      <Typography variant="body2" color={theme.palette.primary.dark}>
        Total: {formatMoney(detail.total)}
      </Typography>
      <Typography variant="body2" color={theme.palette.primary.dark}>
        Remaining: <strong>{formatMoney(detail.remaining)}</strong>
      </Typography>
    </>
  );
}

function DetailSection({ title, items }: { title: string; items: { label: string; value?: string }[] }): ReactElement {
  return (
    <Box
      sx={{
        border: `1px solid ${otherColors.solidLine}`,
        borderRadius: 2,
        p: 2,
        backgroundColor: 'background.paper',
        flex: '1 1 320px',
        minWidth: 0,
      }}
    >
      <Typography variant="h6" sx={{ color: 'primary.dark', fontWeight: 600, mb: 1 }}>
        {title}
      </Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 2fr) 3fr', rowGap: 0.5, columnGap: 1 }}>
        {items.map((item) => (
          <Fragment key={`${title}-${item.label}`}>
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              {item.label}
            </Typography>
            <Typography variant="body2" sx={{ fontWeight: 500 }}>
              {valueOrDash(item.value)}
            </Typography>
          </Fragment>
        ))}
      </Box>
    </Box>
  );
}

function BenefitsTable({ benefits }: { benefits: MockBenefitRow[] }): ReactElement {
  return (
    <Table size="small">
      <TableHead>
        <TableRow>
          <TableCell>Code</TableCell>
          <TableCell>Benefit Description</TableCell>
          <TableCell>Type</TableCell>
          <TableCell>Status</TableCell>
          <TableCell>Amount</TableCell>
          <TableCell>Period</TableCell>
          <TableCell>Notes</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {benefits.map((benefit, index) => (
          <TableRow key={`${benefit.code}-${index}`}>
            <TableCell>{benefit.code}</TableCell>
            <TableCell>{benefit.description}</TableCell>
            <TableCell>{benefit.type}</TableCell>
            <TableCell>
              <Chip
                label={formatNetworkStatus(benefit.network)}
                sx={{
                  ...networkChipColors(benefit.network),
                  textTransform: 'uppercase',
                  borderRadius: '4px',
                  padding: '0 9px',
                  height: '24px',
                  '& .MuiChip-label': { padding: 0, fontWeight: 'bold', fontSize: '0.7rem' },
                }}
              />
            </TableCell>
            <TableCell>{benefit.amount}</TableCell>
            <TableCell>{benefit.period}</TableCell>
            <TableCell>{valueOrDash(benefit.notes)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

interface EligibilityDetailsDialogProps {
  open: boolean;
  onClose: () => void;
  statusLabel: EligibilityStatusLabel;
  coverage: BillingCoverageOption;
  patientName: string;
  patientDob: string;
  /** Default for the selectable service date (yyyy-MM-dd); today when unset. */
  defaultServiceDate?: string;
}

export function EligibilityDetailsDialog({
  open,
  onClose,
  statusLabel,
  coverage,
  patientName,
  patientDob,
  defaultServiceDate,
}: EligibilityDetailsDialogProps): ReactElement {
  const theme = useTheme();
  const [tab, setTab] = useState('copay-tab');
  const [serviceDate, setServiceDate] = useState(defaultServiceDate || DateTime.now().toISODate());
  // PROTOTYPE: pretend the last check ran yesterday; rerunning just moves it to now.
  const [lastChecked, setLastChecked] = useState(() => DateTime.now().minus({ days: 1, hours: 2 }));
  const [rerunning, setRerunning] = useState(false);

  const handleRerun = (): void => {
    setRerunning(true);
    // PROTOTYPE: simulated eligibility check; no request is made.
    window.setTimeout(() => {
      setLastChecked(DateTime.now());
      setRerunning(false);
    }, 900);
  };

  const policyHolder = coverage.policyHolder;
  const subscriberName =
    coverage.relationship && coverage.relationship !== 'Self' && policyHolder
      ? [policyHolder.firstName, policyHolder.middleName, policyHolder.lastName].filter(Boolean).join(' ')
      : patientName;
  const memberId = coverage.memberId || coverage.subscriberId;

  // 'ZZZZ' renders the abbreviated zone name (e.g. EST) in the viewing user's local time zone.
  const lastCheckedDisplay = lastChecked.toFormat('MM/dd/yyyy, h:mm a ZZZZ');

  return (
    <Dialog open={open} onClose={onClose} maxWidth={false} PaperProps={{ sx: { width: 1000, maxWidth: '96vw' } }}>
      <DialogTitle sx={{ px: 3, pt: 3, pb: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Typography variant="h5">Eligibility Details</Typography>
        <IconButton size="small" onClick={onClose} aria-label="Close">
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>
      <DialogContent sx={{ px: 3, pb: 3 }}>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          {/* Service date + rerun controls */}
          <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap', mt: 1 }}>
            <DateInput label="Service date" size="small" value={serviceDate} onChange={setServiceDate} />
            <Button
              variant="outlined"
              size="small"
              startIcon={rerunning ? <CircularProgress size={16} /> : <RefreshIcon fontSize="small" />}
              onClick={handleRerun}
              disabled={rerunning}
            >
              {rerunning ? 'Checking…' : 'Rerun eligibility check'}
            </Button>
            <Typography variant="body2" color="text.secondary" sx={{ ml: 'auto' }}>
              Last checked {lastCheckedDisplay}
            </Typography>
          </Box>

          {/* Status + coverage details, matching the EHR eligibility check details dialog */}
          <Paper sx={{ p: 2.5, backgroundColor: '#f8f9fa' }} elevation={0} variant="outlined">
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2 }}>
              <Chip
                label={statusLabel}
                sx={{
                  backgroundColor: ELIGIBILITY_CHIP_STYLES[statusLabel].bgColor,
                  color: ELIGIBILITY_CHIP_STYLES[statusLabel].textColor,
                  borderRadius: '8px',
                  padding: '0 9px',
                  height: '24px',
                  '& .MuiChip-label': { padding: 0, fontWeight: 'bold', fontSize: '0.7rem' },
                }}
              />
              <Typography variant="body2" color="text.secondary">
                {statusLabel === 'Eligible' ? 'Eligibility Confirmed' : 'Eligibility Not Confirmed'}
              </Typography>
            </Box>

            {statusLabel === 'Ineligible' && (
              <Paper
                elevation={0}
                sx={{ p: 2, mb: 2, backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: 1 }}
              >
                <Typography variant="body2" sx={{ color: '#7f1d1d' }}>
                  The eligibility check was performed but did not confirm coverage. Please verify the patient's
                  insurance information and try again.
                </Typography>
              </Paper>
            )}

            <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
              <DetailSection
                title="Subscriber"
                items={[
                  { label: 'Name', value: subscriberName },
                  { label: 'Member ID', value: memberId },
                  { label: 'Group number', value: coverage.groupNumber },
                  { label: 'Relationship', value: coverage.relationship },
                ]}
              />
              <DetailSection
                title="Patient"
                items={[
                  { label: 'Name', value: patientName },
                  { label: 'DOB', value: patientDob },
                ]}
              />
            </Box>
            <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mt: 2 }}>
              <DetailSection
                title="Plan"
                items={[
                  { label: 'Plan type', value: coverage.planType },
                  // PROTOTYPE mock identifiers below
                  { label: 'Plan number', value: 'PLN-480221' },
                  { label: 'Policy number', value: memberId },
                ]}
              />
              <DetailSection
                title="Payer"
                items={[
                  { label: 'Payer name', value: coverage.payorName },
                  { label: 'Payer ID', value: coverage.payorId },
                  // PROTOTYPE mock contact info below
                  { label: 'Phone', value: '(800) 555-0142' },
                ]}
              />
            </Box>

            {/* Additional organizations, matching the EHR eligibility check details dialog */}
            <Box sx={{ mt: 2 }}>
              <Typography variant="h6" sx={{ color: theme.palette.primary.dark, fontWeight: 600 }}>
                Additional Organizations
              </Typography>
              <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mb: 1 }}>
                These organizations appear because the payer response included additional plan, MCO, or network
                entities.
              </Typography>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Organization</TableCell>
                    <TableCell>Why listed</TableCell>
                    <TableCell>Payer ID</TableCell>
                    <TableCell>Phone</TableCell>
                    <TableCell>Insurance type</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {MOCK_MCO_PLANS.map((plan, index) => (
                    <TableRow key={`org-${index}`}>
                      <TableCell>{[plan.entityName, plan.planName].filter(Boolean).join(' / ') || '—'}</TableCell>
                      <TableCell>{valueOrDash(plan.entityType || 'Included as plan or network entity')}</TableCell>
                      <TableCell>{valueOrDash(plan.payerID)}</TableCell>
                      <TableCell>{valueOrDash(plan.phone)}</TableCell>
                      <TableCell>{valueOrDash(plan.insuranceType)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          </Paper>

          {/* Plan / MCO entities, matching the visit details page */}
          <Box sx={{ backgroundColor: 'rgba(244, 246, 248, 1)', p: 1.5, borderRadius: 1 }}>
            <Typography
              variant="h5"
              color={theme.palette.primary.dark}
              fontWeight={theme.typography.fontWeightBold}
              sx={{ mb: 1.5 }}
            >
              Plan / MCO
            </Typography>
            <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
              {MOCK_MCO_PLANS.map((plan, index) => (
                <Box key={`mco-plan-${index}`} sx={{ flex: '1 1 280px', minWidth: 0 }}>
                  <Typography
                    variant="body1"
                    color={theme.palette.primary.dark}
                    fontWeight={theme.typography.fontWeightMedium}
                  >
                    {[plan.entityName, plan.planName].filter(Boolean).join(' / ')}
                  </Typography>
                  {plan.entityType && (
                    <Typography variant="body2" color={theme.palette.text.secondary}>
                      {plan.entityType}
                    </Typography>
                  )}
                  {plan.payerID && (
                    <Typography variant="body2" color={theme.palette.text.secondary}>
                      Payer ID: {plan.payerID}
                    </Typography>
                  )}
                  {plan.phone && (
                    <Typography variant="body2" color={theme.palette.text.secondary}>
                      Phone: {plan.phone}
                    </Typography>
                  )}
                </Box>
              ))}
            </Box>
          </Box>

          {/* Deductible trackers, matching the visit details page */}
          <Box sx={{ backgroundColor: 'rgba(244, 246, 248, 1)', p: 1.5, borderRadius: 1 }}>
            <Typography
              variant="h5"
              color={theme.palette.primary.dark}
              fontWeight={theme.typography.fontWeightBold}
              sx={{ mb: 1.5 }}
            >
              Deductible & Out-of-Pocket (In-network)
            </Typography>
            <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
              {MOCK_FINANCIAL_DETAILS.map((detail) => (
                <Box key={detail.name} sx={{ flex: '1 1 220px', minWidth: 0 }}>
                  <BenefitProgressDetails detail={detail} />
                </Box>
              ))}
            </Box>
          </Box>

          {/* Payment benefits tabs, matching the EHR eligibility check details dialog */}
          <Typography variant="h5" sx={{ color: theme.palette.primary.dark }}>
            Payment Benefits
          </Typography>
          <TabContext value={tab}>
            <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
              <TabList onChange={(_, v) => setTab(v)} aria-label="benefits">
                <Tab label="Co-Pay" value="copay-tab" sx={{ textTransform: 'none' }} />
                <Tab label="Co-Insurance" value="coinsurance-tab" sx={{ textTransform: 'none' }} />
                <Tab label="Benefit Context" value="benefit-context-tab" sx={{ textTransform: 'none' }} />
              </TabList>
            </Box>
            <TabPanel value="copay-tab" sx={{ padding: 0 }}>
              <BenefitsTable benefits={MOCK_COPAY_BENEFITS} />
            </TabPanel>
            <TabPanel value="coinsurance-tab" sx={{ padding: 0 }}>
              <BenefitsTable benefits={MOCK_COINSURANCE_BENEFITS} />
            </TabPanel>
            <TabPanel value="benefit-context-tab" sx={{ padding: 0 }}>
              <BenefitsTable benefits={MOCK_BENEFIT_CONTEXT} />
            </TabPanel>
          </TabContext>
        </Box>
      </DialogContent>
    </Dialog>
  );
}
