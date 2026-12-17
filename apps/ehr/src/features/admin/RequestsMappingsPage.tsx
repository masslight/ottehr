import {
  Autocomplete,
  Box,
  Checkbox,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { ChargeItemDefinition } from 'fhir/r4b';
import { ReactElement, useMemo, useState } from 'react';
import { FEATURE_FLAGS } from 'src/constants/feature-flags';
import { EXAMPLE_CHARGE_MASTER, REQUESTABLE_SERVICES } from 'src/features/visits/requested/requestedVisits';
import {
  EMPTY_MAPPING,
  MappedPick,
  ServiceMapping,
  useRequestMappingsStore,
} from 'src/features/visits/requested/requestMappings';
import { useGetCreateInHouseLabResources } from 'src/features/visits/shared/stores/appointment/appointment.queries';
import {
  useMergedInHouseMedicationQuickPicks,
  useMergedProcedureQuickPicks,
  useMergedRadiologyQuickPicks,
} from 'src/hooks/useMergedQuickPicks';
import { useListChargeMastersQuery } from 'src/rcm/state/charge-masters/charge-master.queries';
import { useEmployersQuery } from 'src/rcm/state/employers/employers.queries';
import { CPT_CODE_SYSTEM, CPT_MODIFIER_EXTENSION_URL } from 'utils/lib/fhir/constants';

type PickOption = MappedPick & { group?: string };

const toOptions = (quickPicks: { id?: string; name: string }[], group?: string): PickOption[] =>
  quickPicks.flatMap(({ id, name }) => (id ? [{ id, name, group }] : []));

interface ServiceOption {
  id: string;
  code: string;
  display: string;
}

interface ChargeMasterOption {
  id: string;
  name: string;
  group: 'Employer charge masters' | 'Other charge masters';
  services: ServiceOption[];
}

const EXAMPLE_OPTION: ChargeMasterOption = {
  ...EXAMPLE_CHARGE_MASTER,
  group: 'Employer charge masters',
  services: REQUESTABLE_SERVICES,
};

const getServices = (chargeMaster: ChargeItemDefinition): ServiceOption[] => {
  const services = new Map<string, ServiceOption>();
  chargeMaster.propertyGroup?.forEach(({ priceComponent }) => {
    const price = priceComponent?.[0];
    const coding = price?.code?.coding?.find(({ system }) => system === CPT_CODE_SYSTEM);
    if (!coding?.code) return;
    const modifier = price?.extension?.find(({ url }) => url === CPT_MODIFIER_EXTENSION_URL)?.valueCode;
    const code = modifier ? `${coding.code}-${modifier}` : coding.code;
    services.set(code, { id: code, code, display: coding.display ?? '' });
  });
  return [...services.values()];
};

/** The active charge masters, employers' first. */
const useChargeMasterOptions = (): { chargeMasters: ChargeMasterOption[]; loading: boolean } => {
  const { data: chargeMasters, isLoading } = useListChargeMastersQuery();
  // With custom organizations on, employers are kept in the billing app and not linked to these charge masters.
  const { data: employers } = useEmployersQuery({ enabled: !FEATURE_FLAGS.CUSTOM_ORGANIZATIONS_ENABLED });

  return useMemo(() => {
    const employerReferences = new Set(employers?.map(({ id }) => `Organization/${id}`));
    const options = (chargeMasters ?? [])
      .filter(({ status }) => status === 'active')
      .map((chargeMaster): ChargeMasterOption => {
        const isEmployers = chargeMaster.useContext?.some(
          ({ valueReference }) => valueReference?.reference && employerReferences.has(valueReference.reference)
        );
        return {
          id: chargeMaster.id!,
          name: chargeMaster.title ?? 'Untitled charge master',
          group: isEmployers ? 'Employer charge masters' : 'Other charge masters',
          services: getServices(chargeMaster),
        };
      })
      .sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
    return { chargeMasters: [EXAMPLE_OPTION, ...options], loading: isLoading };
  }, [chargeMasters, employers, isLoading]);
};

const ROWS_PER_PAGE = 25;

const COLUMNS: { type: keyof ServiceMapping; label: string }[] = [
  { type: 'tests', label: 'Tests' },
  { type: 'medications', label: 'Medications' },
  { type: 'procedures', label: 'Procedures' },
];

export default function RequestsMappingsPage(): ReactElement {
  const { mappingsByChargeMaster, setPicks } = useRequestMappingsStore();
  const { chargeMasters, loading: chargeMastersLoading } = useChargeMasterOptions();
  const [chargeMasterId, setChargeMasterId] = useState(EXAMPLE_CHARGE_MASTER.id);
  const [searchText, setSearchText] = useState('');
  const [page, setPage] = useState(0);
  const chargeMaster = chargeMasters.find(({ id }) => id === chargeMasterId) ?? EXAMPLE_OPTION;
  const mappings = mappingsByChargeMaster[chargeMaster.id] ?? {};
  const services = chargeMaster.services.filter(({ code, display }) =>
    `${code} ${display}`.toLowerCase().includes(searchText.trim().toLowerCase())
  );
  const { data: labResources, isLoading: labsLoading } = useGetCreateInHouseLabResources({});
  const { quickPicks: radiology, loading: radiologyLoading } = useMergedRadiologyQuickPicks();
  const { quickPicks: medications, loading: medicationsLoading } = useMergedInHouseMedicationQuickPicks();
  const { quickPicks: procedures, loading: proceduresLoading } = useMergedProcedureQuickPicks();

  const options = useMemo<Record<keyof ServiceMapping, PickOption[]>>(
    () => ({
      tests: [
        ...toOptions(
          (labResources?.labs ?? []).map(({ adUrl, name }) => ({ id: adUrl, name })),
          'In-House Labs'
        ),
        ...toOptions(radiology, 'Radiology'),
      ],
      medications: toOptions(medications),
      procedures: toOptions(procedures),
    }),
    [labResources, radiology, medications, procedures]
  );
  const loading: Record<keyof ServiceMapping, boolean> = {
    tests: labsLoading || radiologyLoading,
    medications: medicationsLoading,
    procedures: proceduresLoading,
  };

  return (
    <Box>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Choose what each requested service adds to the visit when the patient arrives. Each charge master has its own
        mappings. A service with nothing selected is added under its own name.
      </Typography>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }}>
        <Autocomplete
          disableClearable
          fullWidth
          options={chargeMasters}
          loading={chargeMastersLoading}
          value={chargeMaster}
          onChange={(_event, option) => {
            setChargeMasterId(option.id);
            setSearchText('');
            setPage(0);
          }}
          groupBy={(option) => option.group}
          getOptionLabel={(option) => option.name}
          getOptionKey={(option) => option.id}
          isOptionEqualToValue={(option, value) => option.id === value.id}
          renderInput={(params) => <TextField {...params} label="Charge Master" />}
        />
        <TextField
          fullWidth
          label="Search services"
          value={searchText}
          onChange={(event) => {
            setSearchText(event.target.value);
            setPage(0);
          }}
        />
      </Stack>
      <TableContainer component={Paper}>
        <Table sx={{ minWidth: 1100 }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ width: '24%', fontWeight: 'bold' }}>Requested Service</TableCell>
              {COLUMNS.map(({ type, label }) => (
                <TableCell key={type} sx={{ fontWeight: 'bold' }}>
                  {label}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {services.slice(page * ROWS_PER_PAGE, (page + 1) * ROWS_PER_PAGE).map((service) => (
              <TableRow key={service.id}>
                <TableCell>
                  <Typography variant="body2" fontWeight={500}>
                    {service.code}
                  </Typography>
                  <Typography variant="body2">{service.display}</Typography>
                </TableCell>
                {COLUMNS.map(({ type, label }) => {
                  const selected = (mappings[service.id] ?? EMPTY_MAPPING)[type];
                  return (
                    <TableCell key={type} sx={{ width: '25%' }}>
                      <Autocomplete<PickOption, true>
                        multiple
                        disableCloseOnSelect
                        size="small"
                        options={options[type]}
                        loading={loading[type]}
                        value={selected}
                        onChange={(_event, picks) =>
                          setPicks(
                            chargeMaster.id,
                            service.id,
                            type,
                            picks.map(({ id, name }) => ({ id, name }))
                          )
                        }
                        groupBy={type === 'tests' ? (option) => option.group ?? '' : undefined}
                        getOptionLabel={(option) => option.name}
                        getOptionKey={(option) => option.id}
                        isOptionEqualToValue={(option, value) => option.id === value.id}
                        renderOption={({ key, ...props }, option, { selected: isSelected }) => (
                          <li key={key} {...props}>
                            <Checkbox size="small" checked={isSelected} sx={{ mr: 1, p: 0 }} />
                            {option.name}
                          </li>
                        )}
                        renderInput={(params) => (
                          <TextField
                            {...params}
                            placeholder={selected.length === 0 ? `Select ${label.toLowerCase()}` : undefined}
                            inputProps={{ ...params.inputProps, 'aria-label': `${label} for ${service.display}` }}
                          />
                        )}
                      />
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
            {services.length === 0 && (
              <TableRow>
                <TableCell colSpan={COLUMNS.length + 1} align="center">
                  <Typography variant="body2" color="text.secondary">
                    No services found
                  </Typography>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        {services.length > ROWS_PER_PAGE && (
          <TablePagination
            component="div"
            count={services.length}
            page={page}
            rowsPerPage={ROWS_PER_PAGE}
            rowsPerPageOptions={[ROWS_PER_PAGE]}
            onPageChange={(_event, newPage) => setPage(newPage)}
          />
        )}
      </TableContainer>
    </Box>
  );
}
