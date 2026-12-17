// Prototype-only: sample requests from organizations, until requests come from the backend. The
// clinical app lists them and the local zambda server checks patients against them. The patient
// portal must import only types from here, so that birthdays stay out of its bundle.

export type ExampleRequestId = 'req-1012' | 'req-1011' | 'req-1010' | 'req-1003';

export interface ExampleRequest {
  id: ExampleRequestId;
  organizationName: string;
  patient: {
    firstName: string;
    lastName: string;
    dateOfBirth: string;
    sex: 'male' | 'female';
    phoneNumber: string;
    email: string;
  };
  serviceCategory: 'occupational-medicine';
  /** One of the Occupational Medicine reasons for visit offered at booking. */
  reason: 'Physical' | 'Testing' | 'Injury';
  reasonAdditional: string;
}

/** Tag on an appointment booked from a request; its code is the request id. */
export const EXAMPLE_REQUEST_TAG_SYSTEM = 'https://fhir.ottehr.com/CodeSystem/prototype-request';

export interface ExampleRequestInvitation {
  organizationName: string;
}

/** What the patient portal may show once the birthday matched. */
export interface ExampleRequestVerification extends ExampleRequestInvitation {
  firstName: string;
  phoneLastDigits: string;
  serviceCategory: ExampleRequest['serviceCategory'];
  reason: string;
}

export const EXAMPLE_REQUESTS: ExampleRequest[] = [
  {
    id: 'req-1012',
    organizationName: 'Horns & Hooves',
    patient: {
      firstName: 'Tess',
      lastName: 'Hollings',
      dateOfBirth: '1993-02-18',
      sex: 'female',
      phoneNumber: '5125550131',
      email: 'tess.hollings@example.com',
    },
    serviceCategory: 'occupational-medicine',
    reason: 'Physical',
    reasonAdditional: 'Pre-Employment',
  },
  {
    id: 'req-1011',
    organizationName: 'Horns & Hooves',
    patient: {
      firstName: 'Marcus',
      lastName: 'Lee',
      dateOfBirth: '1988-07-02',
      sex: 'male',
      phoneNumber: '5125550144',
      email: 'marcus.lee@example.com',
    },
    serviceCategory: 'occupational-medicine',
    reason: 'Testing',
    reasonAdditional: 'Random',
  },
  {
    id: 'req-1010',
    organizationName: 'Horns & Hooves',
    patient: {
      firstName: 'Lena',
      lastName: 'Fox',
      dateOfBirth: '1991-11-30',
      sex: 'female',
      phoneNumber: '5125550119',
      email: 'lena.fox@example.com',
    },
    serviceCategory: 'occupational-medicine',
    reason: 'Physical',
    reasonAdditional: 'Periodic',
  },
  {
    id: 'req-1003',
    organizationName: 'Horns & Hooves',
    patient: {
      firstName: 'Jake',
      lastName: 'Morrison',
      dateOfBirth: '1983-08-16',
      sex: 'male',
      phoneNumber: '5125550114',
      email: 'jake.morrison@example.com',
    },
    serviceCategory: 'occupational-medicine',
    reason: 'Injury',
    reasonAdditional: 'Post-Injury, return to work',
  },
];
