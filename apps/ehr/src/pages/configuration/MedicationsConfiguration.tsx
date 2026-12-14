import { otherColors } from '@ehrTheme/colors';
import Add from '@mui/icons-material/Add';
import BlockIcon from '@mui/icons-material/Block';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import SearchIcon from '@mui/icons-material/Search';
import {
  Box,
  Button,
  capitalize,
  Chip,
  GridLegacy as Grid,
  IconButton,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Tooltip,
  useTheme,
} from '@mui/material';
import { Medication } from 'fhir/r4b';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { getInHouseMedications, updateInHouseMedication } from 'src/api/api';
import Loading from 'src/components/Loading';
import { AdminHeaderActionSlot } from 'src/features/admin/AdminPageHeader';
import { useApiClients } from 'src/hooks/useAppClients';
import useEvolveUser, { EvolveUser } from 'src/hooks/useEvolveUser';
import { getCatalogMedicationType } from 'utils/lib/fhir/medication-inventory';
import { CatalogMedicationType } from 'utils/lib/types/api/config/in-house-medications';
import { MEDICATION_IDENTIFIER_NAME_SYSTEM } from 'utils/lib/types/api/medication-administration.constants';
import { RoleType } from 'utils/lib/types/api/user.types';

type StatusFilter = 'all' | 'active' | 'inactive';
type TypeFilter = 'all' | CatalogMedicationType;

interface PageState {
  pageNumber: number;
  rowsPerPage: number;
  searchText: string;
  statusFilter: StatusFilter;
  typeFilter: TypeFilter;
}

export default function MedicationsConfigurationPage(): ReactElement {
  const { oystehrZambda } = useApiClients();
  const [medications, setMedications] = useState<Medication[] | undefined>(undefined);
  const currentUser = useEvolveUser();
  const [pageState, setPageState] = useState<PageState>({
    pageNumber: 0,
    rowsPerPage: 10,
    searchText: '',
    statusFilter: 'active',
    typeFilter: 'all',
  });
  const handlePageStateChange = useCallback((newPageState: Partial<PageState>): void => {
    setPageState((prev) => ({ ...prev, ...newPageState }));
  }, []);

  const fetchMedications = useCallback(async (): Promise<void> => {
    if (!oystehrZambda) {
      return;
    }
    const medicationsTemp = await getInHouseMedications(oystehrZambda);
    setMedications(medicationsTemp);
  }, [oystehrZambda]);

  useEffect(() => {
    fetchMedications().catch((error) => console.log('Error fetching medications', error));
  }, [fetchMedications]);

  return (
    <Box sx={{ marginTop: 2 }}>
      <MedicationsTable
        medications={medications}
        currentUser={currentUser}
        pageNumber={pageState.pageNumber}
        rowsPerPage={pageState.rowsPerPage}
        searchText={pageState.searchText}
        statusFilter={pageState.statusFilter}
        typeFilter={pageState.typeFilter}
        onPageStateChange={handlePageStateChange}
        onRefresh={fetchMedications}
      />
    </Box>
  );
}

interface MedicationsTableProps {
  medications: Medication[] | undefined;
  currentUser: EvolveUser | undefined;
  pageNumber: number;
  rowsPerPage: number;
  searchText: string;
  statusFilter: StatusFilter;
  typeFilter: TypeFilter;
  onPageStateChange: (newPageState: Partial<PageState>) => void;
  onRefresh: () => Promise<void>;
}

function MedicationsTable({
  medications,
  currentUser,
  pageNumber,
  rowsPerPage,
  searchText,
  statusFilter,
  typeFilter,
  onPageStateChange,
  onRefresh,
}: MedicationsTableProps): ReactElement {
  const theme = useTheme();
  const { oystehrZambda } = useApiClients();
  const isAdmin = currentUser?.hasRole([RoleType.Administrator]) ?? false;

  // Filter and sort: active first, then by name
  const filteredMedications: Medication[] = useMemo(
    () =>
      (
        medications?.filter((medication: Medication) => {
          const isActive = (medication.status ?? 'active') === 'active';
          if (statusFilter === 'active' && !isActive) return false;
          if (statusFilter === 'inactive' && isActive) return false;
          if (typeFilter !== 'all' && getCatalogMedicationType(medication) !== typeFilter) return false;
          const name = medication.identifier?.find(
            (identifier) => identifier.system === MEDICATION_IDENTIFIER_NAME_SYSTEM
          )?.value;
          return name?.toLowerCase().includes(searchText.toLowerCase());
        }) || []
      ).sort((a, b) => {
        const statusA = a.status ?? 'active';
        const statusB = b.status ?? 'active';
        if (statusA === 'active' && statusB !== 'active') return -1;
        if (statusA !== 'active' && statusB === 'active') return 1;
        const nameA =
          a.identifier?.find((i) => i.system === MEDICATION_IDENTIFIER_NAME_SYSTEM)?.value?.toLowerCase() ?? '';
        const nameB =
          b.identifier?.find((i) => i.system === MEDICATION_IDENTIFIER_NAME_SYSTEM)?.value?.toLowerCase() ?? '';
        return nameA.localeCompare(nameB);
      }),
    [medications, searchText, statusFilter, typeFilter]
  );

  const pageMedications: Medication[] = useMemo(
    () => filteredMedications.slice(pageNumber * rowsPerPage, (pageNumber + 1) * rowsPerPage),
    [filteredMedications, pageNumber, rowsPerPage]
  );

  // Toggling a status can empty the current page under an active/inactive filter.
  useEffect(() => {
    if (pageNumber > 0 && pageNumber * rowsPerPage >= filteredMedications.length) {
      onPageStateChange({ pageNumber: Math.max(0, Math.ceil(filteredMedications.length / rowsPerPage) - 1) });
    }
  }, [filteredMedications.length, pageNumber, rowsPerPage, onPageStateChange]);

  const handleChangePage = useCallback(
    (_event: unknown, newPageNumber: number): void => {
      onPageStateChange({ pageNumber: newPageNumber });
    },
    [onPageStateChange]
  );

  const handleChangeRowsPerPage = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>): void => {
      onPageStateChange({ rowsPerPage: parseInt(event.target.value), pageNumber: 0 });
    },
    [onPageStateChange]
  );

  const handleChangeSearchText = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>): void => {
      onPageStateChange({ searchText: event.target.value, pageNumber: 0 });
    },
    [onPageStateChange]
  );

  const handleChangeTypeFilter = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>): void => {
      onPageStateChange({ typeFilter: event.target.value as TypeFilter, pageNumber: 0 });
    },
    [onPageStateChange]
  );

  const handleChangeStatusFilter = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>): void => {
      onPageStateChange({ statusFilter: event.target.value as StatusFilter, pageNumber: 0 });
    },
    [onPageStateChange]
  );

  const handleToggleStatus = async (medication: Medication): Promise<void> => {
    if (!oystehrZambda || !medication.id) return;
    const currentStatus = medication.status ?? 'active';
    const newStatus = currentStatus === 'active' ? 'inactive' : 'active';
    const isVaccine = getCatalogMedicationType(medication) === 'vaccine';
    try {
      await updateInHouseMedication(oystehrZambda, {
        medicationID: medication.id,
        status: newStatus,
      });
      enqueueSnackbar(
        `${isVaccine ? 'Vaccine' : 'Medication'} ${newStatus === 'active' ? 'activated' : 'deactivated'}`,
        { variant: 'success' }
      );
      await onRefresh();
    } catch (error) {
      console.error('Failed to update medication status:', error);
      enqueueSnackbar(`Failed to update ${isVaccine ? 'vaccine' : 'medication'} status`, { variant: 'error' });
    }
  };

  return (
    <Box>
      <AdminHeaderActionSlot>
        {currentUser?.hasRole([RoleType.Administrator, RoleType.CustomerSupport]) ? (
          <Link to={`/admin/medications/add`}>
            <Button variant="contained" startIcon={<Add />}>
              Add medication or vaccine
            </Button>
          </Link>
        ) : (
          <Tooltip title="You must be an administrator to add new medications or vaccines" placement="top">
            <span>
              <Button variant="contained" startIcon={<Add />} disabled>
                Add medication or vaccine
              </Button>
            </span>
          </Tooltip>
        )}
      </AdminHeaderActionSlot>
      <TableContainer>
        <Grid container direction="row" justifyContent="start" alignItems="center" marginTop={1}>
          <Grid item xs={6}>
            <TextField
              id="outlined-basic"
              label="Search by name"
              variant="outlined"
              onChange={handleChangeSearchText}
              value={searchText}
              InputProps={{ endAdornment: <SearchIcon /> }}
              sx={{ width: '100%', paddingRight: 2 }}
            />
          </Grid>
          <Grid item xs={2} sx={{ paddingRight: 2 }}>
            <TextField select label="Type" value={typeFilter} onChange={handleChangeTypeFilter} fullWidth>
              <MenuItem value="all">All types</MenuItem>
              <MenuItem value="medication">Medications</MenuItem>
              <MenuItem value="vaccine">Vaccines</MenuItem>
            </TextField>
          </Grid>
          <Grid item xs={2}>
            <TextField select label="Status" value={statusFilter} onChange={handleChangeStatusFilter} fullWidth>
              <MenuItem value="all">All statuses</MenuItem>
              <MenuItem value="active">Active</MenuItem>
              <MenuItem value="inactive">Inactive</MenuItem>
            </TextField>
          </Grid>
          <Grid item xs={2}>
            {medications === undefined && (
              <Box sx={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
                <Loading />
              </Box>
            )}
          </Grid>
        </Grid>

        <Table sx={{ minWidth: 650 }} aria-label="medicationsTable">
          <TableHead>
            <TableRow sx={{ '& .MuiTableCell-head': { fontWeight: 'bold', textAlign: 'left' } }}>
              <TableCell sx={{ width: '40%' }}>Name</TableCell>
              <TableCell sx={{ width: '15%' }}>Type</TableCell>
              <TableCell sx={{ width: '15%' }}>Status</TableCell>
              {isAdmin && <TableCell sx={{ width: '30%' }}>Actions</TableCell>}
            </TableRow>
          </TableHead>

          <TableBody>
            {pageMedications.map((medication) => {
              const name = medication.identifier?.find(
                (identifier) => identifier.system === MEDICATION_IDENTIFIER_NAME_SYSTEM
              )?.value;
              const status = medication.status ?? 'active';
              const isActive = status === 'active';

              return (
                <TableRow key={medication.id} sx={{ '& .MuiTableCell-body': { textAlign: 'left' } }}>
                  <TableCell>
                    <Link
                      to={`/admin/medication/${medication.id}`}
                      style={{
                        display: 'contents',
                        color: theme.palette.primary.main,
                      }}
                    >
                      {name}
                    </Link>
                  </TableCell>
                  <TableCell>{getCatalogMedicationType(medication) === 'vaccine' ? 'Vaccine' : 'Medication'}</TableCell>
                  <TableCell>
                    <Chip
                      label={capitalize(status)}
                      sx={{
                        backgroundColor: isActive
                          ? otherColors.employeeActiveChip
                          : otherColors.employeeDeactivatedChip,
                        color: isActive ? otherColors.employeeActiveText : otherColors.employeeDeactivatedText,
                        borderRadius: '4px',
                        height: '18px',
                        '& .MuiChip-label': {
                          padding: '0 8px',
                          lineHeight: '18px',
                        },
                        ...theme.typography.subtitle2,
                      }}
                    />
                  </TableCell>
                  {isAdmin && (
                    <TableCell>
                      <Tooltip title={isActive ? 'Deactivate' : 'Activate'}>
                        <IconButton
                          size="small"
                          onClick={() => void handleToggleStatus(medication)}
                          sx={{ color: isActive ? theme.palette.error.main : theme.palette.success.main }}
                        >
                          {isActive ? <BlockIcon fontSize="small" /> : <CheckCircleOutlineIcon fontSize="small" />}
                        </IconButton>
                      </Tooltip>
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>

        <TablePagination
          rowsPerPageOptions={[5, 10, 25, 50]}
          component="div"
          count={filteredMedications.length}
          rowsPerPage={rowsPerPage}
          page={pageNumber}
          onPageChange={handleChangePage}
          onRowsPerPageChange={handleChangeRowsPerPage}
        />
      </TableContainer>
    </Box>
  );
}
