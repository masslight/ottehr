import {
  SendSupportChatMessageInput,
  SUPPORT_CHAT_NO_VISIT_OPTION_ID,
  SUPPORT_CHAT_TOPIC_LABEL,
  SupportChatMessageKind,
  SupportChatOption,
  SupportChatTopic,
} from 'utils/lib/types/api/support-chat.types';
import { PATIENT_REQUEST_TASK } from 'utils/lib/types/data/tasks/types';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { ThreadMessage } from './thread';

export const BOT_TEXT = {
  greeting: 'Hello! How can I help you?',
  patientPrompt: 'Who is this request for?',
  patientReprompt: 'Please choose who this request is for.',
  visitPrompt: 'Select a visit',
  noVisit: 'Not about a specific visit',
  confirmation:
    "I'll need to pass your question or comment along for a reply. Feel free to supply as much additional detail as you'd like, and I'll include it. Thank you!",
  ack: "Got it, I'll include that.",
  added: 'Added, thank you.',
};

export type PatientRequestCode = SupportChatTopic | typeof PATIENT_REQUEST_TASK.code.followUp;

export interface MessageDraft {
  author: 'patient' | 'bot';
  kind: SupportChatMessageKind;
  text: string;
  topic?: SupportChatTopic;
  requestText?: string;
  options?: SupportChatOption[];
}

export type TaskIntent =
  | {
      type: 'create';
      code: PatientRequestCode;
      patientId: string;
      appointmentId?: string;
      text?: string;
      details?: string;
    }
  | { type: 'update'; patientId: string; appointmentId?: string; text: string }
  | { type: 'attach'; text: string; taskId?: string };

export interface BotStep {
  messages: MessageDraft[];
  task?: TaskIntent;
  patientId?: string;
}

export interface BotVisit {
  id: string;
  patientId: string;
  label: string;
  date: string;
}

export interface ResolveStepInput {
  last: ThreadMessage | undefined;
  action: SendSupportChatMessageInput;
  patients: SupportChatOption[];
  visits: BotVisit[];
  defaultPatientId?: string;
  hasOpenTask: boolean;
  hasStaffReplied?: boolean;
}

interface PendingRequest {
  topic?: SupportChatTopic;
  text?: string;
  patientId?: string;
  taskId?: string;
}

const TOPIC_OPTIONS: SupportChatOption[] = Object.values(SupportChatTopic).map((topic) => ({
  id: topic,
  label: SUPPORT_CHAT_TOPIC_LABEL[topic],
}));

export const greetingMessage = (): MessageDraft => ({
  author: 'bot',
  kind: 'greeting',
  text: BOT_TEXT.greeting,
  options: TOPIC_OPTIONS,
});

const confirmation = (): MessageDraft => ({ author: 'bot', kind: 'confirmation', text: BOT_TEXT.confirmation });
const botText = (text: string): MessageDraft => ({ author: 'bot', kind: 'text', text });

const patientPrompt = (
  request: PendingRequest,
  patients: SupportChatOption[],
  text = BOT_TEXT.patientPrompt
): MessageDraft => ({
  author: 'bot',
  kind: 'patient-prompt',
  text,
  topic: request.topic,
  requestText: request.text,
  options: patients,
});

const visitPrompt = (request: PendingRequest, visits: BotVisit[]): MessageDraft => ({
  author: 'bot',
  kind: 'visit-prompt',
  text: BOT_TEXT.visitPrompt,
  topic: request.topic,
  requestText: request.text,
  options: [
    ...visits.map((visit) => ({ id: visit.id, label: visit.date })),
    { id: SUPPORT_CHAT_NO_VISIT_OPTION_ID, label: BOT_TEXT.noVisit },
  ],
});

const findPatient = (patientId: string | undefined, patients: SupportChatOption[]): SupportChatOption | undefined =>
  patientId ? patients.find((patient) => patient.id === patientId) : patients.length === 1 ? patients[0] : undefined;

function getPendingRequest(last: ThreadMessage | undefined): PendingRequest | undefined {
  if (last?.kind !== 'patient-prompt' && last?.kind !== 'visit-prompt') return undefined;
  if (!last.topic && !last.requestText) return undefined;

  return {
    topic: last.topic,
    text: last.requestText,
    patientId: last.kind === 'visit-prompt' ? last.patientId : undefined,
    taskId: last.taskId,
  };
}

function finishRequest(
  request: PendingRequest,
  patient: SupportChatOption,
  options: { visit?: BotVisit; details?: string } = {}
): BotStep {
  const messages = [confirmation()];
  const appointmentId = options.visit?.id;

  if (request.taskId) {
    return {
      patientId: patient.id,
      messages,
      task: { type: 'update', patientId: patient.id, appointmentId, text: request.text ?? '' },
    };
  }

  return {
    patientId: patient.id,
    messages,
    task: {
      type: 'create',
      code: request.topic ?? PATIENT_REQUEST_TASK.code.followUp,
      patientId: patient.id,
      appointmentId,
      text: request.text,
      details: options.details,
    },
  };
}

function continueRequest(request: PendingRequest, { patients, visits }: ResolveStepInput): BotStep {
  const patient = findPatient(request.patientId, patients);

  if (!patient) return { messages: [patientPrompt(request, patients)] };

  const patientVisits = visits.filter((visit) => visit.patientId === patient.id);

  if (!patientVisits.length) return finishRequest(request, patient);

  return { patientId: patient.id, messages: [visitPrompt(request, patientVisits)] };
}

function startFreeText(text: string, input: ResolveStepInput): BotStep {
  const step = continueRequest({ text }, input);

  if (step.task) return step;

  const patient =
    findPatient(undefined, input.patients) ?? findPatient(input.defaultPatientId, input.patients) ?? input.patients[0];

  return {
    ...step,
    patientId: patient.id,
    task: { type: 'create', code: PATIENT_REQUEST_TASK.code.followUp, patientId: patient.id, text },
  };
}

export function resolveStep(input: ResolveStepInput): BotStep {
  if (!input.last && input.action.action !== 'new-request') {
    const first = greetingMessage();
    const step = resolveStep({ ...input, last: { kind: first.kind, options: first.options ?? [] } });
    return { ...step, messages: [first, ...step.messages] };
  }

  const { last, action, patients, visits, hasOpenTask } = input;
  const request = getPendingRequest(last);

  switch (action.action) {
    case 'new-request':
      return { messages: [greetingMessage()] };

    case 'select-topic': {
      if (last?.kind !== 'greeting') throw INVALID_INPUT_ERROR('A topic can be selected only after the greeting');

      return continueRequest({ topic: action.topic }, input);
    }

    case 'select-patient': {
      const isOffered = last?.kind === 'patient-prompt' && last.options.some((o) => o.id === action.patientId);
      const patient = isOffered ? patients.find((p) => p.id === action.patientId) : undefined;

      if (!request || !patient) throw INVALID_INPUT_ERROR('The patient is not available for selection');

      const step = continueRequest({ ...request, patientId: patient.id }, input);

      const task: TaskIntent | undefined =
        step.task ?? (request.taskId ? { type: 'update', patientId: patient.id, text: request.text ?? '' } : undefined);

      return { ...step, task, patientId: patient.id };
    }

    case 'select-visit': {
      const isOffered = last?.kind === 'visit-prompt' && last.options.some((o) => o.id === action.appointmentId);

      if (!request || !isOffered) throw INVALID_INPUT_ERROR('The visit is not available for selection');

      if (action.appointmentId === SUPPORT_CHAT_NO_VISIT_OPTION_ID) {
        const patient = findPatient(request.patientId, patients);

        if (!patient) throw INVALID_INPUT_ERROR('The visit is not available for selection');

        return finishRequest(request, patient);
      }

      const visit = visits.find((v) => v.id === action.appointmentId);
      const patient = visit ? patients.find((p) => p.id === visit.patientId) : undefined;

      if (!visit || !patient) throw INVALID_INPUT_ERROR('The visit is not available for selection');

      return finishRequest(request, patient, { visit });
    }

    case 'text': {
      const message: MessageDraft = { author: 'patient', kind: 'text', text: action.text };

      const attach: TaskIntent | undefined = request?.taskId
        ? { type: 'attach', text: action.text, taskId: request.taskId }
        : undefined;

      if (request && last?.kind === 'patient-prompt') {
        return { messages: [message, patientPrompt(request, patients, BOT_TEXT.patientReprompt)], task: attach };
      }

      if (attach && last?.kind === 'visit-prompt') return { messages: [message, confirmation()], task: attach };

      if (request && last?.kind === 'visit-prompt') {
        const patient = request.patientId
          ? findPatient(request.patientId, patients)
          : findPatient(undefined, patients) ?? findPatient(input.defaultPatientId, patients) ?? patients[0];

        if (patient) {
          const step = finishRequest(request, patient, { details: action.text });
          return { ...step, messages: [message, ...step.messages] };
        }
      }

      if (request) return { messages: [message] };

      if (hasOpenTask && last?.kind !== 'greeting') {
        const reply = last?.kind === 'confirmation' ? BOT_TEXT.ack : input.hasStaffReplied ? undefined : BOT_TEXT.added;
        return { messages: reply ? [message, botText(reply)] : [message], task: { type: 'attach', text: action.text } };
      }

      const step = startFreeText(action.text, input);
      return { ...step, messages: [message, ...step.messages] };
    }
  }
}
