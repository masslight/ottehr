/**
 * The read-only Vaccine Schedule reference (Admin › Clinical › Vaccine Schedule), built from the shipped rules data:
 * per vaccine the series and doses with their ages and intervals as the CDSi data words them, its tags
 * (data/schedule-classifications.ts) and the sources each tab reads. Nothing here is editable.
 *
 * Children read the AAP's childhood values; adults read the CDC's, as the forecast does from the 19th birthday.
 */
import { AAP_SOURCE, agesFor, guidanceFor } from './data/aap-overrides';
import { getRulesData, RulesData } from './data/rules-data';
import {
  SCHEDULE_CLASSIFICATIONS,
  VaccineScheduleClassification,
  VaccineScheduleTab,
} from './data/schedule-classifications';
import { FORECAST_GROUPS, ForecastGroupDefinition } from './groups';
import { SeriesDoseRule, SeriesRule } from './rules-types';
import { ImmunizationGroupId } from './types';

export interface VaccineScheduleDose {
  /** "Dose 1", "Dose 2", … as the data names it; "Booster" for a recurring dose, "(every season)" on seasonal ones. */
  label: string;
  recurring: boolean;
  minAge?: string;
  recommendedAge?: string;
  /** The end of the recommended window (CDSi latest recommended age): the dose is past due after it. */
  pastDueAge?: string;
  /** The dose is not given at or after this age. */
  maxAge?: string;
  minInterval?: string;
  recommendedInterval?: string;
  /** Seasonal doses: when the forecast skips the dose, in the data's words. */
  conditions?: string[];
}

export interface VaccineScheduleLane {
  group: ImmunizationGroupId;
  label: string;
  antigen: string;
  seriesName: string;
  classifications: VaccineScheduleClassification[];
  /** "4", "Every season", "5, then Tdap at 11–12 y". */
  target: string;
  doses: VaccineScheduleDose[];
  guidance: string[];
  /** Adults: the forecast continues the series when it was started earlier but does not start it at 19 or older. */
  completionOnly?: boolean;
  /** Seasonal series: the season dates the data gives; no end date means the season is open. */
  season?: { start?: string; end?: string };
}

export interface VaccineScheduleSource {
  name: string;
  version: string;
  antigens: string[];
}

export interface VaccineScheduleSection {
  /** The sources this tab reads, each with the antigens it supplies to the tab. */
  sources: VaccineScheduleSource[];
  lanes: VaccineScheduleLane[];
}

export interface VaccineScheduleView {
  dataVersion: string;
  children: VaccineScheduleSection;
  adults: VaccineScheduleSection;
  seasonal: VaccineScheduleSection;
  /** Vaccines on the Children tab that the forecast has no adult series for. */
  notForecastForAdults: string[];
}

interface AdultLane {
  /** The series the forecast uses for adults. */
  seriesName: string;
  /** The CDSi doses an adult gets, labelled as the forecast numbers them; default: the series' target doses. */
  doses?: { doseNumber: string; label?: string }[];
  completionOnly?: true;
}

/**
 * What the forecast does for patients 19 and older without risk conditions, as the engine runs it
 * (schedule-view.test.ts walks every lane through the engine). Lanes left out have no adult series.
 */
export const ADULT_LANES: Partial<Record<ImmunizationGroupId, AdultLane>> = {
  hepb: { seriesName: 'HepB 19+ 3-dose series' },
  // Doses 1–6 are skipped from 7 years; Doses 7–9 are the catch-up series, Dose 11 the booster every 10 years.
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
  // Dose 2 "is not required for those 19 years or older".
  mmr: { seriesName: 'Measles 2-dose series', doses: [{ doseNumber: 'Dose 1' }] },
  var: { seriesName: 'Varicella 13+ 2-dose series' },
  hepa: { seriesName: 'HepA 2-dose series', doses: [{ doseNumber: 'Dose 2' }], completionOnly: true },
  hpv: { seriesName: 'HPV 3-dose series' },
  // Dose 1 is skipped from 16 years, so the single catch-up dose is the series' Dose 2.
  menacwy: { seriesName: 'Meningococcal ACWY 2-dose series', doses: [{ doseNumber: 'Dose 2', label: 'Dose 1' }] },
  menb: { seriesName: 'Meningococcal B 2-dose series MenB-4C Shared Clinical Decision Making' },
  zoster: { seriesName: 'Zoster 2-dose series' },
  'pneumo-adult': { seriesName: 'Pneumococcal 50+ 1-dose PCV series' },
  'rsv-adult': { seriesName: 'RSV Adult 1-dose series' },
};

const ADULT_ONLY_LANES: ImmunizationGroupId[] = ['pneumo-adult', 'rsv-adult', 'zoster'];
/** A target dose past the lane's count, shown under its own name: DTaP's adolescent Tdap is CDSi Dose 10. */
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

/** The age rule in force today: the one without a cessation date. */
const currentAge = (dose: SeriesDoseRule, child: boolean): SeriesDoseRule['ages'][number] | undefined => {
  const ages = agesFor(dose, child);
  return ages.find((age) => !age.cessationDate) ?? ages[0];
};

/** When the forecast skips the dose, in the data's words (evaluation-only skips do not affect the forecast). */
const skipConditions = (dose: SeriesDoseRule): string[] =>
  dose.conditionalSkips
    .filter((skip) => skip.context !== 'Evaluation')
    .flatMap((skip) => skip.sets.flatMap((set) => (set.description ? [set.description] : [])));

interface DoseRowOptions {
  child: boolean;
  /** The patient's first dose of the series: its intervals are from another vaccine, so none is shown. */
  first: boolean;
  label?: string;
  seasonal?: boolean;
}

const doseRow = (dose: SeriesDoseRule, { child, first, label, seasonal }: DoseRowOptions): VaccineScheduleDose => {
  const age = currentAge(dose, child);
  const interval = first
    ? undefined
    : dose.intervals.find((rule) => rule.fromPrevious && !rule.cessationDate) ??
      dose.intervals.find((rule) => !rule.cessationDate);
  const conditions = seasonal ? skipConditions(dose) : [];
  const recurringLabel = seasonal ? `${dose.doseNumber} (every season)` : 'Booster';
  return {
    label: label ?? (dose.recurringDose ? recurringLabel : dose.doseNumber),
    recurring: dose.recurringDose,
    ...(age?.minAge && { minAge: age.minAge }),
    ...(age?.earliestRecAge && { recommendedAge: age.earliestRecAge }),
    // past due at the minimum age says nothing more, so it is left blank
    ...(age?.latestRecAge && age.latestRecAge !== age.minAge && { pastDueAge: age.latestRecAge }),
    ...(age?.maxAge && { maxAge: age.maxAge }),
    ...(interval?.minInt && { minInterval: interval.minInt }),
    ...(interval?.earliestRecInt && { recommendedInterval: interval.earliestRecInt }),
    ...(conditions.length && { conditions }),
  };
};

const targetCount = (lane: ForecastGroupDefinition, series: SeriesRule): number =>
  lane.targetDoses ??
  Number(/(\d+)-dose/i.exec(series.seriesName)?.[1] ?? series.doses.filter((dose) => !dose.recurringDose).length);

const targetText = (lane: ForecastGroupDefinition, series: SeriesRule): string =>
  lane.targetText ?? (lane.seasonal ? 'Every season' : String(targetCount(lane, series)));

/** The doses that make up the target: the first non-recurring doses up to its count, then any extra target dose
 * (DTaP's Tdap) and the recurring booster. CDSi's spare positions (DTaP Doses 6–9, PCV Dose 5) are left out. */
const targetDoses = (lane: ForecastGroupDefinition, series: SeriesRule): { dose: SeriesDoseRule; label?: string }[] => {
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
  return picked.map(({ dose, label }, index) =>
    doseRow(dose, {
      child: false,
      first: dose === series.doses[0] || (index === 0 && !spec.completionOnly),
      label,
    })
  );
};

/** "3", or "3, then a booster every 10 years" when the lane ends in a recurring dose. */
const adultTarget = (doses: VaccineScheduleDose[]): string => {
  const count = String(doses.filter((dose) => !dose.recurring).length);
  const booster = doses.find((dose) => dose.recurring);
  return booster?.recommendedInterval ? `${count}, then a booster every ${booster.recommendedInterval}` : count;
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
          doses: series.doses.map((dose, index) => doseRow(dose, { child: false, first: index === 0, seasonal: true })),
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
        doses: targetDoses(lane, childSeries).map(({ dose, label }, index) =>
          doseRow(dose, { child: true, first: index === 0, label })
        ),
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

  // The AAP schedule is applied to children only.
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
