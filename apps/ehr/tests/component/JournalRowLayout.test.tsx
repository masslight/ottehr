import { render, screen } from '@testing-library/react';
import { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ROW_ICON_ORDER } from '../../src/features/journal/helpers/journalActions';
import { ROW_ACTIONS_CLASS } from '../../src/features/journal/helpers/journalHelpers';
import { JournalPage } from '../../src/features/journal/pages/JournalPage';

const visit = {
  appointmentId: 'appt-1',
  encounterId: 'enc-1',
  start: '2026-11-21T14:00:00Z',
  isTelemed: false,
  isFollowUp: false,
  status: 'ready for provider',
};
// Not typed as the journal's response: `items` joins it with the "Notes to sign" ticket, whose rows need it.
const journal = {
  kind: 'provider',
  comingUp: [{ patient: { patientId: 'pat-ava', name: 'Ava Chen', phones: [] }, visit, visits: [visit], items: [] }],
  today: [],
  todayDone: [],
  seenTodayCount: 0,
  recent: [],
  past: [],
  notTied: [],
};

vi.mock('../../src/features/journal/hooks/useProviderJournal', () => ({
  useProviderJournal: () => ({ data: journal, isLoading: false, isError: false, refetch: vi.fn() }),
}));
vi.mock('../../src/features/journal/hooks/useJournalOwners', () => ({
  useJournalOwners: () => ({ owners: [], myPractitionerId: 'me', iAmProvider: false, isLoading: false }),
}));
vi.mock('src/api/api', () => ({}));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {}, oystehr: {} }) }));
vi.mock('../../src/hooks/useLocationSupportPhones', () => ({
  useSupportPhonesMap: () => ({ phonesByLocationName: {} }),
}));
vi.mock('../../src/layout/PageContainer', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

// jsdom doesn't lay out or apply container queries, so these read the rules the page wrote.
const pageCss = (): string => Array.from(document.querySelectorAll('style'), (style) => style.textContent).join('');
const hasRule = (element: Element, declaration: string): boolean =>
  Array.from(element.classList).some((name) => pageCss().includes(`.${name}{`) && ruleOf(name).includes(declaration));
const ruleOf = (name: string): string =>
  pageCss()
    .split('}')
    .filter((rule) => rule.startsWith(`.${name}{`))
    .join(';');

describe('journal row layout', () => {
  const renderRow = (): HTMLElement => {
    render(
      <MemoryRouter>
        <JournalPage />
      </MemoryRouter>
    );
    return screen.getByText('Ava Chen').closest<HTMLElement>('[role="button"]')!;
  };

  it('follows the width of the list, not of the window, which the side column makes much wider than the list', () => {
    const row = renderRow();
    let list = row.parentElement;
    while (list && !hasRule(list, 'container-type:inline-size')) list = list.parentElement;
    expect(list).not.toBeNull();
    expect(list).not.toContainElement(screen.getByRole('complementary', { name: 'Details' }));

    const narrow = pageCss().match(
      /@container \(max-width: ?(\d+)px\)\{\.([\w-]+)\{grid-template-columns:10px minmax\(170px, 1fr\) auto;/
    );
    expect(row).toHaveClass(narrow?.[2] ?? 'no narrow rule');
    // Every icon a ticket adds takes 40px from the to-dos, so the to-dos go under the name that much sooner.
    expect(Number(narrow?.[1])).toBe(426 + 40 * ROW_ICON_ORDER.length);
    expect(pageCss()).not.toMatch(new RegExp(`@media [^{]*\\{\\.${narrow?.[2]}\\{`));
  });

  it('puts the to-dos under the name and beside the icons, which span both lines, in a narrow list', () => {
    const row = renderRow();
    const narrow = pageCss().match(/@container \(max-width: ?\d+px\)\{(.*?\})\}/)?.[1] ?? '';
    const cell = (selector: string): string => narrow.match(new RegExp(`\\.${selector}\\{([^}]*)\\}`))?.[1] ?? '';
    expect(row.querySelector('.journal-todo')).toBeInTheDocument();
    expect(cell('journal-todo')).toBe('grid-column:2;grid-row:2;');
    // At most five 34px icons, their 6px gaps and the separator on a line, so the icons take two even lines.
    expect(cell(ROW_ACTIONS_CLASS)).toBe('grid-column:3;grid-row:1/span 2;max-width:calc(200px + 1ch);');
  });

  it('wraps the icons when they don’t fit next to the name, so they never cover it', () => {
    const row = renderRow();
    expect(row.querySelector(`.${ROW_ACTIONS_CLASS}`)).toHaveStyle({ flexWrap: 'wrap', justifyContent: 'flex-end' });
  });
});
