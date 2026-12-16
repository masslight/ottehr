import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactElement, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { InvoiceTemplateField } from '../../src/components/InvoiceTemplateField';

function Editor({ initialValue = '', disabled = false }: { initialValue?: string; disabled?: boolean }): ReactElement {
  const [value, setValue] = useState(initialValue);
  return (
    <>
      <InvoiceTemplateField
        label="SMS template"
        value={value}
        onChange={setValue}
        onBlur={() => undefined}
        inputRef={() => undefined}
        error={false}
        disabled={disabled}
      />
      <button onClick={() => setValue(initialValue)}>Reset</button>
      <output>{value}</output>
    </>
  );
}

const input = (): HTMLElement => screen.getByRole('textbox', { name: 'SMS template' });
const value = (): string | null => screen.getByRole('status').textContent;

describe('Invoice template suggestions', () => {
  it('opens on {{ and filters the placeholders as the user types', async () => {
    const user = userEvent.setup();
    render(<Editor initialValue="Hello " />);
    await user.click(input());
    await user.paste('{{');
    expect(screen.getByRole('listbox', { name: 'SMS template placeholders' })).toBeVisible();
    expect(screen.getAllByRole('option')).toHaveLength(8);
    await user.keyboard('CL');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option', { name: '{{clinic}}' })).toHaveAttribute('aria-selected', 'true');
    expect(value()).toBe('Hello {{CL');
  });

  it('supports arrow navigation and Enter and restores the cursor after completion', async () => {
    const user = userEvent.setup();
    render(<Editor initialValue="Hello " />);
    await user.click(input());
    await user.paste('{{');
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('option', { name: '{{patient-portal-link}}' })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowDown}{ArrowDown}');
    const selected = screen.getByRole('option', { name: '{{clinic}}' });
    expect(input()).toHaveAttribute('aria-activedescendant', selected.id);
    await user.keyboard('{Enter}');
    expect(value()).toBe('Hello {{clinic}} ');
    expect(input()).toHaveFocus();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    await user.keyboard('!');
    expect(value()).toBe('Hello {{clinic}} !');
  });

  it('suggests every placeholder that contains the typed text', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.type(input(), '{{{{pa');
    expect(screen.getByRole('listbox').textContent).toBe('{{patient-full-name}}{{patient-portal-link}}');
  });

  it('completes with Tab without moving focus', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.click(input());
    await user.paste('{{due');
    await user.tab();
    expect(value()).toBe('{{due-date}} ');
    expect(input()).toHaveFocus();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('inserts a clicked suggestion in the middle of the template without losing surrounding text', async () => {
    const user = userEvent.setup();
    render(<Editor initialValue="Hello . Thanks." />);
    await user.pointer({ keys: '[MouseLeft]', target: input(), offset: 6 });
    await user.paste('{{am');
    await user.click(screen.getByRole('option', { name: '{{amount}}' }));
    expect(value()).toBe('Hello {{amount}} . Thanks.');
    expect(input()).toHaveFocus();
  });

  it('replaces the rest of a hand-typed placeholder when completing inside it', async () => {
    const user = userEvent.setup();
    render(<Editor initialValue="Hello {{unknown}} Thanks." />);
    await user.pointer({ keys: '[MouseLeft]', target: input(), offset: 8 });
    await user.keyboard('cl{Enter}');
    expect(value()).toBe('Hello {{clinic}} Thanks.');
    expect(input().querySelector('[data-type="mention"]')).toHaveTextContent('{{clinic}}');
  });

  it('completes a partially typed placeholder when its chip is clicked', async () => {
    const user = userEvent.setup();
    render(<Editor initialValue="Hello . Thanks." />);
    await user.pointer({ keys: '[MouseLeft]', target: input(), offset: 6 });
    await user.paste('{{cl');
    await user.click(screen.getByRole('button', { name: '{{clinic}}' }));
    expect(value()).toBe('Hello {{clinic}} . Thanks.');
    expect(input()).toHaveFocus();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it.each(['amount', 'unknown'])('inserts a clicked chip at the cursor after a finished {{%s}}', async (id) => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.type(input(), `Pay {{{{${id}}}.`);
    await user.click(screen.getByRole('button', { name: '{{clinic}}' }));
    expect(value()).toBe(`Pay {{${id}}}.{{clinic}}`);
  });

  it('dismisses suggestions with Escape and lets Enter insert a newline', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.click(input());
    await user.paste('{{cl');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(value()).toBe('{{cl');
    await user.keyboard('{Enter}');
    expect(value()).toBe('{{cl\n');
  });

  it.each(['{{unknown', '{{clinic}}'])('leaves %s unchanged when there is no suggestion', async (text) => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.click(input());
    await user.keyboard(text.replace('{{', '{{{{'));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(value()).toBe(text + '\n');
  });

  it('closes suggestions when the cursor moves outside the token or text is selected', async () => {
    const user = userEvent.setup();
    render(<Editor initialValue="Hello " />);
    await user.click(input());
    await user.paste('{{cl');
    await user.pointer({ keys: '[MouseLeft]', target: input(), offset: 0 });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    await user.click(input());
    expect(screen.getByRole('listbox')).toBeVisible();
    await user.dblClick(input());
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('closes suggestions on blur and Reset', async () => {
    const user = userEvent.setup();
    render(<Editor initialValue="Hello " />);
    await user.click(input());
    await user.paste('{{cl');
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(input().textContent).toBe('Hello ');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('does not handle Enter during IME composition or Shift+Enter', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.click(input());
    await user.paste('{{cl');
    fireEvent.compositionStart(input());
    expect(fireEvent.keyDown(input(), { key: 'Enter', isComposing: true })).toBe(true);
    fireEvent.compositionEnd(input());
    expect(value()).toBe('{{cl');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(value()).toBe('{{cl\n');
  });

  it('hides suggestions when the editor is disabled', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Editor />);
    await user.click(input());
    await user.paste('{{cl');
    expect(screen.getByRole('listbox')).toBeVisible();
    rerender(<Editor disabled />);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(input()).toHaveAttribute('aria-disabled', 'true');
    expect(value()).toBe('{{cl');
  });
});

describe('Invoice template placeholders', () => {
  it('shows the placeholders the template supports as pills and leaves other text plain', () => {
    render(<Editor initialValue="Pay {{amount}} by {{due-date}}. {{unknown}} {{amount" />);
    const pills = Array.from(input().querySelectorAll('[data-type="mention"]'), (pill) => pill.textContent);
    expect(pills).toEqual(['{{amount}}', '{{due-date}}']);
  });

  it('turns a hand-typed placeholder into a pill once it is complete', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.type(input(), 'Pay {{{{amount}} {{{{unknown}} {{{{due-date}');
    expect(value()).toBe('Pay {{amount}} {{unknown}} {{due-date}');
    const pills = Array.from(input().querySelectorAll('[data-type="mention"]'), (pill) => pill.textContent);
    expect(pills).toEqual(['{{amount}}']);
  });
});
