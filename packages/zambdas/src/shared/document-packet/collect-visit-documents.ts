import Oystehr from '@oystehr/sdk';
import { DocumentReference, ServiceRequest } from 'fhir/r4b';
import { ORDER_TYPE_CODE_SYSTEM } from 'utils/lib/fhir/radiology';
import { docRefIsOttehrGeneratedResultAndCurrent } from 'utils/lib/helpers/labs/helpers';
import { Secrets } from 'utils/lib/secrets';
import {
  DocumentPacketDocumentKind,
  PACKET_DOCUMENT_LABELS,
  PACKET_DOCUMENT_ORDER,
  PACKET_DOCUMENT_UNAVAILABLE_REASONS,
  PACKET_PATIENT_EDUCATION_IN_DISCHARGE_SUMMARY_REASON,
  PacketDocumentAvailability,
  PacketDocumentKind,
} from 'utils/lib/types/api/document-packet.types';
import { LAB_RESULT_DOC_REF_CODING_CODE } from 'utils/lib/types/data/labs/labs.constants';
import {
  DISCHARGE_SUMMARY_CODE,
  PATIENT_EDUCATION_DOC_TYPE_CODE,
  VISIT_NOTE_SUMMARY_CODE,
} from 'utils/lib/types/data/paperwork/paperwork.constants';
import { searchRadiologyResultDocRefs } from '../../ehr/radiology/shared/result-doc-refs';
import { buildProgressNoteBytes } from '../pdf/build-progress-note';
import { FullAppointmentResourcePackage } from '../pdf/visit-details-pdf/types';

/**
 * One document that goes into a document packet, in merge order. Either it already exists in Z3 (`z3Url`,
 * the usual case) or it was generated for this packet only (`bytes`, e.g. an unsigned visit note).
 */
export interface DocumentPacketPart {
  /** Absent for patient-level documents, which are not one of the visit document kinds. */
  kind?: DocumentPacketDocumentKind;
  /** Human label, used for logging and for the Task.input snapshot of what was faxed. */
  title: string;
  documentReferenceId?: string;
  /** Set when the part comes from an existing DocumentReference. */
  z3Url?: string;
  /** MIME type of a stored part. Patient-level documents may be PDF, PNG, or JPEG. */
  contentType?: string;
  /** Set when the part was generated on the fly. */
  bytes?: Uint8Array;
}

type DocumentsByKind = Record<PacketDocumentKind, DocumentReference[]>;

const timeOf = (docRef: DocumentReference): number => {
  const value = docRef.date ?? docRef.meta?.lastUpdated;
  return value ? new Date(value).getTime() : 0;
};

// Newest first
const byDateDescending = (a: DocumentReference, b: DocumentReference): number => timeOf(b) - timeOf(a);

const isInDischargeSummary = (education: DocumentReference, summary: DocumentReference | undefined): boolean =>
  !!summary && timeOf(education) <= timeOf(summary);

const searchDocumentReferences = async (
  oystehr: Oystehr,
  params: { name: string; value: string }[]
): Promise<DocumentReference[]> =>
  (
    await oystehr.fhir.search<DocumentReference>({
      resourceType: 'DocumentReference',
      params,
    })
  ).unbundle();

/**
 * Radiology results do not hang off the encounter directly: they are attached to the encounter's
 * radiology ServiceRequests. Resolve those first, then fan out over them.
 */
const findRadiologyResultDocRefs = async (oystehr: Oystehr, encounterId: string): Promise<DocumentReference[]> => {
  const serviceRequests = (
    await oystehr.fhir.search<ServiceRequest>({
      resourceType: 'ServiceRequest',
      params: [
        { name: 'encounter', value: `Encounter/${encounterId}` },
        { name: '_tag', value: `${ORDER_TYPE_CODE_SYSTEM}|radiology` },
        { name: 'status:not', value: 'revoked' },
      ],
    })
  ).unbundle();

  const perOrder = await Promise.all(
    serviceRequests
      .filter((serviceRequest) => !!serviceRequest.id)
      .map((serviceRequest) => searchRadiologyResultDocRefs(serviceRequest.id!, oystehr))
  );

  // A single result document can be related to more than one ServiceRequest, so de-duplicate by id.
  const byId = new Map<string, DocumentReference>();

  perOrder.flat().forEach((docRef) => {
    if (docRef.id && !byId.has(docRef.id)) byId.set(docRef.id, docRef);
  });

  return [...byId.values()];
};

/**
 * Every source document that could go into a document packet for this visit, one FHIR search per kind.
 */
const findVisitDocuments = async (
  oystehr: Oystehr,
  appointmentId: string,
  encounterId: string
): Promise<DocumentsByKind> => {
  const [progressNote, dischargeSummary, labResults, radiologyResults, patientEducation] = await Promise.all([
    searchDocumentReferences(oystehr, [
      { name: 'related', value: `Appointment/${appointmentId}` },
      { name: 'type', value: VISIT_NOTE_SUMMARY_CODE },
      { name: 'status', value: 'current' },
    ]),
    searchDocumentReferences(oystehr, [
      { name: 'encounter', value: `Encounter/${encounterId}` },
      { name: 'type', value: DISCHARGE_SUMMARY_CODE },
      { name: 'status', value: 'current' },
    ]),
    searchDocumentReferences(oystehr, [
      { name: 'encounter', value: `Encounter/${encounterId}` },
      { name: 'type', value: `${LAB_RESULT_DOC_REF_CODING_CODE.system}|${LAB_RESULT_DOC_REF_CODING_CODE.code}` },
      { name: 'status', value: 'current' },
    ]),
    findRadiologyResultDocRefs(oystehr, encounterId),
    searchDocumentReferences(oystehr, [
      { name: 'encounter', value: `Encounter/${encounterId}` },
      { name: 'type', value: PATIENT_EDUCATION_DOC_TYPE_CODE },
      { name: 'status', value: 'current' },
    ]),
  ]);

  return {
    'progress-note': progressNote.sort(byDateDescending),
    'discharge-summary': dischargeSummary.sort(byDateDescending),
    'lab-results': labResults.filter(docRefIsOttehrGeneratedResultAndCurrent).sort(byDateDescending),
    'radiology-results': radiologyResults.sort(byDateDescending),
    'patient-education': patientEducation.sort(byDateDescending),
  };
};

/**
 * Which documents the provider may pick for this visit, and why the rest are greyed out.
 *
 * The progress note is always available: when the visit is unsigned and no DocumentReference exists
 * yet, `collectVisitPacketParts` regenerates it into the packet.
 */
export async function resolvePacketDocumentAvailability(args: {
  oystehr: Oystehr;
  appointmentId: string;
  encounterId: string;
}): Promise<PacketDocumentAvailability[]> {
  const { oystehr, appointmentId, encounterId } = args;
  const documents = await findVisitDocuments(oystehr, appointmentId, encounterId);
  const summary = documents['discharge-summary'][0];

  return PACKET_DOCUMENT_ORDER.map((kind) => {
    if (kind === 'progress-note') {
      return { kind, available: true, count: 1 };
    }

    const count = documents[kind].length;

    if (kind === 'patient-education') {
      // Education PDFs are physically merged into the discharge summary PDF, so offering them again would
      // duplicate them.
      if (count > 0 && documents[kind].every((education) => isInDischargeSummary(education, summary))) {
        return {
          kind,
          available: false,
          count,
          unavailableReason: PACKET_PATIENT_EDUCATION_IN_DISCHARGE_SUMMARY_REASON,
        };
      }
    }

    return count > 0
      ? { kind, available: true, count }
      : { kind, available: false, count, unavailableReason: PACKET_DOCUMENT_UNAVAILABLE_REASONS[kind] };
  });
}

const partsFromDocRefs = (kind: PacketDocumentKind, docRefs: DocumentReference[]): DocumentPacketPart[] =>
  docRefs
    .map((docRef) => ({
      kind,
      title: docRef.content?.[0]?.attachment?.title || PACKET_DOCUMENT_LABELS[kind],
      documentReferenceId: docRef.id,
      z3Url: docRef.content?.[0]?.attachment?.url,
      contentType: docRef.content?.[0]?.attachment?.contentType,
    }))
    .filter((part) => !!part.z3Url);

/**
 * Resolves the selected document kinds into the ordered list of PDFs that make up the packet body.
 * Sorted by `PACKET_DOCUMENT_ORDER`, and newest first within a kind.
 */
export async function collectVisitPacketParts(args: {
  oystehr: Oystehr;
  token: string;
  secrets: Secrets | null;
  kinds: PacketDocumentKind[];
  visitResources: FullAppointmentResourcePackage;
}): Promise<DocumentPacketPart[]> {
  const { oystehr, token, secrets, kinds, visitResources } = args;
  const appointmentId = visitResources.appointment.id!;
  const encounterId = visitResources.encounter.id!;

  const documents = await findVisitDocuments(oystehr, appointmentId, encounterId);
  const summary = documents['discharge-summary'][0];

  const requested = new Set(kinds);

  if (requested.has('patient-education') && requested.has('discharge-summary') && summary) {
    const separate = documents['patient-education'].filter((education) => !isInDischargeSummary(education, summary));
    if (separate.length < documents['patient-education'].length) {
      console.log('Skipping patient education parts already merged into the discharge summary');
    }
    documents['patient-education'] = separate;
  }

  const parts: DocumentPacketPart[] = [];

  for (const kind of PACKET_DOCUMENT_ORDER) {
    if (!requested.has(kind)) continue;

    if (kind === 'progress-note') {
      const existing = partsFromDocRefs(kind, documents['progress-note']);
      const noteIsSigned = existing.length > 0;

      if (noteIsSigned) {
        parts.push(existing[0]);
      } else {
        console.log(`No visit note DocumentReference for appointment ${appointmentId}; regenerating for the packet`);
        parts.push({
          kind,
          title: PACKET_DOCUMENT_LABELS[kind],
          bytes: await buildProgressNoteBytes({ oystehr, token, secrets, visitResources, signed: noteIsSigned }),
        });
      }

      continue;
    }

    if (kind === 'discharge-summary') {
      // Only the current discharge summary is faxed; older ones are superseded documents.
      parts.push(...partsFromDocRefs(kind, documents[kind]).slice(0, 1));
      continue;
    }

    parts.push(...partsFromDocRefs(kind, documents[kind]));
  }

  return parts;
}
