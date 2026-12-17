import { APIGatewayProxyResult, Callback, Context } from 'aws-lambda';
import { Express, Request, RequestHandler, Response } from 'express';
import { CreateAppointmentResponse } from 'utils/lib/types/api/prebook-create-appointment/prebook-create-appointment.types';
import {
  EXAMPLE_REQUEST_TAG_SYSTEM,
  EXAMPLE_REQUESTS,
  ExampleRequest,
  ExampleRequestInvitation,
  ExampleRequestVerification,
} from 'utils/lib/types/data/billing/example-requests';
import { z } from 'zod';
import { secrets } from './utils';

const VerifySchema = z.object({ dateOfBirth: z.string() });
const BookSchema = VerifySchema.extend({ slotId: z.string().uuid() });

const REQUEST_NOT_FOUND = 'This link is not valid. Please ask the organization that sent it for a new one.';
const BIRTHDAY_MISMATCH = 'That birthday does not match the request. Please check it and try again.';

const parseBody = <T>(schema: z.ZodType<T>, req: Request): T | undefined => {
  try {
    return schema.safeParse(JSON.parse(req.body)).data;
  } catch {
    return undefined;
  }
};

const createAppointmentFor = async (
  { id, patient, reason, reasonAdditional }: ExampleRequest,
  slotId: string
): Promise<CreateAppointmentResponse> => {
  // Imported on use, like the zambda routes
  const { index } = await import('../patient/appointment/create-appointment/index');
  const { getAuth0Token } = await import('../shared/getAuth0Token');
  const token = await getAuth0Token(secrets);
  const response = (await index(
    {
      body: JSON.stringify({
        slotId,
        patient: { ...patient, newPatient: true, reasonForVisit: reason, reasonAdditional },
        appointmentMetadata: { tag: [{ system: EXAMPLE_REQUEST_TAG_SYSTEM, code: id }] },
      }),
      headers: { Authorization: `Bearer ${token}` },
      secrets,
    },
    {} as unknown as Context, // Zambdas don't use it
    undefined as unknown as Callback<APIGatewayProxyResult> // Zambdas don't use it
  )) as APIGatewayProxyResult;
  const output = JSON.parse(response.body);
  if (response.statusCode !== 200) throw new Error(output?.message ?? 'create-appointment failed');
  return output;
};

/**
 * Prototype-only: lets the patients of the sample requests book their visit from the patient portal
 * with nothing but a birthday. That is not enough to authenticate a patient, so these routes exist
 * on the local server alone and only ever book for the made-up patients of EXAMPLE_REQUESTS.
 */
export const registerExampleRequestRoutes = (app: Express, basePath: string): void => {
  const withRequest =
    (handle: (request: ExampleRequest, req: Request, res: Response) => Promise<void> | void): RequestHandler =>
    async (req, res) => {
      const request = EXAMPLE_REQUESTS.find(({ id }) => id === req.params.requestId);
      if (!request) {
        res.status(404).send({ message: REQUEST_NOT_FOUND });
        return;
      }
      await handle(request, req, res);
    };

  app.get(
    `${basePath}/:requestId`,
    withRequest(({ organizationName }, _req, res) => {
      const invitation: ExampleRequestInvitation = { organizationName };
      res.send(invitation);
    })
  );

  app.post(
    `${basePath}/:requestId/verify`,
    withRequest((request, req, res) => {
      const { patient, organizationName, serviceCategory, reason, reasonAdditional } = request;
      if (parseBody(VerifySchema, req)?.dateOfBirth !== patient.dateOfBirth) {
        res.status(403).send({ message: BIRTHDAY_MISMATCH });
        return;
      }
      const verification: ExampleRequestVerification = {
        organizationName,
        firstName: patient.firstName,
        phoneLastDigits: patient.phoneNumber.slice(-4),
        serviceCategory,
        reason: `${reason} (${reasonAdditional})`,
      };
      res.send(verification);
    })
  );

  app.post(
    `${basePath}/:requestId/book`,
    withRequest(async (request, req, res) => {
      const body = parseBody(BookSchema, req);
      if (body?.dateOfBirth !== request.patient.dateOfBirth) {
        res.status(403).send({ message: BIRTHDAY_MISMATCH });
        return;
      }
      try {
        const { appointmentId } = await createAppointmentFor(request, body.slotId);
        res.send({ appointmentId });
      } catch (error) {
        console.error('error booking a visit from a request', error);
        res.status(500).send({ message: 'The visit could not be booked. Please choose another time.' });
      }
    })
  );
};
