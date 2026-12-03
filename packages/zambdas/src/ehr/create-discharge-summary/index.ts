import Oystehr from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { APIGatewayProxyResult } from 'aws-lambda';
import { DocumentReference } from 'fhir/r4b';
import { uploadObjectToZ3 } from 'utils/lib/helpers/presigned-file-url/helpers';
import { thisVisitNotes } from 'utils/lib/helpers/visit-note/progress-note-chart-data-requested-fields.helper';
import { visitNoteToLegacyChartData } from 'utils/lib/helpers/visit-note/visit-note-to-chart-data.helper';
import { Secrets } from 'utils/lib/secrets';
import {
  CreateDischargeSummaryInputValidated,
  CreateDischargeSummaryResponse,
} from 'utils/lib/types/api/create-discharge-summary/create-discharge-summary.types';
import { PATIENT_EDUCATION_DOC_TYPE_CODE } from 'utils/lib/types/data/paperwork/paperwork.constants';
import { mapWithConcurrency } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { buildVisitNote } from '../../shared/chart-sections/visit-note';
import { fetchErxPharmacies } from '../../shared/erx';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { getEncounterDmeOrders } from '../../shared/pdf/assemble-progress-note-input';
import { createDischargeSummaryPdf } from '../../shared/pdf/discharge-summary-pdf';
import { getUpcomingFollowUps } from '../../shared/pdf/get-upcoming-follow-ups';
import { makeDischargeSummaryPdfDocumentReference } from '../../shared/pdf/make-discharge-summary-document-reference';
import { countPdfPages, downloadFileBytes, mergePdfDocuments } from '../../shared/pdf/merge-pdfs';
import { getAppointmentAndRelatedResources } from '../../shared/pdf/visit-details-pdf/get-video-resources';
import { loadEncounterReferrals } from '../../shared/referrals/load-encounter-referrals';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { createPresignedUrl } from '../../shared/z3Utils';
import { getMedicationOrders } from '../get-medication-orders';
import { validateRequestParameters } from './validateRequestParameters';

const EDUCATION_PDF_DOWNLOAD_CONCURRENCY = 5;

let m2mToken: string;

export const index = wrapHandler(
  'create-discharge-summary',
  async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
    let validatedParameters: CreateDischargeSummaryInputValidated;

    try {
      validatedParameters = validateRequestParameters(input);
    } catch (error: any) {
      return {
        statusCode: 400,
        body: JSON.stringify({
          message: `Invalid request parameters. ${error.message || error}`,
        }),
      };
    }

    const { appointmentId, timezone, secrets } = validatedParameters;

    m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
    const oystehr = createClinicalOystehrClient(m2mToken, secrets);
    console.log('Created Oystehr client');

    const response = await performEffect(oystehr, appointmentId, secrets, timezone);
    return {
      statusCode: 200,
      body: JSON.stringify(response),
    };
  }
);

export const performEffect = async (
  oystehr: Oystehr,
  appointmentId: string,
  secrets: Secrets | null,
  timezone?: string
): Promise<CreateDischargeSummaryResponse> => {
  const visitResources = await getAppointmentAndRelatedResources(oystehr, appointmentId, true);
  if (!visitResources) {
    {
      throw new Error(`Visit resources are not properly defined for appointment ${appointmentId}`);
    }
  }
  if (timezone) {
    // if the timezone is provided, it will be taken as the tz to use here rather than the location's schedule
    // this allows the provider to specify their working location in the case of virtual encounters
    visitResources.timezone = timezone;
  }
  const { encounter, patient, listResources } = visitResources;

  const visitNotePromise = buildVisitNote({ oystehr, m2mToken }, encounter.id!);

  const medicationOrdersPromise = getMedicationOrders(oystehr, {
    searchBy: {
      field: 'encounterId',
      value: encounter.id!,
    },
  });

  const followUpParentEncounterId = encounter.partOf?.reference?.split('/')[1] ?? encounter.id!;
  const upcomingFollowUpsPromise = getUpcomingFollowUps(
    oystehr,
    followUpParentEncounterId,
    visitResources.timezone,
    encounter.id
  );

  const [visitNote, medicationOrdersData, upcomingFollowUps, dmeOrders, referrals] = await Promise.all([
    visitNotePromise,
    medicationOrdersPromise,
    upcomingFollowUpsPromise,
    getEncounterDmeOrders(oystehr, encounter.id!),
    loadEncounterReferrals(oystehr, encounter.id!),
  ]);
  // The discharge summary composers read the two whole-chart shapes; the adapter presents the note as both, with
  // this visit's notes only.
  const { chartData, additionalChartData } = visitNoteToLegacyChartData(
    { ...visitNote, notes: { notes: thisVisitNotes(visitNote.notes.notes, encounter.id) } },
    { module: 'in-person' }
  );
  const medicationOrders = medicationOrdersData?.orders.filter((order) => order.status !== 'cancelled');

  console.log('Chart data received');
  const erxPharmacies = await fetchErxPharmacies(oystehr, additionalChartData?.prescribedMedications);

  const { pdfInfo, attached } = await createDischargeSummaryPdf(
    {
      allChartData: {
        chartData,
        additionalChartData,
        medicationOrders,
      },
      appointmentPackage: visitResources,
      upcomingFollowUps,
      erxPharmacies,
      dmeOrders,
      referrals,
    },
    secrets,
    m2mToken
  );

  if (!patient?.id) throw new Error(`No patient has been found for encounter: ${encounter.id}`);

  // Append patient education PDFs if any exist
  try {
    const educationDocRefs = (
      await oystehr.fhir.search<DocumentReference>({
        resourceType: 'DocumentReference',
        params: [
          { name: 'encounter', value: `Encounter/${encounter.id}` },
          { name: 'type', value: PATIENT_EDUCATION_DOC_TYPE_CODE },
          { name: 'status', value: 'current' },
        ],
      })
    ).unbundle();

    if (educationDocRefs.length > 0) {
      console.log(`Found ${educationDocRefs.length} patient education PDF(s) to append`);

      const [dischargeBytes, educationParts] = await Promise.all([
        downloadFileBytes(pdfInfo.uploadURL, m2mToken),
        mapWithConcurrency(
          educationDocRefs,
          EDUCATION_PDF_DOWNLOAD_CONCURRENCY,
          async (docRef): Promise<Uint8Array | undefined> => {
            const z3Url = docRef.content?.[0]?.attachment?.url;
            if (!z3Url) return undefined;
            try {
              const eduBytes = await downloadFileBytes(z3Url, m2mToken);

              // parses the document so a malformed PDF is caught (and skipped) here rather than at merge time
              await countPdfPages(eduBytes);

              console.log(`Appended education PDF from DocumentReference/${docRef.id}`);
              return eduBytes;
            } catch (err) {
              console.error(`Failed to append education PDF DocumentReference/${docRef.id}:`, err);
              captureException(err);
              return undefined;
            }
          }
        ),
      ]);
      const parts: Uint8Array[] = [
        dischargeBytes,
        ...educationParts.filter((bytes): bytes is Uint8Array => bytes !== undefined),
      ];

      // Re-upload the merged PDF to the same Z3 URL
      const { bytes: mergedBytes } = await mergePdfDocuments(parts);
      const uploadUrl = await createPresignedUrl(m2mToken, pdfInfo.uploadURL, 'upload');
      await uploadObjectToZ3(mergedBytes, uploadUrl);
      console.log('Re-uploaded merged discharge summary with education PDFs');
    }
  } catch (err) {
    console.error('Failed to merge education PDFs into discharge summary:', err);
    captureException(err);
    // Non-fatal: proceed with the discharge summary without education PDFs
  }

  console.log(`Creating discharge summary pdf Document Reference`);
  const documentReference = await makeDischargeSummaryPdfDocumentReference(
    oystehr,
    pdfInfo,
    patient.id,
    appointmentId,
    encounter.id!,
    listResources,
    attached
  );
  const dischargeSummaryDocumentId = documentReference.id ?? '';

  return {
    message: 'Discharge Summary created.',
    documentId: dischargeSummaryDocumentId,
  };
};
