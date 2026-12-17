import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdditionalFieldsDialog } from '../../src/components/claim/AdditionalFieldsDialog';

const HINT = 'Alphanumeric characters only';
const warning = (length: number): string => `${length} characters: only 29 fit on a paper CMS-1500 (box 23)`;

const renderDialog = (priorAuthorizationNumber = ''): ReturnType<typeof vi.fn> => {
  const onSave = vi.fn();
  render(<AdditionalFieldsDialog value={{ priorAuthorizationNumber }} onSave={onSave} onClose={() => {}} />);
  return onSave;
};

const field = (): HTMLElement => screen.getByLabelText('Prior Authorization Number');
const enter = (value: string): void => void fireEvent.change(field(), { target: { value } });

describe('AdditionalFieldsDialog', () => {
  it('drops non-alphanumeric characters as they are entered', () => {
    const onSave = renderDialog();
    expect(screen.getByText(HINT)).toBeInTheDocument();

    enter(' AUTH-12 3/é_x ');
    expect(field()).toHaveValue('AUTH123x');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith({ priorAuthorizationNumber: 'AUTH123x' });
  });

  it('replaces the hint with a warning from 29 characters on', () => {
    renderDialog();
    enter('A'.repeat(28));
    expect(screen.getByText(HINT)).toBeInTheDocument();
    expect(screen.queryByText(/CMS-1500/)).not.toBeInTheDocument();
    enter('A'.repeat(29));
    expect(screen.getByText(warning(29))).toBeInTheDocument();
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
  });

  it('stops at 50 characters, still warning', () => {
    renderDialog();
    enter('A'.repeat(51));
    expect(field()).toHaveValue('A'.repeat(50));
    expect(screen.getByText(warning(50))).toBeInTheDocument();
  });

  it('saves a cleared number', () => {
    const onSave = renderDialog('AUTH123');
    enter('');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith({ priorAuthorizationNumber: '' });
  });
});
