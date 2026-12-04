import {
  Box,
  Button,
  Chip,
  Collapse,
  Paper,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  Typography,
} from '@mui/material';
import { DateTime } from 'luxon';
import React, { ReactElement, useId, useMemo, useState } from 'react';
import { DATE_FORMAT } from 'src/helpers/formatDateTime';
import {
  VaccineScheduleClassification,
  VaccineScheduleLevel,
  VaccineScheduleTab,
} from 'utils/lib/immunization-forecast/data/schedule-classifications';
import {
  buildVaccineScheduleView,
  VaccineScheduleInterval,
  VaccineScheduleLane,
  VaccineScheduleSource,
} from 'utils/lib/immunization-forecast/schedule-view';

const TABS: { value: VaccineScheduleTab; label: string }[] = [
  { value: 'children', label: 'Children' },
  { value: 'adults', label: 'Adults' },
  { value: 'seasonal', label: 'Seasonal' },
];

const LEVEL_COLORS: Record<VaccineScheduleLevel, { bg: string; text: string }> = {
  Routine: { bg: '#C8E6C9', text: '#1B5E20' },
  'Shared decision': { bg: '#E2F0FF', text: '#0D47A1' },
  'Risk-based': { bg: '#FFE0B2', text: '#5F2B00' },
};
const AWAITING_REVIEW = 'Awaiting clinical review';

const formatDate = (iso: string): string => DateTime.fromISO(iso).toFormat(DATE_FORMAT);

/** "A, B and C". */
const listText = (items: string[]): string =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items.join('');

/** "CDC CDSi Supporting Data 4.64, with AIRA … 26.1 for RSV". */
const sourcesText = (sources: VaccineScheduleSource[]): string => {
  const [main, ...others] = [...sources].sort((a, b) => b.antigens.length - a.antigens.length);
  if (!main) return '';
  const extras = others.map((source) => `${source.name} ${source.version} for ${listText(source.antigens)}`);
  return `${main.name} ${main.version}${extras.length ? `, with ${extras.join('; ')}` : ''}`;
};

// Every vaccine is its own table; fixed widths keep their columns lined up down the page.
const LANE_COLUMNS = [
  { label: 'Dose', width: '19%' },
  { label: 'Recommended age', width: '13.5%' },
  { label: 'Minimum age', width: '13.5%' },
  { label: 'Past due after', width: '13.5%' },
  { label: 'Maximum age', width: '13.5%' },
  { label: 'Minimum interval', width: '13.5%' },
  { label: 'Recommended interval', width: '13.5%' },
];

/** A lone interval from the previous dose reads as the column always has; otherwise each names its dose. */
const IntervalCell = ({ intervals }: { intervals?: VaccineScheduleInterval[] }): ReactElement => {
  if (!intervals?.length) return <TableCell>—</TableCell>;
  const plain = intervals.length === 1 && !intervals[0].from;
  return (
    <TableCell>
      {intervals.map(({ value, from }) => (
        <Box key={`${value}-${from ?? 'previous'}`}>{plain ? value : `${value} from ${from ?? 'previous dose'}`}</Box>
      ))}
    </TableCell>
  );
};

const TagChip = ({ classification }: { classification: VaccineScheduleClassification }): ReactElement => {
  const { level, who } = classification;
  const chip = level ? (
    <Chip
      size="small"
      label={level}
      sx={{ bgcolor: LEVEL_COLORS[level].bg, color: LEVEL_COLORS[level].text, fontWeight: 500 }}
    />
  ) : (
    <Chip size="small" variant="outlined" label={AWAITING_REVIEW} />
  );
  if (!who) return chip;
  return (
    <Stack direction="row" alignItems="center" spacing={0.5}>
      <Typography variant="body2" color="text.secondary">
        {who}:
      </Typography>
      {chip}
    </Stack>
  );
};

const LaneTable = ({ lane }: { lane: VaccineScheduleLane }): ReactElement => {
  const [guidanceOpen, setGuidanceOpen] = useState(false);
  const guidanceId = useId();
  const conditional = lane.doses.filter((dose) => dose.conditions);
  const season =
    lane.season &&
    ` · Season: ${lane.season.start ? formatDate(lane.season.start) : '—'} – ${
      lane.season.end ? formatDate(lane.season.end) : 'Open'
    }`;

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1.5} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
        <Typography variant="h6" component="h3" color="primary.dark">
          {lane.label}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {lane.seriesName} · Target: {lane.target}
          {season}
        </Typography>
        <Button
          size="small"
          onClick={() => setGuidanceOpen((open) => !open)}
          aria-expanded={guidanceOpen}
          aria-controls={guidanceId}
        >
          Guidance
        </Button>
      </Stack>
      <Stack direction="row" alignItems="center" spacing={1.5} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
        {lane.classifications.map((classification) => (
          <TagChip key={classification.who ?? 'all'} classification={classification} />
        ))}
      </Stack>
      {lane.completionOnly && (
        <Typography variant="body2" sx={{ mb: 1 }}>
          The forecast continues this series when it was started earlier; it does not start it at 19 or older.
        </Typography>
      )}
      <Box id={guidanceId}>
        <Collapse in={guidanceOpen} unmountOnExit>
          <Box sx={{ mb: 1.5, display: 'flex', flexDirection: 'column', gap: 0.75 }}>
            {lane.classifications.map((classification) => (
              <Typography key={classification.who ?? 'all'} variant="body2">
                <b>
                  {classification.who ? `${classification.who}: ` : ''}
                  {classification.level ? `${classification.level}. ` : ''}
                </b>
                {classification.basis}
              </Typography>
            ))}
            {lane.guidance.map((text) => (
              <Typography key={text} variant="body2" color="text.secondary">
                {text}
              </Typography>
            ))}
          </Box>
        </Collapse>
      </Box>
      <Table size="small" sx={{ tableLayout: 'fixed' }}>
        <TableHead>
          <TableRow>
            {LANE_COLUMNS.map((column) => (
              <TableCell key={column.label} sx={{ width: column.width }}>
                {column.label}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {lane.doses.map((dose, index) => (
            <TableRow key={`${dose.label}-${index}`}>
              <TableCell>
                {dose.label}
                {dose.conditions && <Chip size="small" variant="outlined" label="Conditional" sx={{ ml: 1 }} />}
              </TableCell>
              <TableCell>{dose.recommendedAge ?? '—'}</TableCell>
              <TableCell>{dose.minAge ?? '—'}</TableCell>
              <TableCell>{dose.pastDueAge ?? '—'}</TableCell>
              <TableCell>{dose.maxAge ?? '—'}</TableCell>
              <IntervalCell intervals={dose.minIntervals} />
              <IntervalCell intervals={dose.recommendedIntervals} />
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {conditional.length > 0 && (
        <Box sx={{ mt: 1.5 }}>
          <Typography variant="body2" fontWeight={500}>
            Conditional doses: not needed when any of these apply
          </Typography>
          {conditional.map((dose) => (
            <Box key={dose.label} sx={{ mt: 0.5 }}>
              <Typography variant="body2">{dose.label}</Typography>
              <Box component="ul" sx={{ my: 0, pl: 3 }}>
                {dose.conditions?.map((condition) => (
                  <Typography key={condition} component="li" variant="body2" color="text.secondary">
                    {condition}
                  </Typography>
                ))}
              </Box>
            </Box>
          ))}
        </Box>
      )}
    </Paper>
  );
};

/** Admin › Clinical › Vaccine Schedule: a read-only reference built from the forecast engine's rules data. */
export const VaccineScheduleAdminPage = (): ReactElement => {
  const [tab, setTab] = useState<VaccineScheduleTab>('children');
  const view = useMemo(() => buildVaccineScheduleView(), []);
  const section = view[tab];
  const seasonalVaccines = [...new Set(view.seasonal.lanes.map((lane) => lane.label))];

  return (
    <Stack spacing={2}>
      <Tabs value={tab} onChange={(_, value: VaccineScheduleTab) => setTab(value)} aria-label="Vaccine schedule">
        {TABS.map(({ value, label }) => (
          <Tab
            key={value}
            label={label}
            value={value}
            id={`vaccine-schedule-tab-${value}`}
            aria-controls="vaccine-schedule-panel"
          />
        ))}
      </Tabs>
      <Box
        role="tabpanel"
        id="vaccine-schedule-panel"
        aria-labelledby={`vaccine-schedule-tab-${tab}`}
        sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}
      >
        <Box>
          <Typography variant="body2" color="text.secondary">
            {tab === 'children' &&
              `Childhood schedule, before the 19th birthday, from ${sourcesText(
                section.sources
              )}. Ages and intervals read as the data words them; each vaccine shows the series the forecast selects by default, with the doses that make up its target.`}
            {tab === 'adults' &&
              `What the forecast does for patients 19 and older without risk conditions, from ${sourcesText(
                section.sources
              )}. It is not the full adult schedule.`}
            {tab === 'seasonal' &&
              `Seasonal schedule from ${sourcesText(
                section.sources
              )}. Season dates change with each data update, not per practice. Not every patient gets every dose: doses marked Conditional depend on age and earlier doses.`}
            {` Risk-based series need coded patient conditions and are not in the shipped data (version ${view.dataVersion}).`}
          </Typography>
          {tab === 'adults' && (
            <Box component="ul" sx={{ my: 0.5, pl: 3 }}>
              <Typography component="li" variant="body2" color="text.secondary">
                {listText(view.notForecastForAdults)} are not forecast for adults.
              </Typography>
              <Typography component="li" variant="body2" color="text.secondary">
                {listText(seasonalVaccines)} are on the Seasonal tab.
              </Typography>
            </Box>
          )}
        </Box>
        {section.lanes.map((lane) => (
          <LaneTable key={`${lane.group}-${lane.seriesName}`} lane={lane} />
        ))}
      </Box>
    </Stack>
  );
};

export default VaccineScheduleAdminPage;
