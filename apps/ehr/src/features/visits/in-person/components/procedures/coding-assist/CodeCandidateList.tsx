import { Box, Typography } from '@mui/material';
import { FC } from 'react';
import { dataTestIds } from 'src/constants/data-test-ids';
import { CodeCandidateSet } from 'utils/lib/procedure-coding/model.types';
import { CPTCodeDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { CodeSuggestionRow } from './CodeSuggestionRow';
import { SourceLine } from './CodingFindingList';

interface CodeCandidateListProps {
  label: string;
  set: CodeCandidateSet;
  isReadOnly: boolean;
  selectedCodes: CPTCodeDTO[];
  onAddCodes: (entries: CPTCodeDTO[]) => void;
}

/** A summary line, then the codes the form cannot choose between. With no codes it is a range-only summary. */
export const CodeCandidateList: FC<CodeCandidateListProps> = ({
  label,
  set,
  isReadOnly,
  selectedCodes,
  onAddCodes,
}) => (
  <Box>
    <Typography sx={{ fontSize: '16px' }} data-testid={dataTestIds.documentProcedurePage.openCandidatesLine}>
      {set.summary}
    </Typography>
    {set.candidates.length > 0 && (
      <>
        <Typography sx={{ fontSize: '15px', fontWeight: 700 }}>{label}</Typography>
        <Box
          sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}
          data-testid={dataTestIds.documentProcedurePage.openCandidatesList}
        >
          {set.candidates.map((candidate) => (
            <CodeSuggestionRow
              key={candidate.code}
              suggestion={candidate}
              variant="candidate"
              isReadOnly={isReadOnly}
              selectedCodes={selectedCodes}
              onAddCodes={onAddCodes}
            />
          ))}
        </Box>
      </>
    )}
    {set.source && <SourceLine source={set.source} />}
  </Box>
);
