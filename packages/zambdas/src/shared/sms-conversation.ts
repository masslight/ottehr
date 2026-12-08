import Oystehr, { BatchInputGetRequest } from '@oystehr/sdk';
import { Bundle, Communication, Device, Patient, Practitioner, RelatedPerson } from 'fhir/r4b';
import { chunkThings, ZAP_SMS_MEDIUM_CODE, ZAP_SMS_MEDIUM_SYSTEM } from 'utils/lib/fhir/chat';

const CHUNK_SIZE = 100;
const MAX_MESSAGE_COUNT = '1000';
const SMS_MEDIUM = `${ZAP_SMS_MEDIUM_SYSTEM}|${ZAP_SMS_MEDIUM_CODE}`;

function dedupeCommunications(comms: Communication[], gapMs = 500): Communication[] {
  const sorted = [...comms].sort((a, b) => {
    const t1 = new Date(a.sent ?? 0).getTime();
    const t2 = new Date(b.sent ?? 0).getTime();
    return t1 - t2;
  });

  const groups = new Map<string, Communication[]>();

  for (const c of sorted) {
    const content = c.payload?.[0]?.contentString ?? '';
    const sender = c.sender?.reference ?? 'unknown';
    const key = `${content}_${sender}`;

    const currentTime = new Date(c.sent ?? 0).getTime();

    if (!groups.has(key)) {
      groups.set(key, [c]);
      continue;
    }

    const group = groups.get(key)!;
    const last = group[group.length - 1];
    const lastTime = new Date(last.sent ?? 0).getTime();

    if (Math.abs(currentTime - lastTime) > gapMs) {
      group.push(c);
    }
  }

  return Array.from(groups.values()).flat();
}

const getReceivedMessages = async (
  relatedPersonRefs: string[],
  oystehr: Oystehr
): Promise<(Communication | RelatedPerson | Patient)[]> => {
  if (relatedPersonRefs.length <= CHUNK_SIZE) {
    return (
      await oystehr.fhir.search<Communication | RelatedPerson | Patient>({
        resourceType: 'Communication',
        params: [
          { name: 'sender', value: relatedPersonRefs.join(',') },
          { name: '_sort', value: '-sent' },
          { name: '_count', value: MAX_MESSAGE_COUNT },
          { name: 'sent:missing', value: 'false' },
          { name: '_include', value: 'Communication:sender:RelatedPerson' },
          { name: '_include:iterate', value: 'RelatedPerson:patient' },
          { name: 'medium', value: SMS_MEDIUM },
        ],
      })
    ).unbundle();
  }
  const batchGroups = chunkThings(relatedPersonRefs, CHUNK_SIZE);
  const searchRequests: BatchInputGetRequest[] = batchGroups.map((ids) => {
    return {
      url: `Communication?sender=${ids.join(
        ','
      )}&medium=${SMS_MEDIUM}&_sort=-sent&_count=${MAX_MESSAGE_COUNT}&sent:missing=false&_include=Communication:sender:RelatedPerson&_include:iterate=RelatedPerson:patient`,
      method: 'GET',
    };
  });
  const batchResults = await oystehr.fhir.batch({
    requests: searchRequests,
  });
  const entries = (batchResults.entry ?? []).flatMap((be) => {
    if (
      be.response?.outcome?.id === 'ok' &&
      be.resource &&
      be.resource.resourceType === 'Bundle' &&
      be.resource.type === 'searchset'
    ) {
      const innerBundle = be.resource as Bundle;
      const innerEntry = innerBundle.entry;
      if (!innerEntry) {
        return [];
      } else {
        return (innerBundle.entry ?? []).map((ibe) => ibe.resource as Communication | RelatedPerson | Patient);
      }
    } else {
      return [];
    }
  });
  const idSet = new Set<string>();

  return entries.filter((entry) => {
    const { id, resourceType } = entry;
    if (!id) {
      return false;
    }
    if (idSet.has(`${resourceType}/${id}`)) {
      return false;
    } else {
      idSet.add(`${resourceType}/${id}`);
      return true;
    }
  });
};

const getSentMessages = async (
  relatedPersonRefs: string[],
  oystehr: Oystehr
): Promise<(Communication | Device | Practitioner)[]> => {
  console.time('get_sent_messages');
  if (relatedPersonRefs.length <= CHUNK_SIZE) {
    const results = (
      await oystehr.fhir.search<Communication | Device | Practitioner>({
        resourceType: 'Communication',
        params: [
          { name: 'recipient', value: relatedPersonRefs.join(',') },
          { name: '_sort', value: '-sent' },
          { name: '_count', value: MAX_MESSAGE_COUNT },
          { name: 'sent:missing', value: 'false' },
          { name: '_include', value: 'Communication:sender:Practitioner' },
          { name: '_include', value: 'Communication:sender:Device' },
          { name: 'medium', value: SMS_MEDIUM },
        ],
      })
    ).unbundle();
    console.timeEnd('get_sent_messages');
    return results;
  }
  const batchGroups = chunkThings(relatedPersonRefs, CHUNK_SIZE);
  const searchRequests: BatchInputGetRequest[] = batchGroups.map((ids) => {
    return {
      url: `Communication?recipient=${ids.join(
        ','
      )}&medium=${SMS_MEDIUM}&_sort=-sent&_count=${MAX_MESSAGE_COUNT}&sent:missing=false&_include=Communication:sender:Practitioner&_include=Communication:sender:Device`,
      method: 'GET',
    };
  });
  const batchResults = await oystehr.fhir.batch({
    requests: searchRequests,
  });
  const entries = (batchResults.entry ?? []).flatMap((be) => {
    if (
      be.response?.outcome?.id === 'ok' &&
      be.resource &&
      be.resource.resourceType === 'Bundle' &&
      be.resource.type === 'searchset'
    ) {
      const innerBundle = be.resource as Bundle;
      const innerEntry = innerBundle.entry;
      if (!innerEntry) {
        return [];
      } else {
        return (innerBundle.entry ?? []).map((ibe) => ibe.resource as Communication | Device | Practitioner);
      }
    } else {
      return [];
    }
  });
  const idSet = new Set<string>();
  console.timeEnd('get_sent_messages');
  return entries.filter((entry) => {
    const { id, resourceType } = entry;
    if (!id) {
      return false;
    }
    if (idSet.has(`${resourceType}/${id}`)) {
      return false;
    } else {
      idSet.add(`${resourceType}/${id}`);
      return true;
    }
  });
};

const isCommunication = (resource: { resourceType: string }): resource is Communication =>
  resource.resourceType === 'Communication';

export const getSmsCommunications = async (
  patientId: string,
  oystehr: Oystehr
): Promise<{
  // one outgoing SMS is recorded once per RelatedPerson; the copies are dropped
  sentMessages: Communication[];
  receivedMessages: Communication[];
  senders: (Device | Practitioner | RelatedPerson | Patient)[];
}> => {
  const relatedPersons = (
    await oystehr.fhir.search<RelatedPerson>({
      resourceType: 'RelatedPerson',
      params: [{ name: 'patient', value: `Patient/${patientId}` }],
    })
  ).unbundle();

  const relatedPersonRefs = relatedPersons.filter((r) => r.id).map((r) => `RelatedPerson/${r.id}`);

  if (relatedPersonRefs.length === 0) {
    return { sentMessages: [], receivedMessages: [], senders: [] };
  }

  const [sent, received] = await Promise.all([
    getSentMessages(relatedPersonRefs, oystehr),
    getReceivedMessages(relatedPersonRefs, oystehr),
  ]);
  return {
    sentMessages: dedupeCommunications(sent.filter(isCommunication)),
    receivedMessages: received.filter(isCommunication),
    senders: [...sent, ...received].filter(
      (resource): resource is Device | Practitioner | RelatedPerson | Patient => !isCommunication(resource)
    ),
  };
};
