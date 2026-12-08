// Shared mock data for the support-chat stories (not a story itself).
import type { GetSupportChatResponse, SupportChatMessageDto } from 'utils/lib/types/api/support-chat.types';
import type { Task } from 'utils/lib/types/data/tasks/types';
import type { FetchMock } from '../../harness/story';

export const SOURCE = 'apps/ehr/src/features/support-chat/components/SupportChatModal.tsx';

export const supportChatTask: Task = {
  id: '6f1c2a9e-3b7d-4c55-9a10-2d8e4f7b1c01',
  category: 'patient-request',
  createdDate: '2026-12-07T15:42:00.000Z',
  title: 'Prescription Refill — Maya Thompson',
  subtitle: 'Requested by Maya Thompson through the patient portal',
  status: 'ready',
  completable: true,
  chat: { hasUnread: true },
};

const at = (time: string): string => `2026-12-07T${time}:00.000Z`;

const messages: SupportChatMessageDto[] = [
  {
    id: 'm1',
    author: 'bot',
    authorName: 'Ottehr',
    kind: 'greeting',
    text: 'Hello! Here you can create the support request to our team. Please select one of the topics below or send you own message to initiate the request.',
    sentAt: at('15:40'),
    isRead: true,
    options: [
      { id: 'prescription-refill', label: 'Prescription Refill' },
      { id: 'school-work-note', label: 'School/Work Note' },
      { id: 'medical-record', label: 'Medical Record' },
    ],
  },
  {
    id: 'm2',
    author: 'patient',
    authorName: 'Maya Thompson',
    kind: 'recap',
    text: 'Prescription Refill for Maya Thompson',
    sentAt: at('15:41'),
    isRead: true,
    requestTitle: 'Prescription Refill',
  },
  {
    id: 'm3',
    author: 'bot',
    authorName: 'Ottehr',
    kind: 'confirmation',
    text: 'Your request has been registered. You can write additional details of your request below if required.\nWe will contact you shortly!',
    sentAt: at('15:41'),
    isRead: true,
  },
  {
    id: 'm4',
    author: 'patient',
    authorName: 'Maya Thompson',
    kind: 'text',
    text: 'I am almost out of my albuterol inhaler. Could you send the refill to the CVS on Main Street?',
    sentAt: at('15:42'),
    isRead: true,
  },
  {
    id: 'm5',
    author: 'staff',
    authorName: 'Dana Whitfield',
    kind: 'text',
    text: 'Hi Maya, I have passed this to Dr. Lee for approval. Is the CVS on Main Street still your preferred pharmacy?',
    sentAt: at('16:05'),
    isRead: true,
  },
  {
    id: 'm6',
    author: 'patient',
    authorName: 'Maya Thompson',
    kind: 'text',
    text: 'Yes, that one. Thank you!',
    sentAt: at('16:11'),
    isRead: false,
  },
];

const chat: GetSupportChatResponse = { messages, unreadCount: 1 } as GetSupportChatResponse;

export const supportChatMocks: FetchMock[] = [
  { url: 'get-support-chat', response: { status: 200, output: chat } },
  { url: 'mark-support-chat-read', response: { status: 200, output: {} } },
];
