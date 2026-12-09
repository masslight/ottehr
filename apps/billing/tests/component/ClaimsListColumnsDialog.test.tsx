import { fireEvent, render, screen, within } from '@testing-library/react';
import { ClaimsListColumnVisibility } from 'utils/lib/types/data/billing/claims-list-columns';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaimsListColumnsDialog } from '../../src/components/ClaimsListColumnsDialog';

const onApply = vi.fn();
const onClose = vi.fn();

const renderDialog = (visibility: ClaimsListColumnVisibility = {}): void => {
  render(<ClaimsListColumnsDialog visibility={visibility} onApply={onApply} onClose={onClose} />);
};

const column = (name: string | RegExp): HTMLElement => screen.getByRole('checkbox', { name });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ClaimsListColumnsDialog', () => {
  it("starts from the list's current columns, grouped by what they describe", () => {
    renderDialog({ claimId: true, payerId: false });

    expect(column('Claim ID')).toBeChecked();
    expect(column('Payer ID')).not.toBeChecked();
    expect(column('Billed')).toBeChecked();
    expect(column('Member ID')).not.toBeChecked();
    expect(within(screen.getByRole('group', { name: 'Payer' })).getByRole('checkbox', { name: 'Payer ID' })).toBe(
      column('Payer ID')
    );
  });

  it('keeps the patient name, which identifies the claim, always shown', () => {
    renderDialog({ patientName: false });

    expect(column(/Patient Name/)).toBeChecked();
    expect(column(/Patient Name/)).toBeDisabled();
  });

  it('hands back only the choices that differ from the defaults', () => {
    renderDialog();

    fireEvent.click(column('Claim ID'));
    fireEvent.click(column('Payer ID'));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(onApply).toHaveBeenCalledWith({ claimId: true, payerId: false });
  });

  it('shows or hides a whole group at once', () => {
    renderDialog();
    const amounts = within(screen.getByRole('group', { name: 'Amounts' }));
    const groupBox = amounts.getByRole('checkbox', { name: 'All Amounts columns' });

    // Write-offs starts hidden, so the group is only partly shown.
    expect(groupBox).toHaveAttribute('data-indeterminate', 'true');
    fireEvent.click(groupBox);
    expect(amounts.getByRole('checkbox', { name: 'Write-offs' })).toBeChecked();

    fireEvent.click(groupBox);
    expect(amounts.getByRole('checkbox', { name: 'Billed' })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(onApply).toHaveBeenCalledWith({
      billed: false,
      allowed: false,
      insurancePaid: false,
      patientResp: false,
      patientPaid: false,
      claimBalance: false,
    });
  });

  it('finds a column by part of its name', () => {
    renderDialog();

    fireEvent.change(screen.getByRole('textbox', { name: 'Find a column' }), { target: { value: 'paid' } });

    expect(column('Insurance Paid')).toBeInTheDocument();
    expect(column('Patient Paid Status')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Billed' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Payer' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox', { name: 'Find a column' }), { target: { value: 'nothing like it' } });
    expect(screen.getByText(/No columns match/)).toBeInTheDocument();
  });

  it("a group's checkbox covers the whole group while a search narrows the list", () => {
    renderDialog();

    fireEvent.change(screen.getByRole('textbox', { name: 'Find a column' }), { target: { value: 'paid' } });
    const amounts = within(screen.getByRole('group', { name: 'Amounts' }));
    expect(amounts.getByText('6 of 7')).toBeInTheDocument();

    fireEvent.click(amounts.getByRole('checkbox', { name: 'All Amounts columns' }));
    fireEvent.click(amounts.getByRole('checkbox', { name: 'All Amounts columns' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(onApply).toHaveBeenCalledWith({
      billed: false,
      allowed: false,
      insurancePaid: false,
      patientResp: false,
      patientPaid: false,
      claimBalance: false,
    });
  });

  it('resets to the default columns', () => {
    renderDialog({ claimId: true, payerId: false });

    fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    expect(column('Claim ID')).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(onApply).toHaveBeenCalledWith({});
  });

  it('changes nothing when cancelled', () => {
    renderDialog();

    fireEvent.click(column('Claim ID'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
  });
});
