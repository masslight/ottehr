import Oystehr from '@oystehr/sdk';
import { DocumentReference } from 'fhir/r4b';
import { Secrets } from 'utils/lib/secrets';
import { MedicalRecordDateRange } from 'utils/lib/types/data/get-patient-medical-record.types';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { compareDocumentFiledDates } from 'utils/lib/utils/document-filed-order';
import { getFileNameFromUrl, getMimeType, isFaxableAttachment } from 'utils/lib/utils/file';
import {
  collectPatientRecordAttachments,
  getPatientRecordDocuments,
  isFaxPacket,
  isMedicalRecordExport,
} from '../patient-documents';
import { assertZ3UrlInProject } from '../presigned-file-urls/helpers';
import { byVisitDateAscending, loadReferralDocuments } from '../referrals/referral-documents';
import { DocumentPacketPart } from './collect-visit-documents';

/**
 * Documents picked from the patient's record rather than a visit's package: the whole record, or
 * one row of their Docs table. Formats a fax machine cannot render (zip archives, XML, …) are left
 * out — the medical record archive in particular is a zip of the very documents being faxed.
 */
const toParts = (documents: DocumentReference[]): DocumentPacketPart[] =>
  collectPatientRecordAttachments(documents)
    .filter((attachment) => isFaxableAttachment(attachment))
    .map((attachment) => ({
      title: attachment.title || getFileNameFromUrl(attachment.url) || 'Document',
      z3Url: attachment.url,
      contentType: attachment.contentType ?? getMimeType(attachment.url),
    }));

/** Oldest first, so the packet reads in the order the record was created; undated documents go last. */
const byDateAscending = (a: DocumentReference, b: DocumentReference): number =>
  compareDocumentFiledDates(a.date, b.date);

/** Every faxable document on file for the patient — the same set the record archive collects. */
export const collectMedicalRecordParts = async (
  oystehr: Oystehr,
  patientId: string,
  dateRange: MedicalRecordDateRange
): Promise<DocumentPacketPart[]> => {
  const documents = await getPatientRecordDocuments(oystehr, patientId, dateRange);
  return toParts([...documents].sort(byDateAscending));
};

/** Refuses a document that is not the patient's, or that is a generated packet or export. */
const assertPacketSourceDocument = (document: DocumentReference, patientId: string): void => {
  if (document.subject?.reference !== `Patient/${patientId}`) {
    throw INVALID_INPUT_ERROR('The requested document does not belong to this patient');
  }
  if (isFaxPacket(document) || isMedicalRecordExport(document)) {
    throw INVALID_INPUT_ERROR(
      'Generated medical record exports and sent packets cannot be used as packet source documents'
    );
  }
};

/** One document, after confirming it is the patient's. */
export const getPacketSourceDocument = async (
  oystehr: Oystehr,
  patientId: string,
  documentReferenceId: string
): Promise<DocumentReference> => {
  const document = await oystehr.fhir.get<DocumentReference>({
    resourceType: 'DocumentReference',
    id: documentReferenceId,
  });
  assertPacketSourceDocument(document, patientId);
  return document;
};

export const collectDocumentParts = (document: DocumentReference): DocumentPacketPart[] => toParts([document]);

/**
 * Documents chosen in the Docs table, read in one search, each confirmed to be the patient's and not a
 * generated packet or export. Returned oldest first, so the packet reads in the order the record was created;
 * documents with the same date keep the order they were requested in.
 */
export const getPacketSourceDocuments = async (
  oystehr: Oystehr,
  patientId: string,
  documentReferenceIds: string[]
): Promise<DocumentReference[]> => {
  const uniqueIds = [...new Set(documentReferenceIds)];
  if (uniqueIds.length === 0) return [];
  const found = (
    await oystehr.fhir.search<DocumentReference>({
      resourceType: 'DocumentReference',
      params: [
        { name: '_id', value: uniqueIds.join(',') },
        { name: '_count', value: String(uniqueIds.length) },
      ],
    })
  ).unbundle();
  const byId = new Map(found.map((document) => [document.id, document]));
  // Built from the request rather than the search result, whose order FHIR does not promise.
  const documents = documentReferenceIds.map((id) => {
    const document = byId.get(id);
    if (!document) throw INVALID_INPUT_ERROR('The requested document was not found');
    assertPacketSourceDocument(document, patientId);
    return document;
  });
  // Array.prototype.sort is stable, so equal dates keep the requested order.
  return [...documents].sort(byDateAscending);
};

/** The parts of several documents, in the order given. */
export const collectDocumentsParts = (documents: DocumentReference[]): DocumentPacketPart[] => toParts(documents);

export const collectReferralDocumentParts = async (
  oystehr: Oystehr,
  patientId: string,
  documentReferenceIds: string[],
  secrets: Secrets | null
): Promise<DocumentPacketPart[]> => {
  const documents = await loadReferralDocuments(oystehr, patientId, documentReferenceIds);
  const parts = toParts([...documents].sort(byVisitDateAscending).map(({ documentReference }) => documentReference));
  parts.forEach((part) => part.z3Url && assertZ3UrlInProject(part.z3Url, secrets));
  return parts;
};
