import { Autocomplete, TextField } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { ReactElement } from 'react';
import { Row } from 'src/components/layout/Row';
import { useApiClients } from 'src/hooks/useAppClients';
import { chooseJson } from 'utils/lib/helpers/oystehrApi';
import { EXAMPLE_TPAS } from 'utils/lib/types/data/billing/example-tpas';
import { ListNonInsuranceOrganizationsResponse } from 'utils/lib/types/data/billing/non-insurance-org.types';
import { create } from 'zustand';

interface TpaOption {
  id: string;
  name: string;
}

const EXAMPLES: TpaOption[] = EXAMPLE_TPAS.map(({ id, name }) => ({ id, name }));

// Prototype-only store: the selection lives in memory, is lost on page reload and is never sent to
// the backend.
const useEmployerTpaStore = create<{ selected: Record<string, TpaOption | null> }>()(() => ({ selected: {} }));

/** Third party administrator handling the employer's billing, picked from the billing app's TPA organizations. */
export function EmployerTpaRow({ ownerId }: { ownerId: string }): ReactElement {
  const { oystehrZambda } = useApiClients();
  const selected = useEmployerTpaStore((state) => state.selected[ownerId] ?? null);

  const { data: stored = [] } = useQuery({
    queryKey: ['tpa-organizations'],
    enabled: !!oystehrZambda,
    queryFn: async (): Promise<TpaOption[]> => {
      const response = await oystehrZambda!.zambda.execute({ id: 'list-non-insurance-organizations', tpaOnly: true });
      const { organizations } = chooseJson<ListNonInsuranceOrganizationsResponse>(response);
      return organizations.map(({ id, name }) => ({ id, name }));
    },
  });

  return (
    <Row label="Third Party Administrator" inputId="employer-tpa">
      <Autocomplete
        fullWidth
        options={[...stored, ...EXAMPLES]}
        getOptionLabel={(option) => option.name}
        getOptionKey={(option) => option.id}
        isOptionEqualToValue={(option, value) => option.id === value.id}
        value={selected}
        onChange={(_, option) =>
          useEmployerTpaStore.setState((state) => ({ selected: { ...state.selected, [ownerId]: option } }))
        }
        renderInput={(params) => (
          <TextField
            {...params}
            variant="standard"
            placeholder="Select"
            inputProps={{ ...params.inputProps, 'aria-label': 'Third Party Administrator' }}
          />
        )}
      />
    </Row>
  );
}
