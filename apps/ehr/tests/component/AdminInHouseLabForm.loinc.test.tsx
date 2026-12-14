import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LOINC_CODE_ERROR_MESSAGE } from 'utils/lib/types/data/in-house/in-house.schema';
import { AdminInHouseLabItemDefinition } from 'utils/lib/types/data/in-house/in-house.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminInHouseLabForm from '../../src/features/visits/telemed/components/admin/in-house-labs/AdminInHouseLabForm';

vi.mock('src/features/visits/shared/stores/appointment/appointment.queries', () => ({
  useGetCPTHCPCSSearch: () => ({ isFetching: false, data: { codes: [] } }),
}));

const TEST: AdminInHouseLabItemDefinition = {
  name: 'Urinalysis',
  cptCode: [{ code: '81002', display: 'Urinalysis' }],
  repeatTest: false,
  components: [
    {
      dataType: 'Quantity',
      componentName: 'pH',
      loincCode: ['2756-5'],
      normalRange: { low: 5, high: 8, unit: '', precision: 1 },
      display: { type: 'Numeric', nullOption: false },
    },
    {
      dataType: 'string',
      componentName: 'Notes',
      display: { type: 'Free Text' },
    },
  ],
};

const onSubmit = vi.fn();

const renderForm = (defaultValues: AdminInHouseLabItemDefinition = TEST): void => {
  render(<AdminInHouseLabForm defaultValues={defaultValues} formMode="edit" onSubmit={onSubmit} />);
};

const save = (): boolean => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
const submitted = (): AdminInHouseLabItemDefinition => onSubmit.mock.calls[0][0];

describe('AdminInHouseLabForm LOINC codes', () => {
  beforeEach(() => onSubmit.mockClear());

  it('shows the existing codes in the fields and the card headers', () => {
    renderForm();

    expect(screen.getByLabelText('Test LOINC Code')).toHaveValue('');
    expect(screen.getByText('Code for the whole test or panel')).toBeVisible();
    const resultFields = screen.getAllByLabelText('Result LOINC Code');
    expect(resultFields.map((field) => (field as HTMLInputElement).value)).toEqual(['2756-5', '']);
    expect(screen.getAllByText('Code for this result')).toHaveLength(2);
    expect(screen.getByText('pH - Numeric Result · LOINC 2756-5')).toBeVisible();
    expect(screen.getByText('Notes - Free Text · No LOINC code')).toBeVisible();
  });

  it('saves trimmed codes and no code for a blank field', async () => {
    renderForm();

    fireEvent.change(screen.getByLabelText('Test LOINC Code'), { target: { value: ' 24356-8 ' } });
    fireEvent.change(screen.getAllByLabelText('Result LOINC Code')[0], { target: { value: '' } });
    fireEvent.change(screen.getAllByLabelText('Result LOINC Code')[1], { target: { value: ' 58941-6 ' } });
    expect(screen.getByText('Notes - Free Text · LOINC 58941-6')).toBeVisible();
    save();

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(submitted().loincCode).toEqual(['24356-8']);
    expect(submitted().components[0].loincCode).toBeUndefined();
    expect(submitted().components[1].loincCode).toEqual(['58941-6']);
  });

  it('saves untouched fields as they came', async () => {
    renderForm({
      ...TEST,
      components: [{ ...TEST.components[0], loincCode: ['2756-5', '2753-2'] }, TEST.components[1]],
    });

    expect(screen.getAllByLabelText('Result LOINC Code')[0]).toHaveValue('2756-5, 2753-2');
    save();

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(submitted().loincCode).toBeUndefined();
    expect(submitted().components[0].loincCode).toEqual(['2756-5', '2753-2']);
    expect(submitted().components[1].loincCode).toBeUndefined();
  });

  it('blocks saving a malformed code and shows the error under its field', async () => {
    renderForm();

    fireEvent.change(screen.getByLabelText('Test LOINC Code'), { target: { value: 'abc' } });
    fireEvent.change(screen.getAllByLabelText('Result LOINC Code')[1], { target: { value: '2350-77' } });
    save();

    await waitFor(() => expect(screen.getAllByText(LOINC_CODE_ERROR_MESSAGE)).toHaveLength(2));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Test LOINC Code')).toBeInvalid();
    expect(screen.getAllByLabelText('Result LOINC Code')[0]).toBeValid();
  });

  it('keeps the result code when the component type changes', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByText('Numeric Result', { selector: '[role="combobox"]' }));
    await user.click(within(screen.getByRole('listbox')).getByText('Free Text'));

    expect(screen.getAllByLabelText('Result LOINC Code')[0]).toHaveValue('2756-5');
    expect(screen.getByText('pH - Free Text · LOINC 2756-5')).toBeVisible();
    save();

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(submitted().components[0]).toEqual({
      dataType: 'string',
      componentName: 'pH',
      loincCode: ['2756-5'],
      display: { type: 'Free Text' },
    });
  });
});
