import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { ReactElement, ReactNode } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';
import { PaperworkContext, PaperworkProvider } from '../context';
import { PaperworkThemeProvider } from '../theme';
import { FreeMultiSelectInput } from './FreeMultiSelectInput';

const paperworkContext = { paperworkComponentHelpers: {} } as PaperworkContext;

const Wrapper = ({ children }: { children: ReactNode }): ReactElement => {
  const methods = useForm();
  return (
    <QueryClientProvider client={new QueryClient()}>
      <PaperworkThemeProvider>
        <PaperworkProvider value={paperworkContext}>
          <FormProvider {...methods}>{children}</FormProvider>
        </PaperworkProvider>
      </PaperworkThemeProvider>
    </QueryClientProvider>
  );
};

const OPTIONS = [{ valueString: 'Male' }, { valueString: 'Female' }, { valueString: 'Intersex' }];
const MANY_OPTIONS = [
  ...Array.from({ length: 29 }, (_, index) => ({ valueString: `Option ${index + 1}` })),
  { valueString: 'Other' },
];

describe('FreeMultiSelectInput', () => {
  // The intake e2e suite finds the field by this id and picks from the options it opens.
  it('lists its options when opened', () => {
    render(
      <FreeMultiSelectInput name="patient-birth-sex" value={undefined} options={OPTIONS} onChange={() => undefined} />,
      { wrapper: Wrapper }
    );

    const input = document.getElementById('patient-birth-sex') as HTMLInputElement;
    fireEvent.mouseDown(input);

    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Male', 'Female', 'Intersex']);
  });

  it('renders the options at the bottom of a long list once it is scrolled there', () => {
    render(
      <FreeMultiSelectInput
        name="preferred-language"
        value={undefined}
        options={MANY_OPTIONS}
        onChange={() => undefined}
      />,
      { wrapper: Wrapper }
    );

    fireEvent.mouseDown(document.getElementById('preferred-language') as HTMLInputElement);
    expect(screen.queryByRole('option', { name: 'Other' })).toBeNull();

    const listbox = screen.getByRole('listbox');
    Object.defineProperty(listbox, 'clientHeight', { configurable: true, value: 384 });
    Object.defineProperty(listbox, 'scrollHeight', { configurable: true, value: MANY_OPTIONS.length * 48 });
    fireEvent.scroll(listbox, { target: { scrollTop: MANY_OPTIONS.length * 48 - 384 } });

    expect(screen.getByRole('option', { name: 'Other' })).toBeTruthy();
  });

  it('does not pick the option a finger touched and then scrolled past', () => {
    const onChange = vi.fn();
    render(
      <FreeMultiSelectInput name="preferred-language" value={undefined} options={MANY_OPTIONS} onChange={onChange} />,
      { wrapper: Wrapper }
    );

    const input = document.getElementById('preferred-language') as HTMLInputElement;
    fireEvent.mouseDown(input);
    fireEvent.touchStart(screen.getByRole('option', { name: 'Option 1' }));
    fireEvent.scroll(screen.getByRole('listbox'));
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onChange).not.toHaveBeenCalled();
  });
});
