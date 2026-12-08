import { VisitType } from 'config-types/config/booking';
import { dataTestIds } from 'src/constants/data-test-ids';
import AddPatient from 'src/pages/AddPatient';
import { SLUG_SYSTEM } from 'utils/lib/fhir/constants';
import { BOOKING_CONFIG } from 'utils/lib/ottehr-config/booking';
import { defineStory } from '../../harness/story';
import { duplicateCandidate, enterNewPatient, submitAndWaitForDialog, zambda } from './_addPatient';

const location = {
  resourceType: 'Location',
  id: 'loc-1',
  status: 'active',
  name: 'Downtown Clinic',
  address: { state: 'NY', city: 'New York' },
  identifier: [{ system: SLUG_SYSTEM, value: 'downtown-clinic' }],
};
const schedule = {
  resourceType: 'Schedule',
  id: 'sched-1',
  active: true,
  actor: [{ reference: 'Location/loc-1' }],
};

const ids = dataTestIds.addPatientPage;
const walkInLabel = BOOKING_CONFIG.ehrBookingOptions.find((o) => o.id === VisitType.InPersonWalkIn)?.label ?? '';

export default defineStory({
  title: 'Add visit — patients may already exist (one cannot be booked)',
  source: 'apps/ehr/src/pages/AddPatient.tsx',
  base: 'AppDialog',
  kind: 'picker',
  where:
    'Visits → Add Visit → walk-in visit, enter a new patient → submit, when several patients with the same name and date of birth exist',
  route: '/visits/add',
  mocks: [
    {
      url: /\/fhir\/Location\b/,
      response: {
        resourceType: 'Bundle',
        type: 'searchset',
        total: 1,
        entry: [{ resource: location }, { resource: schedule }],
      },
    },
    {
      url: 'check-duplicate-patients',
      response: zambda({
        candidates: [
          duplicateCandidate,
          {
            patientId: 'dup-2',
            firstName: 'Morgan',
            lastName: 'Lee',
            dateOfBirth: '1990-06-15',
            sex: 'female',
            phone: { status: 'no-account' },
          },
        ],
      }),
    },
  ],
  render: () => <AddPatient />,
  play: async (ctx) => {
    const { user, screen } = ctx;
    const visitType = await screen.findByTestId(ids.visitTypeDropdown, {}, { timeout: 10000 });
    await user.click(visitType.querySelector('[role="combobox"]') as HTMLElement);
    await user.click(await screen.findByRole('option', { name: walkInLabel }));
    const service = screen.getByTestId(ids.serviceCategoryDropdown).querySelector('[role="combobox"]') as HTMLElement;
    if (!/\w/.test(service.textContent ?? '')) {
      await user.click(service);
      await user.click((await screen.findAllByRole('option'))[0]);
    }
    await user.click(screen.getByTestId(ids.bookableSelect).querySelector('input') as HTMLElement);
    await user.click(await screen.findByRole('option', { name: /Downtown Clinic/ }, { timeout: 5000 }));
    await enterNewPatient(ctx);
    const reason = await screen.findByTestId(ids.reasonForVisitDropdown);
    await user.click(reason.querySelector('[role="combobox"]') as HTMLElement);
    await user.click((await screen.findAllByRole('option'))[0]);
    await submitAndWaitForDialog(ctx);
  },
  notes:
    'Add Visit page (walk-in, one mocked Location). The check-duplicate-patients zambda is mocked to return two matches; the second has no linked account with a verified phone, so it is disabled with the reason shown (Add Visit only) and nothing is preselected.',
});
