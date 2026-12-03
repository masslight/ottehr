import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PatientIdMeta } from '../../src/components/PatientIdMeta';

vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));

describe('PatientIdMeta', () => {
  afterEach(cleanup);

  it('shows the friendly ID, and both IDs with copy buttons on hover', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<PatientIdMeta friendlyId="PID-42" uuid="patient-uuid-1" />);

    expect(screen.getByText('PID-42')).toBeInTheDocument();
    expect(screen.queryByText('patient-uuid-1')).not.toBeInTheDocument();

    fireEvent.mouseOver(screen.getByLabelText('Patient identifiers'));
    const copyUuid = await screen.findByRole('button', { name: 'Copy Patient UUID' });
    expect(screen.getByRole('button', { name: 'Copy Patient PID' })).toBeInTheDocument();

    fireEvent.click(copyUuid);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('patient-uuid-1'));
  });

  it('falls back to a copyable UUID when there is no friendly ID', () => {
    render(<PatientIdMeta friendlyId="" uuid="patient-uuid-1" />);

    expect(screen.getByText('patient-uuid-1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy Patient UUID' })).toBeInTheDocument();
  });
});
