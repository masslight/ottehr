import { GetDocumentPacketPreviewOutput } from 'utils/lib/types/api/document-packet.types';
import { ReferralDTO } from 'utils/lib/types/api/referrals/referrals.types';

export const patientId = '4f0c2f5e-8d0a-4f3b-9a56-0d6c1f7f2a11';
export const encounterId = '6b1e9c3a-7d2f-4e8b-a5c0-3f9d1e2b4a77';
export const appointmentId = '7c3b1c0e-52f6-4a0b-9d5e-2f4b8a6d9e10';

export const referral: ReferralDTO = {
  id: '11111111-1111-4111-8111-111111111111',
  patientId,
  encounterId,
  appointmentId,
  specialty: 'Orthopedics',
  recipient: {
    contactId: '5f0c8a8e-3a53-4b7e-9d0a-6f1f5c2f7b11',
    name: 'Riverside Orthopedic Associates',
    organizationName: 'Riverside Orthopedic Associates',
    fax: '+15185550188',
  },
  reason: 'Distal radius fracture, closed; evaluate for reduction vs cast',
  urgency: 'urgent',
  whatIsAsked: 'evaluate-and-treat',
  whoSchedules: 'patient',
  responseRequested: true,
  includeDocuments: ['progress-note', 'radiology-results'],
  earlierDocuments: [
    {
      id: 'a3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
      title: 'XR wrist 3 views.pdf',
      date: '2026-09-23T15:00:00.000Z',
      visitDate: '2026-09-22T15:00:00.000Z',
    },
  ],
  notesToRecipient: 'Splint applied in clinic. Neurovascularly intact.',
  referringProvider: { id: 'p1', name: 'Jordan Rivera, MD' },
  status: 'not-sent',
  createdAt: '2026-11-01T15:00:00.000Z',
  responseDocumentReferenceIds: [],
};

/** What the packet preview zambda answers for this visit (and for the referral packet). */
export const packetPreview: GetDocumentPacketPreviewOutput = {
  documents: [
    { kind: 'progress-note', available: true, count: 1 },
    { kind: 'discharge-summary', available: true, count: 1 },
    { kind: 'lab-results', available: false },
    { kind: 'radiology-results', available: true, count: 1 },
    { kind: 'patient-education', available: false },
  ],
  hasSavedPcp: false,
  senderFaxNumber: '+12125550100',
};
