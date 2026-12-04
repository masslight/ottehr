import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { VaccineScheduleAdminPage } from '../../src/features/admin/vaccine-schedule/VaccineScheduleAdminPage';

const laneCard = (name: string, index = 0): HTMLElement =>
  screen.getAllByRole('heading', { name })[index].closest('div.MuiPaper-root') as HTMLElement;
const firstCells = (card: HTMLElement): (string | null | undefined)[] =>
  within(card)
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.firstChild?.textContent);

describe('VaccineScheduleAdminPage', () => {
  it('opens on Children, cites the CDC CDSi 4.64 data with the AAP for children, and is read-only', () => {
    render(<VaccineScheduleAdminPage />);
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Children', 'Adults', 'Seasonal']);
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', 'vaccine-schedule-tab-children');
    expect(
      screen.getByText(
        /Childhood schedule, before the 19th birthday, from CDC CDSi Supporting Data 4\.64, with AAP immunization schedule 2026 for HPV, Measles, Mumps, Rubella, Varicella, Diphtheria, Tetanus and Pertussis\./
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/AIRA/)).not.toBeInTheDocument();
    expect(within(laneCard('Hep B')).getByText('HepB 3-dose series · Target: 3')).toBeInTheDocument();
    expect(screen.getAllByText('Routine')).toHaveLength(11);
    expect(within(laneCard('MenB')).getByText('Shared decision')).toBeInTheDocument();
    expect(screen.queryByText('Awaiting clinical review')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument();
  });

  it('shows the target doses, with the DTaP Tdap row, in tables with the same fixed columns', () => {
    render(<VaccineScheduleAdminPage />);
    expect(firstCells(laneCard('DTaP/Tdap/Td'))).toEqual([
      'Dose 1',
      'Dose 2',
      'Dose 3',
      'Dose 4',
      'Dose 5',
      'Tdap',
      'Booster',
    ]);
    for (const table of screen.getAllByRole('table')) {
      expect(table).toHaveStyle({ tableLayout: 'fixed' });
      const headers = within(table).getAllByRole('columnheader');
      expect(headers.map((header) => header.textContent)).toEqual([
        'Dose',
        'Recommended age',
        'Minimum age',
        'Past due after',
        'Maximum age',
        'Minimum interval',
        'Recommended interval',
      ]);
      expect(headers[0]).toHaveStyle({ width: '19%' });
    }
  });

  it('Adults lists every vaccine the adult forecast supports, from the CDC data without the AAP', () => {
    render(<VaccineScheduleAdminPage />);
    fireEvent.click(screen.getByRole('tab', { name: 'Adults' }));
    expect(
      screen.getByText(
        /from CDC CDSi Supporting Data 4\.64, with AIRA medical societies \(AAP\/AAFP\/ACOG\/IDSA\) Supporting Data 26\.1 for RSV\. It is not the full adult schedule\./
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/AAP immunization schedule/)).not.toBeInTheDocument();
    expect(screen.getByText('Rotavirus, Hib and PCV are not forecast for adults.')).toBeInTheDocument();
    expect(screen.getByText('RSV antibody, Influenza and COVID-19 are on the Seasonal tab.')).toBeInTheDocument();
    for (const name of ['MMR', 'Hep A', 'MenACWY', 'Zoster', 'Pneumococcal (adult)', 'RSV (adult)'])
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Rotavirus' })).not.toBeInTheDocument();
    expect(firstCells(laneCard('DTaP/Tdap/Td'))).toEqual(['Dose 1', 'Dose 2', 'Dose 3', 'Booster']);
    for (const name of ['Hep A', 'Polio'])
      expect(within(laneCard(name)).getByText(/does not start it at 19 or older/)).toBeInTheDocument();
    const hpv = laneCard('HPV');
    expect(within(hpv).getByText('19–26 years:').nextSibling).toHaveTextContent('Awaiting clinical review');
    expect(within(hpv).getByText('27–45 years:').nextSibling).toHaveTextContent('Shared decision');
    expect(within(hpv).getByRole('row', { name: /^Dose 1 / })).toHaveTextContent('46 years');
    // intervals: a lone one from the previous dose stays plain, any other names the dose it is measured from
    const intervalCells = (row: string): string[][] =>
      within(within(laneCard('Hep B')).getByRole('row', { name: new RegExp(`^${row} `) }))
        .getAllByRole('cell')
        .slice(5)
        .map((cell) => Array.from(cell.children, (line) => line.textContent ?? ''));
    expect(intervalCells('Dose 2')).toEqual([['4 weeks'], ['4 weeks']]);
    expect(intervalCells('Dose 3')).toEqual([
      ['8 weeks from previous dose', '16 weeks from Dose 1'],
      ['6 months from Dose 1'],
    ]);
  });

  it('Seasonal shows each series dose by dose, the season dates, "Open", and the conditional doses', () => {
    render(<VaccineScheduleAdminPage />);
    fireEvent.click(screen.getByRole('tab', { name: 'Seasonal' }));
    expect(
      screen.getByText(/^Seasonal schedule from AIRA medical societies .* Supporting Data 26\.1\./)
    ).toBeInTheDocument();
    const flu = laneCard('Influenza');
    expect(within(flu).getByText(/Season: 07\/01\/2026 – 06\/30\/2027/)).toBeInTheDocument();
    expect(firstCells(flu)).toEqual(['Dose 1Conditional', 'Dose 2 (every season)Conditional']);
    expect(within(flu).getByText('Dose is not required for those 9 years or older')).toBeInTheDocument();
    expect(within(flu).getByText('Awaiting clinical review')).toBeInTheDocument();
    const [infants, twoPlus] = [laneCard('COVID-19', 0), laneCard('COVID-19', 1)];
    expect(
      within(infants).getByText(/COVID-19 start at 6mo-23mo series .* Season: 09\/02\/2026 – Open/)
    ).toBeInTheDocument();
    expect(firstCells(infants)).toHaveLength(5);
    expect(within(twoPlus).getByText('2–18 years, in the AAP risk groups:').nextSibling).toHaveTextContent(
      'Risk-based'
    );
    expect(firstCells(laneCard('RSV antibody'))).toEqual(['Dose 1']);
  });

  it('opens from the Admin nav, which loads the page and its rules data on demand', async () => {
    const { allAdminNavItems } = await import('../../src/features/admin/adminNav');
    const item = allAdminNavItems.find((candidate) => candidate.path === '/admin/vaccine-schedule')!;
    render(<>{item.render({})}</>);
    expect(await screen.findByRole('tab', { name: 'Children' })).toBeInTheDocument();
  });

  it('opens and closes a vaccine guidance and tag basis from the keyboard', async () => {
    const user = userEvent.setup();
    render(<VaccineScheduleAdminPage />);
    const hepb = laneCard('Hep B');
    const guidance = within(hepb).getByRole('button', { name: 'Guidance' });
    expect(guidance).toHaveAttribute('aria-expanded', 'false');
    expect(within(hepb).queryByText(/Anyone age 60 years or older/)).not.toBeInTheDocument();
    guidance.focus();
    await user.keyboard('{Enter}');
    expect(guidance).toHaveAttribute('aria-expanded', 'true');
    const region = document.getElementById(guidance.getAttribute('aria-controls')!)!;
    expect(within(region).getByText(/Anyone age 60 years or older/)).toBeInTheDocument();
    expect(within(region).getByText(/CDC CDSi Standard series/)).toBeInTheDocument();
    await user.keyboard(' ');
    expect(guidance).toHaveAttribute('aria-expanded', 'false');
  });
});
