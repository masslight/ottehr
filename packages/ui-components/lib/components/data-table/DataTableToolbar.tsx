import {
  DensityMedium as DensityIcon,
  FileDownloadOutlined as ExportIcon,
  FilterList as FilterIcon,
  ViewColumnOutlined as ColumnsIcon,
} from '@mui/icons-material';
import { Button, Menu, MenuItem } from '@mui/material';
import { ReactElement, useState } from 'react';
import { dataTableClasses as classes } from './classes';
import { DataTableCsvOptions, DataTableDensity, DataTableToolbarOptions } from './types';

interface DataTableToolbarProps {
  options: DataTableToolbarOptions;
  filterCount: number;
  disableColumnFilter: boolean;
  // open the table's columns or filters panel under the button that was clicked
  onOpenPanel: (kind: 'columns' | 'filters', anchor: HTMLElement) => void;
  density: DataTableDensity;
  onDensityChange: (density: DataTableDensity) => void;
  onExport: (options?: DataTableCsvOptions) => void;
}

const DENSITIES: { value: DataTableDensity; label: string }[] = [
  { value: 'compact', label: 'Compact' },
  { value: 'standard', label: 'Standard' },
  { value: 'comfortable', label: 'Comfortable' },
];

export function DataTableToolbar({
  options,
  filterCount,
  disableColumnFilter,
  onOpenPanel,
  density,
  onDensityChange,
  onExport,
}: DataTableToolbarProps): ReactElement {
  const [densityAnchor, setDensityAnchor] = useState<HTMLElement | null>(null);
  const csvOptions = typeof options.csvExport === 'object' ? options.csvExport : undefined;

  return (
    <div className={classes.toolbar}>
      {options.columns && (
        <Button
          size="small"
          startIcon={<ColumnsIcon />}
          onClick={(event) => onOpenPanel('columns', event.currentTarget)}
        >
          Columns
        </Button>
      )}
      {options.filters && !disableColumnFilter && (
        <Button
          size="small"
          startIcon={<FilterIcon />}
          aria-label={filterCount > 0 ? `Filters, ${filterCount} applied` : undefined}
          onClick={(event) => onOpenPanel('filters', event.currentTarget)}
        >
          Filters
          {/* beside the label, not on the icon's corner, where it covered the label and was clipped */}
          {filterCount > 0 && <span className={classes.toolbarCount}>{filterCount}</span>}
        </Button>
      )}
      {options.density && (
        <Button size="small" startIcon={<DensityIcon />} onClick={(event) => setDensityAnchor(event.currentTarget)}>
          Density
        </Button>
      )}
      {options.csvExport && (
        <Button size="small" startIcon={<ExportIcon />} onClick={() => onExport(csvOptions)}>
          Export
        </Button>
      )}
      {options.actions}

      <Menu open={densityAnchor !== null} anchorEl={densityAnchor} onClose={() => setDensityAnchor(null)}>
        {DENSITIES.map((option) => (
          <MenuItem
            key={option.value}
            selected={option.value === density}
            onClick={() => {
              onDensityChange(option.value);
              setDensityAnchor(null);
            }}
          >
            {option.label}
          </MenuItem>
        ))}
      </Menu>
    </div>
  );
}
