import Oystehr from '@oystehr/sdk';
import { DocumentReference, Encounter, Patient, ServiceRequest } from 'fhir/r4b';
import { buildFollowupEncounterType } from 'utils/lib/fhir/encounter';
import { REFERRAL_FORM_DOC_REF_DOCTYPE, REFERRAL_ORDER_TYPE_TAG, withReferralDetails } from 'utils/lib/fhir/referral';
import { ReferralStatus } from 'utils/lib/types/api/referrals/referrals.types';
import { FAX_PACKET_CODE, MEDICAL_RECORD_EXPORT_CODE } from 'utils/lib/types/data/paperwork/paperwork.constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetAppointmentAndRelatedResources = vi.fn();
vi.mock('../../src/shared/pdf/visit-details-pdf/get-video-resources', () => ({
  getAppointmentAndRelatedResources: (...args: unknown[]) => mockGetAppointmentAndRelatedResources(...args),
}));

const mockCollectVisitPacketParts = vi.fn();
vi.mock('../../src/shared/document-packet/collect-visit-documents', () => ({
  collectVisitPacketParts: (...args: unknown[]) => mockCollectVisitPacketParts(...args),
}));

const mockBuildDocumentPacketSection = vi.fn();
vi.mock('../../src/shared/document-packet/build-document-packet', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  buildDocumentPacketSection: (...args: unknown[]) => mockBuildDocumentPacketSection(...args),
}));

const mockGetOrCreateReferralForm = vi.fn();
vi.mock('../../src/shared/referrals/referral-form', () => ({
  getOrCreateReferralForm: (...args: unknown[]) => mockGetOrCreateReferralForm(...args),
}));

const mockLoadReferralDocuments = vi.fn();
vi.mock('../../src/shared/referrals/referral-documents', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  loadReferralDocuments: (...args: unknown[]) => mockLoadReferralDocuments(...args),
}));

const mockAssertZ3UrlInProject = vi.fn();
vi.mock('../../src/shared/presigned-file-urls/helpers', () => ({
  assertZ3UrlInProject: (...args: unknown[]) => mockAssertZ3UrlInProject(...args),
}));

import {
  assertReferralFaxable,
  resolveDocumentPacketPlan,
} from '../../src/shared/document-packet/resolve-packet-source';

const PATIENT_ID = 'patient-1';
const MAY = { from: '2026-05-01T00:00:00.000Z', to: '2026-05-31T23:59:59.999Z' };

const patient: Patient = {
  resourceType: 'Patient',
  id: PATIENT_ID,
  name: [{ given: ['Oliver'], family: 'Black' }],
};

const visitResources = (appointmentId: string, over: Record<string, unknown> = {}): any => ({
  appointment: {
    resourceType: 'Appointment',
    id: appointmentId,
    start: '2026-05-05T13:30:00.000Z',
    serviceCategory: [
      { coding: [{ system: 'https://fhir.ottehr.com/CodeSystem/service-category', code: 'urgent-care' }] },
    ],
  },
  encounter: { resourceType: 'Encounter', id: `encounter-${appointmentId}` },
  patient,
  timezone: 'America/New_York',
  location: { resourceType: 'Location', id: 'location-1' },
  listResources: [],
  ...over,
});

const docRef = (id: string, url: string, over: Partial<DocumentReference> = {}): DocumentReference => ({
  resourceType: 'DocumentReference',
  id,
  status: 'current',
  date: `2026-05-0${id.slice(-1)}T00:00:00.000Z`,
  subject: { reference: `Patient/${PATIENT_ID}` },
  content: [{ attachment: { url } }],
  ...over,
});

let searchResults: unknown[] = [];
let visitSearchResults: unknown[] = [];
let encounterSearchResults: unknown[] = [];
let documentsById: Record<string, DocumentReference> = {};
let resourcesById: Record<string, unknown> = {};

const oystehr = {
  fhir: {
    get: vi.fn(({ resourceType, id }: { resourceType: string; id: string }) =>
      Promise.resolve(resourceType === 'Patient' ? patient : resourcesById[id] ?? documentsById[id])
    ),
    search: vi.fn(({ resourceType, params }: { resourceType: string; params?: { name: string; value: string }[] }) => {
      const ids = params?.find((param) => param.name === '_id')?.value.split(',');
      const results = (): unknown[] => {
        if (resourceType === 'Appointment') return visitSearchResults;
        if (resourceType === 'Encounter') {
          return ids
            ? encounterSearchResults.filter((encounter: any) => ids.includes(encounter.id))
            : encounterSearchResults;
        }
        // Returned in reverse, since a FHIR search does not promise to keep the order of the ids it was given.
        if (resourceType === 'DocumentReference' && ids) {
          return ids
            .map((id) => documentsById[id])
            .filter(Boolean)
            .reverse();
        }
        return searchResults;
      };
      return Promise.resolve({ unbundle: results, link: [] } as unknown as never);
    }),
  },
} as unknown as Oystehr;

const resolve = (source: any): ReturnType<typeof resolveDocumentPacketPlan> =>
  resolveDocumentPacketPlan({ oystehr, token: 'token', secrets: null, source });

describe('resolveDocumentPacketPlan', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchResults = [];
    visitSearchResults = [];
    encounterSearchResults = [];
    documentsById = {};
    resourcesById = {};
    mockGetAppointmentAndRelatedResources.mockImplementation((_oystehr, appointmentId: string) =>
      Promise.resolve(visitResources(appointmentId))
    );
    mockCollectVisitPacketParts.mockResolvedValue([{ kind: 'progress-note', title: 'Visit/Progress Note' }]);
    mockBuildDocumentPacketSection.mockImplementation(({ subject, parts }: any) =>
      Promise.resolve({ subject, parts, bytes: new Uint8Array([1]), pageCount: 2 })
    );
  });

  it('files a single-visit packet against that visit', async () => {
    const plan = await resolve({ type: 'visit', appointmentId: 'appointment-1' });

    expect(plan.sections).toHaveLength(1);
    expect(plan.sourceType).toBe('visit');
    expect(plan.sections[0].subject).toMatchObject({
      visitId: 'appointment-1',
      dateOfService: '05/05/2026',
      visitTypeLabel: 'Urgent Care Visit',
    });
    expect(plan.appointmentId).toBe('appointment-1');
    expect(plan.encounterId).toBe('encounter-appointment-1');
  });

  it('gives each selected visit its own cover sheet and names no single visit', async () => {
    const plan = await resolve({
      type: 'visits',
      patientId: PATIENT_ID,
      appointmentIds: ['appointment-1', 'appointment-2'],
    });

    expect(plan.sections.map((section) => section.subject.visitId)).toEqual(['appointment-1', 'appointment-2']);
    expect(plan.sourceType).toBe('visits');
    // A packet spanning visits belongs to none of them, so it is filed on the patient instead.
    expect(plan.appointmentId).toBeUndefined();
    expect(plan.encounterId).toBeUndefined();
  });

  it('skips a visit with nothing to send rather than introducing an empty cover sheet', async () => {
    mockCollectVisitPacketParts.mockImplementation(({ visitResources: visit }: any) =>
      Promise.resolve(visit.appointment.id === 'appointment-2' ? [] : [{ title: 'Visit/Progress Note' }])
    );

    const plan = await resolve({
      type: 'visits',
      patientId: PATIENT_ID,
      appointmentIds: ['appointment-1', 'appointment-2'],
    });

    expect(plan.sections.map((section) => section.subject.visitId)).toEqual(['appointment-1']);
  });

  it('looks visits up with bounded concurrency and builds their sections one at a time', async () => {
    let visitLookupsInFlight = 0;
    let peakVisitLookups = 0;
    mockGetAppointmentAndRelatedResources.mockImplementation(async (_oystehr: unknown, appointmentId: string) => {
      visitLookupsInFlight++;
      peakVisitLookups = Math.max(peakVisitLookups, visitLookupsInFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      visitLookupsInFlight--;
      return visitResources(appointmentId);
    });

    let sectionBuildsInFlight = 0;
    let peakSectionBuilds = 0;
    mockBuildDocumentPacketSection.mockImplementation(async ({ subject, parts }: any) => {
      sectionBuildsInFlight++;
      peakSectionBuilds = Math.max(peakSectionBuilds, sectionBuildsInFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      sectionBuildsInFlight--;
      return { subject, parts, bytes: new Uint8Array([1]), pageCount: 2 };
    });

    await resolve({
      type: 'visits',
      patientId: PATIENT_ID,
      appointmentIds: Array.from({ length: 10 }, (_unused, index) => `appointment-${index}`),
    });

    expect(peakVisitLookups).toBeLessThanOrEqual(3);
    // Sections download their own documents in parallel, so they are assembled one visit at a time.
    expect(peakSectionBuilds).toBe(1);
  });

  it('files a multi-visit packet with the patient folders that already exist', async () => {
    const faxFolder = { resourceType: 'List', id: 'list-1', status: 'current', mode: 'working' };
    searchResults = [faxFolder];

    const plan = await resolve({
      type: 'visits',
      patientId: PATIENT_ID,
      appointmentIds: ['appointment-1', 'appointment-2'],
    });

    // Handing on an empty array would read as "no folder yet" and mint a duplicate of this one.
    expect(plan.listResources).toEqual([faxFolder]);
  });

  it('keeps using the folders the visit lookup already carries', async () => {
    const visitFolder = { resourceType: 'List', id: 'visit-list', status: 'current', mode: 'working' };
    mockGetAppointmentAndRelatedResources.mockResolvedValue(
      visitResources('appointment-1', { listResources: [visitFolder] })
    );

    const plan = await resolve({ type: 'visit', appointmentId: 'appointment-1' });

    expect(plan.listResources).toEqual([visitFolder]);
    // The visit lookup already carries them, so no extra folder search is made.
    expect(oystehr.fhir.search).not.toHaveBeenCalled();
  });

  it('spends one size budget across every visit of a packet', async () => {
    await resolve({
      type: 'visits',
      patientId: PATIENT_ID,
      appointmentIds: ['appointment-1', 'appointment-2'],
    });

    const budgets = mockBuildDocumentPacketSection.mock.calls.map((call) => call[0].budget);
    expect(budgets).toHaveLength(2);
    expect(budgets[0]).toBe(budgets[1]);
  });

  it('refuses a visit that belongs to another patient', async () => {
    mockGetAppointmentAndRelatedResources.mockResolvedValue(
      visitResources('appointment-1', { patient: { ...patient, id: 'someone-else' } })
    );

    await expect(resolve({ type: 'visits', patientId: PATIENT_ID, appointmentIds: ['appointment-1'] })).rejects.toEqual(
      expect.objectContaining({ message: expect.stringContaining('does not belong to this patient') })
    );
  });

  it('titles a medical-record packet and leaves out what a fax cannot carry', async () => {
    searchResults = [
      docRef('doc-2', 'https://z3.example/doc-2.pdf'),
      docRef('doc-1', 'https://z3.example/doc-1.pdf'),
      docRef('doc-3', 'https://z3.example/medical_record.zip', {
        type: { coding: [{ code: MEDICAL_RECORD_EXPORT_CODE }] },
      }),
      docRef('doc-4', 'https://z3.example/prior-fax-packet.pdf', {
        type: { coding: [{ code: FAX_PACKET_CODE }] },
      }),
    ];

    const plan = await resolve({ type: 'medical-record', patientId: PATIENT_ID, dateRange: MAY });

    expect(plan.sourceType).toBe('medical-record');
    expect(plan.sections[0].subject).toMatchObject({ visitTypeLabel: 'Medical Record', patientId: PATIENT_ID });
    expect(plan.sections[0].subject.visitId).toBeUndefined();
    // Oldest first, and the record's own zip archive is not part of the record.
    expect(mockBuildDocumentPacketSection.mock.calls[0][0].parts.map((part: any) => part.z3Url)).toEqual([
      'https://z3.example/doc-1.pdf',
      'https://z3.example/doc-2.pdf',
    ]);
  });

  it('faxes only the documents inside the requested date range, placing visit paperwork on its visit', async () => {
    searchResults = [
      docRef('doc-1', 'https://z3.example/doc-1.pdf'),
      docRef('doc-2', 'https://z3.example/doc-2.pdf'),
      docRef('doc-3', 'https://z3.example/doc-3.pdf'),
      docRef('doc-4', 'https://z3.example/paperwork.pdf', {
        context: { related: [{ reference: 'Appointment/appointment-may-2' }] },
      }),
    ];
    visitSearchResults = [{ resourceType: 'Appointment', id: 'appointment-may-2', start: '2026-05-02T15:00:00.000Z' }];

    await resolve({
      type: 'medical-record',
      patientId: PATIENT_ID,
      dateRange: { from: '2026-05-02T00:00:00.000Z', to: '2026-05-02T23:59:59.999Z' },
    });

    expect(mockBuildDocumentPacketSection.mock.calls[0][0].parts.map((part: any) => part.z3Url)).toEqual([
      'https://z3.example/doc-2.pdf',
      'https://z3.example/paperwork.pdf',
    ]);
  });

  it("faxes a follow-up's documents with the follow-up's month, not the main visit's", async () => {
    searchResults = [
      docRef('doc-1', 'https://z3.example/main.pdf', {
        context: {
          related: [{ reference: 'Appointment/appointment-main' }],
          encounter: [{ reference: 'Encounter/encounter-main' }],
        },
      }),
      docRef('doc-2', 'https://z3.example/follow-up.pdf', {
        context: { encounter: [{ reference: 'Encounter/encounter-follow-up' }] },
      }),
    ];
    visitSearchResults = [{ resourceType: 'Appointment', id: 'appointment-main', start: '2026-09-14T14:00:00.000Z' }];
    encounterSearchResults = [
      {
        resourceType: 'Encounter',
        id: 'encounter-main',
        status: 'finished',
        class: { code: 'AMB' },
        appointment: [{ reference: 'Appointment/appointment-main' }],
      },
      {
        resourceType: 'Encounter',
        id: 'encounter-follow-up',
        status: 'finished',
        class: { code: 'VR' },
        type: buildFollowupEncounterType('annotation'),
        partOf: { reference: 'Encounter/encounter-main' },
        appointment: [{ reference: 'Appointment/appointment-main' }],
        period: { start: '2026-10-23T15:00:00.000Z' },
      },
    ];

    await resolve({
      type: 'medical-record',
      patientId: PATIENT_ID,
      dateRange: { from: '2026-10-01T00:00:00.000-04:00', to: '2026-10-31T23:59:59.999-04:00' },
    });

    expect(mockBuildDocumentPacketSection.mock.calls[0][0].parts.map((part: any) => part.z3Url)).toEqual([
      'https://z3.example/follow-up.pdf',
    ]);
  });

  it('preserves the content type needed to render image documents', async () => {
    searchResults = [
      docRef('doc-1', 'https://z3.example/photo.png', {
        content: [{ attachment: { url: 'https://z3.example/photo.png', contentType: 'image/png' } }],
      }),
    ];

    await resolve({ type: 'medical-record', patientId: PATIENT_ID, dateRange: MAY });

    expect(mockBuildDocumentPacketSection.mock.calls[0][0].parts[0]).toMatchObject({
      z3Url: 'https://z3.example/photo.png',
      contentType: 'image/png',
    });
  });

  it('faxes one document under the patient it belongs to, with no visit label', async () => {
    documentsById = { 'doc-1': docRef('doc-1', 'https://z3.example/doc-1.pdf') };

    const plan = await resolve({ type: 'document', patientId: PATIENT_ID, documentReferenceId: 'doc-1' });

    expect(plan.sourceType).toBe('document');
    expect(plan.sections[0].subject.visitTypeLabel).toBeUndefined();
    expect(mockBuildDocumentPacketSection.mock.calls[0][0].parts).toHaveLength(1);
    // Filed on no visit: no Visit column, and the email's notice falls back to "contact the sender".
    expect(plan.appointmentId).toBeUndefined();
    expect(plan.encounterId).toBeUndefined();
    expect(plan.location).toBeUndefined();
    expect(mockGetAppointmentAndRelatedResources).not.toHaveBeenCalled();
  });

  it('emails a single-document request the PDF it was queued for, not a zip', async () => {
    documentsById = { 'doc-1': docRef('doc-1', 'https://z3.example/doc-1.pdf') };

    const plan = await resolveDocumentPacketPlan({
      oystehr,
      token: 'token',
      secrets: null,
      source: { type: 'document', patientId: PATIENT_ID, documentReferenceId: 'doc-1' },
      needsPdf: false,
    });

    expect(plan.emailFormat).toBeUndefined();
    const [args] = mockBuildDocumentPacketSection.mock.calls[0];
    expect(args.renderPdf).toBeUndefined();
    expect(args.keepOriginals).toBeUndefined();
  });

  it("files an intake document with the Appointment it names, and takes that visit's office", async () => {
    documentsById = {
      'doc-1': docRef('doc-1', 'https://z3.example/consent.pdf', {
        context: { related: [{ reference: 'Patient/patient-1' }, { reference: 'Appointment/appointment-1' }] },
      }),
    };

    const plan = await resolve({ type: 'document', patientId: PATIENT_ID, documentReferenceId: 'doc-1' });

    expect(mockGetAppointmentAndRelatedResources).toHaveBeenCalledWith(oystehr, 'appointment-1', true);
    // The packet lands on the visit (Docs and Action Logs "Visit" columns), and the visit's office is the
    // location whose support or main phone the email tells a wrong recipient to call.
    expect(plan.appointmentId).toBe('appointment-1');
    expect(plan.encounterId).toBe('encounter-appointment-1');
    expect(plan.location).toEqual({ resourceType: 'Location', id: 'location-1' });
    expect(plan.timezone).toBe('America/New_York');
  });

  it("files an EHR upload with its encounter's visit, keeping the document's own encounter", async () => {
    documentsById = {
      'doc-1': docRef('doc-1', 'https://z3.example/upload.pdf', {
        context: { encounter: [{ reference: 'Encounter/encounter-follow-up' }] },
      }),
    };
    encounterSearchResults = [
      {
        resourceType: 'Encounter',
        id: 'encounter-follow-up',
        status: 'finished',
        class: { code: 'VR' },
        type: buildFollowupEncounterType('annotation'),
        appointment: [{ reference: 'Appointment/appointment-1' }],
      },
    ];

    const plan = await resolve({ type: 'document', patientId: PATIENT_ID, documentReferenceId: 'doc-1' });

    // Uploads name only the encounter, so its Appointment is what leads to the visit's office.
    expect(mockGetAppointmentAndRelatedResources).toHaveBeenCalledWith(oystehr, 'appointment-1', true);
    expect(plan.appointmentId).toBe('appointment-1');
    // A follow-up's document stays on the follow-up rather than moving to the main encounter.
    expect(plan.encounterId).toBe('encounter-follow-up');
    expect(plan.location).toEqual({ resourceType: 'Location', id: 'location-1' });
  });

  it("keeps a document on the patient when its visit is someone else's", async () => {
    documentsById = {
      'doc-1': docRef('doc-1', 'https://z3.example/doc-1.pdf', {
        context: { related: [{ reference: 'Appointment/appointment-1' }] },
      }),
    };
    mockGetAppointmentAndRelatedResources.mockResolvedValue(
      visitResources('appointment-1', { patient: { ...patient, id: 'someone-else' } })
    );

    const plan = await resolve({ type: 'document', patientId: PATIENT_ID, documentReferenceId: 'doc-1' });

    expect(plan.appointmentId).toBeUndefined();
    expect(plan.location).toBeUndefined();
  });

  it('keeps a document on the patient when its encounter names no visit', async () => {
    documentsById = {
      'doc-1': docRef('doc-1', 'https://z3.example/doc-1.pdf', {
        context: { encounter: [{ reference: 'Encounter/encounter-gone' }] },
      }),
    };

    const plan = await resolve({ type: 'document', patientId: PATIENT_ID, documentReferenceId: 'doc-1' });

    expect(mockGetAppointmentAndRelatedResources).not.toHaveBeenCalled();
    expect(plan.appointmentId).toBeUndefined();
    expect(plan.encounterId).toBeUndefined();
  });

  it('refuses a document that belongs to another patient', async () => {
    documentsById = {
      'doc-1': docRef('doc-1', 'https://z3.example/doc-1.pdf', { subject: { reference: 'Patient/someone-else' } }),
    };

    await expect(resolve({ type: 'document', patientId: PATIENT_ID, documentReferenceId: 'doc-1' })).rejects.toEqual(
      expect.objectContaining({ message: expect.stringContaining('does not belong to this patient') })
    );
  });

  it('refuses a prior fax packet as a new single-document source', async () => {
    documentsById = {
      'doc-1': docRef('doc-1', 'https://z3.example/prior-fax.pdf', {
        type: { coding: [{ code: FAX_PACKET_CODE }] },
      }),
    };

    await expect(resolve({ type: 'document', patientId: PATIENT_ID, documentReferenceId: 'doc-1' })).rejects.toEqual(
      expect.objectContaining({ message: expect.stringContaining('cannot be used as packet source documents') })
    );
  });

  describe('for documents chosen in the Docs table', () => {
    const documents = (ids: string[]): any => ({ type: 'documents', patientId: PATIENT_ID, documentReferenceIds: ids });

    it('sends them oldest first in one section behind one cover sheet, keeping the files for an emailed zip', async () => {
      documentsById = {
        'doc-3': docRef('doc-3', 'https://z3.example/c.pdf'),
        'doc-1': docRef('doc-1', 'https://z3.example/a.png', {
          content: [{ attachment: { url: 'https://z3.example/a.png', contentType: 'image/png' } }],
        }),
        'doc-2': docRef('doc-2', 'https://z3.example/b.pdf'),
      };

      const plan = await resolve(documents(['doc-3', 'doc-1', 'doc-2']));

      expect(plan.sourceType).toBe('documents');
      expect(plan.emailFormat).toBe('zip');
      expect(plan.sections).toHaveLength(1);
      expect(plan.sections[0].subject.visitTypeLabel).toBeUndefined();
      const [{ parts, keepOriginals }] = mockBuildDocumentPacketSection.mock.calls[0];
      expect(parts.map((part: any) => part.z3Url)).toEqual([
        'https://z3.example/a.png',
        'https://z3.example/b.pdf',
        'https://z3.example/c.pdf',
      ]);
      expect(parts[0].contentType).toBe('image/png');
      expect(keepOriginals).toBe(true);
    });

    it('builds the merged PDF unless the caller says no recipient needs it', async () => {
      documentsById = { 'doc-1': docRef('doc-1', 'https://z3.example/a.pdf') };

      await resolve(documents(['doc-1']));
      await resolveDocumentPacketPlan({
        oystehr,
        token: 'token',
        secrets: null,
        source: documents(['doc-1']),
        needsPdf: false,
      });

      expect(mockBuildDocumentPacketSection.mock.calls.map(([args]) => args.renderPdf)).toEqual([true, false]);
    });

    it('keeps the requested order for documents of the same date', async () => {
      documentsById = {
        'doc-a': docRef('doc-a', 'https://z3.example/a.pdf', { date: '2026-05-01T00:00:00.000Z' }),
        'doc-b': docRef('doc-b', 'https://z3.example/b.pdf', { date: '2026-05-01T00:00:00.000Z' }),
      };

      await resolve(documents(['doc-b', 'doc-a']));

      expect(mockBuildDocumentPacketSection.mock.calls[0][0].parts.map((part: any) => part.z3Url)).toEqual([
        'https://z3.example/b.pdf',
        'https://z3.example/a.pdf',
      ]);
    });

    it('files the packet with the visit every document belongs to', async () => {
      documentsById = {
        'doc-1': docRef('doc-1', 'https://z3.example/a.pdf', {
          context: { related: [{ reference: 'Appointment/appointment-1' }] },
        }),
        'doc-2': docRef('doc-2', 'https://z3.example/b.pdf', {
          context: { encounter: [{ reference: 'Encounter/encounter-appointment-1' }] },
        }),
      };
      encounterSearchResults = [
        {
          resourceType: 'Encounter',
          id: 'encounter-appointment-1',
          status: 'finished',
          class: { code: 'ACUTE' },
          appointment: [{ reference: 'Appointment/appointment-1' }],
        },
      ];

      const plan = await resolve(documents(['doc-1', 'doc-2']));

      expect(mockGetAppointmentAndRelatedResources).toHaveBeenCalledTimes(1);
      expect(plan.appointmentId).toBe('appointment-1');
      // The documents name different encounters (one names none), so the visit's own encounter is used.
      expect(plan.encounterId).toBe('encounter-appointment-1');
      expect(plan.location).toEqual({ resourceType: 'Location', id: 'location-1' });
    });

    it('files the packet on the patient when the documents come from a visit and its follow-up', async () => {
      documentsById = {
        'doc-1': docRef('doc-1', 'https://z3.example/intake.pdf', {
          context: { related: [{ reference: 'Appointment/appointment-1' }] },
        }),
        'doc-2': docRef('doc-2', 'https://z3.example/follow-up.pdf', {
          context: { encounter: [{ reference: 'Encounter/encounter-follow-up' }] },
        }),
      };
      encounterSearchResults = [
        {
          resourceType: 'Encounter',
          id: 'encounter-follow-up',
          status: 'finished',
          class: { code: 'VR' },
          type: buildFollowupEncounterType('annotation'),
          appointment: [{ reference: 'Appointment/appointment-1' }],
        },
      ];

      const plan = await resolve(documents(['doc-1', 'doc-2']));

      // One Appointment, but the Docs table shows the main visit and the follow-up as two visits.
      expect(plan.appointmentId).toBeUndefined();
      expect(plan.encounterId).toBeUndefined();
      expect(plan.location).toBeUndefined();
    });

    it('reads the documents in one search and their encounters in another', async () => {
      const encounter = (id: string): any => ({
        resourceType: 'Encounter',
        id,
        status: 'finished',
        class: { code: 'ACUTE' },
        appointment: [{ reference: 'Appointment/appointment-1' }],
      });
      documentsById = {
        'doc-1': docRef('doc-1', 'https://z3.example/a.pdf', {
          context: { encounter: [{ reference: 'Encounter/encounter-1' }] },
        }),
        'doc-2': docRef('doc-2', 'https://z3.example/b.pdf', {
          context: { encounter: [{ reference: 'Encounter/encounter-2' }] },
        }),
        'doc-3': docRef('doc-3', 'https://z3.example/c.pdf', {
          context: { encounter: [{ reference: 'Encounter/encounter-1' }] },
        }),
      };
      encounterSearchResults = [encounter('encounter-1'), encounter('encounter-2')];

      await resolve(documents(['doc-1', 'doc-2', 'doc-3']));

      const searches = vi.mocked(oystehr.fhir.search).mock.calls.map(([args]: any) => args);
      expect(searches.filter((args) => args.resourceType === 'DocumentReference')).toEqual([
        expect.objectContaining({
          params: expect.arrayContaining([{ name: '_id', value: 'doc-1,doc-2,doc-3' }]),
        }),
      ]);
      expect(searches.filter((args) => args.resourceType === 'Encounter')).toEqual([
        expect.objectContaining({
          params: expect.arrayContaining([{ name: '_id', value: 'encounter-1,encounter-2' }]),
        }),
      ]);
      expect(oystehr.fhir.get).not.toHaveBeenCalledWith(expect.objectContaining({ resourceType: 'DocumentReference' }));
    });

    it('refuses the whole send when a document no longer exists', async () => {
      documentsById = { 'doc-1': docRef('doc-1', 'https://z3.example/a.pdf') };

      await expect(resolve(documents(['doc-1', 'doc-gone']))).rejects.toEqual(
        expect.objectContaining({ message: expect.stringContaining('was not found') })
      );
      expect(mockBuildDocumentPacketSection).not.toHaveBeenCalled();
    });

    it('orders by instant, not by date text, and puts undated documents last, as the dialog lists them', async () => {
      documentsById = {
        'doc-undated': docRef('doc-undated', 'https://z3.example/undated.pdf', { date: undefined }),
        // 01:00 at UTC-05:00 is 06:00 UTC, after the 03:00 UTC document, though its text sorts first.
        'doc-later': docRef('doc-later', 'https://z3.example/later.pdf', { date: '2026-05-01T01:00:00-05:00' }),
        'doc-earlier': docRef('doc-earlier', 'https://z3.example/earlier.pdf', { date: '2026-05-01T03:00:00Z' }),
      };

      await resolve(documents(['doc-undated', 'doc-later', 'doc-earlier']));

      expect(mockBuildDocumentPacketSection.mock.calls[0][0].parts.map((part: any) => part.z3Url)).toEqual([
        'https://z3.example/earlier.pdf',
        'https://z3.example/later.pdf',
        'https://z3.example/undated.pdf',
      ]);
    });

    it('files the packet on the patient when the documents span visits', async () => {
      documentsById = {
        'doc-1': docRef('doc-1', 'https://z3.example/a.pdf', {
          context: { related: [{ reference: 'Appointment/appointment-1' }] },
        }),
        'doc-2': docRef('doc-2', 'https://z3.example/b.pdf', {
          context: { related: [{ reference: 'Appointment/appointment-2' }] },
        }),
      };

      const plan = await resolve(documents(['doc-1', 'doc-2']));

      expect(mockGetAppointmentAndRelatedResources).not.toHaveBeenCalled();
      expect(plan.appointmentId).toBeUndefined();
      expect(plan.encounterId).toBeUndefined();
    });

    it('files the packet on the patient when one document has no visit', async () => {
      documentsById = {
        'doc-1': docRef('doc-1', 'https://z3.example/a.pdf', {
          context: { related: [{ reference: 'Appointment/appointment-1' }] },
        }),
        'doc-2': docRef('doc-2', 'https://z3.example/b.pdf'),
      };

      const plan = await resolve(documents(['doc-1', 'doc-2']));

      expect(plan.appointmentId).toBeUndefined();
    });

    it("refuses the whole send when any document is another patient's", async () => {
      documentsById = {
        'doc-1': docRef('doc-1', 'https://z3.example/a.pdf'),
        'doc-2': docRef('doc-2', 'https://z3.example/b.pdf', { subject: { reference: 'Patient/someone-else' } }),
      };

      await expect(resolve(documents(['doc-1', 'doc-2']))).rejects.toEqual(
        expect.objectContaining({ message: expect.stringContaining('does not belong to this patient') })
      );
      expect(mockBuildDocumentPacketSection).not.toHaveBeenCalled();
    });

    it('refuses a prior fax packet among the chosen documents', async () => {
      documentsById = {
        'doc-1': docRef('doc-1', 'https://z3.example/a.pdf'),
        'doc-2': docRef('doc-2', 'https://z3.example/prior.pdf', { type: { coding: [{ code: FAX_PACKET_CODE }] } }),
      };

      await expect(resolve(documents(['doc-1', 'doc-2']))).rejects.toEqual(
        expect.objectContaining({ message: expect.stringContaining('cannot be used as packet source documents') })
      );
    });

    it('leaves out files a fax cannot carry', async () => {
      documentsById = {
        'doc-1': docRef('doc-1', 'https://z3.example/a.pdf'),
        'doc-2': docRef('doc-2', 'https://z3.example/archive.zip'),
      };

      await resolve(documents(['doc-1', 'doc-2']));

      expect(mockBuildDocumentPacketSection.mock.calls[0][0].parts).toHaveLength(1);
    });
  });

  it('produces no sections when the patient has nothing faxable', async () => {
    searchResults = [docRef('doc-1', 'https://z3.example/medical_record.zip')];

    const plan = await resolve({ type: 'medical-record', patientId: PATIENT_ID, dateRange: MAY });

    expect(plan.sections).toHaveLength(0);
  });
});

describe('resolveDocumentPacketPlan for a referral', () => {
  const REFERRAL_ID = 'referral-1';
  const ENCOUNTER_ID = 'encounter-appointment-1';

  const referral = (
    over: Partial<ServiceRequest> = {},
    details: Parameters<typeof withReferralDetails>[1] = {}
  ): ServiceRequest =>
    withReferralDetails(
      {
        resourceType: 'ServiceRequest',
        id: REFERRAL_ID,
        status: 'draft',
        intent: 'order',
        meta: { tag: [{ ...REFERRAL_ORDER_TYPE_TAG }], versionId: '6' },
        subject: { reference: `Patient/${PATIENT_ID}` },
        ...over,
      },
      { status: 'not-sent', includeDocuments: ['progress-note', 'lab-results'], ...details }
    );

  const encounter: Encounter = {
    resourceType: 'Encounter',
    id: ENCOUNTER_ID,
    status: 'finished',
    class: { code: 'ACUTE' },
    subject: { reference: `Patient/${PATIENT_ID}` },
    appointment: [{ reference: 'Appointment/appointment-1' }],
  };

  const form = (id: string): DocumentReference =>
    docRef(id, `https://z3.example/${id}.pdf`, { type: { coding: [{ ...REFERRAL_FORM_DOC_REF_DOCTYPE }] } });

  beforeEach(() => {
    vi.clearAllMocks();
    resourcesById = { [REFERRAL_ID]: referral(), [ENCOUNTER_ID]: encounter };
    searchResults = [];
    mockGetAppointmentAndRelatedResources.mockImplementation((_oystehr, appointmentId: string) =>
      Promise.resolve(visitResources(appointmentId))
    );
    mockCollectVisitPacketParts.mockResolvedValue([{ kind: 'progress-note', title: 'Visit/Progress Note' }]);
    mockBuildDocumentPacketSection.mockImplementation(({ subject, parts }: any) =>
      Promise.resolve({ subject, parts, bytes: new Uint8Array([1]), pageCount: 2 })
    );
    mockLoadReferralDocuments.mockResolvedValue([]);
    // The form as the referral stands now: reused when unchanged, regenerated otherwise (the helper decides).
    mockGetOrCreateReferralForm.mockImplementation((serviceRequest: ServiceRequest) => {
      const documentReference = form(`form-for-${serviceRequest.id}`);
      return Promise.resolve({ documentReference, z3Url: documentReference.content![0].attachment.url });
    });
  });

  it("sends the form first, then the referral's chosen visit documents, filed on the referral's visit", async () => {
    resourcesById[REFERRAL_ID] = referral({ encounter: { reference: `Encounter/${ENCOUNTER_ID}` } });

    const plan = await resolve({ type: 'referral', referralId: REFERRAL_ID });

    expect(plan.sourceType).toBe('referral');
    expect(plan.sections).toHaveLength(1);
    expect(plan.sections[0].parts.map((part) => part.title)).toEqual(['Referral form', 'Visit/Progress Note']);
    expect(plan.sections[0].parts[0]).toMatchObject({
      kind: 'referral-form',
      documentReferenceId: `form-for-${REFERRAL_ID}`,
      z3Url: `https://z3.example/form-for-${REFERRAL_ID}.pdf`,
    });
    // The current form is resolved through the shared helper with the referral just loaded, never a stale search.
    expect(mockGetOrCreateReferralForm).toHaveBeenCalledWith(
      expect.objectContaining({ id: REFERRAL_ID }),
      expect.objectContaining({ oystehr, token: 'token', secrets: null })
    );
    expect(plan.sections[0].subject.visitId).toBe('appointment-1');
    expect(mockCollectVisitPacketParts).toHaveBeenCalledWith(
      expect.objectContaining({ kinds: ['progress-note', 'lab-results'] })
    );
    expect(plan.appointmentId).toBe('appointment-1');
    expect(plan.encounterId).toBe(ENCOUNTER_ID);
    expect(plan.basedOnReference).toBe(`ServiceRequest/${REFERRAL_ID}`);
    expect(plan.basedOnVersionId).toBe('6');
  });

  it('sends the form alone for a referral made without a visit', async () => {
    const plan = await resolve({ type: 'referral', referralId: REFERRAL_ID });

    expect(plan.sections[0].parts.map((part) => part.title)).toEqual(['Referral form']);
    expect(plan.sections[0].subject).toMatchObject({ visitTypeLabel: 'Referral', patientId: PATIENT_ID });
    expect(plan.appointmentId).toBeUndefined();
    expect(mockCollectVisitPacketParts).not.toHaveBeenCalled();
    expect(mockGetAppointmentAndRelatedResources).not.toHaveBeenCalled();
  });

  it('refuses a referral that is already answered or finished', async () => {
    resourcesById[REFERRAL_ID] = referral({}, { status: 'closed' });

    await expect(resolve({ type: 'referral', referralId: REFERRAL_ID })).rejects.toEqual(
      expect.objectContaining({ message: expect.stringContaining('Closed cannot be faxed') })
    );
  });

  it('reports a ServiceRequest that is not a referral as not found, the same as an unknown id', async () => {
    resourcesById[REFERRAL_ID] = { ...referral(), meta: {} };

    await expect(resolve({ type: 'referral', referralId: REFERRAL_ID })).rejects.toEqual(
      expect.objectContaining({ message: `Referral ${REFERRAL_ID} not found` })
    );
    expect(mockGetOrCreateReferralForm).not.toHaveBeenCalled();
  });

  it('refuses a referral whose visit belongs to another patient', async () => {
    resourcesById[REFERRAL_ID] = referral({ encounter: { reference: `Encounter/${ENCOUNTER_ID}` } });
    resourcesById[ENCOUNTER_ID] = { ...encounter, subject: { reference: 'Patient/someone-else' } };

    await expect(resolve({ type: 'referral', referralId: REFERRAL_ID })).rejects.toEqual(
      expect.objectContaining({ message: expect.stringContaining('another patient') })
    );
  });

  it('fails the job when the form cannot be produced, before any section is built', async () => {
    mockGetOrCreateReferralForm.mockRejectedValue(new Error('Referral form PDF has no media URL'));

    await expect(resolve({ type: 'referral', referralId: REFERRAL_ID })).rejects.toEqual(
      expect.objectContaining({ message: expect.stringContaining('no media URL') })
    );
    expect(mockBuildDocumentPacketSection).not.toHaveBeenCalled();
  });

  describe('with documents from earlier visits', () => {
    const earlier = (id: string, visitDate: string | undefined, date: string): any => ({
      documentReference: docRef(id, `https://z3.example/${id}.pdf`, {
        date,
        content: [{ attachment: { url: `https://z3.example/${id}.pdf`, title: id, contentType: 'application/pdf' } }],
      }),
      visitDate,
    });
    const supportingInfo = [{ reference: 'DocumentReference/newer' }, { reference: 'DocumentReference/older' }];

    beforeEach(() => {
      mockLoadReferralDocuments.mockResolvedValue([
        earlier('newer', '2026-10-06T14:00:00.000Z', '2026-10-07T00:00:00.000Z'),
        // No visit: placed by when it was added.
        earlier('older', undefined, '2026-02-04T00:00:00.000Z'),
      ]);
    });

    it("sends the form, then this visit's documents, then the earlier ones oldest first", async () => {
      resourcesById[REFERRAL_ID] = referral({ encounter: { reference: `Encounter/${ENCOUNTER_ID}` }, supportingInfo });

      const plan = await resolve({ type: 'referral', referralId: REFERRAL_ID });

      expect(plan.sections[0].parts.map((part) => part.title)).toEqual([
        'Referral form',
        'Visit/Progress Note',
        'older',
        'newer',
      ]);
      // Checked again at send time against the referral's own patient, and only Z3 URLs of this project are fetched.
      expect(mockLoadReferralDocuments).toHaveBeenCalledWith(oystehr, PATIENT_ID, ['newer', 'older']);
      expect(mockAssertZ3UrlInProject.mock.calls.map(([url]) => url)).toEqual([
        'https://z3.example/older.pdf',
        'https://z3.example/newer.pdf',
      ]);
    });

    it('sends them after the form on a referral made without a visit', async () => {
      resourcesById[REFERRAL_ID] = referral({ supportingInfo });

      const plan = await resolve({ type: 'referral', referralId: REFERRAL_ID });

      expect(plan.sections[0].parts.map((part) => part.title)).toEqual(['Referral form', 'older', 'newer']);
    });

    it('SECURITY: fails the job rather than presign a URL outside this project', async () => {
      resourcesById[REFERRAL_ID] = referral({ supportingInfo });
      mockAssertZ3UrlInProject.mockImplementationOnce(() => {
        throw new Error('Refusing to presign URL not from this project');
      });

      await expect(resolve({ type: 'referral', referralId: REFERRAL_ID })).rejects.toThrow('not from this project');
      expect(mockBuildDocumentPacketSection).not.toHaveBeenCalled();
    });

    it('fails the job when a chosen document no longer passes the checks', async () => {
      resourcesById[REFERRAL_ID] = referral({ supportingInfo });
      mockLoadReferralDocuments.mockRejectedValue(new Error('One or more of the chosen documents cannot be sent'));

      await expect(resolve({ type: 'referral', referralId: REFERRAL_ID })).rejects.toThrow('cannot be sent');
      expect(mockBuildDocumentPacketSection).not.toHaveBeenCalled();
    });
  });
});

describe('assertReferralFaxable', () => {
  const withStatus = (status: ReferralStatus): ServiceRequest =>
    withReferralDetails(
      {
        resourceType: 'ServiceRequest',
        status: 'draft',
        intent: 'order',
        meta: { tag: [{ ...REFERRAL_ORDER_TYPE_TAG }] },
        subject: { reference: 'Patient/patient-1' },
      },
      { status }
    );

  it.each(['not-sent', 'sent', 'given-to-patient'] as ReferralStatus[])(
    'faxes a referral that is %s, as the form still lets staff edit it',
    (status) => {
      expect(() => assertReferralFaxable(withStatus(status))).not.toThrow();
    }
  );

  it.each([
    ['response-received', 'Response received'],
    ['closed', 'Closed'],
    ['cancelled', 'Cancelled'],
  ] as [ReferralStatus, string][])('refuses a referral that is %s, naming its status', (status, label) => {
    expect(() => assertReferralFaxable(withStatus(status))).toThrow(
      expect.objectContaining({ message: `A referral that is ${label} cannot be faxed` })
    );
  });
});
