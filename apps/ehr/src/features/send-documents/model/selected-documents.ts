import { DOCUMENT_PACKET_MAX_DOCUMENTS } from 'utils/lib/types/api/document-packet.types';
import { compareDocumentFiledDates } from 'utils/lib/utils/document-filed-order';

/** One row of the dialog's document list. An excluded row is shown greyed out and is not sent. */
export interface PacketDocumentListItem {
  id: string;
  name: string;
  /** Why the document is left out; absent for a document that will be sent. */
  excludedReason?: string;
  /** Files of a document that is sent which are themselves left out, because their type cannot be sent. */
  omittedFileNames?: string[];
}

/** The parts of a Docs-table row this slice needs. */
export interface SelectableDocument {
  id: string;
  docName: string;
  /** ISO date the document was filed; the packet reads oldest first. */
  whenAddedDate?: string;
}

export const DOCUMENT_UNSUPPORTED_FORMAT_REASON = 'This file type cannot be faxed or emailed';

export const NO_DOCUMENTS_SELECTED_MESSAGE = 'Please select the documents you want to send.';
export const NO_SENDABLE_DOCUMENTS_MESSAGE =
  'None of the selected documents can be sent. Their file types are not supported.';
export const TOO_MANY_DOCUMENTS_MESSAGE = `You can send up to ${DOCUMENT_PACKET_MAX_DOCUMENTS} documents at a time. Please select fewer documents.`;

export type DocumentsSendPlan =
  | { status: 'ok'; documentIds: string[]; items: PacketDocumentListItem[] }
  | { status: 'blocked'; message: string };

/**
 * What a Send from the Docs table will carry: the selected documents oldest first (the order the server builds
 * the packet in, by the same rule; ties keep the selection order), with the ones it cannot send listed but
 * greyed out and left out of the request. A document that is sent lists any of its own files the server will
 * drop, so staff can see exactly what goes out. Blocked, with the message to show, when there is nothing to
 * send or too much.
 */
export const planDocumentsSend = <T extends SelectableDocument>(
  selected: T[],
  isSendable: (document: T) => boolean,
  unsendableFileNames: (document: T) => string[] = () => []
): DocumentsSendPlan => {
  if (selected.length === 0) return { status: 'blocked', message: NO_DOCUMENTS_SELECTED_MESSAGE };

  const ordered = selected
    .map((document, position) => ({ document, position }))
    .sort(
      (a, b) => compareDocumentFiledDates(a.document.whenAddedDate, b.document.whenAddedDate) || a.position - b.position
    )
    .map(({ document }) => document);

  const items = ordered.map((document): PacketDocumentListItem => {
    if (!isSendable(document)) {
      return { id: document.id, name: document.docName, excludedReason: DOCUMENT_UNSUPPORTED_FORMAT_REASON };
    }
    const omittedFileNames = unsendableFileNames(document);
    return { id: document.id, name: document.docName, ...(omittedFileNames.length ? { omittedFileNames } : {}) };
  });
  const documentIds = items.filter((item) => !item.excludedReason).map((item) => item.id);

  if (documentIds.length === 0) return { status: 'blocked', message: NO_SENDABLE_DOCUMENTS_MESSAGE };
  if (documentIds.length > DOCUMENT_PACKET_MAX_DOCUMENTS)
    return { status: 'blocked', message: TOO_MANY_DOCUMENTS_MESSAGE };
  return { status: 'ok', documentIds, items };
};
