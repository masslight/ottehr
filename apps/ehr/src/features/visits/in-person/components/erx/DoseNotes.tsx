import { otherColors } from '@ehrTheme/colors';
import { InfoOutlined } from '@mui/icons-material';
import { Box, Link, Tooltip } from '@mui/material';
import { FC, ReactNode } from 'react';

/** "Info: AAP Red Book", the label a link when there is a URL; for a line behind an ⓘ. */
export const SourceText: FC<{ source: { label: string; url?: string } }> = ({ source }) => (
  <>
    Info:{' '}
    {source.url ? (
      <Link href={source.url} target="_blank" rel="noopener noreferrer" sx={{ color: 'inherit' }}>
        {source.label}
      </Link>
    ) : (
      source.label
    )}
  </>
);

/** An ⓘ that shows its lines on hover or focus: the working behind a dose, or how far a re-measured dose is off. A
 * line may hold a link (a source), which the hover stays open to click. */
export const DoseInfoHover: FC<{
  label: string;
  lines: ReactNode[];
  testId?: string;
  /** Sized as a small icon button (16px icon, 2px padding), to sit beside one rather than in a sentence. */
  asButton?: boolean;
}> = ({ label, lines, testId, asButton }) => (
  <Tooltip
    title={
      <Box data-testid={testId} sx={{ fontVariantNumeric: 'tabular-nums' }}>
        {lines.map((line, i) => (
          <div key={i}>{line}</div>
        ))}
      </Box>
    }
    // Body-sized text: MUI's default tooltip text is too small to read a dose's working.
    componentsProps={{ tooltip: { sx: { fontSize: '0.875rem', lineHeight: 1.5, maxWidth: 440, p: '8px 12px' } } }}
  >
    <Box
      component="span"
      role="img"
      tabIndex={0}
      aria-label={label}
      sx={{
        display: 'inline-flex',
        color: 'text.secondary',
        flex: 'none',
        ...(asButton ? { p: '2px' } : { verticalAlign: '-3px', mx: '2px' }),
      }}
    >
      <InfoOutlined sx={{ fontSize: asButton ? 16 : 18 }} />
    </Box>
  </Tooltip>
);

/** The line's maximum warnings under its dose sentence, in orange, each with where its maximum is from behind an ⓘ. */
export const DoseWarningBoxes: FC<{ warnings: string[]; info: ReactNode[]; testId?: string }> = ({
  warnings,
  info,
  testId = 'dose-warnings-warning',
}) => (
  <>
    {warnings.map((warning) => (
      <Box
        key={warning}
        data-testid={testId}
        sx={{
          borderLeft: 4,
          borderColor: 'warning.main',
          backgroundColor: '#FFF4E5',
          color: otherColors.warningText,
          borderRadius: 1,
          px: 1.5,
          py: 1,
          fontSize: 13,
        }}
      >
        {warning}
        {info.length ? <DoseInfoHover label="Where this maximum is from" lines={info} testId="warning-info" /> : null}
      </Box>
    ))}
  </>
);
