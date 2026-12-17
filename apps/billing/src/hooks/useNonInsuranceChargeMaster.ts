import { useEffect, useState } from 'react';
import { getApiError } from 'utils/lib/helpers/oystehrApi';
import { BillingChargeItemDefinition } from 'utils/lib/types/data/billing/billing.types';
import { getChargeItemDefinition, searchChargeItemDefinitions } from '../api/api';
import { useApiClients } from './useAppClients';

const PAGE_SIZE = 100;

/** The charge master marked as the default for non-insurance payers; null when none is. */
export function useNonInsuranceChargeMaster(): {
  chargeMaster: BillingChargeItemDefinition | null;
  loading: boolean;
  error: string | null;
} {
  const { oystehrZambda } = useApiClients();
  const [chargeMaster, setChargeMaster] = useState<BillingChargeItemDefinition | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!oystehrZambda) return;
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        let found: string | undefined;
        for (let offset = 0, total = 1; !found && offset < total; offset += PAGE_SIZE) {
          const page = await searchChargeItemDefinitions(oystehrZambda, {
            type: 'charge-master',
            offset,
            pageSize: PAGE_SIZE,
          });
          total = page.total;
          found = page.items.find((item) => item.default === 'non-insurance' && item.status === 'active')?.id;
        }
        const result = found
          ? await getChargeItemDefinition(oystehrZambda, { type: 'charge-master', chargeItemDefinitionId: found })
          : null;
        if (!cancelled) setChargeMaster(result);
      } catch (err) {
        if (!cancelled) setError(getApiError({ error: err, defaultError: 'Failed to load services' }));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [oystehrZambda]);

  return { chargeMaster, loading, error };
}
