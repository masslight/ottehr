import { Stack } from '@mui/material';
import { GridColDef } from '@mui/x-data-grid-pro';
import { DateTime } from 'luxon';
import { CLAIM_STATUS_FIELDS, formatAntCaseString } from 'utils/lib/types/data/billing/claim-status';
import { formatCurrency } from 'utils/lib/utils/convert';
import { DISPLAY_DATE_FORMAT } from 'utils/lib/utils/dateUtils';
import { ClaimStatusValueChip } from '../../components/ClaimStatusValueChip';
import { WarningIconWithTooltip } from '../../components/WarningIconWithTooltip';
import { formatPatientResp, provisionalBalanceHint } from '../../constants/claimStatus';
import { MockClaim } from './mockData';

// The claims list's columns, as pages/ClaimsList.tsx declares them, over the prototype's mock claims.

const currencyCol = (field: keyof MockClaim, headerName: string, width: number): GridColDef<MockClaim> => ({
  field,
  headerName,
  width,
  type: 'number',
  align: 'right',
  headerAlign: 'right',
  valueFormatter: (value: number) => formatCurrency(value),
});

const statusColumns: GridColDef<MockClaim>[] = CLAIM_STATUS_FIELDS.map((field) => ({
  field: field.key,
  headerName: field.label,
  width: field.key === 'arStage' ? 170 : 160,
  sortable: false,
  type: 'singleSelect',
  valueOptions: field.options.map((option) => ({ value: option.code, label: option.label })),
  valueGetter: (_value, row) => row.statuses[field.key] ?? '',
  display: 'flex',
  renderCell: ({ value }) => <ClaimStatusValueChip field={field} code={value as string} />,
}));

export const mockClaimColumns: GridColDef<MockClaim>[] = [
  { field: 'patientName', headerName: 'Patient Name', flex: 1, minWidth: 170 },
  {
    field: 'serviceDate',
    headerName: 'Service Date',
    width: 120,
    type: 'date',
    valueGetter: (value: string) => DateTime.fromISO(value).toJSDate(),
    valueFormatter: (value: Date) => DateTime.fromJSDate(value).toFormat(DISPLAY_DATE_FORMAT),
  },
  { field: 'payerName', headerName: 'Payer Name', flex: 1, minWidth: 170 },
  { field: 'payerId', headerName: 'Payer ID', width: 100 },
  { field: 'nonInsurancePayerName', headerName: 'Non-insurance Organization', width: 210 },
  ...statusColumns,
  {
    field: 'type',
    headerName: 'Claim Type',
    minWidth: 130,
    type: 'singleSelect',
    valueOptions: [
      { value: 'professional', label: 'Professional' },
      { value: 'institutional', label: 'Institutional' },
    ],
    valueFormatter: (value: string) => formatAntCaseString(value),
  },
  { field: 'service', headerName: 'Service', minWidth: 170 },
  currencyCol('billed', 'Billed', 100),
  currencyCol('allowed', 'Allowed', 100),
  currencyCol('insurancePaid', 'Insurance Paid', 120),
  {
    ...currencyCol('patientResp', 'Patient Resp', 110),
    valueFormatter: (value: number | null) => formatPatientResp(value),
  },
  currencyCol('patientPaid', 'Patient Paid', 110),
  {
    ...currencyCol('claimBalance', 'Claim Balance', 130),
    display: 'flex',
    renderCell: ({ value, row }) => {
      const hint = provisionalBalanceHint(row);
      return (
        <Stack direction="row" alignItems="center" justifyContent="flex-end" gap={0.5} sx={{ width: '100%' }}>
          {hint && <WarningIconWithTooltip tooltipText={hint} />}
          <span>{formatCurrency(value as number)}</span>
        </Stack>
      );
    },
  },
  { field: 'facility', headerName: 'Facility', width: 190 },
  { field: 'renderingProvider', headerName: 'Provider', width: 180 },
  { field: 'responsibleParty', headerName: 'Responsible Party', width: 180 },
];
