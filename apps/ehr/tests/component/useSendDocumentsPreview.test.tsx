import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';
import { GetDocumentPacketPreviewOutput } from 'utils/lib/types/api/document-packet.types';
import { describe, expect, it, vi } from 'vitest';

const mockFetchPreview = vi.fn();
vi.mock('../../src/features/send-documents/api/documentPacketApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/features/send-documents/api/documentPacketApi')>()),
  fetchDocumentPacketPreview: (...args: unknown[]) => mockFetchPreview(...args),
}));
vi.mock('../../src/features/visits/shared/hooks/useOystehrAPIClient', () => ({ useOystehrAPIClient: () => ({}) }));
vi.mock('../../src/features/send-documents/hooks/useDocumentPacketStatus', () => ({
  useDocumentPacketStatuses: () => [],
}));
vi.mock('../../src/features/send-documents/hooks/useSendDocumentPacket', () => ({
  useSendDocumentPacket: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

import { DOCUMENT_PACKET_PREVIEW_QUERY_KEY } from '../../src/features/send-documents/hooks/useDocumentPacketPreview';
import { useSendDocuments } from '../../src/features/send-documents/hooks/useSendDocuments';

const previewFaxingTo = (faxNumber: string): GetDocumentPacketPreviewOutput => ({
  documents: [],
  recipient: { faxNumber },
  hasSavedPcp: true,
});

describe('useSendDocuments preview', () => {
  it('loads a fresh preview each time the dialog opens, so the form is never seeded from the last one', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }): JSX.Element => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useSendDocuments({ type: 'referral', referralId: 'referral-1' }), { wrapper });

    mockFetchPreview.mockResolvedValueOnce(previewFaxingTo('2125550001'));
    act(() => result.current.open());
    await waitFor(() => expect(result.current.preview?.recipient?.faxNumber).toBe('2125550001'));

    act(() => result.current.close());
    // The recipient is changed and saved while the dialog is closed.
    mockFetchPreview.mockResolvedValueOnce(previewFaxingTo('2125550002'));
    await waitFor(() =>
      expect(queryClient.getQueryCache().find({ queryKey: [DOCUMENT_PACKET_PREVIEW_QUERY_KEY] })?.state.data).toBe(
        undefined
      )
    );
    act(() => result.current.open());

    expect(result.current.preview).toBeUndefined();
    expect(result.current.isLoadingPreview).toBe(true);
    await waitFor(() => expect(result.current.preview?.recipient?.faxNumber).toBe('2125550002'));
  });

  it("prefills a patient-level send with the patient's PCP, without giving it a document checklist", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }): JSX.Element => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const pcp = { name: 'Olivia Green', organization: 'Green Family Practice', faxNumber: '2125551234' };
    mockFetchPreview.mockResolvedValueOnce({
      documents: [],
      pcp,
      hasSavedPcp: true,
      senderFaxNumber: '+12125550000',
    } satisfies GetDocumentPacketPreviewOutput);
    const { result } = renderHook(
      () => useSendDocuments({ type: 'visits', patientId: 'patient-1', appointmentIds: ['appointment-1'] }),
      { wrapper }
    );

    act(() => result.current.open());
    // The form seeds itself once, so it is held back until the PCP has arrived.
    expect(result.current.isLoadingPreview).toBe(true);
    await waitFor(() => expect(result.current.recipientPrefill).toEqual(pcp));

    expect(mockFetchPreview).toHaveBeenLastCalledWith(expect.anything(), { patientId: 'patient-1' });
    expect(result.current.isLoadingPreview).toBe(false);
    expect(result.current.preview).toBeUndefined();
    expect(result.current.senderFaxNumber).toBe('+12125550000');
  });

  it('still opens a patient-level send, with a blank recipient, when the PCP cannot be loaded', async () => {
    // The app's client retries by default; the PCP lookup must not, or the form waits out every retry.
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }): JSX.Element => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    mockFetchPreview.mockClear();
    mockFetchPreview.mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(
      () => useSendDocuments({ type: 'document', patientId: 'patient-1', documentReferenceId: 'document-1' }),
      { wrapper }
    );

    act(() => result.current.open());
    await waitFor(() => expect(result.current.isLoadingPreview).toBe(false));

    expect(mockFetchPreview).toHaveBeenCalledTimes(1);
    expect(result.current.previewError).toBe(false);
    expect(result.current.recipientPrefill).toBeUndefined();
  });
});
