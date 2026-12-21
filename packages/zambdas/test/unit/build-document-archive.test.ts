import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockStreamZipToPresignedUrl = vi.fn();
vi.mock('../../src/shared/medical-record-export/zip-stream', () => ({
  streamZipToPresignedUrl: (...args: unknown[]) => mockStreamZipToPresignedUrl(...args),
}));

const mockMakeDocumentPacketDocumentReference = vi.fn();
vi.mock('../../src/shared/pdf/make-document-packet-document-reference', () => ({
  makeDocumentPacketDocumentReference: (...args: unknown[]) => mockMakeDocumentPacketDocumentReference(...args),
}));

vi.mock('../../src/shared/presigned-file-urls/helpers', () => ({
  makeZ3Url: ({ bucketName, patientID, fileName }: any) => `https://z3.example/${bucketName}/${patientID}/${fileName}`,
}));

const mockCreatePresignedUrl = vi.fn();
vi.mock('../../src/shared/z3Utils', () => ({
  createPresignedUrl: (...args: unknown[]) => mockCreatePresignedUrl(...args),
}));

import {
  archiveEntryName,
  toArchiveEntries,
  uploadDocumentArchive,
} from '../../src/shared/document-packet/build-document-archive';

const original = (title: string, over: Record<string, unknown> = {}): any => ({
  title,
  bytes: new Uint8Array([1, 2, 3]),
  ...over,
});

describe('archiveEntryName', () => {
  it('numbers each file by its place in the packet, padded to sort correctly', () => {
    expect(archiveEntryName(original('Visit Note.pdf'), 0, 3)).toBe('1 - Visit Note.pdf');
    expect(archiveEntryName(original('Visit Note.pdf'), 0, 12)).toBe('01 - Visit Note.pdf');
    expect(archiveEntryName(original('Lab.pdf'), 11, 12)).toBe('12 - Lab.pdf');
  });

  it('takes the extension from the stored file when the title has none', () => {
    expect(archiveEntryName(original('Discharge Summary', { z3Url: 'https://z3/x/ds.pdf' }), 0, 1)).toBe(
      '1 - Discharge Summary.pdf'
    );
    expect(archiveEntryName(original('Insurance card', { contentType: 'image/png' }), 0, 1)).toBe(
      '1 - Insurance card.png'
    );
  });

  it('does not repeat an extension the title already carries, in either JPEG spelling', () => {
    expect(archiveEntryName(original('photo.jpeg', { contentType: 'image/jpeg' }), 0, 1)).toBe('1 - photo.jpg');
    expect(archiveEntryName(original('scan.PDF', { contentType: 'application/pdf' }), 0, 1)).toBe('1 - scan.pdf');
  });

  it('replaces characters a file name may not carry, so no entry escapes the archive', () => {
    expect(archiveEntryName(original('../../etc/passwd: notes?.pdf'), 0, 1)).toBe('1 - .._.._etc_passwd_ notes_.pdf');
  });

  it('names an untitled file "Document"', () => {
    expect(archiveEntryName(original('   ', { contentType: 'application/pdf' }), 0, 1)).toBe('1 - Document.pdf');
  });

  it('names the file by its real format when the stored type is wrong', () => {
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]);

    expect(archiveEntryName(original('card.png', { contentType: 'image/png', bytes: jpegBytes }), 0, 1)).toBe(
      '1 - card.png.jpg'
    );
    expect(archiveEntryName(original('card', { contentType: 'image/png', bytes: jpegBytes }), 0, 1)).toBe(
      '1 - card.jpg'
    );
  });

  it('names a JPEG as a JPEG even when its metadata contains "%PDF"', () => {
    const jpegWithPdfText = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, ...Buffer.from('%PDF-1.7 in XMP')]);

    expect(
      archiveEntryName(original('Insurance card', { contentType: 'image/jpeg', bytes: jpegWithPdfText }), 0, 1)
    ).toBe('1 - Insurance card.jpg');
  });

  it('fits the whole name in 255 UTF-8 bytes without splitting a character', () => {
    // 90 three-byte characters: within the 120-character cap, but 270 bytes on their own.
    const name = archiveEntryName(original('診'.repeat(90), { contentType: 'application/pdf' }), 9, 10);

    expect(Buffer.byteLength(name, 'utf8')).toBeLessThanOrEqual(255);
    expect(name.startsWith('10 - 診')).toBe(true);
    expect(name.endsWith('診.pdf')).toBe(true);
    expect(name).not.toContain('\uFFFD');
  });

  it('leaves a short multi-byte title whole', () => {
    expect(archiveEntryName(original('Résumé', { contentType: 'application/pdf' }), 0, 1)).toBe('1 - Résumé.pdf');
  });

  it('keeps two files with the same title apart', () => {
    const names = toArchiveEntries([original('Scan.pdf'), original('Scan.pdf')]).map((entry) => entry.name);

    expect(new Set(names).size).toBe(2);
  });
});

describe('uploadDocumentArchive', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreatePresignedUrl.mockResolvedValue('https://upload.example/presigned');
    mockStreamZipToPresignedUrl.mockResolvedValue({ bytesUploaded: 100, entryCount: 2 });
    mockMakeDocumentPacketDocumentReference.mockResolvedValue({ resourceType: 'DocumentReference', id: 'docref-zip' });
  });

  it('streams every file into one zip in the faxes bucket and files it as a sent packet', async () => {
    const result = await uploadDocumentArchive({
      oystehr: {} as any,
      token: 'token',
      secrets: null,
      originals: [original('a.pdf'), original('b.png', { bytes: new Uint8Array([9, 9]) })],
      patientId: 'patient-1',
      appointmentId: 'appointment-1',
      encounterId: 'encounter-1',
      listResources: [],
    });

    const [{ entries, uploadUrl, contentType }] = mockStreamZipToPresignedUrl.mock.calls[0];
    expect(uploadUrl).toBe('https://upload.example/presigned');
    expect(contentType).toBe('application/zip');
    expect(entries.map((entry: any) => [entry.name, entry.size])).toEqual([
      ['1 - a.pdf', 3],
      ['2 - b.png', 2],
    ]);
    const chunks: Buffer[] = [];
    for await (const chunk of await entries[1].open()) chunks.push(chunk as Buffer);
    expect([...Buffer.concat(chunks)]).toEqual([9, 9]);

    const [{ pdfInfo, appointmentId, encounterId }] = mockMakeDocumentPacketDocumentReference.mock.calls[0];
    expect(pdfInfo.uploadURL).toMatch(/^https:\/\/z3\.example\/faxes\/patient-1\/Documents-.+\.zip$/);
    expect(pdfInfo.title).toBe(pdfInfo.uploadURL.split('/').pop());
    expect([appointmentId, encounterId]).toEqual(['appointment-1', 'encounter-1']);
    expect(result).toEqual({ pdfInfo, documentReference: { resourceType: 'DocumentReference', id: 'docref-zip' } });
  });

  it('gives the upload the time budget it was handed, and none when unset', async () => {
    const args = {
      oystehr: {} as any,
      token: 'token',
      secrets: null,
      originals: [original('a.pdf')],
      patientId: 'patient-1',
      listResources: [],
    };

    await uploadDocumentArchive({ ...args, timeBudgetMs: 45_000 });
    await uploadDocumentArchive(args);

    expect(mockStreamZipToPresignedUrl.mock.calls.map(([input]) => input.timeBudgetMs)).toEqual([45_000, undefined]);
  });

  it('creates no DocumentReference when the upload fails', async () => {
    mockStreamZipToPresignedUrl.mockRejectedValue(new Error('upload failed'));

    await expect(
      uploadDocumentArchive({
        oystehr: {} as any,
        token: 'token',
        secrets: null,
        originals: [original('a.pdf')],
        patientId: 'patient-1',
        listResources: [],
      })
    ).rejects.toThrow('upload failed');
    expect(mockMakeDocumentPacketDocumentReference).not.toHaveBeenCalled();
  });
});
