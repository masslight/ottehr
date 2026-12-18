import { render, screen } from '@testing-library/react';
import { DateTime } from 'luxon';
import { JournalRow } from 'utils/lib/types/api/provider-journal.types';
import { describe, expect, it } from 'vitest';
import { JournalSideColumn } from '../../src/features/journal/components/JournalSideColumn';
import { rowRef } from '../../src/features/journal/helpers/journalHelpers';

// A Not Tied row has no visit, so no booking phone: the side column lists the account phones.
const row: JournalRow = {
  patient: {
    patientId: 'pat-ava',
    name: 'Ava Chen',
    phones: [
      { number: '(410) 555-0123', recipientResourceUri: 'RelatedPerson/rp-1' },
      { number: '(410) 555-0124', recipientResourceUri: 'RelatedPerson/rp-2' },
    ],
  },
  visits: [],
  items: [],
};

const renderSide = (): void => {
  render(
    <JournalSideColumn
      selected={rowRef('np', row)}
      kind="provider"
      now={DateTime.now()}
      actions={[]}
      onOpenChat={() => {}}
      onAddendum={() => {}}
    />
  );
};

describe('JournalSideColumn phones', () => {
  it('lists every account phone, with no name, on a row with no visit', () => {
    renderSide();
    expect(screen.getByText('Phones')).toBeInTheDocument();
    expect(screen.getByText('(410) 555-0123').parentElement).toHaveTextContent(/^\(410\) 555-0123$/);
    expect(screen.getByText('(410) 555-0124').parentElement).toHaveTextContent(/^\(410\) 555-0124$/);
  });
});
