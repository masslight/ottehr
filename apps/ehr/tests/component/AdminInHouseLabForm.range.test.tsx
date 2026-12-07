import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AdminInHouseLabItemDefinition } from 'utils/lib/types/data/in-house/in-house.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminInHouseLabForm from '../../src/features/visits/telemed/components/admin/in-house-labs/AdminInHouseLabForm';

vi.mock('src/features/visits/shared/stores/appointment/appointment.queries', () => ({
  useGetCPTHCPCSSearch: () => ({ isFetching: false, data: { codes: [] } }),
}));

const GLUCOSE: AdminInHouseLabItemDefinition = {
  name: 'Glucose',
  cptCode: [{ code: '82962', display: 'Glucose' }],
  repeatTest: false,
  components: [
    {
      dataType: 'Quantity',
      componentName: 'Glucose',
      normalRange: { low: 70, high: 140, unit: 'mg/dL', precision: 0 },
      display: { type: 'Numeric', nullOption: false },
    },
  ],
};

const onSubmit = vi.fn();
const save = (): boolean => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
const submittedRange = (): unknown => {
  const component = (onSubmit.mock.calls[0][0] as AdminInHouseLabItemDefinition).components[0];
  return component.dataType === 'Quantity' ? component.normalRange : undefined;
};

describe('AdminInHouseLabForm numeric reference range', () => {
  beforeEach(() => {
    onSubmit.mockClear();
    render(<AdminInHouseLabForm defaultValues={GLUCOSE} formMode="edit" onSubmit={onSubmit} />);
  });

  it('does not mark Low and High as required', () => {
    expect(screen.getByLabelText('Low Range')).not.toBeRequired();
    expect(screen.getByLabelText('High Range')).not.toBeRequired();
  });

  it('saves with both bounds cleared and keeps the unit and decimal places', async () => {
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText('Low Range'));
    await user.clear(screen.getByLabelText('High Range'));
    save();

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(submittedRange()).toEqual({ unit: 'mg/dL', precision: 0 });
  });

  it('will not save with only Low filled in', async () => {
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText('High Range'));
    save();

    await waitFor(() =>
      expect(screen.getByText('Enter both Low and High, or leave both blank for no reference range')).toBeVisible()
    );
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText('High Range')).toBeInvalid();
  });
});
