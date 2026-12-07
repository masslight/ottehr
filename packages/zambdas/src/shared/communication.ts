import Oystehr from '@oystehr/sdk';
import sendgrid from '@sendgrid/mail';
import { Communication, Location, Patient, RelatedPerson } from 'fhir/r4b';
import { getRelatedPersonsForPatient } from 'utils/lib/auth/user-auth.helper';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { getPatientContactEmail } from 'utils/lib/fhir/patient';
import { BRANDING_CONFIG } from 'utils/lib/ottehr-config/branding';
import { FEATURE_FLAGS_CONFIG } from 'utils/lib/ottehr-config/feature-flags';
import {
  DynamicTemplateDataRecord,
  EmailTemplate,
  ErrorReportTemplateData,
  GenericOutreachTemplateData,
  InPersonCancelationTemplateData,
  InPersonCompletionTemplateData,
  InPersonConfirmationTemplateData,
  InPersonReceiptTemplateData,
  InPersonReminderTemplateData,
  OrderResultAlertTemplateData,
  SENDGRID_CONFIG,
  SendgridConfig,
  TelemedCancelationTemplateData,
  TelemedCompletionTemplateData,
  TelemedConfirmationTemplateData,
  TelemedInvitationTemplateData,
} from 'utils/lib/ottehr-config/sendgrid';
import { getSecret, Secrets, SecretsKeys } from 'utils/lib/secrets';
import { buildLocationSupportPhonesMap, getSupportPhoneFor } from 'utils/lib/utils/support-dialog';
import { sendErrors, sendWarning } from './errors';
import { reportMissingUserRelatedPerson } from './invariants';

export interface EmailAttachment {
  content: string; // Base64 encoded content
  filename: string;
  type: string;
  disposition?: 'attachment' | 'inline';
  contentId?: string;
}

const defaultLowersFromEmail = 'ottehr-support@masslight.com'; // todo: change to support@ottehr.com when doing so does not land things in spam folder

async function fetchLocationSupportPhonesMap(oystehr: Oystehr): Promise<Record<string, string>> {
  const locations = await getAllFhirSearchPages<Location>({ resourceType: 'Location' }, oystehr);
  return buildLocationSupportPhonesMap(locations);
}

export interface EmailSendOptions {
  /** Keep the link as written: SendGrid click tracking would rewrite it through a logged redirect. */
  disableClickTracking?: boolean;
}

class EmailClient {
  private config: SendgridConfig;
  private secrets: Secrets | null;
  private featureFlag: boolean;
  private oystehr?: Oystehr;
  private supportPhonesMapPromise?: Promise<Record<string, string>>;

  constructor(config: SendgridConfig, featureFlag: boolean, secrets: Secrets | null, oystehr?: Oystehr) {
    this.config = config;
    this.secrets = secrets;
    this.featureFlag = featureFlag;
    this.oystehr = oystehr;
    let SENDGRID_SEND_EMAIL_API_KEY = '';
    try {
      SENDGRID_SEND_EMAIL_API_KEY = getSecret(SecretsKeys.SENDGRID_SEND_EMAIL_API_KEY, secrets);
    } catch {
      if (!this.featureFlag) {
        console.log(`${SENDGRID_SEND_EMAIL_API_KEY} not found but email sending is disabled, continuing`);
      } else {
        throw new Error('SendGrid Send Email API key is not set in secrets');
      }
    }
    sendgrid.setApiKey(SENDGRID_SEND_EMAIL_API_KEY);
  }

  private async sendEmail<T extends EmailTemplate>(
    to: string | string[],
    template: T,
    templateData: DynamicTemplateDataRecord<T>,
    attachments?: EmailAttachment[],
    options?: EmailSendOptions
  ): Promise<void> {
    const { templateIdSecretName } = template;
    let SENDGRID_EMAIL_BCC: string[] = [];
    const ENVIRONMENT = getSecret(SecretsKeys.ENVIRONMENT, this.secrets);
    const environmentSubjectPrepend = ENVIRONMENT === 'production' ? '' : `[${ENVIRONMENT}] `;
    let templateId = '';
    try {
      templateId = getSecret(templateIdSecretName, this.secrets).trim();
    } catch (error) {
      if (!this.featureFlag || template.disabled) {
        console.log(`${templateIdSecretName} not found but email sending is disabled, continuing`);
      } else {
        throw error;
      }
    }
    if (ENVIRONMENT === 'local') {
      SENDGRID_EMAIL_BCC = [];
    }

    const { email: baseEmail, projectName } = BRANDING_CONFIG;

    const projectDomain = getSecret(SecretsKeys.WEBSITE_URL, this.secrets);

    const { sender, replyTo: configReplyTo, ...emailRest } = baseEmail;
    const locationName = (templateData as any).location;
    let supportPhoneNumber: string | undefined;
    if (locationName) {
      if (!this.oystehr) {
        throw new Error(
          `Email template ${templateIdSecretName} requires location support-phone resolution, but no Oystehr client was provided to EmailClient`
        );
      }
      const oystehr = this.oystehr;
      if (!this.supportPhonesMapPromise) {
        this.supportPhonesMapPromise = fetchLocationSupportPhonesMap(oystehr).catch((err) => {
          this.supportPhonesMapPromise = undefined;
          throw err;
        });
      }
      const supportPhonesMap = await this.supportPhonesMapPromise;
      supportPhoneNumber = getSupportPhoneFor(locationName, supportPhonesMap);
    }

    const fromEmail = ENVIRONMENT !== 'local' ? sender : defaultLowersFromEmail;
    const replyTo = ENVIRONMENT !== 'local' ? configReplyTo : defaultLowersFromEmail;

    const email = {
      ...emailRest,
      supportPhoneNumber,
    };

    const emailConfiguration = {
      to,
      from: {
        email: fromEmail,
        name: projectName,
      },
      bcc: SENDGRID_EMAIL_BCC.filter((item): item is string => !to.includes(item)),
      replyTo,
      templateId,
      ...(options?.disableClickTracking && {
        trackingSettings: { clickTracking: { enable: false, enableText: false } },
      }),
      dynamic_template_data: {
        ...templateData,
        env: environmentSubjectPrepend,
        branding: {
          email,
          projectName,
          projectDomain,
        },
      },
      ...(attachments &&
        attachments.length > 0 && {
          attachments: attachments.map((attachment) => ({
            content: attachment.content,
            filename: attachment.filename,
            type: attachment.type,
            disposition: attachment.disposition || 'attachment',
            ...(attachment.contentId && { content_id: attachment.contentId }),
          })),
        }),
    };

    if (!this.featureFlag || template.disabled) {
      console.log('Email sending is disabled');
      console.log(`featureFlag: ${this.featureFlag}, template.disabled: ${template.disabled}`);
      console.log('Email input being swallowed: ', JSON.stringify(emailConfiguration, null, 2));
      return;
    } else {
      JSON.stringify(emailConfiguration, null, 2);
    }

    try {
      const sendResult = await sendgrid.send(emailConfiguration);
      console.log(
        `Details of successful sendgrid send: statusCode, ${sendResult[0].statusCode}. body, ${JSON.stringify(
          sendResult[0].body
        )}`
      );
    } catch (error) {
      const errorMessage = `Error sending email ${templateIdSecretName} to ${to} (${projectName})`;
      console.error(`${errorMessage}: ${error}`);
      void sendErrors(errorMessage, ENVIRONMENT);
      throw error;
    }
  }

  getFeatureFlag(): boolean {
    return this.featureFlag;
  }

  async sendErrorEmail(to: string | string[], templateData: ErrorReportTemplateData): Promise<void> {
    const recipients = typeof to === 'string' ? [to] : [...to];

    const ottehrSupportEmail = BRANDING_CONFIG.email.sender;
    if (!recipients.includes(ottehrSupportEmail)) {
      recipients.push(ottehrSupportEmail);
    }

    await this.sendEmail(recipients, this.config.templates.errorReport, templateData);
  }

  async sendVirtualConfirmationEmail(
    to: string | string[],
    templateData: TelemedConfirmationTemplateData
  ): Promise<void> {
    await this.sendEmail(to, this.config.templates.telemedConfirmation, templateData);
  }

  async sendVirtualCancelationEmail(
    to: string | string[],
    templateData: TelemedCancelationTemplateData
  ): Promise<void> {
    await this.sendEmail(to, this.config.templates.telemedCancelation, templateData);
  }

  async sendVirtualCompletionEmail(to: string | string[], templateData: TelemedCompletionTemplateData): Promise<void> {
    await this.sendEmail(to, this.config.templates.telemedCompletion, templateData);
  }

  async sendVideoChatInvitationEmail(
    to: string | string[],
    templateData: TelemedInvitationTemplateData
  ): Promise<void> {
    await this.sendEmail(to, this.config.templates.telemedInvitation, templateData);
  }

  async sendInPersonConfirmationEmail(
    to: string | string[],
    templateData: InPersonConfirmationTemplateData
  ): Promise<void> {
    await this.sendEmail(to, this.config.templates.inPersonConfirmation, templateData);
  }
  async sendInPersonCancelationEmail(
    to: string | string[],
    templateData: InPersonCancelationTemplateData
  ): Promise<void> {
    await this.sendEmail(to, this.config.templates.inPersonCancelation, templateData);
  }
  async sendInPersonCompletionEmail(
    to: string | string[],
    templateData: InPersonCompletionTemplateData
  ): Promise<void> {
    await this.sendEmail(to, this.config.templates.inPersonCompletion, templateData);
  }

  async sendInPersonReminderEmail(email: string | string[], templateData: InPersonReminderTemplateData): Promise<void> {
    await this.sendEmail(email, this.config.templates.inPersonReminder, templateData);
  }

  async sendInPersonReceiptEmail(
    email: string | string[],
    templateData: InPersonReceiptTemplateData,
    attachments?: EmailAttachment[]
  ): Promise<void> {
    await this.sendEmail(email, this.config.templates.inPersonReceipt, templateData, attachments);
  }

  async sendOrderResultAlert(to: string | string[], templateData: OrderResultAlertTemplateData): Promise<void> {
    await this.sendEmail(to, this.config.templates.orderResultAlert, templateData);
  }

  async sendGenericOutreachEmail(
    to: string | string[],
    templateData: GenericOutreachTemplateData,
    options?: EmailSendOptions
  ): Promise<void> {
    await this.sendEmail(to, this.config.templates.genericOutreach, templateData, undefined, options);
  }
}

export const getEmailClient = (secrets: Secrets | null, oystehr?: Oystehr): EmailClient => {
  return new EmailClient(SENDGRID_CONFIG, FEATURE_FLAGS_CONFIG.sendgridEnabled, secrets, oystehr);
};

// 4006 is Oystehr's generic invalid-request code; the message narrows it to a malformed recipient phone number.
const INVALID_REQUEST_ERROR_CODE = 4006;

export const isInvalidPhoneNumberError = (error: unknown): boolean =>
  error instanceof Oystehr.OystehrSdkError &&
  Number(error.code) === INVALID_REQUEST_ERROR_CODE &&
  /phone number/i.test(error.message);

// A well-formed number the carrier can't deliver SMS to — a landline or other non-SMS line — is rejected with
// "To number is not routeable." Oystehr does not tie this to the 4006 invalid-request code, so the distinctive
// message is the reliable signal (both the "routeable"/"routable" spellings are matched).
export const isUnrouteableNumberError = (error: unknown): boolean =>
  error instanceof Oystehr.OystehrSdkError && /not\s+route?able/i.test(error.message);

/**
 * True when an SMS send failed because of the recipient's number rather than a defect in our code: a malformed
 * number, or a well-formed one the carrier can't route SMS to. These are bad contact data — `reportSmsError`
 * sends them to Sentry as warnings, and callers that otherwise escalate a send failure to Sentry should skip
 * it for these, since the warning has already been recorded.
 */
export const isUndeliverableSmsRecipientError = (error: unknown): boolean =>
  isInvalidPhoneNumberError(error) || isUnrouteableNumberError(error);

// A phone number we can't deliver SMS to is bad contact data, not a defect, so it goes to Sentry as a warning.
export const reportSmsError = (error: unknown, env: string, recipient: string): void => {
  if (isInvalidPhoneNumberError(error)) {
    const { code, message } = error as Oystehr.OystehrSdkError;
    sendWarning('SMS recipient has an invalid phone number', env, { recipient, code, message });
    return;
  }
  if (isUnrouteableNumberError(error)) {
    const { code, message } = error as Oystehr.OystehrSdkError;
    sendWarning('SMS recipient phone number is not routeable', env, { recipient, code, message });
    return;
  }
  void sendErrors(error, env);
};

export async function sendSms(
  message: string,
  resourceReference: string,
  oystehr: Oystehr,
  ENVIRONMENT: string
): Promise<void> {
  try {
    const commId = await oystehr.transactionalSMS.send({
      message,
      resource: resourceReference,
    });
    console.log('message send res: ', commId);
  } catch (e) {
    console.log('message send error: ', JSON.stringify(e));
    reportSmsError(e, ENVIRONMENT, resourceReference);
  }
}

/**
 * How `sendSmsToRelatedPersons` reacts to per-recipient send failures:
 * - `'all'`          — throw if ANY recipient fails.
 * - `'partial-ok'`   — (default) throw only if EVERY recipient fails; partial success is OK.
 * - `'never-throw'`  — never throw. Failures are still routed to Sentry (an invalid phone number as a warning).
 */
export type SmsFanoutFailStrategy = 'all' | 'partial-ok' | 'never-throw';

export interface SendSmsToRelatedPersonsInput {
  relatedPersons: RelatedPerson[];
  message: string;
  oystehr: Oystehr;
  env: string;
  failStrategy?: SmsFanoutFailStrategy;
}

export interface SendSmsToRelatedPersonsResult {
  total: number;
  sent: number;
  failures: { recipient: string; error: unknown }[];
}

/**
 * Fan-out a single SMS to every RelatedPerson in the list. Centralises the
 * `Promise.allSettled` + per-recipient logging + all-fail-vs-partial-success decision so that
 * callers don't keep reimplementing it.
 *
 * Callers must have already resolved the RelatedPersons they want to reach — this helper does
 * not look them up, and does not fire the "missing user-relatedperson" invariant signal.
 */
export async function sendSmsToRelatedPersons({
  relatedPersons,
  message,
  oystehr,
  env,
  failStrategy = 'partial-ok',
}: SendSmsToRelatedPersonsInput): Promise<SendSmsToRelatedPersonsResult> {
  if (!relatedPersons.length) {
    return { total: 0, sent: 0, failures: [] };
  }

  const withId: { id: string }[] = [];
  const failures: { recipient: string; error: unknown }[] = [];
  for (const rp of relatedPersons) {
    if (rp.id) {
      withId.push({ id: rp.id });
    } else {
      const error = new Error('RelatedPerson missing id');
      console.log('sms send error: RelatedPerson/<missing-id>:', error.message);
      failures.push({ recipient: 'RelatedPerson/<missing-id>', error });
      void sendErrors(error, env);
    }
  }

  const results = await Promise.allSettled(
    withId.map((rp) => oystehr.transactionalSMS.send({ message, resource: `RelatedPerson/${rp.id}` }))
  );

  results.forEach((r, idx) => {
    const recipient = `RelatedPerson/${withId[idx].id}`;
    if (r.status === 'fulfilled') {
      console.log(`sms send ok: ${recipient}`, r.value);
    } else {
      console.log(`sms send error: ${recipient}:`, JSON.stringify(r.reason));
      failures.push({ recipient, error: r.reason });
      reportSmsError(r.reason, env, recipient);
    }
  });

  if (failStrategy === 'all' && failures.length > 0) {
    throw failures[0].error;
  }
  if (failStrategy === 'partial-ok' && failures.length === relatedPersons.length) {
    throw failures[0].error;
  }

  return {
    total: relatedPersons.length,
    sent: relatedPersons.length - failures.length,
    failures,
  };
}

export async function sendSmsForPatient(
  message: string,
  oystehr: Oystehr,
  patient: Patient | undefined,
  ENVIRONMENT: string
): Promise<SendSmsToRelatedPersonsResult> {
  const noRecipients = { total: 0, sent: 0, failures: [] };
  if (!patient?.id) {
    console.error("Message didn't send because no patient was found for encounter");
    return noRecipients;
  }
  const relatedPersons = await getRelatedPersonsForPatient(patient.id, oystehr);
  if (!relatedPersons.length) {
    console.error(`Message didn't send because no user-relatedperson was found for patient ${patient.id}`);
    reportMissingUserRelatedPerson('sendSmsForPatient', patient.id);
    return noRecipients;
  }
  return sendSmsToRelatedPersons({
    relatedPersons,
    message,
    oystehr,
    env: ENVIRONMENT,
    failStrategy: 'never-throw',
  });
}

/**
 * Sends email alert to patient - your [lab | radiology] order results are ready
 * emailDetails will be passed into the email template order-result-alert.html
 */
export const sendOrderResultEmailToPatient = async ({
  fhirPatient,
  emailDetails,
  secrets,
  oystehr,
}: {
  fhirPatient: Patient;
  emailDetails: {
    orderType: 'lab' | 'radiology';
    testName: string;
    visitDate: string;
    appointmentId: string;
    locationName: string; // needs to match the branding config so the support phone can be pulled
  };
  secrets: Secrets | null;
  oystehr: Oystehr;
}): Promise<void> => {
  console.log('email details: ', JSON.stringify(emailDetails));
  const emailClient = getEmailClient(secrets, oystehr);
  const patientEmail = getPatientContactEmail(fhirPatient);

  if (emailClient.getFeatureFlag()) {
    if (patientEmail) {
      console.log(`sending order result alert to Patient/${fhirPatient.id} via email ${patientEmail}`);

      const { orderType, testName, visitDate, appointmentId, locationName } = emailDetails;

      const templateData: OrderResultAlertTemplateData = {
        'order-type': orderType,
        'test-name': testName,
        'visit-date': visitDate,
        'result-url': makePastVisitDetailUrl(fhirPatient.id || '', appointmentId, secrets),
        location: locationName,
      };
      await emailClient.sendOrderResultAlert(patientEmail, templateData);
    } else {
      console.log(`patient email is missing for Patient/${fhirPatient.id} so skipping order result alert`);
    }
  } else {
    console.log(`email client feature flag is false, will not send order result alert to Patient/${fhirPatient.id}`);
  }
};

export const makeCancelVisitUrl = (appointmentId: string, secrets: Secrets | null): string => {
  const baseUrl = getSecret(SecretsKeys.WEBSITE_URL, secrets);
  return `${baseUrl}/visit/${appointmentId}/cancel`;
};

export const makePaperworkUrl = (appointmentId: string, secrets: Secrets | null): string => {
  const baseUrl = getSecret(SecretsKeys.WEBSITE_URL, secrets);
  return `${baseUrl}/paperwork/${appointmentId}`;
};

export const makeJoinVisitUrl = (appointmentId: string, secrets: Secrets | null): string => {
  const baseUrl = getSecret(SecretsKeys.WEBSITE_URL, secrets);
  return `${baseUrl}/waiting-room?appointment_id=${appointmentId}`;
};

export const makeBookAgainUrl = (appointmentId: string, secrets: Secrets | null): string => {
  const baseUrl = getSecret(SecretsKeys.WEBSITE_URL, secrets);
  return `${baseUrl}/visit/${appointmentId}/book-again`;
};

export const makeModifyVisitUrl = (appointmentId: string, secrets: Secrets | null): string => {
  const baseUrl = getSecret(SecretsKeys.WEBSITE_URL, secrets);
  return `${baseUrl}/visit/${appointmentId}/reschedule`;
};

export const makeVisitLandingUrl = (appointmentId: string, secrets: Secrets | null): string => {
  const baseUrl = getSecret(SecretsKeys.WEBSITE_URL, secrets);
  return `${baseUrl}/visit/${appointmentId}`;
};

export const makeAddressUrl = (address: string): string => {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURI(address)}`;
};

export const makePastVisitDetailUrl = (patientId: string, visitId: string, secrets: Secrets | null): string => {
  const baseUrl = getSecret(SecretsKeys.WEBSITE_URL, secrets);
  return `${baseUrl}/my-patients/${patientId}/past-visits/${visitId}`;
};

/**
 * Creates a FHIR Communication resource to record an outreach email sent to a patient.
 * This mirrors the automatic Communication creation done by the SMS platform.
 */
export async function createOutreachEmailCommunication({
  oystehr,
  patientId,
  encounterRef,
  recipientEmail,
  htmlContent,
  resolvedMessage,
}: {
  oystehr: Oystehr;
  patientId: string;
  encounterRef: string | undefined;
  recipientEmail: string;
  htmlContent: string;
  resolvedMessage: string;
}): Promise<Communication> {
  const communication: Omit<Communication, 'id'> = {
    resourceType: 'Communication',
    status: 'completed',
    medium: [
      {
        coding: [
          {
            system: 'https://terminology.hl7.org/6.0.2/ValueSet-v3-ParticipationMode.html',
            code: 'EMAILWRIT',
            display: 'email',
          },
        ],
        text: 'email',
      },
    ],
    category: [
      {
        coding: [
          {
            system: 'https://ottehr.com/CodeSystem/communication-category',
            code: 'outreach',
            display: 'Patient Outreach',
          },
        ],
      },
    ],
    subject: {
      reference: `Patient/${patientId}`,
    },
    ...(encounterRef ? { encounter: { reference: encounterRef } } : {}),
    recipient: [
      {
        reference: `Patient/${patientId}`,
        display: recipientEmail,
      },
    ],
    payload: [
      {
        contentString: resolvedMessage,
      },
      {
        contentAttachment: {
          contentType: 'text/html',
          data: Buffer.from(htmlContent).toString('base64'),
          title: 'Outreach Email Content',
        },
      },
    ],
    sent: new Date().toISOString(),
  };

  const created = await oystehr.fhir.create<Communication>(communication);
  console.log(`Created Communication/${created.id} for outreach email to patient ${patientId}`);
  return created;
}
