import { APIGatewayProxyResult } from 'aws-lambda';
import { Communication } from 'fhir/r4b';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { getPatchBinary } from 'utils/lib/fhir/resourcePatch';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { z } from 'zod';
import { checkOrCreateM2MClientToken, getUserToken } from '../../../shared/auth';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { isTaskNoteUnreadBy, TASK_NOTE_READ_BY_TAG_SYSTEM, TASK_NOTE_TAG } from '../../../shared/notes';
import { getMyPractitionerId } from '../../../shared/practitioners';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { validateWithSchema } from '../../../shared/validation';

export const MarkTaskNotesReadSchema = z.object({
  taskId: z.string().uuid(),
  noteIds: z.array(z.string().uuid()).min(1),
});

const ZAMBDA_NAME = 'mark-task-notes-read';
let m2mToken: string;

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const { taskId, noteIds, secrets } = validateWithSchema(MarkTaskNotesReadSchema, input);
  const userToken = getUserToken(input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);
  const [callerIdResult, notesResult] = await Promise.allSettled([
    getMyPractitionerId(userToken, secrets),
    getAllFhirSearchPages<Communication>(
      {
        resourceType: 'Communication',
        params: [
          { name: '_id', value: [...new Set(noteIds)].join(',') },
          { name: 'based-on', value: `Task/${taskId}` },
          { name: '_tag', value: TASK_NOTE_TAG },
          { name: 'status', value: 'completed' },
        ],
      },
      oystehr
    ),
  ]);
  const callerId = settledValueOrThrow(callerIdResult);
  const notes = settledValueOrThrow(notesResult);

  const requests = notes
    .filter((note) => isTaskNoteUnreadBy(note, callerId))
    .map((note) =>
      getPatchBinary({
        resourceId: note.id!,
        resourceType: 'Communication',
        patchOperations: [
          { op: 'add', path: '/meta/tag/-', value: { system: TASK_NOTE_READ_BY_TAG_SYSTEM, code: callerId } },
        ],
      })
    );
  if (requests.length > 0) await oystehr.fhir.transaction({ requests });

  return {
    body: JSON.stringify({ marked: requests.length }),
    statusCode: 200,
  };
});
