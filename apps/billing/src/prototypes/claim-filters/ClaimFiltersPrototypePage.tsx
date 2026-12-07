import { Add as AddIcon, Search as SearchIcon } from '@mui/icons-material';
import { Box, Button, InputAdornment, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { DataGridPro } from '@mui/x-data-grid-pro';
import { ReactElement, useMemo, useState } from 'react';
import { dataGridSlots, dataGridSx } from '../../components/BillingDataGrid';
import { ClaimFilterBar } from './ClaimFilterBar';
import { ActiveFilter, defaultActiveFilters } from './filterValues';
import { mockClaimColumns } from './mockClaimColumns';
import { filterMockClaims, MOCK_CLAIMS } from './mockData';
import { StockGridFiltering } from './StockGridFiltering';

type PrototypeView = 'chips' | 'stock-grid';

const viewFromHash = (): PrototypeView => (window.location.hash === '#stock-grid' ? 'stock-grid' : 'chips');

// DESIGN PROTOTYPE of the claims list filters. The screen is laid out as pages/ClaimsList.tsx lays
// it out (heading, search box, filters, grid); the claims are made up and filtered in the browser.
export default function ClaimFiltersPrototypePage(): ReactElement {
  const [view, setView] = useState<PrototypeView>(viewFromHash);
  const [searchText, setSearchText] = useState('');
  const [filters, setFilters] = useState<ActiveFilter[]>(defaultActiveFilters);

  const claims = useMemo(() => filterMockClaims(MOCK_CLAIMS, filters, searchText), [filters, searchText]);

  return (
    <Box sx={{ p: 0 }}>
      {/* Not part of the design: says what this page is and switches to the stock comparison. */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 2,
          flexWrap: 'wrap',
          mb: 3,
          px: 2,
          py: 1,
          border: '1px dashed',
          borderColor: 'divider',
          borderRadius: 1,
          bgcolor: 'background.paper',
        }}
      >
        <Typography variant="body2" color="text.secondary">
          <b>Design prototype</b> · made-up claims, filtered in the browser. Nothing here reaches the claim search.
        </Typography>
        <ToggleButtonGroup
          exclusive
          size="small"
          color="primary"
          value={view}
          aria-label="Prototype view"
          onChange={(_, next: PrototypeView | null) => {
            if (!next) return;
            setView(next);
            window.location.hash = next === 'chips' ? '' : next;
          }}
        >
          <ToggleButton value="chips" sx={{ py: 0.25, px: 1.5 }}>
            Proposed filter bar
          </ToggleButton>
          <ToggleButton value="stock-grid" sx={{ py: 0.25, px: 1.5 }}>
            Stock grid filtering
          </ToggleButton>
        </ToggleButtonGroup>
      </Box>

      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 3 }}>
        <Typography variant="h4" color="primary.dark" fontWeight={600}>
          Claims
        </Typography>
        <Button variant="contained" startIcon={<AddIcon />}>
          Add Claim
        </Button>
      </Box>

      {view === 'chips' ? (
        <>
          <TextField
            fullWidth
            size="small"
            placeholder="Search by patient name, provider name, patient ID, PCN, or claim ID..."
            helperText="Names match from the start. Patient ID, PCN, and claim ID must be entered in full."
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" color="action" />
                  </InputAdornment>
                ),
              },
            }}
            sx={{ mb: 2 }}
          />

          <ClaimFilterBar filters={filters} onChange={setFilters} />

          <DataGridPro
            rows={claims}
            columns={mockClaimColumns}
            pagination
            pageSizeOptions={[25, 50, 100]}
            initialState={{ pagination: { paginationModel: { page: 0, pageSize: 25 } } }}
            disableRowSelectionOnClick
            disableColumnMenu
            checkboxSelection
            slots={dataGridSlots({ onExportCsv: () => undefined })}
            sx={{ ...dataGridSx, height: 'calc(100vh - 330px)', minHeight: 420 }}
          />
        </>
      ) : (
        <StockGridFiltering />
      )}
    </Box>
  );
}
