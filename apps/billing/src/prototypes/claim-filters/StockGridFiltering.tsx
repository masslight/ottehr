import { Alert, AlertTitle } from '@mui/material';
import { DataGridPro, GridLogicOperator, GridPreferencePanelsValue, GridToolbar } from '@mui/x-data-grid-pro';
import { ReactElement } from 'react';
import { AR_STAGE } from 'utils/lib/types/data/billing/claim-status';
import { dataGridSx } from '../../components/BillingDataGrid';
import { FILTER_CATALOG, FilterId } from './filterCatalog';
import { mockClaimColumns } from './mockClaimColumns';
import { MOCK_CLAIMS } from './mockData';

// Catalog filters that aren't a column of the claims grid, so the grid's own filtering can't offer
// them without hidden columns added only to filter by.
const WITHOUT_COLUMN: FilterId[] = [
  'tags',
  'insuranceType',
  'billingProvider',
  'createdDate',
  'cptCode',
  'diagnosisCode',
  'modifier',
  'orderingProvider',
  'ndcCode',
  'drugQuantity',
];

// FOR COMPARISON ONLY: what Data Grid Pro's built-in filtering gives with no custom components — the
// filter panel (several conditions, an operator per column type) and a filter row under the headers.
export function StockGridFiltering(): ReactElement {
  const missing = FILTER_CATALOG.filter((def) => WITHOUT_COLUMN.includes(def.id)).map((def) => def.label);

  return (
    <>
      <Alert severity="info" sx={{ mb: 2 }}>
        <AlertTitle>Stock Data Grid Pro filtering, for comparison</AlertTitle>
        This is the grid’s own filter panel and header filter row, with nothing custom. Its operators cover Amount (
        <b>= ≠ &lt; ≤ &gt; ≥</b>) and most of Date, but it filters grid columns only: {missing.length} of the{' '}
        {FILTER_CATALOG.length} catalog filters have no column ({missing.join(', ')}). It also has no “includes all of”,
        no “between”, no default “All” chips and no grouped picker.
      </Alert>
      <DataGridPro
        rows={MOCK_CLAIMS}
        columns={mockClaimColumns}
        headerFilters
        pagination
        pageSizeOptions={[25, 50, 100]}
        disableRowSelectionOnClick
        slots={{ toolbar: GridToolbar }}
        initialState={{
          pagination: { paginationModel: { page: 0, pageSize: 25 } },
          preferencePanel: { open: true, openedPanelValue: GridPreferencePanelsValue.filters },
          filter: {
            filterModel: {
              logicOperator: GridLogicOperator.And,
              items: [
                { id: 1, field: 'arStage', operator: 'isAnyOf', value: [AR_STAGE.insurancePayer, AR_STAGE.patient] },
                { id: 2, field: 'billed', operator: '>=', value: 100 },
              ],
            },
          },
        }}
        sx={{ ...dataGridSx, height: 'calc(100vh - 330px)', minHeight: 520 }}
      />
    </>
  );
}
