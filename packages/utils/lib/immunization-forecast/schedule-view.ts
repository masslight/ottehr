import { AAP_SOURCE, agesFor, guidanceFor } from './data/aap-overrides';
import { getRulesData, RulesData } from './data/rules-data';
import {
  SCHEDULE_CLASSIFICATIONS,
  VaccineScheduleClassification,
  VaccineScheduleTab,
} from './data/schedule-classifications';
import { FORECAST_GROUPS, ForecastGroupDefinition } from './groups';
import { SeriesDoseRule, SeriesIntervalRule, SeriesRule } from './rules-types';
import { ImmunizationGroupId } from './types';

export interface VaccineScheduleDose {
  label: string;
  recurring: boolean;
  minAge?: string;
  recommendedAge?: string;
  pastDueAge?: string;
  maxAge?: string;
  minIntervals?: VaccineScheduleInterval[];
  recommendedIntervals?: VaccineScheduleInterval[];
  conditions?: string[];
}

export interface VaccineScheduleInterval {
  value: string;
  from?: string;
}

export interface VaccineScheduleLane {
  group: ImmunizationGroupId;
  label: string;
  antigen: string;
  seriesName: string;
  classifications: VaccineScheduleClassification[];
  target: string;
  doses: VaccineScheduleDose[];
  guidance: string[];
  completionOnly?: boolean;
  season?: { start?: string; end?: string };
}

export interface VaccineScheduleSource {
  name: string;
  version: string;
  antigens: string[];
}

export interface VaccineScheduleSection {
  sources: VaccineScheduleSource[];
  lanes: VaccineScheduleLane[];
}

export interface VaccineScheduleView {
  dataVersion: string;
  children: VaccineScheduleSection;
  adults: VaccineScheduleSection;
  seasonal: VaccineScheduleSection;
  notForecastForAdults: string[];
}

interface AdultLane {
  seriesName: string;
  doses?: { doseNumber: string; label?: string }[];
  completionOnly?: true;
}

export const ADULT_LANES: Partial<Record<ImmunizationGroupId, AdultLane>> = {
  hepb: { seriesName: 'HepB 19+ 3-dose series' },
  dtap: {
    seriesName: 'Diphtheria start at 12 months series',
    doses: [
      { doseNumber: 'Dose 7', label: 'Dose 1' },
      { doseNumber: 'Dose 8', label: 'Dose 2' },
      { doseNumber: 'Dose 9', label: 'Dose 3' },
      { doseNumber: 'Dose 11' },
    ],
  },
  ipv: { seriesName: 'Polio adult catch-up series', completionOnly: true },
  mmr: { seriesName: 'Measles 2-dose series', doses: [{ doseNumber: 'Dose 1' }] },
  var: { seriesName: 'Varicella 13+ 2-dose series' },
  hepa: { seriesName: 'HepA 2-dose series', doses: [{ doseNumber: 'Dose 2' }], completionOnly: true },
  hpv: { seriesName: 'HPV 3-dose series' },
  menacwy: { seriesName: 'Meningococcal ACWY 2-dose series', doses: [{ doseNumber: 'Dose 2', label: 'Dose 1' }] },
  menb: { seriesName: 'Meningococcal B 2-dose series MenB-4C Shared Clinical Decision Making' },
  zoster: { seriesName: 'Zoster 2-dose series' },
  'pneumo-adult': { seriesName: 'Pneumococcal 50+ 1-dose PCV series' },
  'rsv-adult': { seriesName: 'RSV Adult 1-dose series' },
};

const ADULT_ONLY_LANES: ImmunizationGroupId[] = ['pneumo-adult', 'rsv-adult', 'zoster'];
const EXTRA_TARGET_DOSES: Partial<Record<ImmunizationGroupId, { doseNumber: string; label: string }>> = {
  dtap: { doseNumber: 'Dose 10', label: 'Tdap' },
};

const laneSeries = (rules: RulesData, lane: ForecastGroupDefinition, antigen: string): SeriesRule[] =>
  (rules.antigens.get(antigen)?.series ?? []).filter(
    (series) =>
      series.seriesType !== 'Evaluation Only' &&
      (!lane.seriesGroups || lane.seriesGroups.includes(series.select.seriesGroup))
  );

const preferred = (candidates: SeriesRule[]): SeriesRule | undefined =>
  candidates.find((series) => series.select.defaultSeries) ??
  [...candidates].sort((a, b) => a.select.seriesPreference - b.select.seriesPreference)[0];

const currentAge = (dose: SeriesDoseRule, child: boolean): SeriesDoseRule['ages'][number] | undefined => {
  const ages = agesFor(dose, child);
  return ages.find((age) => !age.cessationDate) ?? ages[0];
};

const skipConditions = (dose: SeriesDoseRule): string[] =>
  dose.conditionalSkips
    .filter((skip) => skip.context !== 'Evaluation')
    .flatMap((skip) => skip.sets.flatMap((set) => (set.description ? [set.description] : [])));

interface DoseRowOptions {
  child: boolean;
  first: boolean;
  label: string;
  seasonal?: boolean;
  labelOf: (doseNumber: number) => string;
}

const intervalsOf = (
  dose: SeriesDoseRule,
  labelOf: DoseRowOptions['labelOf'],
  value: (rule: SeriesIntervalRule) => string | undefined
): VaccineScheduleInterval[] =>
  dose.intervals
    .filter((rule) => !rule.cessationDate && (rule.fromPrevious || rule.fromTargetDose))
    .sort((a, b) => Number(b.fromPrevious) - Number(a.fromPrevious))
    .flatMap((rule) => {
      const interval = value(rule);
      if (!interval) return [];
      return [{ value: interval, ...(!rule.fromPrevious && { from: labelOf(rule.fromTargetDose!) }) }];
    });

const doseRow = (
  dose: SeriesDoseRule,
  { child, first, label, seasonal, labelOf }: DoseRowOptions
): VaccineScheduleDose => {
  const age = currentAge(dose, child);
  const minIntervals = first ? [] : intervalsOf(dose, labelOf, (rule) => rule.minInt);
  const recommendedIntervals = first ? [] : intervalsOf(dose, labelOf, (rule) => rule.earliestRecInt);
  const conditions = seasonal ? skipConditions(dose) : [];
  return {
    label,
    recurring: dose.recurringDose,
    ...(age?.minAge && { minAge: age.minAge }),
    ...(age?.earliestRecAge && { recommendedAge: age.earliestRecAge }),
    ...(age?.latestRecAge && age.latestRecAge !== age.minAge && { pastDueAge: age.latestRecAge }),
    ...(age?.maxAge && { maxAge: age.maxAge }),
    ...(minIntervals.length && { minIntervals }),
    ...(recommendedIntervals.length && { recommendedIntervals }),
    ...(conditions.length && { conditions }),
  };
};

interface PickedDose {
  dose: SeriesDoseRule;
  label?: string;
}

const doseRows = (
  series: SeriesRule,
  picked: PickedDose[],
  options: { child: boolean; seasonal?: boolean; isFirst: (dose: SeriesDoseRule, index: number) => boolean }
): VaccineScheduleDose[] => {
  const recurringLabel = (dose: SeriesDoseRule): string =>
    options.seasonal ? `${dose.doseNumber} (every season)` : 'Booster';
  const shown = new Map(
    picked.map(({ dose, label }) => [dose, label ?? (dose.recurringDose ? recurringLabel(dose) : dose.doseNumber)])
  );
  const labelOf = (doseNumber: number): string => {
    const dose = series.doses[doseNumber - 1];
    return (dose && shown.get(dose)) ?? `Dose ${doseNumber}`;
  };
  return picked.map(({ dose }, index) =>
    doseRow(dose, {
      child: options.child,
      first: options.isFirst(dose, index),
      label: shown.get(dose)!,
      seasonal: options.seasonal,
      labelOf,
    })
  );
};

const targetCount = (lane: ForecastGroupDefinition, series: SeriesRule): number =>
  lane.targetDoses ??
  Number(/(\d+)-dose/i.exec(series.seriesName)?.[1] ?? series.doses.filter((dose) => !dose.recurringDose).length);

const targetText = (lane: ForecastGroupDefinition, series: SeriesRule): string =>
  lane.targetText ?? (lane.seasonal ? 'Every season' : String(targetCount(lane, series)));

const targetDoses = (lane: ForecastGroupDefinition, series: SeriesRule): PickedDose[] => {
  const extra = EXTRA_TARGET_DOSES[lane.id];
  const extraDose = extra && series.doses.find((dose) => dose.doseNumber === extra.doseNumber);
  return [
    ...series.doses
      .filter((dose) => !dose.recurringDose)
      .slice(0, targetCount(lane, series))
      .map((dose) => ({ dose })),
    ...(extra && extraDose ? [{ dose: extraDose, label: extra.label }] : []),
    ...series.doses.filter((dose) => dose.recurringDose).map((dose) => ({ dose })),
  ];
};

const adultDoses = (spec: AdultLane, lane: ForecastGroupDefinition, series: SeriesRule): VaccineScheduleDose[] => {
  const picked = spec.doses
    ? spec.doses.map(({ doseNumber, label }) => {
        const dose = series.doses.find((candidate) => candidate.doseNumber === doseNumber);
        if (!dose) throw new Error(`${series.seriesName} has no ${doseNumber}`);
        return { dose, label };
      })
    : targetDoses(lane, series);
  return doseRows(series, picked, {
    child: false,
    isFirst: (dose, index) => dose === series.doses[0] || (index === 0 && !spec.completionOnly),
  });
};

const adultTarget = (doses: VaccineScheduleDose[]): string => {
  const count = String(doses.filter((dose) => !dose.recurring).length);
  const every = doses.find((dose) => dose.recurring)?.recommendedIntervals?.find((interval) => !interval.from)?.value;
  return every ? `${count}, then a booster every ${every}` : count;
};

const classificationsFor = (tab: VaccineScheduleTab, key: string): VaccineScheduleClassification[] =>
  SCHEDULE_CLASSIFICATIONS[tab][key] ?? [];

export function buildVaccineScheduleView(rules: RulesData = getRulesData()): VaccineScheduleView {
  const sections: Record<VaccineScheduleTab, VaccineScheduleLane[]> = { children: [], adults: [], seasonal: [] };
  const antigensOf: Record<VaccineScheduleTab, Set<string>> = {
    children: new Set(),
    adults: new Set(),
    seasonal: new Set(),
  };
  const notForecastForAdults: string[] = [];
  const add = (tab: VaccineScheduleTab, lane: ForecastGroupDefinition, entry: VaccineScheduleLane): void => {
    sections[tab].push(entry);
    for (const antigen of rules.vaccineGroupAntigens.get(lane.vaccineGroup) ?? []) antigensOf[tab].add(antigen);
  };

  for (const lane of FORECAST_GROUPS) {
    const antigen = rules.vaccineGroupAntigens.get(lane.vaccineGroup)?.[0];
    if (!antigen) continue;
    const candidates = laneSeries(rules, lane, antigen);
    const childSeries = preferred(candidates);
    if (!childSeries) continue;
    const base = { group: lane.id, label: lane.label, antigen };

    if (childSeries.doses.some((dose) => dose.seasonalRecommendation)) {
      for (const series of [...candidates].sort((a, b) => a.select.seriesPreference - b.select.seriesPreference)) {
        const season = series.doses.find((dose) => dose.seasonalRecommendation)?.seasonalRecommendation;
        add('seasonal', lane, {
          ...base,
          seriesName: series.seriesName,
          classifications: classificationsFor('seasonal', series.seriesName),
          target: targetText(lane, series),
          doses: doseRows(
            series,
            series.doses.map((dose) => ({ dose })),
            { child: false, seasonal: true, isFirst: (_, index) => index === 0 }
          ),
          guidance: series.seriesAdminGuidance,
          season: {
            ...(season?.startDate && { start: season.startDate }),
            ...(season?.endDate && { end: season.endDate }),
          },
        });
      }
      continue;
    }

    if (!ADULT_ONLY_LANES.includes(lane.id)) {
      add('children', lane, {
        ...base,
        seriesName: childSeries.seriesName,
        classifications: classificationsFor('children', lane.id),
        target: targetText(lane, childSeries),
        doses: doseRows(childSeries, targetDoses(lane, childSeries), {
          child: true,
          isFirst: (_, index) => index === 0,
        }),
        guidance: guidanceFor(childSeries, true),
      });
    }

    const spec = ADULT_LANES[lane.id];
    if (!spec) {
      notForecastForAdults.push(lane.label);
      continue;
    }
    const adultSeries = candidates.find((series) => series.seriesName === spec.seriesName);
    if (!adultSeries) throw new Error(`No ${spec.seriesName} in the ${lane.label} data`);
    const doses = adultDoses(spec, lane, adultSeries);
    add('adults', lane, {
      ...base,
      seriesName: adultSeries.seriesName,
      classifications: classificationsFor('adults', lane.id),
      target: adultTarget(doses),
      doses,
      guidance: guidanceFor(adultSeries, false),
      ...(spec.completionOnly && { completionOnly: true }),
    });
  }

  const sourcesFor = (tab: VaccineScheduleTab): VaccineScheduleSource[] =>
    rules.manifest.sources
      .filter((source) => tab === 'children' || source.name !== AAP_SOURCE.name)
      .map(({ name, version, antigens }) => ({
        name,
        version,
        antigens: antigens.filter((antigen) => antigensOf[tab].has(antigen)),
      }))
      .filter((source) => source.antigens.length > 0);
  const section = (tab: VaccineScheduleTab): VaccineScheduleSection => ({
    sources: sourcesFor(tab),
    lanes: sections[tab],
  });

  return {
    dataVersion: rules.manifest.version,
    children: section('children'),
    adults: section('adults'),
    seasonal: section('seasonal'),
    notForecastForAdults,
  };
}
