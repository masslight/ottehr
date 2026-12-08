import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import {
  Claim,
  ClaimResponse,
  Coverage,
  DocumentReference,
  Organization,
  Patient,
  PaymentReconciliation,
  Practitioner,
} from 'fhir/r4b';
import { RAW_X12_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { codeableConcept, getExtension, getNPI, getTaxID } from 'utils/lib/fhir/helpers';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { CODE_SYSTEM_CLAIM_TYPE, CODE_SYSTEM_PROCESS_PRIORITY } from 'utils/lib/helpers/rcm/constants';
import { ERA_SOURCE, ERA_VOID_STATUS } from 'utils/lib/types/data/billing/billing.constants';
import { GetEraDetailInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { EraAttachment, EraDetailResponse, EraPayee } from 'utils/lib/types/data/billing/billing.types';
import { FHIR_RESOURCE_NOT_FOUND } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { assertDefined } from '../../shared/helpers';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import {
  countEraClaims,
  extractReportedCharge,
  fetchClaimResponsesByPaymentReconciliations,
  fetchEraProcessingProvenances,
  fetchResourcesGrouped,
  isMatchedToClaim,
  sortClaimResponsesByOldestFirst,
  summarizeClaimPayments,
} from '../claim-amounts';
import { buildEraClaimRemit, eraContainedMemberId, eraPatientAccountNumber, resolveEraPayee } from '../era-remits';
import { manualEraEntryFromFhir } from '../manual-era';
import {
  createBillingClient,
  fhirName,
  findById,
  findRef,
  getEraCheckNumber,
  getEraSource,
  getEraTagNames,
  resolvePayersByRef,
  sortClaimInsurance,
} from '../shared';

type GetEraDetailParams = ValidatedZambdaInput<typeof GetEraDetailInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'get-billing-era-detail';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(GetEraDetailInputSchema, input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);

  const response = await performEffect(oystehr, params);
  return { statusCode: 200, body: JSON.stringify(response) };
});

export async function performEffect(oystehr: Oystehr, params: GetEraDetailParams): Promise<EraDetailResponse> {
  const [bundleResult, attachmentsResult] = await Promise.allSettled([
    oystehr.fhir.search<PaymentReconciliation>({
      resourceType: 'PaymentReconciliation',
      params: [{ name: '_id', value: params.eraId }],
    }),
    fetchEraAttachments(oystehr, params.eraId),
  ]);
  const pr = settledValueOrThrow(bundleResult)
    .unbundle()
    .find((r) => r.id === params.eraId);
  if (!pr) throw FHIR_RESOURCE_NOT_FOUND('PaymentReconciliation');

  // ClaimResponses linked to this ERA via its era-processing Provenance
  const claimResponses: ClaimResponse[] =
    (await fetchClaimResponsesByPaymentReconciliations(oystehr, [pr])).get(params.eraId) ?? [];

  // Group matched responses by claim id; an ERA can adjudicate the same claim more than once
  // (reversal + correction), and unmatched responses only carry a contained '#request' claim so
  // they are excluded here and surface only in the counts below.
  const responsesByClaimId = new Map<string, ClaimResponse[]>();
  for (const claimResponse of claimResponses) {
    if (!isMatchedToClaim(claimResponse)) continue;
    const claimId = claimResponse.request?.reference?.replace('Claim/', '');
    if (!claimId) continue;
    const list = responsesByClaimId.get(claimId) ?? [];
    list.push(claimResponse);
    responsesByClaimId.set(claimId, list);
  }
  const uniqueClaimIds = [...responsesByClaimId.keys()];

  const unmatchedResponses = claimResponses.filter((claimResponse) => !isMatchedToClaim(claimResponse));

  const [payersByRef, { claims, patients, coverages }, referencedPatientsById] = await Promise.all([
    // process-era PaymentReconciliations carry no paymentIssuer; fall back to the payer on the
    // ClaimResponses
    resolvePayersByRef(oystehr, [pr.paymentIssuer?.reference, ...claimResponses.map((cr) => cr.insurer?.reference)]),
    (async () => {
      const claims: Claim[] = [];
      const patients: Patient[] = [];
      if (uniqueClaimIds.length > 0) {
        const claimResult = await oystehr.fhir.search<Claim | Patient>({
          resourceType: 'Claim',
          params: [
            { name: '_id', value: uniqueClaimIds.join(',') },
            { name: '_include', value: 'Claim:patient' },
          ],
        });
        const claimResources = claimResult.unbundle();
        claims.push(...claimResources.filter((r): r is Claim => r.resourceType === 'Claim'));
        patients.push(...claimResources.filter((r): r is Patient => r.resourceType === 'Patient'));
      }

      const coverages: Coverage[] = [];
      const coverageIds = [
        ...new Set(
          [...claims, ...unmatchedResponses.map(containedClaim)].map(focalCoverageId).filter((id): id is string => !!id)
        ),
      ];
      if (coverageIds.length > 0) {
        const coverageResult = await oystehr.fhir.search<Coverage>({
          resourceType: 'Coverage',
          params: [{ name: '_id', value: coverageIds.join(',') }],
        });
        coverages.push(...coverageResult.unbundle());
      }
      return { claims, patients, coverages };
    })(),
    fetchResourcesGrouped<Patient>({
      oystehr,
      resourceType: 'Patient',
      ids: unmatchedResponses
        .map((claimResponse) => getIdFromReference(claimResponse.patient?.reference, 'Patient'))
        .filter((id): id is string => !!id),
      buildParam: (batch) => [
        {
          name: '_id',
          value: batch.join(','),
        },
      ],
      groupKeyOf: (patient) => patient.id,
    }),
  ]);
  const payerRef =
    pr.paymentIssuer?.reference ?? claimResponses.find((cr) => cr.insurer?.reference)?.insurer?.reference;
  const payerOrg = payerRef ? payersByRef.get(payerRef) : undefined;

  const referencedPatients = [...referencedPatientsById.values()].flat();

  unmatchedResponses.forEach((claimResponse) => {
    const claim = containedClaim(claimResponse);
    const patient: Patient = claimResponse.contained?.find((resource) => resource.resourceType === 'Patient') ?? {
      resourceType: 'Patient',
    };
    patient.birthDate ??= findRef<Patient>(referencedPatients, claimResponse.patient?.reference)?.birthDate;

    const id = 'unmatched-' + claimResponse.id;
    claim.id = id;
    patient.id = id;
    claim.patient.reference = 'Patient/' + id;
    responsesByClaimId.set(id, [claimResponse]);

    claims.push(claim);
    patients.push(patient);
  });

  // Focal coverage per claim -> member id, the same field the claim detail screen shows.
  // Self-pay stubs use logical references (no Coverage/<id>), so they drop out here.
  const coverageIdByClaimId = new Map<string, string>();
  for (const claim of claims) {
    const coverageId = focalCoverageId(claim);
    if (claim.id && coverageId) coverageIdByClaimId.set(claim.id, coverageId);
  }

  const claimItems = claims.map((claim) => {
    const claimResponses = responsesByClaimId.get(claim.id ?? '') ?? [];
    const patient = findRef<Patient>(patients, claim.patient?.reference);
    const matched = !claim.id?.startsWith('unmatched');

    const orderedResponses = sortClaimResponsesByOldestFirst(claimResponses);
    // our own claim total for matched rows; an unmatched row's contained claim carries no total,
    // so fall back to the charge the payer reported (CLP03 / line charges) on the latest remit
    const billed =
      claim.total?.value ?? orderedResponses.map(extractReportedCharge).findLast((charge) => charge != null) ?? 0;
    // This calculation does not include patient payments or write offs since it only pertains to the data on the ERA
    const payments = summarizeClaimPayments(claimResponses, billed);

    const coverageId = coverageIdByClaimId.get(claim.id ?? '');
    const coverage = coverageId ? coverages.find((candidate) => candidate.id === coverageId) : undefined;
    // the NM109 the payer echoed, carried on the unmatched remit's contained resources
    const containedMemberId = orderedResponses.map(eraContainedMemberId).find(Boolean);

    return {
      claimId: claim.id ?? '',
      patientName: fhirName(patient),
      patientDob: patient?.birthDate ?? '',
      dos: claim.item?.[0]?.servicedPeriod?.start ?? claim.item?.[0]?.servicedDate ?? claim.created ?? '',
      billed,
      allowed: payments.allowed,
      paid: payments.insurancePaid,
      posted: payments.insurancePaid,
      patientResp: payments.patientResp,
      patientAccountNumber: eraPatientAccountNumber(claimResponses, claim, matched),
      memberId: coverage?.subscriberId ?? containedMemberId ?? '',
      matched,
      claimResponseIds: orderedResponses
        .map((claimResponse) => claimResponse.id)
        .filter((id): id is string => id != null),
      remits: orderedResponses.map((claimResponse) => buildEraClaimRemit(claimResponse, claim)),
    };
  });

  const checkNumber = getEraCheckNumber(pr) ?? '';
  const counts = countEraClaims(claimResponses);
  const source = getEraSource(pr);
  const manual = source === ERA_SOURCE.manual;
  const [payee, provenance] = await Promise.all([
    // a manual remit names its billing provider; converters only replicate the payee onto unmatched remits
    requestorPayee(oystehr, pr).then((fromRequestor) => fromRequestor ?? resolveEraPayee(claimResponses)),
    // its author keyed a manual remit in
    manual
      ? fetchEraProcessingProvenances(oystehr, [`PaymentReconciliation/${params.eraId}`]).then(([first]) => first)
      : undefined,
  ]);
  const attachments = settledValueOrThrow(attachmentsResult);

  return {
    id: params.eraId,
    source,
    status: pr.status === ERA_VOID_STATUS ? 'voided' : 'active',
    // every ERA has these: the server versions each write, and FHIR requires the rest
    versionId: assertDefined(pr.meta?.versionId, `PaymentReconciliation/${params.eraId} version`),
    checkNumber,
    checkDate: pr.paymentDate,
    createdDate: pr.created,
    checkAmount: assertDefined(pr.paymentAmount.value, `PaymentReconciliation/${params.eraId} payment amount`),
    payee,
    payerName: payerOrg?.name ?? pr.paymentIssuer?.display ?? '',
    payerFhirId: payerOrg?.id ?? '',
    // BPR04 (ACH/CHK/NON) is not preserved by either converter: the trace number's system is
    // always the era-check-number system whether the payer sent a check or an EFT, so anything
    // derived from it would be a coin flip. Only a typed payment identifier is a real signal.
    paymentMethod: pr.paymentIdentifier?.type?.coding?.[0]?.code ?? '',
    totalClaims: counts.total,
    matchedClaims: counts.matched,
    unmatchedClaims: counts.unmatched,
    x12: getExtension(pr, RAW_X12_EXTENSION_URL)?.valueString ?? '',
    claims: claimItems,
    attachments,
    tags: getEraTagNames(pr),
    ...(manual ? { manualEntry: manualEraEntryFromFhir(pr, claimResponses, provenance) } : {}),
  };
}

function containedClaim(claimResponse: ClaimResponse): Claim {
  return (
    claimResponse.contained?.find((resource): resource is Claim => resource.resourceType === 'Claim') ?? {
      resourceType: 'Claim',
      created: '',
      insurance: [],
      patient: { display: 'Unknown' },
      priority: codeableConcept('normal', CODE_SYSTEM_PROCESS_PRIORITY, 'Normal'),
      provider: { display: 'Unknown' },
      status: 'active',
      type: codeableConcept('unknown', CODE_SYSTEM_CLAIM_TYPE, 'Unknown'),
      use: 'claim',
    }
  );
}

function focalCoverageId(claim: Claim): string | undefined {
  return [...sortClaimInsurance(claim)]
    .sort((a, b) => (b.focal ? 1 : 0) - (a.focal ? 1 : 0))
    .map((entry) => entry.coverage?.reference)
    .find((ref): ref is string => !!ref && ref.startsWith('Coverage/'))
    ?.replace('Coverage/', '');
}

async function requestorPayee(oystehr: Oystehr, pr: PaymentReconciliation): Promise<EraPayee | null> {
  const [resourceType, id] = pr.requestor?.reference?.split('/') ?? [];
  if ((resourceType !== 'Organization' && resourceType !== 'Practitioner') || !id) return null;
  const provider = await findById<Organization | Practitioner>(oystehr, resourceType, id);
  const name = pr.requestor?.display ?? '';
  if (!provider) return name ? { name, npi: '', taxId: '' } : null;
  return {
    name: (provider.resourceType === 'Organization' ? provider.name : fhirName(provider)) || name,
    npi: getNPI(provider) ?? '',
    taxId: getTaxID(provider) ?? '',
  };
}

async function fetchEraAttachments(oystehr: Oystehr, eraId: string): Promise<EraAttachment[]> {
  const bundle = await oystehr.fhir.search<DocumentReference>({
    resourceType: 'DocumentReference',
    params: [{ name: 'related', value: `PaymentReconciliation/${eraId}` }],
  });
  return (
    bundle
      .unbundle()
      .filter((resource): resource is DocumentReference => resource.resourceType === 'DocumentReference')
      // adding an attachment always writes these
      .map((documentReference) => {
        const attachment = documentReference.content[0]?.attachment;
        const field = (name: string): string => `DocumentReference/${documentReference.id} ${name}`;
        return {
          id: assertDefined(documentReference.id, 'DocumentReference id'),
          fileName: assertDefined(attachment?.title, field('title')),
          contentType: assertDefined(attachment?.contentType, field('content type')),
          dateAdded: assertDefined(documentReference.date, field('date')),
        };
      })
      .sort((a, b) => a.dateAdded.localeCompare(b.dateAdded))
  );
}
