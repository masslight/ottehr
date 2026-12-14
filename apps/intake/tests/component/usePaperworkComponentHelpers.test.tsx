import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { ReactNode } from 'react';
import { GetInsuranceCardSuggestionsResponse } from 'utils/lib/types/api/get-insurance-card-suggestions.types';
import { InsuranceCardExtractionFields } from 'utils/lib/types/data/documents';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../../src/api/ottehrApi';
import { usePaperworkComponentHelpers } from '../../src/hooks/usePaperworkComponentHelpers';

vi.mock('../../src/api/ottehrApi', () => ({ default: { getInsuranceCardSuggestions: vi.fn() } }));
vi.mock('../../src/hooks/useUCZambdaClient', () => ({ useUCZambdaClient: () => ({}) }));
vi.mock('../../src/telemed/utils/getOystehrAPI', () => ({ useOystehrAPIClient: () => ({}) }));

const emptyFields: InsuranceCardExtractionFields = {
  payer: null,
  memberFirstName: null,
  memberMiddleName: null,
  memberLastName: null,
  memberId: null,
  groupNumber: null,
  payerId: null,
  rxBin: null,
  rxPcn: null,
  rxGroup: null,
  insuranceType: null,
  effectiveDate: null,
};
const card = (fields: Partial<InsuranceCardExtractionFields>): GetInsuranceCardSuggestionsResponse => ({
  isInsuranceCard: true,
  readable: true,
  fields: { ...emptyFields, ...fields },
});

const FRONT = card({ payer: 'TRICARE', memberFirstName: 'MARIAH' });
const BACK = card({ memberId: '98765432101' });
const KEY = ['insurance-card-suggestions', 'appt-1', 1];
const input = (cardSlot: string): { appointmentID: string; fileURL: string; cardSlot: string } => ({
  appointmentID: 'appt-1',
  fileURL: `https://z3/${cardSlot}.jpg`,
  cardSlot,
});

const setup = (): { queryClient: QueryClient; helpers: ReturnType<typeof usePaperworkComponentHelpers> } => {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }): JSX.Element => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => usePaperworkComponentHelpers(), { wrapper });
  return { queryClient, helpers: result.current };
};

const mockedApi = vi.mocked(api.getInsuranceCardSuggestions);

describe('usePaperworkComponentHelpers insurance card suggestions', () => {
  beforeEach(() => {
    mockedApi.mockReset();
  });

  it("does not merge a cleared back image's member ID into a later front upload", async () => {
    const { queryClient, helpers } = setup();
    mockedApi.mockResolvedValueOnce(FRONT).mockResolvedValueOnce(BACK);
    await act(() => helpers.getInsuranceCardSuggestions!(input('insurance-card-front')));
    await act(() => helpers.getInsuranceCardSuggestions!(input('insurance-card-back')));
    expect(queryClient.getQueryData<GetInsuranceCardSuggestionsResponse>(KEY)?.fields?.memberId).toBe('98765432101');

    act(() => helpers.clearInsuranceCardSuggestions!({ appointmentID: 'appt-1', cardSlot: 'insurance-card-back' }));
    expect(queryClient.getQueryData<GetInsuranceCardSuggestionsResponse>(KEY)?.fields).toMatchObject({
      memberFirstName: 'MARIAH',
      memberId: null,
    });

    mockedApi.mockResolvedValueOnce(FRONT);
    await act(() => helpers.getInsuranceCardSuggestions!(input('insurance-card-front')));
    expect(queryClient.getQueryData<GetInsuranceCardSuggestionsResponse>(KEY)?.fields?.memberId).toBeNull();
  });

  it('ignores an OCR response that resolves after its image was cleared', async () => {
    const { queryClient, helpers } = setup();
    let resolveBack!: (value: GetInsuranceCardSuggestionsResponse) => void;
    mockedApi.mockResolvedValueOnce(FRONT).mockReturnValueOnce(
      new Promise<GetInsuranceCardSuggestionsResponse>((resolve) => {
        resolveBack = resolve;
      })
    );
    await act(() => helpers.getInsuranceCardSuggestions!(input('insurance-card-front')));
    const pendingBack = helpers.getInsuranceCardSuggestions!(input('insurance-card-back'));

    act(() => helpers.clearInsuranceCardSuggestions!({ appointmentID: 'appt-1', cardSlot: 'insurance-card-back' }));
    await act(async () => {
      resolveBack(BACK);
      await pendingBack;
    });

    expect(queryClient.getQueryData<GetInsuranceCardSuggestionsResponse>(KEY)?.fields).toMatchObject({
      memberFirstName: 'MARIAH',
      memberId: null,
    });
  });

  it('ignores an older upload of a slot that resolves after a newer upload of the same slot', async () => {
    const { queryClient, helpers } = setup();
    let resolveOld!: (value: GetInsuranceCardSuggestionsResponse) => void;
    mockedApi
      .mockReturnValueOnce(
        new Promise<GetInsuranceCardSuggestionsResponse>((resolve) => {
          resolveOld = resolve;
        })
      )
      .mockResolvedValueOnce(card({ memberId: '11111111111' }));
    const oldUpload = helpers.getInsuranceCardSuggestions!(input('insurance-card-back'));
    await act(() => helpers.getInsuranceCardSuggestions!(input('insurance-card-back')));
    await act(async () => {
      resolveOld(BACK);
      await oldUpload;
    });
    expect(queryClient.getQueryData<GetInsuranceCardSuggestionsResponse>(KEY)?.fields?.memberId).toBe('11111111111');
  });
});
