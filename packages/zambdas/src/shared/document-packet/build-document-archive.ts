import { Readable } from 'node:stream';
import Oystehr from '@oystehr/sdk';
import { randomUUID } from 'crypto';
import { DocumentReference, List } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { BUCKET_NAMES } from 'utils/lib/fhir/constants';
import { Secrets } from 'utils/lib/secrets';
import { detectMimeTypeFromBytes, getMimeType, MIME_TYPES } from 'utils/lib/utils/file';
import { streamZipToPresignedUrl, ZipEntry } from '../medical-record-export/zip-stream';
import { makeDocumentPacketDocumentReference } from '../pdf/make-document-packet-document-reference';
import { PdfInfo } from '../pdf/pdf-utils';
import { makeZ3Url } from '../presigned-file-urls/helpers';
import { createPresignedUrl } from '../z3Utils';
import { DocumentPacketOriginal } from './build-document-packet';

const EXTENSION_BY_MIME_TYPE: Record<string, string> = {
  [MIME_TYPES.PDF]: 'pdf',
  [MIME_TYPES.JPEG]: 'jpg',
  [MIME_TYPES.JPG]: 'jpg',
  [MIME_TYPES.PNG]: 'png',
};

/** Characters a file name may not carry on Windows or macOS, plus control characters and path separators. */
// eslint-disable-next-line no-control-regex
const UNSAFE_FILE_NAME_CHARACTERS = /[\u0000-\u001f\u007f<>:"/\\|?*]/g;
const MAX_TITLE_LENGTH = 120;
/** The longest file name, in UTF-8 bytes, that common filesystems (ext4, APFS, NTFS) accept for one path component. */
const MAX_ENTRY_NAME_BYTES = 255;

const utf8Length = (text: string): number => Buffer.byteLength(text, 'utf8');

/** The longest prefix of `text` that fits in `maxBytes` of UTF-8, never splitting a code point. */
const truncateToUtf8Bytes = (text: string, maxBytes: number): string => {
  let result = '';
  let bytes = 0;
  for (const codePoint of text) {
    const size = utf8Length(codePoint);
    if (bytes + size > maxBytes) break;
    result += codePoint;
    bytes += size;
  }
  return result;
};

const extensionOf = (name: string | undefined): string | undefined => {
  const match = name?.match(/\.([a-z0-9]{1,5})$/i);
  return match ? match[1].toLowerCase() : undefined;
};

/** "jpeg" and "jpg" name one format, so a title ending in either is not given the other as well. */
const isSameFormat = (a: string, b: string): boolean =>
  a === b || (!!getMimeType(`file.${a}`) && getMimeType(`file.${a}`) === getMimeType(`file.${b}`));

/**
 * The name a file gets inside the archive: its position in the packet, so the files list in packet order and
 * never collide, then its title, then the extension of the file's real format. The format is read from the
 * bytes first, because the stored content type is derived from the file name and can be wrong (a JPEG saved
 * as "card.png"). A title that already ends in that extension ("Visit Note.pdf") is not given it twice. The
 * whole name fits in 255 UTF-8 bytes, so it can be extracted on any common filesystem.
 */
export const archiveEntryName = (original: DocumentPacketOriginal, index: number, total: number): string => {
  const detectedType = detectMimeTypeFromBytes(original.bytes);
  const extension =
    (detectedType ? EXTENSION_BY_MIME_TYPE[detectedType] : undefined) ??
    (original.contentType ? EXTENSION_BY_MIME_TYPE[original.contentType] : undefined) ??
    extensionOf(original.z3Url) ??
    extensionOf(original.title);
  const position = String(index + 1).padStart(String(total).length, '0');
  let title = original.title.replace(UNSAFE_FILE_NAME_CHARACTERS, '_').trim() || 'Document';
  const titleExtension = extensionOf(title);
  if (extension && titleExtension && isSameFormat(titleExtension, extension)) {
    title = title.slice(0, -(titleExtension.length + 1)).trim() || 'Document';
  }
  if (title.length > MAX_TITLE_LENGTH) title = title.slice(0, MAX_TITLE_LENGTH).trim();
  const prefix = `${position} - `;
  const suffix = extension ? `.${extension}` : '';
  const titleBudget = MAX_ENTRY_NAME_BYTES - utf8Length(prefix) - utf8Length(suffix);
  if (utf8Length(title) > titleBudget) title = truncateToUtf8Bytes(title, titleBudget).trim() || 'Document';
  return `${prefix}${title}${suffix}`;
};

export const toArchiveEntries = (originals: DocumentPacketOriginal[]): ZipEntry[] =>
  originals.map((original, index) => ({
    name: archiveEntryName(original, index, originals.length),
    size: original.bytes.length,
    open: async () => Readable.from(Buffer.from(original.bytes)),
  }));

/**
 * Zips the original files of a Docs-table send and stores the archive as the send's own immutable record: a
 * `fax-packet` DocumentReference filed like the PDF packet, so it shows in the Faxes folder, is never offered
 * as a source document, and is left out of medical record exports. One archive serves every email recipient
 * of the send: unlike the PDF it carries no recipient-specific cover sheet.
 */
export async function uploadDocumentArchive(args: {
  oystehr: Oystehr;
  token: string;
  secrets: Secrets | null;
  originals: DocumentPacketOriginal[];
  patientId: string;
  appointmentId?: string;
  encounterId?: string;
  listResources: List[];
  /** How long streaming the archive to Z3 may take; past it the upload is abandoned. Unbounded when unset. */
  timeBudgetMs?: number;
}): Promise<{ pdfInfo: PdfInfo; documentReference: DocumentReference; pageCount?: number }> {
  const { oystehr, token, secrets, originals, patientId, appointmentId, encounterId, listResources, timeBudgetMs } =
    args;
  if (originals.length === 0) throw new Error('A document archive needs at least one file');

  // Unique per send for the same reason as the PDF packet's name: it doubles as the DocumentReference title,
  // which keeps an earlier archive from being superseded.
  const fileName = `Documents-${DateTime.now().toUTC().toFormat('yyyy-MM-dd-HHmmss')}-${randomUUID()}.zip`;
  const uploadURL = makeZ3Url({ secrets, bucketName: BUCKET_NAMES.FAXES, patientID: patientId, fileName });
  const presignedUploadUrl = await createPresignedUrl(token, uploadURL, 'upload');

  await streamZipToPresignedUrl({
    entries: toArchiveEntries(originals),
    uploadUrl: presignedUploadUrl,
    contentType: getMimeType(fileName) ?? MIME_TYPES.ZIP,
    timeBudgetMs,
  });

  const pdfInfo: PdfInfo = { title: fileName, uploadURL };
  const documentReference = await makeDocumentPacketDocumentReference({
    oystehr,
    pdfInfo,
    patientId,
    appointmentId,
    encounterId,
    listResources,
  });
  return { pdfInfo, documentReference };
}
