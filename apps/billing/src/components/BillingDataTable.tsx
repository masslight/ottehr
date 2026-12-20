import { FileDownloadOutlined as FileDownloadOutlinedIcon, NorthEast as DrilldownIcon } from '@mui/icons-material';
import { Button, CircularProgress, SxProps, Theme } from '@mui/material';
import { ReactElement, useRef } from 'react';
import { dataTableClasses } from 'ui-components/lib/components/data-table/classes';
import { DataTable } from 'ui-components/lib/components/data-table/DataTable';
import { DataTableApi, DataTableColumn, DataTableProps } from 'ui-components/lib/components/data-table/types';
import { otherColors } from 'utils/lib/theme/billing-palette';

// trailing column marking rows that open a drilldown — same arrow language as CardActionHint
export const drilldownIndicatorColumn: DataTableColumn = {
  field: 'drilldownIndicator',
  headerName: '',
  width: 44,
  sortable: false,
  filterable: false,
  hideable: false,
  resizable: false,
  disableReorder: true,
  disableExport: true,
  align: 'center',
  renderCell: () => <DrilldownIcon className="row-drilldown-hint" sx={{ fontSize: 15, color: 'text.disabled' }} />,
};

const billingTableSx: SxProps<Theme> = {
  '--DataTable-borderColor': otherColors.lightDivider,
  '--DataTable-headerBackground': '#FAFAFA',
  '--DataTable-rowHoverBackground': otherColors.apptHover,
  bgcolor: 'background.paper',
  borderRadius: 1,
  fontSize: 14,
  [`& .${dataTableClasses.columnHeaderTitle}`]: { fontWeight: 500, fontSize: 13, color: 'text.secondary' },
  [`& .${dataTableClasses.row}`]: { cursor: 'pointer' },
  [`& .${dataTableClasses.row}:hover .row-drilldown-hint`]: { color: 'primary.main' },
};

function ExportCsvButton({ onExport, exporting }: { onExport: () => void; exporting?: boolean }): ReactElement {
  return (
    <Button
      size="small"
      startIcon={exporting ? <CircularProgress size={16} /> : <FileDownloadOutlinedIcon />}
      disabled={exporting}
      onClick={onExport}
    >
      Export
    </Button>
  );
}

export interface BillingDataTableProps<R> extends DataTableProps<R> {
  // adds an Export button that downloads the table's rows under this file name
  csvExportFileName?: string;
  // adds an Export button that runs the page's own export
  onExportCsv?: () => void;
  exporting?: boolean;
}

// The billing app's table: the shared data table in the billing look, with the Export button in the
// footer beside the pagination.
export function BillingDataTable<R = any>({
  csvExportFileName,
  onExportCsv,
  exporting,
  sx,
  ...props
}: BillingDataTableProps<R>): ReactElement {
  const ownApiRef = useRef<DataTableApi>(null);
  const apiRef = props.apiRef ?? ownApiRef;
  const exportRows = (): void => {
    if (onExportCsv) onExportCsv();
    else if ('current' in apiRef) apiRef.current?.exportDataAsCsv({ fileName: csvExportFileName });
  };

  return (
    <DataTable
      noRowsLabel="No results found."
      footerActions={
        onExportCsv || csvExportFileName ? <ExportCsvButton onExport={exportRows} exporting={exporting} /> : undefined
      }
      {...props}
      apiRef={apiRef}
      sx={[billingTableSx, ...(Array.isArray(sx) ? sx : [sx])] as SxProps<Theme>}
    />
  );
}
