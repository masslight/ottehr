// The visit's Immunizations page has a third tab, Schedule, next to MAR and Immunization Details. It shows the
// patient's timeline for this visit, and reads the forecast only when the tab is open.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { navigate, params, accessibility, timelineProps } = vi.hoisted(() => ({
  navigate: vi.fn(),
  params: { id: 'appt-1', tabName: 'mar' as string },
  accessibility: { isAppointmentReadOnly: false },
  timelineProps: vi.fn(),
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => navigate,
  useParams: () => params,
}));
vi.mock('src/components/InlineFlow', () => ({ useIsInlineFlow: () => false }));
vi.mock('src/features/visits/shared/hooks/useGetAppointmentAccessibility', () => ({
  useGetAppointmentAccessibility: () => accessibility,
}));
vi.mock('src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({ resources: { patient: { id: 'pat-1' }, encounter: { id: 'enc-1' } } }),
}));
vi.mock('../../src/features/visits/shared/components/PageTitle', () => ({
  PageTitle: ({ label }: { label: string }): ReactElement => <h1>{label}</h1>,
}));
vi.mock('../../src/features/immunization/components/ImmunizationNotes', () => ({
  ImmunizationNotes: (): ReactElement => <div>notes</div>,
}));
vi.mock('../../src/features/immunization/components/OrderHistoryTable', () => ({
  OrderHistoryTable: (): ReactElement => <div>orders</div>,
}));
vi.mock('../../src/features/immunization/components/VaccineDetailsCardList', () => ({
  VaccineDetailsCardList: (): ReactElement => <div>details</div>,
}));
vi.mock('../../src/features/immunization/timeline/ImmunizationTimelineContainer', () => ({
  ImmunizationTimelineContainer: (props: Record<string, unknown>): ReactElement => {
    timelineProps(props);
    return <div>timeline</div>;
  },
}));

import { Immunization } from '../../src/features/immunization/pages/Immunization';

describe('Immunizations page: Schedule tab', () => {
  beforeEach(() => {
    navigate.mockReset();
    timelineProps.mockReset();
    params.tabName = 'mar';
    accessibility.isAppointmentReadOnly = false;
  });

  it('has MAR, Immunization Details and Schedule tabs, and does not load the timeline on the MAR tab', () => {
    render(<Immunization />);
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'MAR',
      'Immunization Details',
      'Schedule',
    ]);
    expect(screen.getByRole('tab', { name: 'MAR' })).toHaveAttribute('aria-selected', 'true');
    expect(timelineProps).not.toHaveBeenCalled();
  });

  it('opens each tab at its own address', async () => {
    render(<Immunization />);
    fireEvent.click(screen.getByRole('tab', { name: 'Schedule' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/in-person/appt-1/immunization/schedule'));
    fireEvent.click(screen.getByRole('tab', { name: 'Immunization Details' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/in-person/appt-1/immunization/vaccine-details'));
  });

  it("shows the patient's timeline for this visit on the Schedule tab", () => {
    params.tabName = 'schedule';
    render(<Immunization />);
    expect(screen.getByRole('tab', { name: 'Schedule' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('timeline')).toBeVisible();
    expect(timelineProps).toHaveBeenCalledWith({ patientId: 'pat-1', encounterId: 'enc-1', readOnly: false });
  });

  it('is read-only on a visit that can no longer be changed', () => {
    params.tabName = 'schedule';
    accessibility.isAppointmentReadOnly = true;
    render(<Immunization />);
    expect(timelineProps).toHaveBeenCalledWith({ patientId: 'pat-1', encounterId: 'enc-1', readOnly: true });
  });

  it('goes back from Schedule to the MAR tab', async () => {
    params.tabName = 'schedule';
    render(<Immunization />);
    fireEvent.click(screen.getByRole('tab', { name: 'MAR' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/in-person/appt-1/immunization/mar'));
  });
});
