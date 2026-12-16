import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { QuickPickSaveDialogs } from '../../src/features/visits/shared/components/QuickPickSaveDialogs';

const EXISTING = [
  { id: 'qp-1', name: 'Albuterol' },
  { id: 'qp-2', name: 'Flu shot' },
];

const renderDialogs = (
  initialName: string,
  onSave = vi.fn(),
  existing: { id: string; name: string }[] = EXISTING
): ReturnType<typeof vi.fn> => {
  const Harness = (): JSX.Element => {
    const [name, setName] = useState(initialName);
    return (
      <QuickPickSaveDialogs
        open
        name={name}
        onNameChange={setName}
        existingQuickPicks={existing}
        saving={false}
        onClose={vi.fn()}
        onSave={(overwriteId?: string) => (overwriteId ? onSave(overwriteId, name) : onSave())}
        entityLabel="medication"
      />
    );
  };
  render(<Harness />);
  return onSave;
};

describe('QuickPickSaveDialogs', () => {
  it('saves a new quick pick when the name does not match an existing one', async () => {
    const onSave = renderDialogs('');

    await userEvent.type(screen.getByRole('combobox', { name: 'Quick Pick Name' }), 'Ibuprofen');
    await userEvent.click(screen.getByRole('button', { name: 'Save Quick Pick' }));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith();
    expect(screen.queryByText('Update existing quick pick?')).not.toBeInTheDocument();
  });

  it('lists existing quick picks in the name dropdown', async () => {
    renderDialogs('');

    await userEvent.click(screen.getByRole('combobox', { name: 'Quick Pick Name' }));

    expect(await screen.findByRole('option', { name: 'Albuterol' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Flu shot' })).toBeInTheDocument();
  });

  it('asks before replacing an existing quick pick and passes its id on Replace', async () => {
    const onSave = renderDialogs('');

    await userEvent.click(screen.getByRole('combobox', { name: 'Quick Pick Name' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Flu shot' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save Quick Pick' }));

    expect(await screen.findByText('Update existing quick pick?')).toBeInTheDocument();
    expect(screen.getByText(/replace it with the current medication data/)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(onSave).toHaveBeenCalledWith('qp-2', 'Flu shot');
  });

  it('keeps the existing name when replacing via a case or whitespace variant', async () => {
    const onSave = renderDialogs('  albuterol ');

    await userEvent.click(screen.getByRole('button', { name: 'Save Quick Pick' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Replace' }));

    expect(onSave).toHaveBeenCalledWith('qp-1', 'Albuterol');
  });

  it('matches existing names case-insensitively and Cancel does not save', async () => {
    const onSave = renderDialogs('  albuterol ');

    await userEvent.click(screen.getByRole('button', { name: 'Save Quick Pick' }));
    await screen.findByText('Update existing quick pick?');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onSave).not.toHaveBeenCalled();
  });

  it('replaces the duplicate-named quick pick that was picked from the dropdown', async () => {
    const onSave = renderDialogs('', vi.fn(), [
      { id: 'qp-1', name: 'Albuterol' },
      { id: 'qp-1b', name: 'Albuterol' },
    ]);

    await userEvent.click(screen.getByRole('combobox', { name: 'Quick Pick Name' }));
    await userEvent.click((await screen.findAllByRole('option', { name: 'Albuterol' }))[1]);
    await userEvent.click(screen.getByRole('button', { name: 'Save Quick Pick' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Replace' }));

    expect(onSave).toHaveBeenCalledWith('qp-1b', 'Albuterol');
  });

  it('asks for a name on Save when the name is blank, and does not save', async () => {
    const onSave = renderDialogs('   ');

    expect(screen.queryByText('Quick pick name is required')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save Quick Pick' }));

    expect(screen.getByText('Quick pick name is required')).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });
});
