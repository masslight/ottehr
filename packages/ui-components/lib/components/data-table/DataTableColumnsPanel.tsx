import { Box, Button, Checkbox, FormControlLabel } from '@mui/material';
import { ReactElement } from 'react';
import { DataTableColumn, DataTableColumnVisibilityModel } from './types';

interface DataTableColumnsPanelProps {
  columns: readonly DataTableColumn[];
  columnVisibility: DataTableColumnVisibilityModel;
  onColumnVisibilityChange: (model: DataTableColumnVisibilityModel) => void;
}

// A checkbox per column, to show or hide it.
export function DataTableColumnsPanel({
  columns,
  columnVisibility,
  onColumnVisibilityChange,
}: DataTableColumnsPanelProps): ReactElement {
  const hideable = columns.filter((column) => column.hideable !== false);
  const allShown = hideable.every((column) => columnVisibility[column.field] !== false);

  return (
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
  );
}
