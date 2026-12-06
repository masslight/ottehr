import { Box, Link, Typography } from '@mui/material';
import { FC, Fragment, ReactElement } from 'react';
import { dataTestIds } from 'src/constants/data-test-ids';
import {
  CodingSource,
  EvaluationResult,
  EvidenceSource,
  Finding,
  FindingEvidence,
  FindingScopeKind,
} from 'utils/lib/procedure-coding/model.types';

export function actionableFindings(findings: Finding[]): Finding[] {
  return findings.filter((finding) => finding.level !== 'bestPractice');
}

export function bestPracticeFindings(findings: Finding[]): Finding[] {
  return findings.filter((finding) => finding.level === 'bestPractice');
}

export function collectPayerNotes(evaluation: EvaluationResult | undefined): string[] {
  const notes = [
    ...(evaluation?.payerNotes ?? []),
    ...(evaluation?.findings ?? []).map((finding) => finding.payerNote).filter((note): note is string => note != null),
  ];
  return notes.filter((note, index) => notes.indexOf(note) === index);
}

export const PayerNoteList: FC<{ notes: string[] }> = ({ notes }) =>
  notes.length > 0 ? (
    <Box sx={{ display: 'flex', flexDirection: 'column' }}>
      {notes.map((note) => (
        <Typography key={note} sx={{ fontSize: '15px', color: 'text.secondary' }}>
          {note}
        </Typography>
      ))}
    </Box>
  ) : null;

function findingCitation(evidence: FindingEvidence): ReactElement | null {
  switch (evidence.source) {
    case EvidenceSource.Text:
      return (
        <Typography component="span" sx={{ fontSize: '16px', fontStyle: 'italic', color: 'text.secondary' }}>
          {' '}
          (&ldquo;{evidence.sourceText}&rdquo;)
        </Typography>
      );
    case EvidenceSource.Field:
    case EvidenceSource.Absence:
      return null;
    default: {
      const exhaustiveCheck: never = evidence;
      return exhaustiveCheck;
    }
  }
}

/** The source is a fixed address from sources.ts, never built from form input; it opens in a new tab. */
export const SourceLine: FC<{ source: CodingSource }> = ({ source }) => (
  <Typography
    sx={{ fontSize: '15px', color: 'text.secondary' }}
    data-testid={dataTestIds.documentProcedurePage.codingSourceLine}
  >
    Source:{' '}
    <Link href={source.url} target="_blank" rel="noopener noreferrer">
      {source.name}
    </Link>
  </Typography>
);

const findingLine = (finding: Finding, key: number | string): ReactElement => (
  <Fragment key={key}>
    <Typography sx={{ fontSize: '16px', color: 'text.primary' }}>
      {finding.message}
      {finding.level === 'contradiction' && findingCitation(finding.evidence)}
    </Typography>
    {finding.source && <SourceLine source={finding.source} />}
  </Fragment>
);

interface CodingFindingListProps {
  findings: Finding[];
  dataTestId?: string;
}

export const CodingFindingList: FC<CodingFindingListProps> = ({ findings, dataTestId }) => {
  const actionable = actionableFindings(findings);
  const entryLevel = actionable.filter((finding) => finding.scope.kind === FindingScopeKind.Entry);
  const codes = [
    ...new Set(
      actionable.flatMap((finding) => (finding.scope.kind === FindingScopeKind.Code ? [finding.scope.cptCode] : []))
    ),
  ];
  const bestPractices = bestPracticeFindings(findings);

  if (actionable.length === 0 && bestPractices.length === 0) {
    return null;
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, paddingTop: '4px' }} data-testid={dataTestId}>
      {entryLevel.map((finding, index) => findingLine(finding, `entry-${index}`))}
      {codes.map((code) => (
        <Box key={code}>
          <Typography sx={{ fontSize: '16px', fontWeight: 700, color: 'text.primary' }}>{code}</Typography>
          {actionable
            .filter((finding) => finding.scope.kind === FindingScopeKind.Code && finding.scope.cptCode === code)
            .map((finding, index) => findingLine(finding, index))}
        </Box>
      ))}
      {bestPractices.map((finding, index) => findingLine(finding, `best-practice-${index}`))}
    </Box>
  );
};
