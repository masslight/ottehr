import Oystehr from '@oystehr/sdk';
import { Claim, ClaimItem, ClaimResponse } from 'fhir/r4b';
import { StatementDetails } from 'utils/lib/statements/generate-statement';
import { EraRemitServiceLine } from 'utils/lib/types/data/billing/billing.types';
import { patientRespBuckets } from 'utils/lib/types/data/billing/carc';
import { hasReachedPatientAr } from 'utils/lib/types/data/billing/claim-status';
import { STATEMENT_BILLING_CLAIM_NOT_FOUND_ERROR } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { formatCurrencyFromCents } from 'utils/lib/utils/convert';
import {
  fetchClaimResponsesByClaimIds,
  fetchNioPaidByClaimId,
  fetchPatientPaymentsByEncounterIds,
  patientRespRemit,
  sortClaimResponsesByOldestFirst,
  summarizeClaimPayments,
  sumPatientPayments,
} from '../../billing/claim-amounts';
import { buildEraRemitServiceLines } from '../../billing/era-remits';
import { findBillingClaimForEncounter } from '../../billing/payments';
import { fetchWriteOffsByClaimIds, sumWriteOffs } from '../../billing/write-offs';
import { getProcedureCodeTitle } from './get-procedure-code-title';
import { applyPaymentToLines, shareByCharge } from './statement-line-amounts';

export interface StatementLineDetails {
  serviceLines: StatementDetails['service'];
  totals: StatementDetails['totals'];
}

export interface BillingStatementAmounts {
  lines: {
    chargedCents: number;
    insurancePaidCents: number;
    patientPaidCents: number;
    writeOffsCents: number;
    patientOwesCents: number;
  }[];
  totals: {
    chargedCents: number;
    insurancePaidCents: number;
    patientPaidCents: number;
    balanceDueCents: number;
    writeOffsCents: number;
    deductibleCents: number;
  };
}

export interface BillingStatementLinesInput {
  encounterId: string;
  billingOystehr: Oystehr;
  eraReadOystehr: Oystehr;
  clinicalOystehr: Oystehr;
}

const toCents = (dollars: number | undefined): number => Math.round((dollars ?? 0) * 100);

const claimItems = (claim: Claim): ClaimItem[] => [...(claim.item ?? [])].sort((a, b) => a.sequence - b.sequence);

const patientRespOf = (line: EraRemitServiceLine): number => {
  const buckets = patientRespBuckets(line.adjustments);
  return buckets.deductible + buckets.coinsurance + buckets.copay + buckets.other;
};

function sumByClaimLine(
  lines: EraRemitServiceLine[],
  amountOf: (line: EraRemitServiceLine) => number
): Map<number, number> {
  const byLine = new Map<number, number>();
  for (const line of lines) {
    if (line.claimItemSequence == null) continue;
    byLine.set(line.claimItemSequence, (byLine.get(line.claimItemSequence) ?? 0) + toCents(amountOf(line)));
  }
  return byLine;
}

const stillOwedByLine = (owedCents: number[], appliedCents: number[]): number[] =>
  owedCents.map((owed, index) => Math.max(owed - appliedCents[index], 0));

function fitToTotal(totalCents: number, attributed: number[], chargeCents: number[]): number[] {
  const perLine = attributed.map((cents) => Math.max(cents, 0));
  const attributedTotal = perLine.reduce((total, cents) => total + cents, 0);
  const unattributed = totalCents - attributedTotal;
  if (attributedTotal === 0 || unattributed < 0) return shareByCharge(totalCents, chargeCents);

  const shares = shareByCharge(unattributed, chargeCents);
  return perLine.map((cents, index) => cents + shares[index]);
}

export function computeBillingStatementAmounts(params: {
  claim: Claim;
  claimResponses: ClaimResponse[];
  patientPaid: number;
  writeOffsTotal: number;
  nioPaid?: number;
}): BillingStatementAmounts {
  const { claim, claimResponses, patientPaid, writeOffsTotal, nioPaid = 0 } = params;
  const items = claimItems(claim);
  const remitLines = sortClaimResponsesByOldestFirst(claimResponses).map((remit) =>
    buildEraRemitServiceLines(remit, claim)
  );
  // patient responsibility and the deductible are attributed from the remit that set patient
  // responsibility, not from a later denial that left it as it was
  const respRemit = patientRespRemit(claimResponses);
  const respRemitLines = respRemit ? buildEraRemitServiceLines(respRemit, claim) : [];

  const payments = summarizeClaimPayments(
    claimResponses,
    claim.total?.value ?? 0,
    patientPaid,
    writeOffsTotal,
    nioPaid
  );

  const insurancePaidCents = Math.max(toCents(payments.insurancePaid), 0);
  // until a remit reports PR, the patient owes what's still open only once the claim is moved to
  // patient AR. Signed insurance paid, as the claim balance uses: a reversal that leaves it net
  // negative reopens that much, and clamping it here would make the lines disagree with the total
  const undeterminedRespCents = hasReachedPatientAr(claim)
    ? Math.max(toCents(claim.total?.value) - toCents(payments.insurancePaid), 0)
    : 0;
  const patientRespCents = Math.max(
    payments.patientResp !== null ? toCents(payments.patientResp) : undeterminedRespCents,
    0
  );
  const chargedCents = insurancePaidCents + patientRespCents;
  const patientPaidCents = toCents(payments.patientPaid);
  const writeOffsCents = toCents(payments.writeOffsTotal);
  const patientRespDetermined = hasReachedPatientAr(claim) || payments.patientResp !== null;
  const balanceCents = patientRespDetermined ? toCents(payments.balance) : undeterminedRespCents;
  const deductibleSumCents = respRemitLines.reduce(
    (total, line) => total + toCents(patientRespBuckets(line.adjustments).deductible),
    0
  );
  const deductibleCents = Math.min(Math.max(deductibleSumCents, 0), patientRespCents);

  const totals = {
    chargedCents,
    insurancePaidCents,
    patientPaidCents,
    writeOffsCents,
    balanceDueCents: balanceCents,
    deductibleCents,
  };

  if (items.length === 0) {
    return {
      lines: [],
      totals,
    };
  }

  const paidByLine = sumByClaimLine(remitLines.flat(), (line) => line.paid);
  const respByLine = sumByClaimLine(respRemitLines, patientRespOf);

  const grossCents = items.map((item) => toCents(item.net?.value));
  const insurancePaidByLine = fitToTotal(
    insurancePaidCents,
    items.map((item) => paidByLine.get(item.sequence) ?? 0),
    grossCents
  );
  const owedByLine = fitToTotal(
    patientRespCents,
    items.map((item) => respByLine.get(item.sequence) ?? 0),
    grossCents
  );
  const patientPaidByLine = applyPaymentToLines(patientPaidCents, owedByLine);
  const owedAfterPatientPaid = stillOwedByLine(owedByLine, patientPaidByLine);
  const writeOffsByLine = applyPaymentToLines(writeOffsCents, owedAfterPatientPaid);
  const nioPaidByLine = applyPaymentToLines(
    patientRespDetermined ? toCents(payments.nioPaid) : 0,
    stillOwedByLine(owedAfterPatientPaid, writeOffsByLine)
  );

  return {
    lines: items.map((_, index) => ({
      chargedCents: insurancePaidByLine[index] + owedByLine[index],
      insurancePaidCents: insurancePaidByLine[index],
      patientPaidCents: patientPaidByLine[index],
      writeOffsCents: writeOffsByLine[index],
      patientOwesCents: owedByLine[index] - patientPaidByLine[index] - writeOffsByLine[index] - nioPaidByLine[index],
    })),
    totals,
  };
}

export async function getBillingStatementLines(input: BillingStatementLinesInput): Promise<StatementLineDetails> {
  const { encounterId, billingOystehr, eraReadOystehr, clinicalOystehr } = input;

  const [claimReadsResult, paymentsResult] = await Promise.allSettled([
    findBillingClaimForEncounter(billingOystehr, encounterId).then(async (claim) => {
      if (!claim?.id) throw STATEMENT_BILLING_CLAIM_NOT_FOUND_ERROR(encounterId);
      const [claimResponsesByClaimId, writeOffs, nioPaidByClaimId] = await Promise.all([
        fetchClaimResponsesByClaimIds(eraReadOystehr, [claim.id]),
        fetchWriteOffsByClaimIds(billingOystehr, [claim.id]),
        fetchNioPaidByClaimId(billingOystehr, [claim.id]),
      ]);
      return { claim, claimId: claim.id, claimResponsesByClaimId, writeOffs, nioPaidByClaimId };
    }),
    fetchPatientPaymentsByEncounterIds(billingOystehr, [encounterId]),
  ]);
  const { claim, claimId, claimResponsesByClaimId, writeOffs, nioPaidByClaimId } =
    settledValueOrThrow(claimReadsResult);
  const paymentsByEncounterId = settledValueOrThrow(paymentsResult);
  const writeOffsTotal = sumWriteOffs(writeOffs.get(claimId) ?? []);

  const amounts = computeBillingStatementAmounts({
    claim,
    claimResponses: claimResponsesByClaimId.get(claimId) ?? [],
    patientPaid: sumPatientPayments(paymentsByEncounterId.get(encounterId) ?? []),
    writeOffsTotal,
    nioPaid: nioPaidByClaimId.get(claimId) ?? 0,
  });

  const serviceLines = await Promise.all(
    claimItems(claim).map(async (item, index) => {
      const coding = item.productOrService?.coding?.[0];
      const cpt = coding?.code ?? '';
      const line = amounts.lines[index];
      return {
        cpt,
        description: await getProcedureCodeTitle({
          code: cpt,
          display: coding?.display,
          oystehr: clinicalOystehr,
        }),
        charged: formatCurrencyFromCents(line.chargedCents),
        insurancePaid: formatCurrencyFromCents(line.insurancePaidCents),
        patientPaid: formatCurrencyFromCents(line.patientPaidCents),
        writeOffs: formatCurrencyFromCents(line.writeOffsCents),
        patientOwes: formatCurrencyFromCents(line.patientOwesCents),
      };
    })
  );

  return {
    serviceLines,
    totals: {
      charged: formatCurrencyFromCents(amounts.totals.chargedCents),
      insurancePaid: formatCurrencyFromCents(amounts.totals.insurancePaidCents),
      patientPaid: formatCurrencyFromCents(amounts.totals.patientPaidCents),
      writeOffs: formatCurrencyFromCents(amounts.totals.writeOffsCents),
      deductible: formatCurrencyFromCents(amounts.totals.deductibleCents),
      balanceDue: formatCurrencyFromCents(amounts.totals.balanceDueCents),
    },
  };
}
