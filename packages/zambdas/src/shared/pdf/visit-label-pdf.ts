import Oystehr from '@oystehr/sdk';
import { randomUUID } from 'crypto';
import { DocumentReference } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { StandardFonts } from 'pdf-lib';
import { BUCKET_NAMES } from 'utils/lib/fhir/constants';
import { createFilesDocumentReferences } from 'utils/lib/fhir/helpers';
import { getPresignedURL, uploadObjectToZ3 } from 'utils/lib/helpers/presigned-file-url/helpers';
import { Secrets } from 'utils/lib/secrets';
import { LabelConfig } from 'utils/lib/types/common';
import { makeZ3Url } from '../presigned-file-urls/helpers';
import { createPresignedUrl } from '../z3Utils';
import { convertLabeConfigToPdfClientStyles } from './external-labs-label-pdf';
import { Y_POS_GAP as pdfClientGapSubtraction } from './pdf-consts';
import { createPdfClient, PdfInfo } from './pdf-utils';
import { TextStyle } from './types';

const VISIT_LABEL_PDF_BASE_NAME = 'VisitLabel';

export const VISIT_LABEL_PDF_DOC_REF_DOCTYPE = {
  system: 'http://ottehr.org/fhir/StructureDefinition/visit-label',
  code: 'visit-label',
  display: 'Visit Label',
};

const DATE_FORMAT = 'MM/dd/yyyy';

export interface VisitLabelContent {
  patientLastName: string;
  patientFirstName: string;
  patientMiddleName?: string;
  patientId: string;
  patientDateOfBirth: DateTime | undefined;
  patientGender: string;
  visitDate: DateTime | undefined;
  visitTimeZone: string | undefined;
}

export interface VisitLabelConfig {
  labelConfig: LabelConfig;
  content: VisitLabelContent;
  type: 'visit';
}

const createVisitLabelPdfBytes = async (data: VisitLabelConfig): Promise<Uint8Array> => {
  const { labelConfig, content } = data;

  const pdfClientStyles = convertLabeConfigToPdfClientStyles(labelConfig);

  const pdfClient = await createPdfClient(pdfClientStyles);
  // the pdf client initializes YPos to some non-zero number and it's causing huge gaps
  pdfClient.setY(pdfClient.getY() + pdfClientGapSubtraction - 15);

  const CourierBold = await pdfClient.embedStandardFont(StandardFonts.CourierBold);
  const Courier = await pdfClient.embedStandardFont(StandardFonts.Courier);

  const baseFontSize = 7;
  const baseSpacing = 2;

  const textStyles: Record<string, TextStyle> = {
    fieldText: {
      fontSize: baseFontSize,
      spacing: baseSpacing,
      font: Courier,
      newLineAfter: false,
    },
    fieldTextBold: {
      fontSize: baseFontSize,
      spacing: baseSpacing,
      font: CourierBold,
      newLineAfter: false,
    },
    fieldHeader: {
      fontSize: baseFontSize,
      font: CourierBold,
      spacing: baseSpacing,
    },
  };

  const NEWLINE_Y_DROP =
    pdfClient.getTextDimensions('Any text used to get height', textStyles.fieldHeader).height + baseSpacing;

  const drawHeaderAndInlineText = (header: string, text: string): void => {
    pdfClient.drawTextSequential(`${header}: `, textStyles.fieldHeader);
    pdfClient.drawTextSequential(text, textStyles.fieldTextBold);
  };

  /**
   * Label format looks like:
   *
   * PID:
   * patientLast, patientFirst, patientMiddle
   * DOB: mm/dd/yyyy (#years old yo), gender
   * Visit date: mm/dd/yyyy
   */

  const {
    patientId,
    patientFirstName,
    patientMiddleName,
    patientLastName,
    patientDateOfBirth,
    patientGender,
    visitDate,
    visitTimeZone,
  } = content;

  // expect this to print in the system timezone
  console.log('this is DateTime.toFormat no zone', visitDate?.toFormat(DATE_FORMAT + ' ZZZ'));
  if (visitTimeZone) {
    // this prints out with the appropriate schedule
    console.log(
      'this is DateTime.toFormat with zone',
      visitDate?.setZone(visitTimeZone).toFormat(DATE_FORMAT + ' ZZZ')
    );
  } else console.log('no zone in visitTimeZone');

  drawHeaderAndInlineText('PID', patientId);
  pdfClient.newLine(NEWLINE_Y_DROP);

  pdfClient.drawTextSequential(getPatientNameForLabelDisplay(patientLastName, patientFirstName, patientMiddleName), {
    ...textStyles.fieldHeader,
    fontSize: textStyles.fieldHeader.fontSize + 2,
  });
  pdfClient.newLine(NEWLINE_Y_DROP);

  drawHeaderAndInlineText('DOB', getPatientDOBAndSexForLabelDisplay(patientDateOfBirth, patientGender));
  pdfClient.newLine(NEWLINE_Y_DROP);

  drawHeaderAndInlineText('Visit date', getVisitDateForLabelDisplay(visitDate, visitTimeZone));

  return await pdfClient.save();
};

export const getPatientNameForLabelDisplay = (
  patientLast: string,
  patientFirst: string,
  patientMiddle?: string
): string => {
  return `${patientLast}, ${patientFirst}${patientMiddle ? `, ${patientMiddle}` : ''}`;
};

export const getPatientDOBAndSexForLabelDisplay = (dob: DateTime | undefined, sex: string): string => {
  const patientDOBString = dob ? dob.toFormat(DATE_FORMAT) : '';

  const getAgeString = (dob: DateTime | undefined): string => {
    if (!dob || dob.toUTC() > DateTime.utc()) return '';

    // get the date diff between now and the dob
    // const ageInMonths = Math.round(DateTime.utc().diff(dob.toUTC(), ['months', 'weeks', 'days']).as('months'));
    const { months, weeks, days } = DateTime.utc().diff(dob.toUTC(), ['months', 'weeks', 'days']).toObject();
    if (!months && !weeks && days !== undefined) {
      return `${days} d`;
    }

    if (!months && weeks !== undefined) return `${weeks} wk`;

    if (months !== undefined) {
      if (months <= 24) return `${months} mo`;
      else {
        return `${Math.floor(months / 12)} yr`;
      }
    }

    throw new Error(`Error processing age string for dob ${dob}`);
  };
  const ageString = getAgeString(dob);
  const renderAgeString = ageString ? `(${ageString})` : '';

  return `${patientDOBString} ${renderAgeString}, ${sex}`;
};

export const getVisitDateForLabelDisplay = (
  visitDate: DateTime | undefined,
  visitTimeZone: string | undefined
): string => {
  return visitDate ? visitDate.setZone(visitTimeZone ? visitTimeZone : 'UTC').toFormat(DATE_FORMAT) : '';
};

async function createVisitLabelPDFHelper(
  input: VisitLabelConfig,
  encounterId: string,
  patientUuid: string,
  secrets: Secrets | null,
  token: string
): Promise<PdfInfo> {
  console.log('Creating visit label pdf bytes');

  const pdfBytes = await createVisitLabelPdfBytes(input).catch((error) => {
    throw new Error('failed creating visit label pdfBytes: ' + error.message);
  });

  console.log(`Created visit label pdf bytes`);

  const fileName = `${VISIT_LABEL_PDF_BASE_NAME}-${
    input.content.visitDate ? input.content.visitDate.toFormat(DATE_FORMAT) : ''
  }.pdf`;

  console.log(`Creating base file url for file ${fileName}`);

  const baseFileUrl = makeZ3Url({
    secrets,
    fileName: `${VISIT_LABEL_PDF_BASE_NAME}-${encounterId}.pdf`,
    bucketName: BUCKET_NAMES.VISIT_NOTES,
    patientID: patientUuid,
    stableKey: true,
  });

  console.log('Uploading file to bucket, ', BUCKET_NAMES.VISIT_NOTES);

  try {
    const presignedUrl = await createPresignedUrl(token, baseFileUrl, 'upload');
    await uploadObjectToZ3(pdfBytes, presignedUrl);
  } catch (error: any) {
    throw new Error(`failed uploading pdf ${fileName} to z3:  ${JSON.stringify(error.message)}`);
  }

  // for testing
  // savePdfLocally(pdfBytes);

  return { title: fileName, uploadURL: baseFileUrl };
}

async function supersedeDuplicateVisitLabels(encounterId: string, oystehr: Oystehr): Promise<void> {
  const currentLabels = (
    await oystehr.fhir.search<DocumentReference>({
      resourceType: 'DocumentReference',
      params: [
        { name: 'encounter', value: `Encounter/${encounterId}` },
        { name: 'type', value: VISIT_LABEL_PDF_DOC_REF_DOCTYPE.code },
        { name: 'status', value: 'current' },
      ],
    })
  ).unbundle();

  const [, ...duplicates] = currentLabels.sort(
    (a, b) =>
      (b.meta?.lastUpdated ?? '').localeCompare(a.meta?.lastUpdated ?? '') || (b.id ?? '').localeCompare(a.id ?? '')
  );

  await Promise.all(
    duplicates.map((docRef) =>
      oystehr.fhir.patch({
        resourceType: 'DocumentReference',
        id: docRef.id!,
        operations: [{ op: 'replace', path: '/status', value: 'superseded' }],
      })
    )
  );
}

export async function createVisitLabelPDF(
  labelConfig: VisitLabelConfig,
  encounterId: string,
  patientUuid: string,
  secrets: Secrets | null,
  token: string,
  oystehr: Oystehr
): Promise<{ documentReference: DocumentReference; presignedURL: string }> {
  const pdfInfo = await createVisitLabelPDFHelper(labelConfig, encounterId, patientUuid, secrets, token);

  console.log(`This is the made pdfInfo`, JSON.stringify(pdfInfo));

  const { docRefs } = await createFilesDocumentReferences({
    files: [{ url: pdfInfo.uploadURL, title: pdfInfo.title }],
    type: { coding: [VISIT_LABEL_PDF_DOC_REF_DOCTYPE], text: 'Visit label' },
    references: {
      subject: {
        reference: `Patient/${patientUuid}`,
      },
      context: {
        encounter: [{ reference: `Encounter/${encounterId}` }],
      },
    },
    docStatus: 'final',
    dateCreated: DateTime.now().setZone('UTC').toISO() ?? '',
    oystehr,
    searchParams: [
      { name: 'encounter', value: `Encounter/${encounterId}` },
      { name: 'type', value: VISIT_LABEL_PDF_DOC_REF_DOCTYPE.code },
    ],
    generateUUID: randomUUID,
    listResources: [], // this for whatever reason needs to get added otherwise the function never adds the new docRef to the returned array
  });

  console.log(`These are the docRefs returned for the label: `, JSON.stringify(docRefs));

  if (!docRefs.length) {
    throw new Error('Unable to make docRefs for label');
  }

  await supersedeDuplicateVisitLabels(encounterId, oystehr);

  const presignedURL = await getPresignedURL(pdfInfo.uploadURL, token);

  if (!presignedURL) {
    throw new Error('Failed to get presigned URL for visit label PDF');
  }

  return { documentReference: docRefs[0], presignedURL };
}
