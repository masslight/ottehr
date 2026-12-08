import AddPatient from 'src/pages/AddPatient';
import { defineStory } from '../../harness/story';
import { enterNewPatientAndSubmit } from './_addPatient';

export default defineStory({
  title: "Add patient — couldn't check for existing patients",
  source: 'apps/ehr/src/pages/AddPatient.tsx',
  base: 'AppDialog',
  kind: 'confirm',
  where:
    'Patients → Add Patient (or Visits → Add Visit) → enter a new patient → submit, when the duplicate-patient check fails',
  route: '/patients/add',
  mocks: [{ url: 'check-duplicate-patients', status: 500, response: { message: 'Internal error' } }],
  render: () => <AddPatient patientOnly />,
  play: enterNewPatientAndSubmit,
  notes: 'Add Patient page (patient only); the check-duplicate-patients zambda is mocked to answer 500.',
});
