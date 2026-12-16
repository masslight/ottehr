import { OpenInNew as OpenInNewIcon, RefreshRounded } from '@mui/icons-material';
import { TabContext, TabList, TabPanel } from '@mui/lab';
import {
  alpha,
  Box,
  Chip,
  CircularProgress,
  GridLegacy as Grid,
  IconButton,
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
import { FC, Fragment, ReactElement, useState } from 'react';
import { otherColors } from 'utils/lib/theme/billing-palette';
import { CoverageCheckWithDetails } from 'utils/lib/types/api/patient-account';
import { InsuranceEligibilityCheckStatus } from 'utils/lib/types/data/paperwork/paperwork.types';
import {
  EligibilityCheckSimpleStatus,
  getErrorDetailsFromCoverageResponse,
  PatientPaymentBenefit,
} from 'utils/lib/types/data/telemed/eligibility.types';
import { CheckEligibilityMutation, CheckEligibilityMutationFn } from '../hooks/useCheckEligibility';
import { AppDialog } from './AppDialog';

const STATUS_TO_STYLE_MAP: Record<EligibilityCheckSimpleStatus, { bgColor: string; textColor: string }> = {
  ELIGIBLE: {
    bgColor: '#C8E6C9',
    textColor: '#1B5E20',
  },
  'NOT ELIGIBLE': {
    bgColor: '#FECDD2',
    textColor: '#B71C1C',
  },
  UNKNOWN: {
    bgColor: '#FECDD2',
    textColor: '#B71C1C',
  },
};

interface EligibilityError {
  code?: string;
  text?: string;
}

interface EligibilityDetailsDialogProps {
  open: boolean;
  onClose: () => void;
  eligibilityCheck?: CoverageCheckWithDetails;
  runEligibilityCheck: CheckEligibilityMutationFn;
  simpleStatus?: EligibilityCheckSimpleStatus;
  errorDetails?: EligibilityError[];
  rawErrorResponse?: any;
  eligibilityCheckMutation: CheckEligibilityMutation;
}

interface DetailItem {
  label: string;
  value?: string;
}

/** "DOS MM/dd/yyyy" when a check was run for a date of service other than the day it was run, else undefined. */
export const getDateOfServiceLabel = (servicedDate: string | undefined, checkedAtISO: string): string | undefined => {
  if (!servicedDate) return undefined;
  const serviced = DateTime.fromISO(servicedDate);
  if (!serviced.isValid || serviced.toISODate() === DateTime.fromISO(checkedAtISO).toISODate()) return undefined;
  return `DOS ${serviced.toFormat('MM/dd/yyyy')}`;
};

const formatDate = (dateISO: string): string => {
  try {
    return new Date(dateISO).toLocaleString();
  } catch {
    return dateISO;
  }
};

const formatBenefitAmount = (benefit: PatientPaymentBenefit): string => {
  // Handle both string and number types for amountInUSD and percentage
  const amountInUSD = typeof benefit.amountInUSD === 'string' ? parseFloat(benefit.amountInUSD) : benefit.amountInUSD;
  const percentage = typeof benefit.percentage === 'string' ? parseFloat(benefit.percentage) : benefit.percentage;

  // Match CopayWidget logic
  if (benefit.coverageCode === 'A') {
    // Coinsurance - prefer percentage
    if (typeof percentage === 'number' && !isNaN(percentage) && percentage > 0) {
      return `${percentage}%`;
    } else if (typeof amountInUSD === 'number' && !isNaN(amountInUSD) && amountInUSD > 0) {
      return `$${amountInUSD.toFixed(2)}`;
    } else {
      return '0%';
    }
  } else {
    // Copay - prefer dollar amount
    if (typeof amountInUSD === 'number' && !isNaN(amountInUSD) && amountInUSD > 0) {
      return `$${amountInUSD.toFixed(2)}`;
    } else if (typeof percentage === 'number' && !isNaN(percentage) && percentage > 0) {
      return `${percentage}%`;
    } else {
      return '$0';
    }
  }
};

const valueOrDash = (value?: string): string => {
  if (!value || value.trim() === '') {
    return '—';
  }
  return value;
};

// Maps the raw `inplan_network` indicator to a human-readable network status.
// 'Y' = in network, 'N' = out of network, 'W' = not applicable, anything else = unknown.
const formatNetworkStatus = (inPlanNetworkCode?: string): string => {
  switch (inPlanNetworkCode) {
    case 'Y':
      return 'In Network';
    case 'N':
      return 'Out of Network';
    case 'W':
      return 'Not Applicable';
    default:
      return 'Unknown';
  }
};

const networkChipColors = (inPlanNetworkCode?: string): { backgroundColor: string; color: string } => {
  let styleMap: (typeof STATUS_TO_STYLE_MAP)[keyof typeof STATUS_TO_STYLE_MAP];
  switch (inPlanNetworkCode) {
    case 'Y':
      styleMap = STATUS_TO_STYLE_MAP['ELIGIBLE'];
      break;
    case 'N':
      styleMap = STATUS_TO_STYLE_MAP['NOT ELIGIBLE'];
      break;
    default:
      styleMap = STATUS_TO_STYLE_MAP['UNKNOWN'];
      break;
  }
  return { backgroundColor: styleMap.bgColor, color: styleMap.textColor };
};

const formatInsuranceType = (insuranceCode?: string, insuranceDescription?: string): string => {
  const formatted = [insuranceCode, insuranceDescription].filter(Boolean).join(' - ');
  return valueOrDash(formatted);
};

const formatBenefitRange = (range?: string): string => {
  // A benefit range is a hyphen-separated pair of YYYYMMDD dates as returned by the payer,
  // e.g. "20240101-20241231", which this formats to "01/01/2024 - 12/31/2024". Parts that
  // aren't 8-digit dates are passed through unchanged, and a single date is returned on its own.
  if (!range) {
    return '—';
  }

  const [startRaw, endRaw] = range.split('-');
  const formatPart = (value?: string): string => {
    if (!value || !/^\d{8}$/.test(value)) {
      return value || '';
    }
    return `${value.slice(4, 6)}/${value.slice(6, 8)}/${value.slice(0, 4)}`;
  };

  const start = formatPart(startRaw);
  const end = formatPart(endRaw);
  if (start && end) {
    return `${start} - ${end}`;
  }
  return start || end || range;
};

const DetailSection: FC<{ title: string; context: string; items: DetailItem[] }> = ({ title, context, items }) => {
  return (
    <Box
      sx={{
        border: `1px solid ${otherColors.solidLine}`,
        borderRadius: 2,
        p: 2,
        backgroundColor: 'background.paper',
      }}
    >
      <Typography variant="h6" sx={{ color: 'primary.dark', fontWeight: 600 }}>
        {title}
      </Typography>
      <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mb: 1.5 }}>
        {context}
      </Typography>
      <Grid container spacing={1}>
        {items.map((item) => (
          <Fragment key={`${title}-${item.label}`}>
            <Grid item xs={5}>
              <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                {item.label}
              </Typography>
            </Grid>
            <Grid item xs={7}>
              <Typography variant="body2" sx={{ fontWeight: 500 }}>
                {valueOrDash(item.value)}
              </Typography>
            </Grid>
          </Fragment>
        ))}
      </Grid>
    </Box>
  );
};

export const EligibilityDetailsDialog: FC<EligibilityDetailsDialogProps> = ({
  open,
  onClose,
  eligibilityCheck,
  runEligibilityCheck,
  simpleStatus,
  eligibilityCheckMutation,
}) => {
  const theme = useTheme();
  const [currentTab, setCurrentTab] = useState<string>('copay-tab');

  const dosLabel = eligibilityCheck
    ? getDateOfServiceLabel(eligibilityCheck.servicedDate, eligibilityCheck.dateISO)
    : 'N/A';
  const copayBenefits = eligibilityCheck?.copay || [];
  const benefitContextRows = [...copayBenefits, ...(eligibilityCheck?.deductible || [])].sort((a, b) => {
    const descriptionA = (a.description || '').toLowerCase();
    const descriptionB = (b.description || '').toLowerCase();
    if (descriptionA === descriptionB) {
      return (a.code || '').localeCompare(b.code || '');
    }
    return descriptionA.localeCompare(descriptionB);
  });

  const errorDetails = getErrorDetailsFromCoverageResponse(eligibilityCheck);
  const hasErrors = (errorDetails && errorDetails.length > 0) || eligibilityCheckMutation.error;
  const hasFailedStatus =
    eligibilityCheck &&
    (eligibilityCheck.status === InsuranceEligibilityCheckStatus.eligibilityNotChecked ||
      eligibilityCheck.status === InsuranceEligibilityCheckStatus.eligibilityNotConfirmed);

  function formatName(firstName?: string, middleName?: string, lastName?: string): string {
    if (!firstName && !lastName) {
      return 'UNKNOWN';
    }

    if (middleName) {
      return `${firstName} ${middleName} ${lastName}`;
    }

    return `${firstName} ${lastName}`;
  }

  return (
    <AppDialog variant="form" size="m" open={open} onClose={onClose} title="Eligibility Check Details">
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        {/* Status Section */}
        <Paper sx={{ p: 3, backgroundColor: '#f8f9fa' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2 }}>
            <EligibilityChip status={simpleStatus} />
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <IconButton
                onClick={() =>
                  runEligibilityCheck({
                    servicedDate: eligibilityCheck
                      ? DateTime.fromISO(eligibilityCheck?.dateISO).toISODate() ?? DateTime.now().toISODate()
                      : DateTime.now().toISODate(),
                  })
                }
                size="small"
              >
                {eligibilityCheckMutation.isPending ? (
                  <CircularProgress size="24px" />
                ) : (
                  <RefreshRounded color="primary" />
                )}
              </IconButton>
              <Typography variant="body2" color="textSecondary">
                {eligibilityCheck ? (
                  <>
                    Last checked {formatDate(eligibilityCheck.dateISO)}
                    {dosLabel && ` (${dosLabel})`}
                  </>
                ) : (
                  <>Not checked</>
                )}
              </Typography>
            </Box>
          </Box>

          <Grid container spacing={2}>
            <Grid item xs={12} md={6}>
              <DetailSection
                title="Subscriber"
                context="Information returned for the insured member used in the eligibility check."
                items={[
                  {
                    label: 'Name',
                    value:
                      eligibilityCheck &&
                      formatName(
                        eligibilityCheck.coverageDetails?.subscriber?.firstName,
                        eligibilityCheck.coverageDetails?.subscriber?.middleName,
                        eligibilityCheck.coverageDetails?.subscriber?.lastName
                      ),
                  },
                  {
                    label: 'Member ID',
                    value: eligibilityCheck && eligibilityCheck.coverageDetails?.subscriber?.memberID,
                  },
                  {
                    label: 'DOB',
                    value: eligibilityCheck && eligibilityCheck.coverageDetails?.subscriber?.dateOfBirth,
                  },
                  {
                    label: 'Address',
                    value: eligibilityCheck && eligibilityCheck.coverageDetails?.subscriber?.address,
                  },
                ]}
              />
            </Grid>

            <Grid item xs={12} md={6}>
              <DetailSection
                title="Patient"
                context="Patient demographic data included in the eligibility transaction."
                items={[
                  {
                    label: 'Name',
                    value:
                      eligibilityCheck &&
                      formatName(
                        eligibilityCheck.coverageDetails?.patient?.firstName,
                        eligibilityCheck.coverageDetails?.patient?.middleName,
                        eligibilityCheck.coverageDetails?.patient?.lastName
                      ),
                  },
                  { label: 'DOB', value: eligibilityCheck && eligibilityCheck.coverageDetails?.patient?.dateOfBirth },
                ]}
              />
            </Grid>

            <Grid item xs={12} md={6}>
              <DetailSection
                title="Plan"
                context="Plan and policy identifiers from the payer's eligibility response."
                items={[
                  {
                    label: 'Plan number',
                    value: eligibilityCheck && eligibilityCheck.coverageDetails?.insurance?.planNumber,
                  },
                  {
                    label: 'Policy number',
                    value: eligibilityCheck && eligibilityCheck.coverageDetails?.insurance?.policyNumber,
                  },
                  {
                    label: 'Insurance type',
                    value: formatInsuranceType(
                      eligibilityCheck && eligibilityCheck.coverageDetails?.insurance?.insuranceCode,
                      eligibilityCheck && eligibilityCheck.coverageDetails?.insurance?.insuranceDescription
                    ),
                  },
                ]}
              />
            </Grid>

            <Grid item xs={12} md={6}>
              <DetailSection
                title="Primary Payer"
                context="Primary payer entity identified by the response for adjudication and routing."
                items={[
                  { label: 'Payer name', value: eligibilityCheck && eligibilityCheck.coverageDetails?.payer?.name },
                  { label: 'Payer ID', value: eligibilityCheck && eligibilityCheck.coverageDetails?.payer?.payerID },
                  { label: 'Phone', value: eligibilityCheck && eligibilityCheck.coverageDetails?.payer?.phone },
                  { label: 'Address', value: eligibilityCheck && eligibilityCheck.coverageDetails?.payer?.address },
                ]}
              />
            </Grid>
          </Grid>

          {eligibilityCheck ? (
            <>
              {(eligibilityCheck.coverageDetails?.plans?.length ?? 0) > 0 && (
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
                      {eligibilityCheck.coverageDetails?.plans?.map((plan, index) => (
                        <TableRow key={`org-${index}`}>
                          <TableCell>{[plan.entityName, plan.planName].filter(Boolean).join(' / ') || '—'}</TableCell>
                          <TableCell>{valueOrDash(plan.entityType || 'Included as plan or network entity')}</TableCell>
                          <TableCell>{valueOrDash(plan.payerID)}</TableCell>
                          <TableCell>{valueOrDash(plan.phone)}</TableCell>
                          <TableCell>{formatInsuranceType(plan.insuranceCode, plan.insuranceDescription)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Box>
              )}

              {(eligibilityCheck.coverageDetails?.additionalPayers?.length ?? 0) > 0 && (
                <Box sx={{ mt: 2 }}>
                  <Typography variant="h6" sx={{ color: theme.palette.primary.dark, fontWeight: 600 }}>
                    Other / Additional Payers
                  </Typography>
                  <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mb: 1 }}>
                    These rows come from "Other or Additional Payor" benefit lines in the eligibility response.
                  </Typography>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Benefit range</TableCell>
                        <TableCell>Plan sponsor</TableCell>
                        <TableCell>Plan network ID</TableCell>
                        <TableCell>Payer</TableCell>
                        <TableCell>Payer ID</TableCell>
                        <TableCell>Role</TableCell>
                        <TableCell>Insurance type</TableCell>
                        <TableCell>Notes</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {eligibilityCheck.coverageDetails?.additionalPayers?.map((payer, index) => (
                        <TableRow key={`additional-payer-${index}`}>
                          <TableCell>{formatBenefitRange(payer.benefitRange)}</TableCell>
                          <TableCell>{valueOrDash(payer.planSponsor)}</TableCell>
                          <TableCell>{valueOrDash(payer.planNetworkId)}</TableCell>
                          <TableCell>{valueOrDash(payer.payerName)}</TableCell>
                          <TableCell>{valueOrDash(payer.payerID)}</TableCell>
                          <TableCell>{valueOrDash(payer.payerRole)}</TableCell>
                          <TableCell>{formatInsuranceType(payer.insuranceCode, payer.insuranceDescription)}</TableCell>
                          <TableCell>{valueOrDash(payer.notes)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Box>
              )}
            </>
          ) : (
            <></>
          )}
        </Paper>

        {/* Error Details Section */}
        {(hasErrors || hasFailedStatus) && (
          <Paper
            sx={{
              p: 3,
              backgroundColor: (theme) => alpha(theme.palette.error.light, 0.12),
              border: (theme) => `1px solid ${alpha(theme.palette.error.light, 0.5)}`,
            }}
          >
            <Typography variant="h6" sx={{ mb: 2, fontWeight: 600 }}>
              Error Details
            </Typography>

            {/* Error details computed from eligibility check */}
            {hasErrors && errorDetails && (
              <Box sx={{ mb: 2 }}>
                {errorDetails.map((error, index) => (
                  <Box key={index} sx={{ mb: 1, borderRadius: 1 }}>
                    {error.code && <Typography variant="body2">Error Code: {error.code}</Typography>}
                    {error.text && (
                      <Typography variant="body2" sx={{ mt: 0.5 }}>
                        Error Message: {error.text}
                      </Typography>
                    )}
                  </Box>
                ))}
              </Box>
            )}

            {/* Generic fallback error message */}
            {hasFailedStatus && !hasErrors && (
              <Box sx={{ p: 2, backgroundColor: '#fff5f5', borderRadius: 1 }}>
                <Typography variant="body2" sx={{ color: '#7f1d1d' }}>
                  {eligibilityCheck?.status === InsuranceEligibilityCheckStatus.eligibilityNotChecked
                    ? 'The eligibility check could not be performed. This may be due to a system error, network issue, or missing information.'
                    : "The eligibility check was performed but did not confirm coverage. Please verify the patient's insurance information and try again."}
                </Typography>
              </Box>
            )}

            {/* Raw error response */}
            {eligibilityCheckMutation.error && (
              <Box sx={{ mt: 2 }}>
                <Typography variant="body2" color="textSecondary" sx={{ mb: 1 }}>
                  Technical Details:
                </Typography>
                <Box
                  sx={{
                    p: 2,
                    backgroundColor: '#f9fafb',
                    borderRadius: 1,
                    border: '1px solid #e5e7eb',
                    maxHeight: 200,
                    overflow: 'auto',
                  }}
                >
                  <Typography variant="body2" sx={{ fontFamily: 'monospace', fontSize: '12px' }}>
                    {eligibilityCheckMutation.error.message}
                  </Typography>
                </Box>
              </Box>
            )}
          </Paper>
        )}

        {copayBenefits.length ? (
          <>
            <Typography variant="h5" sx={{ color: theme.palette.primary.dark }}>
              Payment Benefits
            </Typography>

            <TabContext value={currentTab}>
              <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
                <TabList onChange={(event, newValue) => setCurrentTab(newValue)} aria-label="benefits">
                  <Tab label="Co-Pay" value="copay-tab" />
                  <Tab label="Co-Insurance" value="coinsurance-tab" />
                  <Tab label="Benefit Context" value="benefit-context-tab" />
                </TabList>
              </Box>
              <TabPanel value="copay-tab" sx={{ padding: 0 }}>
                <BenefitsTable benefits={copayBenefits.filter((benefit) => benefit.coverageCode === 'B')} />
              </TabPanel>
              <TabPanel value="coinsurance-tab" sx={{ padding: 0 }}>
                <BenefitsTable benefits={copayBenefits.filter((benefit) => benefit.coverageCode === 'A')} />
              </TabPanel>
              <TabPanel value="benefit-context-tab" sx={{ padding: 0 }}>
                <BenefitContextTable benefits={benefitContextRows} />
              </TabPanel>
            </TabContext>
          </>
        ) : (
          <></>
        )}
      </Box>
    </AppDialog>
  );
};

const BenefitsTable: FC<{ benefits: PatientPaymentBenefit[] }> = ({ benefits }): JSX.Element => {
  return (
    <Table>
      <TableHead>
        <TableRow>
          <TableCell>Code</TableCell>
          <TableCell>Benefit Description</TableCell>
          <TableCell>Status</TableCell>
          <TableCell>Amount</TableCell>
          <TableCell>Period</TableCell>
          <TableCell>Notes</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {benefits.map((benefit, index) => (
          <TableRow key={index}>
            <TableCell>{benefit.code || '—'}</TableCell>
            <TableCell>{benefit.description || 'N/A'}</TableCell>
            <TableCell>
              <Chip
                label={formatNetworkStatus(benefit.inPlanNetworkCode)}
                sx={{
                  ...networkChipColors(benefit.inPlanNetworkCode),
                  textTransform: 'uppercase',
                  borderRadius: '4px',
                  padding: '0 9px',
                  height: '24px',
                  '& .MuiChip-label': {
                    padding: 0,
                    fontWeight: 'bold',
                    fontSize: '0.7rem',
                  },
                }}
              />
            </TableCell>
            <TableCell>{formatBenefitAmount(benefit)}</TableCell>
            <TableCell>{benefit.periodDescription}</TableCell>
            <TableCell>{valueOrDash(benefit.benefitNotes)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};

const BenefitContextTable: FC<{ benefits: PatientPaymentBenefit[] }> = ({ benefits }): JSX.Element => {
  return (
    <Table>
      <TableHead>
        <TableRow>
          <TableCell>Service</TableCell>
          <TableCell>Code</TableCell>
          <TableCell>Type</TableCell>
          <TableCell>Amount</TableCell>
          <TableCell>Period</TableCell>
          <TableCell>Network</TableCell>
          <TableCell>Notes</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {benefits.map((benefit, index) => (
          <TableRow key={`context-${index}`}>
            <TableCell>{benefit.description || '—'}</TableCell>
            <TableCell>{benefit.code || '—'}</TableCell>
            <TableCell>{benefit.coverageDescription || '—'}</TableCell>
            <TableCell>{formatBenefitAmount(benefit)}</TableCell>
            <TableCell>{valueOrDash(benefit.periodDescription)}</TableCell>
            <TableCell>{formatNetworkStatus(benefit.inPlanNetworkCode)}</TableCell>
            <TableCell>{valueOrDash(benefit.benefitNotes)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};

export function EligibilityChip({
  status = 'UNKNOWN',
  onClick,
}: {
  status?: EligibilityCheckSimpleStatus;
  onClick?: () => void;
}): ReactElement {
  const color = STATUS_TO_STYLE_MAP[status || 'UNKNOWN'].textColor;
  const bgColor = STATUS_TO_STYLE_MAP[status || 'UNKNOWN'].bgColor;
  return (
    <Chip
      label={status}
      sx={{
        backgroundColor: bgColor,
        color,
        borderRadius: '8px',
        height: '24px',
        '& .MuiChip-label': {
          padding: '0 9px',
          fontWeight: 'bold',
          fontSize: '0.7rem',
        },
        '& .MuiChip-icon': {
          color,
        },
        '&:hover': {
          backgroundColor: bgColor,
          color,
        },
        '&:focus': {
          backgroundColor: bgColor,
          color,
        },
      }}
      clickable={!!onClick}
      onClick={onClick ? onClick : () => {}}
      icon={onClick ? <OpenInNewIcon fontSize="small" /> : undefined}
    />
  );
}
