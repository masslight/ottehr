import { Box, Button, CircularProgress, Typography } from '@mui/material';
import { FC, ReactNode } from 'react';
import { dataTestIds } from 'src/constants/data-test-ids';
import {
  CodeOutcome,
  CodeOutcomeKind,
  CodeSuggestion,
  EvaluationResult,
  requiredBaseCodes,
} from 'utils/lib/procedure-coding/model.types';
import { CPTCodeDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { CodeCandidateList } from './CodeCandidateList';
import { CodeSuggestionRow } from './CodeSuggestionRow';
import { actionableFindings, CodingFindingList, collectPayerNotes, PayerNoteList } from './CodingFindingList';

interface CodingAssistPanelProps {
  evaluation: EvaluationResult | undefined;
  isEvaluating: boolean;
  procedureTypeSelected: boolean;
  isReadOnly: boolean;
  selectedCodes: CPTCodeDTO[];
  onAddCodes: (entries: CPTCodeDTO[]) => void;
  onRetrySuggestions?: () => void;
}

export const CodingAssistPanel: FC<CodingAssistPanelProps> = ({
  evaluation,
  isEvaluating,
  procedureTypeSelected,
  isReadOnly,
  selectedCodes,
  onAddCodes,
  onRetrySuggestions,
}) => {
  // The page can print the best-practice reminders further down (after the CPT codes) instead.
  const findings = actionableFindings(evaluation?.findings ?? []);
  const payerNotes = collectPayerNotes(evaluation);
  const outcomeHasContent =
    evaluation != null &&
    evaluation.outcome.kind !== CodeOutcomeKind.NoCode &&
    evaluation.outcome.kind !== CodeOutcomeKind.NotApplicable;
  const hasContent = outcomeHasContent || findings.length > 0 || payerNotes.length > 0;

  const outcomeContent = (outcome: CodeOutcome): ReactNode => {
    switch (outcome.kind) {
      case CodeOutcomeKind.Suggestions: {
        // An add-on is folded under the first suggested line that is one of its base codes.
        const baseLines = outcome.suggestions.filter((suggestion) => !suggestion.requiresCode);
        const baseFor = (line: CodeSuggestion): CodeSuggestion | undefined =>
          baseLines.find((base) => requiredBaseCodes(line).includes(base.code));
        return (
          <>
            {baseLines.map((suggestion, index) => (
              <CodeSuggestionRow
                key={index}
                suggestion={{
                  ...suggestion,
                  addOns: outcome.suggestions
                    .filter((line) => baseFor(line) === suggestion)
                    .map((line) => ({
                      code: line.code,
                      display: line.display,
                      units: line.units ?? 1,
                      justification: line.justification,
                    })),
                }}
                source={evaluation?.source}
                isReadOnly={isReadOnly}
                selectedCodes={selectedCodes}
                onAddCodes={onAddCodes}
              />
            ))}
            {outcome.possible && (
              <CodeCandidateList
                label="Possible codes"
                set={outcome.possible}
                isReadOnly={isReadOnly}
                selectedCodes={selectedCodes}
                onAddCodes={onAddCodes}
              />
            )}
            {outcome.alsoPossible && (
              <CodeCandidateList
                label="Also possible"
                set={outcome.alsoPossible}
                isReadOnly={isReadOnly}
                selectedCodes={selectedCodes}
                onAddCodes={onAddCodes}
              />
            )}
          </>
        );
      }
      case CodeOutcomeKind.Determined:
        return (
          <CodeSuggestionRow
            suggestion={outcome.suggestion}
            isReadOnly={isReadOnly}
            selectedCodes={selectedCodes}
            onAddCodes={onAddCodes}
          />
        );
      case CodeOutcomeKind.NotAssessed:
        return (
          <>
            <Typography
              sx={{ fontSize: '16px' }}
              color="text.secondary"
              data-testid={dataTestIds.documentProcedurePage.codingAssistNotAssessed}
            >
              {outcome.reason}
            </Typography>
            {evaluation?.source === 'ai' && onRetrySuggestions && (
              <Button onClick={onRetrySuggestions}>Try again</Button>
            )}
          </>
        );
      case CodeOutcomeKind.NoCode:
      case CodeOutcomeKind.NotApplicable:
        return null;
      default: {
        const exhaustiveCheck: never = outcome;
        return exhaustiveCheck;
      }
    }
  };

  const body = (): ReactNode => {
    if (!procedureTypeSelected) {
      return <Typography color="secondary.light">Select a procedure type to see recommended CPT codes</Typography>;
    }
    if (isEvaluating) {
      return (
        <Box
          sx={{ display: 'flex', alignItems: 'center', gap: 1 }}
          data-testid={dataTestIds.documentProcedurePage.codingAssistLoading}
        >
          <CircularProgress size={14} />
          <Typography sx={{ fontSize: '16px', color: 'text.primary' }}>Checking your documentation…</Typography>
        </Box>
      );
    }
    if (!hasContent) {
      return (
        <Typography color="text.secondary" data-testid={dataTestIds.documentProcedurePage.codingAssistEmpty}>
          No suggestions
        </Typography>
      );
    }
    return (
      <>
        {evaluation?.outcome && outcomeContent(evaluation.outcome)}
        <CodingFindingList findings={findings} dataTestId={dataTestIds.documentProcedurePage.codingAssistFindings} />
        <PayerNoteList notes={payerNotes} />
      </>
    );
  };

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        backgroundColor: 'action.hover',
        borderRadius: '8px',
        padding: '8px',
      }}
      data-testid={dataTestIds.documentProcedurePage.codingAssistPanel}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
        <Typography sx={{ fontWeight: 700, fontSize: '17px' }}>
          {evaluation?.source === 'ai' ? 'Possible CPT codes — AI suggestions' : 'CPT code — from your documentation'}
        </Typography>
        {evaluation?.source === 'ai' && (
          <Typography
            variant="caption"
            color="text.secondary"
            data-testid={dataTestIds.documentProcedurePage.codingClinicianReview}
          >
            Clinician review required
          </Typography>
        )}
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }} aria-live="polite">
        {body()}
      </Box>
    </Box>
  );
};
