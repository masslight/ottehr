// Simulate an SMS the patient sends to staff, without a real phone: create the Communication the SMS
// provider would create for an inbound message. It has no read tag, so the chat shows it as unread.
// The sender is one of the patient's user-relatedperson RelatedPersons, the accounts the tracking board
// and ChatModal recipients use; pass any-rp to fall back to any RelatedPerson of the patient.
// Usage: npx tsx scripts/simulate-inbound-sms.ts <patientId> ["message text"] [count=1] [minutesAgo=0]
//        [any-rp] [secrets=.env/zambda-secrets-local.json]
import Oystehr from '@oystehr/sdk';
import { Communication, RelatedPerson } from 'fhir/r4b';
import { readFileSync } from 'fs';
import { DateTime } from 'luxon';
import { ZAP_SMS_MEDIUM_CODE, ZAP_SMS_MEDIUM_SYSTEM } from 'utils/lib/fhir/chat';
import { isUserRelatedPerson } from '../src/shared/chat-recipients';
import { getAuth0Token } from '../src/shared/getAuth0Token';

const getArg = (args: string[], name: string): string | undefined =>
  args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const positional = args.filter((a) => !/^(count|minutesAgo|secrets)=/.test(a) && a !== 'any-rp');
  const [patientId, text = `Test inbound message ${DateTime.now().toFormat('HH:mm:ss')}`] = positional;
  if (!patientId) throw new Error('Provide a patient id');
  const count = Number(getArg(args, 'count') ?? '1');
  const minutesAgo = Number(getArg(args, 'minutesAgo') ?? '0');
  const allowAnyRelatedPerson = args.includes('any-rp');
  const secrets = JSON.parse(readFileSync(getArg(args, 'secrets') ?? '.env/zambda-secrets-local.json', 'utf-8'));

  const oystehr = new Oystehr({
    accessToken: await getAuth0Token(secrets),
    fhirApiUrl: secrets.FHIR_API.replace(/\/r4/g, ''),
    projectApiUrl: secrets.PROJECT_API,
  });

  const relatedPersons = (
    await oystehr.fhir.search<RelatedPerson>({
      resourceType: 'RelatedPerson',
      params: [{ name: 'patient', value: `Patient/${patientId}` }],
    })
  ).unbundle();
  const sender = relatedPersons.find(isUserRelatedPerson) ?? (allowAnyRelatedPerson ? relatedPersons[0] : undefined);
  if (!sender?.id) {
    throw new Error(
      relatedPersons.length
        ? `Patient/${patientId} has no user-relatedperson RelatedPerson; pass any-rp to use another one`
        : `Patient/${patientId} has no RelatedPerson`
    );
  }
  if (!isUserRelatedPerson(sender)) {
    console.warn(`RelatedPerson/${sender.id} is not a user-relatedperson: the tracking board won't count it as unread`);
  }

  for (let i = 0; i < count; i++) {
    // Earlier messages first, a second apart, so they keep their order in the chat.
    const sent = DateTime.utc()
      .minus({ minutes: minutesAgo, seconds: count - 1 - i })
      .toISO()!;
    const communication = await oystehr.fhir.create<Communication>({
      resourceType: 'Communication',
      status: 'completed',
      medium: [{ coding: [{ system: ZAP_SMS_MEDIUM_SYSTEM, code: ZAP_SMS_MEDIUM_CODE }] }],
      sent,
      received: sent,
      sender: { reference: `RelatedPerson/${sender.id}` },
      payload: [{ contentString: count > 1 ? `${text} (${i + 1}/${count})` : text }],
    });
    console.log(`Created Communication/${communication.id} from RelatedPerson/${sender.id}, sent ${sent}`);
  }
}

main().catch((e) => {
  console.error('Failed:', e);
  process.exit(1);
});
