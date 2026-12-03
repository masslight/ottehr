import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactElement, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { AddedClaimFilter, ClaimFilterBuilder } from '../../src/components/ClaimFilterBuilder';

// A page-like owner: the builder is controlled, so the harness holds the filters.
function Harness(): ReactElement {
  const [filters, setFilters] = useState<AddedClaimFilter[]>([]);
  return <ClaimFilterBuilder filters={filters} onChange={setFilters} optionsByKey={{ tags: ['urgent', 'on-hold'] }} />;
}

describe('ClaimFilterBuilder', () => {
  it('adds a filter found by typing in the picker and shows its condition and values on a chip', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Add filter' }));
    await user.type(screen.getByPlaceholderText('Search filter types...'), 'tag');
    // Only matching types stay listed.
    expect(screen.queryByText('Claim Balance')).not.toBeInTheDocument();
    await user.click(screen.getByText('Tags'));

    // The editor opens with the first condition preselected; pick a value from the options.
    const values = await screen.findByLabelText('Values');
    await user.type(values, 'urg');
    await user.click(await screen.findByRole('option', { name: 'urgent' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));

    expect(screen.getByText('Tags includes any of urgent')).toBeInTheDocument();
  });

  it('supports several instances of one filter type with different conditions', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    // Tags include urgent.
    await user.click(screen.getByRole('button', { name: 'Add filter' }));
    await user.click(screen.getByText('Tags'));
    await user.type(await screen.findByLabelText('Values'), 'urgent{Enter}');
    await user.click(screen.getByRole('button', { name: 'Done' }));

    // A second Tags filter that excludes instead.
    await user.click(screen.getByRole('button', { name: 'Add filter' }));
    await user.click(screen.getByText('Tags'));
    await user.click(await screen.findByLabelText('Condition'));
    await user.click(await screen.findByRole('option', { name: 'does not include' }));
    await user.type(screen.getByLabelText('Values'), 'on-hold{Enter}');
    await user.click(screen.getByRole('button', { name: 'Done' }));

    expect(screen.getByText('Tags includes any of urgent')).toBeInTheDocument();
    expect(screen.getByText('Tags does not include on-hold')).toBeInTheDocument();
  });

  it('builds comparison expressions for balance filters and removes a filter from its editor', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Add filter' }));
    await user.type(screen.getByPlaceholderText('Search filter types...'), 'allowed');
    await user.click(screen.getByText('Allowed'));

    await user.click(await screen.findByLabelText('Condition'));
    await user.click(await screen.findByRole('option', { name: '≥' }));
    await user.type(screen.getByLabelText('Amount'), '100');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByText('Allowed ≥ $100')).toBeInTheDocument();

    // Reopen the chip's editor and remove the filter.
    await user.click(screen.getByText('Allowed ≥ $100'));
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(screen.queryByText('Allowed ≥ $100')).not.toBeInTheDocument();
  });

  it('deletes a filter straight from its chip', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Add filter' }));
    await user.click(screen.getByText('CPT/HCPCS Code'));
    await user.type(await screen.findByLabelText('Values'), '99213{Enter}');
    await user.click(screen.getByRole('button', { name: 'Done' }));

    const chip = screen.getByText('CPT/HCPCS Code includes any of 99213').closest('.MuiChip-root') as HTMLElement;
    await user.click(within(chip).getByTestId('CancelIcon'));
    expect(screen.queryByText('CPT/HCPCS Code includes any of 99213')).not.toBeInTheDocument();
  });
});
