import { NonInsuranceOrganizationItem } from './non-insurance-org.types';

const exampleTpa = (
  id: string,
  name: string,
  address: NonInsuranceOrganizationItem['address']
): NonInsuranceOrganizationItem => ({
  id,
  name,
  employer: false,
  organizationType: 'tpa',
  active: true,
  address,
  contacts: [],
  covers: [],
});

// Prototype-only: sample third party administrators shown next to the stored organizations in the
// billing app, the clinical app and the Medical Requests Portal. They are not stored anywhere.
export const EXAMPLE_TPAS: NonInsuranceOrganizationItem[] = [
  exampleTpa('tpa-corvel', 'CorVel Corporation', {
    line1: '100 Example Way',
    city: 'Fort Worth',
    state: 'TX',
    zip: '76102',
  }),
  exampleTpa('tpa-gallagher', 'Gallagher Bassett Services', {
    line1: '200 Example Way',
    city: 'Chicago',
    state: 'IL',
    zip: '60601',
  }),
  exampleTpa('tpa-sedgwick', 'Sedgwick Claims Management Services', {
    line1: '300 Example Way',
    city: 'Memphis',
    state: 'TN',
    zip: '38103',
  }),
];
