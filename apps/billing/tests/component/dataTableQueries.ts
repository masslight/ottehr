import { screen, waitFor, within } from '@testing-library/react';

// Queries for the rows and headers of the data table a page renders.

export const queryTableRow = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`tr[data-id=${JSON.stringify(id)}]`);

export const getTableRow = (id: string): HTMLElement => {
  const row = queryTableRow(id);
  if (!row) throw new Error(`No table row with id "${id}"`);
  return row;
};

export const findTableRow = (id: string): Promise<HTMLElement> => waitFor(() => getTableRow(id));

// the header labels, left to right, joined with "|"
export const tableHeaders = (): string =>
  screen
    .getAllByRole('columnheader')
    .map((header) => header.textContent)
    .join('|');

// the checkbox that selects the row showing this text
export const rowCheckboxFor = (text: string): HTMLElement => {
  const row = screen.getByText(text).closest('tr');
  if (!row) throw new Error(`"${text}" is not in a table row`);
  // `hidden` finds it while a menu or dialog is open over the table
  return within(row).getByRole('checkbox', { hidden: true });
};

export const findRowCheckboxFor = async (text: string): Promise<HTMLElement> => {
  await screen.findByText(text);
  return rowCheckboxFor(text);
};

export const sortButton = (headerName: string): HTMLElement =>
  within(screen.getByRole('columnheader', { name: headerName })).getByRole('button');
