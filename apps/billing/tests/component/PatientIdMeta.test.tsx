import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

  it('lets a keyboard user reach the copy buttons and close the popup with Escape', async () => {
    const user = userEvent.setup();
    render(<PatientIdMeta friendlyId="PID-42" uuid="patient-uuid-1" />);
    const trigger = screen.getByRole('button', { name: 'Patient identifiers' });

    await user.tab();
    expect(trigger).toHaveFocus();
    expect(await screen.findByRole('button', { name: 'Copy Patient PID' })).toBeInTheDocument();

    await user.tab();
    expect(screen.getByRole('button', { name: 'Copy Patient PID' })).toHaveFocus();
    await user.tab();
    const copyUuid = screen.getByRole('button', { name: 'Copy Patient UUID' });
    expect(copyUuid).toHaveFocus();
    // A mouse passing over and away doesn't close it while keyboard focus is inside, even after the leave delay.
    fireEvent.mouseOver(trigger);
    fireEvent.mouseLeave(trigger);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    await user.keyboard('{Escape}');
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes once keyboard focus leaves the button and the popup', async () => {
    const user = userEvent.setup();
    render(
      <>
        <PatientIdMeta friendlyId="PID-42" uuid="patient-uuid-1" />
        <button>Next field</button>
      </>
    );
    const trigger = screen.getByRole('button', { name: 'Patient identifiers' });

    await user.tab();
    await user.tab();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Copy Patient UUID' })).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    await user.tab();
    expect(screen.getByRole('button', { name: 'Next field' })).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('falls back to a copyable UUID when there is no friendly ID', () => {
    render(<PatientIdMeta friendlyId="" uuid="patient-uuid-1" />);

    expect(screen.getByText('patient-uuid-1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy Patient UUID' })).toBeInTheDocument();
  });
});
