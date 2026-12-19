import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReactNode } from 'react';
import { adminUpdateEligibilityConfig, getEligibilityConfig } from 'src/api/api';
import EligibilityConfigAdminPage from 'src/features/admin/eligibility-config/EligibilityConfigAdminPage';
import { CopayWidget } from 'src/features/visits/shared/components/patient/CopayWidget';
import { useApiClients } from 'src/hooks/useAppClients';
import { CopayBenefit } from 'utils/lib/types/data/telemed/eligibility.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('src/api/api', () => ({
  getEligibilityConfig: vi.fn(),
  adminUpdateEligibilityConfig: vi.fn(),
}));

vi.mock('src/hooks/useAppClients', () => ({
  useApiClients: vi.fn(),
}));

vi.mock('notistack', () => ({
  enqueueSnackbar: vi.fn(),
}));

const renderWithQueryClient = (ui: ReactNode): void => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
};

const copay = (code: string, description: string, amountInUSD: number, inNetwork = true): CopayBenefit => ({
  code,
  description,
  amountInUSD,
  percentage: 0,
  coverageCode: 'B',
  coverageDescription: 'Co-Payment',
  periodCode: '27',
  periodDescription: 'Visit',
  levelCode: 'IND',
  levelDescription: 'Individual',
  inNetwork,
});

const rowTexts = (container: HTMLElement): string[] =>
  within(container)
    .getAllByText(/\/ Visit$/)
    .map((amount) => amount.parentElement!.parentElement!.textContent!);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useApiClients).mockReturnValue({ oystehrZambda: {} } as any);
});

describe('CopayWidget', () => {
  it('shows only the configured service types, primary first, named by service type', async () => {
    vi.mocked(getEligibilityConfig).mockResolvedValue({ shortListCodes: ['98', 'UC'], primaryCode: 'UC' });
    renderWithQueryClient(
      <CopayWidget
        copay={[
          copay('98', 'Copay', 15),
          copay('33', 'Copay', 20),
          copay('UC', 'Copay', 35),
          copay('UC', 'Copay', 50, false),
        ]}
      />
    );

    await screen.findByText('$35 / Visit');
    expect(screen.queryByText('$20 / Visit')).toBeNull();
    expect(rowTexts(document.body)).toEqual([
      'Urgent CareCo-Pay$35 / Visit',
      'Professional (Physician) Visit - OfficeCo-Pay$15 / Visit',
      'Urgent CareCo-Pay$50 / Visit',
    ]);
  });
});

describe('EligibilityConfigAdminPage', () => {
  const checkbox = (description: string): HTMLInputElement =>
    screen.getByRole('checkbox', { name: `Show ${description}` }) as HTMLInputElement;
  const radio = (description: string): HTMLInputElement =>
    screen.getByRole('radio', { name: `Make ${description} primary` }) as HTMLInputElement;
  const saveButton = (): HTMLButtonElement => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;

  beforeEach(() => {
    vi.mocked(getEligibilityConfig).mockImplementation(async () => ({ shortListCodes: ['UC'], primaryCode: 'UC' }));
    vi.mocked(adminUpdateEligibilityConfig).mockImplementation(async (_, saved) => {
      vi.mocked(getEligibilityConfig).mockResolvedValue(saved);
    });
  });

  it('saves the selected service types and primary', async () => {
    renderWithQueryClient(<EligibilityConfigAdminPage />);
    await screen.findByText('1 of 3 selected.');
    expect(saveButton().disabled).toBe(true);

    fireEvent.click(checkbox('Professional (Physician) Visit - Office'));
    fireEvent.click(radio('Professional (Physician) Visit - Office'));

    expect(screen.getByText('You have unsaved changes.')).toBeTruthy();
    fireEvent.click(saveButton());

    await waitFor(() =>
      expect(adminUpdateEligibilityConfig).toHaveBeenCalledWith(expect.anything(), {
        shortListCodes: ['98', 'UC'],
        primaryCode: '98',
      })
    );
    await waitFor(() => expect(saveButton().disabled).toBe(true));
    expect(screen.queryByText('You have unsaved changes.')).toBeNull();
    expect(radio('Professional (Physician) Visit - Office').checked).toBe(true);
  });

  it('takes a config saved elsewhere when there are no unsaved edits', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <EligibilityConfigAdminPage />
      </QueryClientProvider>
    );
    await screen.findByText('1 of 3 selected.');

    await act(async () => {
      queryClient.setQueryData(['eligibility-config'], { shortListCodes: ['98', 'UC'], primaryCode: '98' });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByText('2 of 3 selected.')).toBeTruthy();
    expect(radio('Professional (Physician) Visit - Office').checked).toBe(true);
    expect(screen.queryByText('You have unsaved changes.')).toBeNull();
  });

  it('keeps unsaved edits when another save arrives in the background', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <EligibilityConfigAdminPage />
      </QueryClientProvider>
    );
    await screen.findByText('1 of 3 selected.');

    fireEvent.click(checkbox('Surgical'));
    await act(async () => {
      queryClient.setQueryData(['eligibility-config'], { shortListCodes: ['98'], primaryCode: '98' });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByText('2 of 3 selected.')).toBeTruthy();
  });

  it('says when a search matches nothing beyond the selection', async () => {
    renderWithQueryClient(<EligibilityConfigAdminPage />);
    await screen.findByText('1 of 3 selected.');

    const search = screen.getByLabelText('Search by code or description');

    fireEvent.change(search, { target: { value: ' zzz ' } });
    expect(screen.getByText('No other service types match “zzz”.')).toBeTruthy();

    fireEvent.change(search, { target: { value: 'urgent' } });
    expect(screen.getByText('No other service types match “urgent”.')).toBeTruthy();
    expect(checkbox('Urgent Care').checked).toBe(true);

    fireEvent.click(checkbox('Urgent Care'));
    expect(screen.queryByText(/service types match/)).toBeNull();
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByText('No service types match “zzz”.')).toBeTruthy();
  });

  it('blocks a fourth service type', async () => {
    renderWithQueryClient(<EligibilityConfigAdminPage />);
    await screen.findByText('1 of 3 selected.');

    fireEvent.click(checkbox('Medical Care'));
    fireEvent.click(checkbox('Surgical'));

    expect(screen.getByText('3 of 3 selected.')).toBeTruthy();
    expect(checkbox('Consultation').disabled).toBe(true);
  });

  it('moves the primary to a remaining service type and cannot save an empty list', async () => {
    renderWithQueryClient(<EligibilityConfigAdminPage />);
    await screen.findByText('1 of 3 selected.');

    fireEvent.click(checkbox('Surgical'));
    expect(radio('Surgical').name).toBe(radio('Urgent Care').name);
    fireEvent.click(checkbox('Urgent Care'));
    expect(radio('Surgical').checked).toBe(true);

    fireEvent.click(checkbox('Surgical'));
    expect(screen.getByText('Select at least one service type.')).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });
});
