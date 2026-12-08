import AddPatient from 'src/pages/AddPatient';
import { defineStory } from '../../harness/story';
import { duplicateCandidate, enterNewPatientAndSubmit, zambda } from './_addPatient';

export default defineStory({
  title: 'Add patient — patient may already exist',
  source: 'apps/ehr/src/pages/AddPatient.tsx',
  base: 'AppDialog',
  kind: 'picker',
  where:
    'Patients → Add Patient (or Visits → Add Visit) → search, "Patient not found", enter a new patient → submit, when a patient with the same name and date of birth exists',
  route: '/patients/add',
  mocks: [{ url: 'check-duplicate-patients', response: zambda({ candidates: [duplicateCandidate] }) }],
  render: () => <AddPatient patientOnly />,
  play: enterNewPatientAndSubmit,
  notes:
    'Add Patient page (patient only). The patient search returns nothing (empty mocked bundle); the check-duplicate-patients zambda is mocked to return one matching patient, which is preselected.',
});
