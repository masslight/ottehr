import Oystehr, { BatchInputGetRequest } from '@oystehr/sdk';
import { Bundle, Communication, Device, FhirResource, Patient, Practitioner, RelatedPerson } from 'fhir/r4b';
import { chunkThings, ZAP_SMS_MEDIUM_CODE, ZAP_SMS_MEDIUM_SYSTEM } from 'utils/lib/fhir/chat';

const CHUNK_SIZE = 100;
const MAX_MESSAGE_COUNT = 1000;
const SMS_MEDIUM = `${ZAP_SMS_MEDIUM_SYSTEM}|${ZAP_SMS_MEDIUM_CODE}`;
export const DUPLICATE_SEND_GAP_MS = 500;

type SmsSender = Device | Practitioner | RelatedPerson | Patient;

export interface SmsCommunications {
  sentMessages: Communication[];
  receivedMessages: Communication[];
  senders: SmsSender[];
}

export interface SmsCommunicationsPage extends SmsCommunications {
  nextCursor?: string;
  sendIdsById: Record<string, string[]>;
}

export type SmsPageRequest = { before?: string; limit: number } | { after: string };

const sentMs = (comm: Communication): number => new Date(comm.sent ?? 0).getTime();

export interface DuplicateSendGroup {
  kept: Communication;
  ids: string[];
}

export function groupDuplicateSends(
  comms: Communication[],
  gapMs = DUPLICATE_SEND_GAP_MS,
  keep: 'earliest' | 'latest' = 'earliest'
): DuplicateSendGroup[] {
  const direction = keep === 'earliest' ? 1 : -1;
  const sorted = [...comms].sort((a, b) => direction * (sentMs(a) - sentMs(b)));

  const groups = new Map<string, DuplicateSendGroup[]>();

  for (const c of sorted) {
    const content = c.payload?.[0]?.contentString ?? '';
    const sender = c.sender?.reference ?? 'unknown';
    const key = `${content}_${sender}`;
    const ids = c.id ? [c.id] : [];

    if (!groups.has(key)) {
      groups.set(key, [{ kept: c, ids }]);
      continue;
    }

    const sendGroups = groups.get(key)!;
    const last = sendGroups[sendGroups.length - 1];

    if (Math.abs(sentMs(c) - sentMs(last.kept)) > gapMs) {
      sendGroups.push({ kept: c, ids });
    } else {
      last.ids.push(...ids);
    }
  }

  return Array.from(groups.values()).flat();
}

export const dedupeCommunications = (
  comms: Communication[],
  gapMs = DUPLICATE_SEND_GAP_MS,
  keep: 'earliest' | 'latest' = 'earliest'
): Communication[] => groupDuplicateSends(comms, gapMs, keep).map(({ kept }) => kept);

type Direction = 'sent' | 'received';

const DIRECTION_PARAMS: Record<Direction, { refParam: string; includes: [string, string][] }> = {
  sent: {
    refParam: 'recipient',
    includes: [
      ['_include', 'Communication:sender:Practitioner'],
      ['_include', 'Communication:sender:Device'],
    ],
  },
  received: {
    refParam: 'sender',
    includes: [
      ['_include', 'Communication:sender:RelatedPerson'],
      ['_include:iterate', 'RelatedPerson:patient'],
    ],
  },
};

interface SmsSearchResult {
  streams: Communication[][];
  included: SmsSender[];
}

const isCommunication = (resource: { resourceType: string }): resource is Communication =>
  resource.resourceType === 'Communication';

const searchSms = async (
  oystehr: Oystehr,
  direction: Direction,
  relatedPersonRefs: string[],
  count: number,
  sentFilters: string[]
): Promise<SmsSearchResult> => {
  const { refParam, includes } = DIRECTION_PARAMS[direction];
  const paramsFor = (refs: string[]): [string, string][] => [
    [refParam, refs.join(',')],
    ['medium', SMS_MEDIUM],
    ['_sort', '-sent'],
    ['_count', String(count)],
    ['sent:missing', 'false'],
    ...sentFilters.map((filter): [string, string] => ['sent', filter]),
    ...includes,
  ];

  let bundles: FhirResource[][];
  if (relatedPersonRefs.length <= CHUNK_SIZE) {
    const resources = (
      await oystehr.fhir.search<Communication | SmsSender>({
        resourceType: 'Communication',
        params: paramsFor(relatedPersonRefs).map(([name, value]) => ({ name, value })),
      })
    ).unbundle();
    bundles = [resources];
  } else {
    const requests: BatchInputGetRequest[] = chunkThings(relatedPersonRefs, CHUNK_SIZE).map((refs) => ({
      url: `Communication?${paramsFor(refs)
        .map(([name, value]) => `${name}=${value}`)
        .join('&')}`,
      method: 'GET',
    }));
    const batchResults = await oystehr.fhir.batch({ requests });
    bundles = (batchResults.entry ?? []).flatMap((be) => {
      if (
        be.response?.outcome?.id === 'ok' &&
        be.resource &&
        be.resource.resourceType === 'Bundle' &&
        be.resource.type === 'searchset'
      ) {
        const innerBundle = be.resource as Bundle;
        return [(innerBundle.entry ?? []).flatMap((ibe) => (ibe.resource ? [ibe.resource] : []))];
      }
      return [];
    });
  }

  const seen = new Set<string>();
  const unique = (resource: FhirResource): boolean => {
    const key = `${resource.resourceType}/${resource.id}`;
    if (!resource.id || seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  const streams = bundles.map((resources) => resources.filter(isCommunication).filter(unique));
  const included = bundles
    .flat()
    .filter((resource): resource is SmsSender => !isCommunication(resource))
    .filter(unique);
  return { streams, included };
};

const getRelatedPersonRefs = async (oystehr: Oystehr, patientId: string): Promise<string[]> =>
  (
    await oystehr.fhir.search<RelatedPerson>({
      resourceType: 'RelatedPerson',
      params: [{ name: 'patient', value: `Patient/${patientId}` }],
    })
  )
    .unbundle()
    .filter((r) => r.id)
    .map((r) => `RelatedPerson/${r.id}`);

export const getSmsCommunications = async (patientId: string, oystehr: Oystehr): Promise<SmsCommunications> => {
  const relatedPersonRefs = await getRelatedPersonRefs(oystehr, patientId);

  if (relatedPersonRefs.length === 0) {
    return { sentMessages: [], receivedMessages: [], senders: [] };
  }

  const [sent, received] = await Promise.all([
    searchSms(oystehr, 'sent', relatedPersonRefs, MAX_MESSAGE_COUNT, []),
    searchSms(oystehr, 'received', relatedPersonRefs, MAX_MESSAGE_COUNT, []),
  ]);
  return {
    // one outgoing SMS is recorded once per RelatedPerson
    sentMessages: dedupeCommunications(sent.streams.flat()),
    receivedMessages: received.streams.flat(),
    senders: uniqueSenders([...sent.included, ...received.included]),
  };
};

const uniqueSenders = (senders: SmsSender[]): SmsSender[] => {
  const seen = new Set<string>();
  return senders.filter((sender) => {
    const key = `${sender.resourceType}/${sender.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const toIso = (ms: number): string => new Date(ms).toISOString();

const uniqueById = (comms: Communication[]): Communication[] =>
  Array.from(new Map(comms.map((comm) => [comm.id, comm])).values());

interface Candidate {
  comm: Communication;
  isSent: boolean;
}

export const getSmsCommunicationsPage = async (
  patientId: string,
  oystehr: Oystehr,
  request: SmsPageRequest
): Promise<SmsCommunicationsPage> => {
  const relatedPersonRefs = await getRelatedPersonRefs(oystehr, patientId);

  if (relatedPersonRefs.length === 0) {
    return { sentMessages: [], receivedMessages: [], senders: [], sendIdsById: {} };
  }

  const sendIdsById: Record<string, string[]> = {};
  const sendsOf = (sentComms: Communication[]): Communication[] =>
    groupDuplicateSends(sentComms, DUPLICATE_SEND_GAP_MS, 'latest').map(({ kept, ids }) => {
      if (kept.id) sendIdsById[kept.id] = ids;
      return kept;
    });

  if ('after' in request) {
    const afterMs = new Date(request.after).getTime();
    const [sent, received] = await Promise.all([
      searchSms(oystehr, 'sent', relatedPersonRefs, MAX_MESSAGE_COUNT, [`gt${toIso(afterMs - DUPLICATE_SEND_GAP_MS)}`]),
      searchSms(oystehr, 'received', relatedPersonRefs, MAX_MESSAGE_COUNT, [`gt${toIso(afterMs)}`]),
    ]);
    const isNew = (comm: Communication): boolean => sentMs(comm) > afterMs;
    return {
      sentMessages: sendsOf(sent.streams.flat()).filter(isNew),
      receivedMessages: received.streams.flat().filter(isNew),
      senders: uniqueSenders([...sent.included, ...received.included]),
      sendIdsById,
    };
  }

  const { limit } = request;
  const beforeMs = request.before ? new Date(request.before).getTime() : undefined;
  const sentCount = Math.min((limit + 2) * relatedPersonRefs.length, MAX_MESSAGE_COUNT);
  const [sent, received] = await Promise.all([
    searchSms(
      oystehr,
      'sent',
      relatedPersonRefs,
      sentCount,
      beforeMs === undefined ? [] : [`lt${toIso(beforeMs + DUPLICATE_SEND_GAP_MS)}`]
    ),
    searchSms(oystehr, 'received', relatedPersonRefs, limit, beforeMs === undefined ? [] : [`lt${toIso(beforeMs)}`]),
  ]);

  const floors = [
    ...sent.streams.filter((s) => s.length >= sentCount),
    ...received.streams.filter((s) => s.length >= limit),
  ].map((s) => sentMs(s[s.length - 1]));
  const floor = floors.length > 0 ? Math.max(...floors) : undefined;

  const isBefore = (comm: Communication): boolean => beforeMs === undefined || sentMs(comm) < beforeMs;
  const candidatesOf = (sentComms: Communication[], receivedComms: Communication[]): Candidate[] =>
    [
      ...sendsOf(sentComms)
        .filter(isBefore)
        .map((comm) => ({ comm, isSent: true })),
      ...receivedComms.map((comm) => ({ comm, isSent: false })),
    ].sort((a, b) => sentMs(b.comm) - sentMs(a.comm));

  let candidates = candidatesOf(sent.streams.flat(), received.streams.flat()).filter(
    ({ comm }) => floor === undefined || sentMs(comm) > floor
  );
  const senders = [...sent.included, ...received.included];

  if (floor !== undefined && candidates.length === 0) {
    const atFloor = [`ge${toIso(floor)}`, `le${toIso(floor)}`];
    const [sentAtFloor, receivedAtFloor] = await Promise.all([
      searchSms(oystehr, 'sent', relatedPersonRefs, MAX_MESSAGE_COUNT, atFloor),
      searchSms(oystehr, 'received', relatedPersonRefs, MAX_MESSAGE_COUNT, atFloor),
    ]);
    senders.push(...sentAtFloor.included, ...receivedAtFloor.included);
    candidates = candidatesOf(
      uniqueById([...sent.streams.flat(), ...sentAtFloor.streams.flat()]),
      uniqueById([...received.streams.flat(), ...receivedAtFloor.streams.flat()])
    ).filter(({ comm }) => sentMs(comm) >= floor);
  }

  let keep = Math.min(limit, candidates.length);
  while (keep > 0 && keep < candidates.length && sentMs(candidates[keep].comm) === sentMs(candidates[keep - 1].comm)) {
    keep++;
  }
  const kept = candidates.slice(0, keep);

  let nextCursor: string | undefined;
  if (keep < candidates.length || floor !== undefined) {
    nextCursor = toIso(kept.length > 0 ? sentMs(kept[kept.length - 1].comm) : (beforeMs ?? 0) - 1);
  }

  return {
    sentMessages: kept.filter(({ isSent }) => isSent).map(({ comm }) => comm),
    receivedMessages: kept.filter(({ isSent }) => !isSent).map(({ comm }) => comm),
    senders: uniqueSenders(senders),
    sendIdsById,
    ...(nextCursor ? { nextCursor } : {}),
  };
};
