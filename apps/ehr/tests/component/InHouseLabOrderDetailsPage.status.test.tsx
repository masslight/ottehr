import { render, screen } from '@testing-library/react';
import { InHouseOrderDetailPageItemDTO } from 'utils/lib/types/data/in-house/in-house.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useNavigate: () => vi.fn(),
    useParams: () => ({ serviceRequestID: 'sr-1' }),
  };
});

vi.mock('../../src/hooks/useAppClients', () => ({
  useApiClients: () => ({ oystehrZambda: {} }),
}));

vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({ encounter: { id: 'enc-1' } }),
}));

vi.mock('../../src/features/common/DetailPageContainer', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('../../src/features/in-house-labs/components/InHouseLabsBreadcrumbs', () => ({
  InHouseLabsBreadcrumbs: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('../../src/features/in-house-labs/components/details/CollectSampleView', () => ({
  CollectSampleView: () => <div data-testid="collect-sample-view" />,
}));

vi.mock('../../src/features/in-house-labs/components/details/InHouseLabResults', () => ({
  InHouseLabResults: () => <div data-testid="results-view" />,
}));

vi.mock('../../src/api/api', () => ({
  getInHouseOrders: vi.fn(),
  collectInHouseLabSpecimen: vi.fn(),
}));

import { getInHouseOrders } from '../../src/api/api';
import { InHouseLabTestDetailsPage } from '../../src/features/in-house-labs/pages/InHouseLabOrderDetailsPage';

const order = (status: string): InHouseOrderDetailPageItemDTO =>
  ({
    serviceRequestId: 'sr-1',
    testItemName: 'Rapid Strep',
    status,
    labDetails: { orderMode: 'normal' },
  }) as unknown as InHouseOrderDetailPageItemDTO;

describe('InHouseLabTestDetailsPage — order status', () => {
  beforeEach(() => {
    vi.mocked(getInHouseOrders).mockReset();
  });

  it('reads the order again when its status is not recognized yet, as right after the sample is marked collected', async () => {
    vi.mocked(getInHouseOrders)
      .mockResolvedValueOnce([order('UNKNOWN')] as never)
      .mockResolvedValueOnce([order('ORDERED')] as never);

    render(<InHouseLabTestDetailsPage />);

    expect(await screen.findByTestId('collect-sample-view', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByText(/Status could not be parsed/)).not.toBeInTheDocument();
    expect(getInHouseOrders).toHaveBeenCalledTimes(2);
  });

  it('reads the order once when its status is recognized', async () => {
    vi.mocked(getInHouseOrders).mockResolvedValue([order('COLLECTED')] as never);

    render(<InHouseLabTestDetailsPage />);

    expect(await screen.findByTestId('results-view')).toBeInTheDocument();
    expect(getInHouseOrders).toHaveBeenCalledTimes(1);
  });
});
