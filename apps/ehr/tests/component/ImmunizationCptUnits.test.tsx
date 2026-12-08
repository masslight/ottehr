// The immunization CPT blank holds "90461 ×5": a count per code, like procedure quick picks.
import { fireEvent, render, screen, within } from '@testing-library/react';
import { FC, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('src/features/visits/shared/stores/appointment/appointment.queries', () => ({
  useGetCPTHCPCSSearch: () => ({
    isFetching: false,
    data: {
      codes: [
        { code: '90460', display: 'Imm admin thru 18yr 1st component' },
        { code: '90461', display: 'Imm admin thru 18yr addl component' },
      ],
    },
  }),
}));
vi.mock('src/features/immunization/hooks/useImmunizationDiagnosisOptions', () => ({
  useImmunizationDiagnosisOptions: () => [],
}));
vi.mock('src/components/input/EmployeeSelectInput', () => ({
  useEmployeeOptions: () => ({ options: [], isLoading: false }),
}));

import { CptCodeEntry, CptCodesInput } from 'src/components/input/CptCodesInput';
import { dataTestIds } from 'src/constants/data-test-ids';
import { emptyImmunizationForm, ImmunizationFormValues } from 'src/features/immunization/components/immunizationForm';
import { ImmunizationSentences } from 'src/features/immunization/components/ImmunizationSentences';

let latest: CptCodeEntry[] = [];
const Harness: FC<{ withBillableUnits?: boolean }> = ({ withBillableUnits = true }) => {
  const [codes, setCodes] = useState<CptCodeEntry[]>([]);
  latest = codes;
  return (
    <CptCodesInput
      cptCodes={codes}
      onChange={(next) => {
        latest = next;
        setCodes(next);
      }}
      isEditable
      withBillableUnits={withBillableUnits}
    />
  );
};

function pick(code: string): void {
  const input = screen.getByRole('combobox');
  fireEvent.mouseDown(input);
  fireEvent.change(input, { target: { value: '9046' } });
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  const listbox = screen.getByRole('listbox');
  fireEvent.click(within(listbox).getByText(new RegExp(`^${code}`)));
}

const withCodes = (
  cptCodes: ImmunizationFormValues['administrationDetails']['cptCodes'],
  extra: Partial<ImmunizationFormValues> = {}
): ImmunizationFormValues => {
  const empty = emptyImmunizationForm();
  return { ...empty, administrationDetails: { ...empty.administrationDetails, cptCodes }, ...extra };
};

describe('immunization CPT code counts', () => {
  it('picking 90461 five times keeps one entry with a count of 5, and the count can be typed', () => {
    render(<Harness />);
    pick('90460');
    for (let i = 0; i < 5; i++) pick('90461');

    expect(latest).toEqual([
      { code: '90460', display: 'Imm admin thru 18yr 1st component', billableUnits: 1 },
      { code: '90461', display: 'Imm admin thru 18yr addl component', billableUnits: 5 },
    ]);
    expect(screen.getAllByText(/^90461 /)).toHaveLength(1);

    const units = screen.getByRole('spinbutton', { name: 'Units for 90461' });
    expect(units).toHaveValue(5);
    fireEvent.change(units, { target: { value: '3' } });
    expect(latest.find((c) => c.code === '90461')?.billableUnits).toBe(3);
    // not a count
    fireEvent.change(units, { target: { value: '0' } });
    expect(latest.find((c) => c.code === '90461')?.billableUnits).toBe(3);
  });

  it('without counts (in-house medications) a code is added once and has no units field', () => {
    render(<Harness withBillableUnits={false} />);
    pick('90461');
    pick('90461');
    expect(latest).toEqual([{ code: '90461', display: 'Imm admin thru 18yr addl component' }]);
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
  });

  it('the CPT blank reads the counts', () => {
    render(
      <ImmunizationSentences
        values={withCodes([
          { code: '90460', display: 'first', billableUnits: 1 },
          { code: '90461', display: 'additional', billableUnits: 5 },
        ])}
        onChange={vi.fn()}
        onQuickPick={vi.fn()}
        errors={[]}
        readOnly={false}
      />
    );

    expect(screen.getByTestId(dataTestIds.vaccineDetailsPage.cptCode)).toHaveTextContent('90460, 90461 ×5');
  });

  it('suggested codes say so, and the collapsed administration summary says so too', () => {
    render(
      <ImmunizationSentences
        values={withCodes([{ code: '90471', display: 'first vaccine' }], { cptOrigin: 'suggested' })}
        onChange={vi.fn()}
        onQuickPick={vi.fn()}
        errors={[]}
        readOnly={false}
        collapseAdministration
      />
    );
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.administrationSummary)).toHaveTextContent(
      'CPT 90471 (suggested)'
    );
    fireEvent.click(screen.getByTestId(dataTestIds.orderVaccinePage.administrationToggle));
    expect(screen.getByTestId(dataTestIds.orderVaccinePage.cptSuggested)).toHaveTextContent('suggested');
  });

  it('a read-only form or codes from a quick pick are not marked suggested', () => {
    const { unmount } = render(
      <ImmunizationSentences
        values={withCodes([{ code: '90471', display: 'first vaccine' }], { cptOrigin: 'suggested' })}
        onChange={vi.fn()}
        onQuickPick={vi.fn()}
        errors={[]}
        readOnly
      />
    );
    expect(screen.queryByTestId(dataTestIds.orderVaccinePage.cptSuggested)).not.toBeInTheDocument();
    unmount();
    render(
      <ImmunizationSentences
        values={withCodes([{ code: '90471', display: 'first vaccine' }], { cptOrigin: 'quickpick' })}
        onChange={vi.fn()}
        onQuickPick={vi.fn()}
        errors={[]}
        readOnly={false}
      />
    );
    expect(screen.queryByTestId(dataTestIds.orderVaccinePage.cptSuggested)).not.toBeInTheDocument();
  });

  it('changing the codes by hand makes them the user’s, so they are no longer suggested', () => {
    const onChange = vi.fn();
    render(
      <ImmunizationSentences
        values={withCodes([{ code: '90471', display: 'first vaccine' }], { cptOrigin: 'suggested' })}
        onChange={onChange}
        onQuickPick={vi.fn()}
        errors={[]}
        readOnly={false}
      />
    );
    fireEvent.click(screen.getByTestId(dataTestIds.vaccineDetailsPage.cptCode));
    pick('90460');
    const next: ImmunizationFormValues = onChange.mock.calls.at(-1)![0];
    expect(next.cptOrigin).toBe('manual');
    expect(next.administrationDetails.cptCodes?.map((c) => [c.code, c.billableUnits])).toEqual([
      ['90471', undefined],
      ['90460', 1],
    ]);
  });
});
