import {
  DensityMedium as DensityIcon,
  FileDownloadOutlined as ExportIcon,
  FilterList as FilterIcon,
  ViewColumnOutlined as ColumnsIcon,
} from '@mui/icons-material';
import { Box, Button, Checkbox, FormControlLabel, Menu, MenuItem, Popover } from '@mui/material';
import { ReactElement, useState } from 'react';
import { dataTableClasses as classes } from './classes';
import { DataTableFilterPanel } from './DataTableFilterPanel';
import {
  DataTableColumn,
  DataTableColumnVisibilityModel,
  DataTableCsvOptions,
  DataTableDensity,
  DataTableFilterModel,
  DataTableToolbarOptions,
} from './types';

interface DataTableToolbarProps {
  options: DataTableToolbarOptions;
  columns: readonly DataTableColumn[];
  columnVisibility: DataTableColumnVisibilityModel;
  onColumnVisibilityChange: (model: DataTableColumnVisibilityModel) => void;
  filterModel: DataTableFilterModel;
  onFilterModelChange: (model: DataTableFilterModel) => void;
  disableColumnFilter: boolean;
  density: DataTableDensity;
  onDensityChange: (density: DataTableDensity) => void;
  onExport: (options?: DataTableCsvOptions) => void;
}

const DENSITIES: { value: DataTableDensity; label: string }[] = [
  { value: 'compact', label: 'Compact' },
  { value: 'standard', label: 'Standard' },
  { value: 'comfortable', label: 'Comfortable' },
];

type OpenPanel = 'columns' | 'filters' | 'density';

export function DataTableToolbar({
  options,
  columns,
  columnVisibility,
  onColumnVisibilityChange,
  filterModel,
  onFilterModelChange,
  disableColumnFilter,
  density,
  onDensityChange,
  onExport,
}: DataTableToolbarProps): ReactElement {
  const [open, setOpen] = useState<{ panel: OpenPanel; anchor: HTMLElement } | null>(null);
  const close = (): void => setOpen(null);
  const hideable = columns.filter((column) => column.hideable !== false);
  const allShown = hideable.every((column) => columnVisibility[column.field] !== false);
  const csvOptions = typeof options.csvExport === 'object' ? options.csvExport : undefined;
  const filterCount = filterModel.items.length;

  return (
    <div className={classes.toolbar}>
      {options.columns && (
        <Button
          size="small"
          startIcon={<ColumnsIcon />}
          onClick={(event) => setOpen({ panel: 'columns', anchor: event.currentTarget })}
        >
          Columns
        </Button>
      )}
      {options.filters && !disableColumnFilter && (
        <Button
          size="small"
          startIcon={<FilterIcon />}
          aria-label={filterCount > 0 ? `Filters, ${filterCount} applied` : undefined}
          onClick={(event) => setOpen({ panel: 'filters', anchor: event.currentTarget })}
        >
          Filters
          {/* beside the label, not on the icon's corner, where it covered the label and was clipped */}
          {filterCount > 0 && <span className={classes.toolbarCount}>{filterCount}</span>}
        </Button>
      )}
      {options.density && (
        <Button
          size="small"
          startIcon={<DensityIcon />}
          onClick={(event) => setOpen({ panel: 'density', anchor: event.currentTarget })}
        >
          Density
        </Button>
      )}
      {options.csvExport && (
        <Button size="small" startIcon={<ExportIcon />} onClick={() => onExport(csvOptions)}>
          Export
        </Button>
      )}
      {options.actions}

      <Popover
        open={open?.panel === 'columns'}
        anchorEl={open?.anchor}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        <Box sx={{ p: 1.5, display: 'flex', flexDirection: 'column', maxHeight: 400, minWidth: 220 }}>
          <Box sx={{ display: 'flex', flexDirection: 'column', overflowY: 'auto' }}>
            {hideable.map((column) => (
              <FormControlLabel
                key={column.field}
                label={column.headerName ?? column.field}
                control={
                  <Checkbox
                    size="small"
                    checked={columnVisibility[column.field] !== false}
                    onChange={(event) =>
                      onColumnVisibilityChange({ ...columnVisibility, [column.field]: event.target.checked })
                    }
                  />
                }
              />
            ))}
          </Box>
          <Button
            size="small"
            sx={{ alignSelf: 'flex-start', mt: 1 }}
            onClick={() =>
              onColumnVisibilityChange({
                ...columnVisibility,
                ...Object.fromEntries(hideable.map((column) => [column.field, !allShown])),
              })
            }
          >
            {allShown ? 'Hide all' : 'Show all'}
          </Button>
        </Box>
      </Popover>

      <Popover
        open={open?.panel === 'filters'}
        anchorEl={open?.anchor}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        <DataTableFilterPanel columns={columns} filterModel={filterModel} onFilterModelChange={onFilterModelChange} />
      </Popover>

      <Menu open={open?.panel === 'density'} anchorEl={open?.anchor} onClose={close}>
        {DENSITIES.map((option) => (
          <MenuItem
            key={option.value}
            selected={option.value === density}
            onClick={() => {
              onDensityChange(option.value);
              close();
            }}
          >
            {option.label}
          </MenuItem>
        ))}
      </Menu>
    </div>
  );
}
