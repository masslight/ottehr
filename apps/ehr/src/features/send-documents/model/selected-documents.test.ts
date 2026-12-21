import { DOCUMENT_PACKET_MAX_DOCUMENTS } from 'utils/lib/types/api/document-packet.types';
import { describe, expect, it } from 'vitest';
import {
  DOCUMENT_UNSUPPORTED_FORMAT_REASON,
  NO_DOCUMENTS_SELECTED_MESSAGE,
  NO_SENDABLE_DOCUMENTS_MESSAGE,
  planDocumentsSend,
  SelectableDocument,
  TOO_MANY_DOCUMENTS_MESSAGE,
} from './selected-documents';

const doc = (id: string, whenAddedDate?: string, docName = `${id}.pdf`): SelectableDocument => ({
  id,
  docName,
  whenAddedDate,
});
const isSendable = (document: SelectableDocument): boolean => !document.docName.endsWith('.zip');

describe('planDocumentsSend', () => {
  it('asks for a selection when nothing is selected', () => {
    expect(planDocumentsSend([], isSendable)).toEqual({ status: 'blocked', message: NO_DOCUMENTS_SELECTED_MESSAGE });
  });

  it('orders the documents oldest first, as the packet is built, keeping the selection order for ties', () => {
    const plan = planDocumentsSend(
      [doc('c', '2026-03-01'), doc('a', '2026-01-01'), doc('b2', '2026-02-01'), doc('b1', '2026-02-01')],
      isSendable
    );

    expect(plan).toMatchObject({ status: 'ok', documentIds: ['a', 'b2', 'b1', 'c'] });
  });

  it('puts undated documents last', () => {
    const plan = planDocumentsSend([doc('undated'), doc('dated', '2026-01-01')], isSendable);

    expect(plan).toMatchObject({ status: 'ok', documentIds: ['dated', 'undated'] });
  });

  it('lists an unsupported file greyed out but leaves it out of the request', () => {
    const plan = planDocumentsSend(
      [doc('note', '2026-01-02'), doc('archive', '2026-01-01', 'Medical Record.zip')],
      isSendable
    );

    expect(plan).toEqual({
      status: 'ok',
      documentIds: ['note'],
      items: [
        { id: 'archive', name: 'Medical Record.zip', excludedReason: DOCUMENT_UNSUPPORTED_FORMAT_REASON },
        { id: 'note', name: 'note.pdf' },
      ],
    });
  });

  it('orders by instant, as the server does, so mixed UTC offsets still read oldest first', () => {
    const plan = planDocumentsSend(
      [doc('later', '2026-05-01T01:00:00-05:00'), doc('earlier', '2026-05-01T03:00:00Z')],
      isSendable
    );

    expect(plan).toMatchObject({ status: 'ok', documentIds: ['earlier', 'later'] });
  });

  it("names a sent document's files that will be left out", () => {
    const plan = planDocumentsSend([doc('mixed'), doc('plain')], isSendable, (document) =>
      document.id === 'mixed' ? ['data.xml'] : []
    );

    expect(plan).toMatchObject({
      status: 'ok',
      documentIds: ['mixed', 'plain'],
      items: [{ id: 'mixed', omittedFileNames: ['data.xml'] }, { id: 'plain' }],
    });
    expect(plan.status === 'ok' && plan.items[1]).not.toHaveProperty('omittedFileNames');
  });

  it('refuses a selection with nothing it can send', () => {
    expect(planDocumentsSend([doc('archive', undefined, 'a.zip')], isSendable)).toEqual({
      status: 'blocked',
      message: NO_SENDABLE_DOCUMENTS_MESSAGE,
    });
  });

  it('allows the cap but refuses one document more, counting only what would be sent', () => {
    const atCap = Array.from({ length: DOCUMENT_PACKET_MAX_DOCUMENTS }, (_unused, index) => doc(`d${index}`));

    expect(planDocumentsSend([...atCap, doc('archive', undefined, 'a.zip')], isSendable).status).toBe('ok');
    expect(planDocumentsSend([...atCap, doc('extra')], isSendable)).toEqual({
      status: 'blocked',
      message: TOO_MANY_DOCUMENTS_MESSAGE,
    });
  });
});
