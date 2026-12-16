import { render, screen } from '@testing-library/react';
import { ALLERGY_REACTION_UNKNOWN } from 'utils/lib/fhir/allergy-reactions';
import { AllergyDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { describe, expect, it, vi } from 'vitest';
import { AllergiesContainer } from '../../src/features/visits/shared/components/review-tab/components/AllergiesContainer';

let mockAllergies: AllergyDTO[] = [];

vi.mock('../../src/features/visits/shared/hooks/useVisitNote', () => ({
  useVisitNote: () => ({ data: { history: { allergies: mockAllergies } } }),
}));

// The AI-added marks are scoped to the open visit.
vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({ encounter: { id: 'encounter-1' } }),
}));

describe('Review & Sign allergies card', () => {
  it('shows each current allergy with its reactions in parentheses', () => {
    mockAllergies = [
      { resourceId: 'a', name: 'Aspirin', current: true, reactions: ['itching', 'hives'] },
      { resourceId: 'b', name: 'Amoxicillin', current: true, reactions: ['swollen lips', 'hives'] },
      { resourceId: 'c', name: 'Penicillin', current: true, reactions: [ALLERGY_REACTION_UNKNOWN] },
      { resourceId: 'd', name: 'Tree Nuts', current: true },
      { resourceId: 'e', name: 'Latex', current: false, reactions: ['rash'] },
      { resourceId: 'f', name: 'Kiwi', current: true, reactions: ['<b>bold</b>'] },
    ];

    render(<AllergiesContainer />);

    expect(screen.getByText('Aspirin (hives, itching)')).toBeInTheDocument();
    expect(screen.getByText('Amoxicillin (hives, swollen lips)')).toBeInTheDocument();
    expect(screen.getByText('Penicillin (reaction unknown)')).toBeInTheDocument();
    expect(screen.getByText('Tree Nuts')).toBeInTheDocument();
    expect(screen.queryByText(/Latex/)).not.toBeInTheDocument();
    // Typed reactions are text, never markup.
    expect(screen.getByText('Kiwi (<b>bold</b>)')).toBeInTheDocument();
  });
});
