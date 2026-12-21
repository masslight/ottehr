import {
  GetDocumentPacketPreviewInput,
  GetDocumentPacketPreviewOutput,
  GetDocumentPacketStatusInput,
  GetDocumentPacketStatusOutput,
  SendDocumentPacketInput,
  SendDocumentPacketOutput,
} from 'utils/lib/types/api/document-packet.types';
import { MedicalRecordDateRange } from 'utils/lib/types/data/get-patient-medical-record.types';

/** Only the methods the fax slice needs from the app's zambda API client, so the slice stays decoupled
 * from the client's (legacy, telemed-flavoured) concrete type. */
export interface DocumentPacketApiClient {
  getDocumentPacketPreview: (input: GetDocumentPacketPreviewInput) => Promise<GetDocumentPacketPreviewOutput>;
  sendDocumentPacket: (input: SendDocumentPacketInput) => Promise<SendDocumentPacketOutput>;
  getDocumentPacketStatus: (input: GetDocumentPacketStatusInput) => Promise<GetDocumentPacketStatusOutput>;
}

export type DocumentPacketPreviewInput = Pick<
  GetDocumentPacketPreviewInput,
  'appointmentId' | 'referralId' | 'patientId'
>;

export const fetchDocumentPacketPreview = async (
  apiClient: DocumentPacketApiClient,
  input: DocumentPacketPreviewInput
): Promise<GetDocumentPacketPreviewOutput> => apiClient.getDocumentPacketPreview(input);

export const fetchMedicalRecordDocumentCount = async (
  apiClient: DocumentPacketApiClient,
  patientId: string,
  dateRange: MedicalRecordDateRange
): Promise<number | undefined> =>
  (await apiClient.getDocumentPacketPreview({ medicalRecord: { patientId, dateRange } })).documentCount;

export const sendDocumentPacket = async (
  apiClient: DocumentPacketApiClient,
  input: SendDocumentPacketInput
): Promise<SendDocumentPacketOutput> => apiClient.sendDocumentPacket(input);

export const fetchDocumentPacketStatus = async (
  apiClient: DocumentPacketApiClient,
  taskId: string
): Promise<GetDocumentPacketStatusOutput> => apiClient.getDocumentPacketStatus({ taskId });
