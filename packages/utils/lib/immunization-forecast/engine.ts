import { guidanceFor } from './data/aap-overrides';
import { getRulesData, RulesData } from './data/rules-data';
import { addDuration, ageInYears, isIsoDate, IsoDate, maxDate, minDate } from './dates';
import {
  AntigenDose,
  DoseEvaluation,
  evaluateAndForecastSeries,
  EvaluationContext,
  lastTargetMaxAgeDate,
  PatientDose,
  PatientSeries,
  satisfiedDoseNumber,
  seriesFinishDate,
} from './evaluate';
import { FORECAST_GROUPS, ForecastGroupDefinition } from './groups';
import { SeriesRule } from './rules-types';
import {
  CdsiSeriesStatus,
  EvaluatedDose,
  ForecastDoseInput,
  ForecastPatientSex,
  IMMUNIZATION_REPORT_ORIGIN,
  ImmunizationForecast,
  ImmunizationForecastInput,
  ImmunizationGroupForecast,
  ImmunizationGroupId,
  ImmunizationGroupStatus,
  NextDose,
} from './types';

const ADULT_AGE_YEARS = 19;

// CDC: recalled doses count only for COVID-19, influenza, PPSV23 and adult polio.
const SELF_REPORT_ANTIGENS = new Set(['COVID-19', 'Influenza']);
const PPSV23_CVX = '33';

type CdsiSex = 'Female' | 'Male' | 'Unknown';

function toCdsiSex(sex?: ForecastPatientSex): CdsiSex {
  if (sex === 'female') return 'Female';
  if (sex === 'male') return 'Male';
  return 'Unknown';
}

interface OrganizedHistory {
  byAntigen: Map<string, AntigenDose[]>;
  patientDoses: PatientDose[];
  notCounted: { input: ForecastDoseInput; antigens: string[]; reason: string }[];
  unmapped: ForecastDoseInput[];
}

function organizeHistory(rules: RulesData, dob: IsoDate, asOf: IsoDate, doses: ForecastDoseInput[]): OrganizedHistory {
  const byAntigen = new Map<string, AntigenDose[]>();
  const patientDoses: PatientDose[] = [];
  const notCounted: OrganizedHistory['notCounted'] = [];
  const unmapped: ForecastDoseInput[] = [];

  for (const input of doses) {
    const cvx = input.cvx.padStart(2, '0');
    const map = rules.cvxMap.get(cvx);
    if (!map) {
      unmapped.push(input);
      continue;
    }
    const allAntigens = map.associations.map((a) => a.antigen);
    if (!input.date || !isIsoDate(input.date) || input.date > asOf) {
      const reason = !input.date ? 'Date unknown' : !isIsoDate(input.date) ? 'Invalid date' : 'Future date';
      notCounted.push({ input, antigens: allAntigens, reason });
      continue;
    }
    const date = input.date;
    const antigens = map.associations
      .filter(
        (a) => (!a.beginAge || date >= addDuration(dob, a.beginAge)) && (!a.endAge || date < addDuration(dob, a.endAge))
      )
      .map((a) => a.antigen);
    const isRecall = input.source === 'external' && input.externalSource === IMMUNIZATION_REPORT_ORIGIN.RECALL;
    const counted = isRecall
      ? antigens.filter(
          (antigen) =>
            SELF_REPORT_ANTIGENS.has(antigen) ||
            (antigen === 'Pneumococcal' && cvx === PPSV23_CVX) ||
            (antigen === 'Polio' && ageInYears(dob, date) >= 18)
        )
      : antigens;
    const dropped = antigens.filter((a) => !counted.includes(a));
    if (dropped.length) notCounted.push({ input, antigens: dropped, reason: 'Unverified (patient or family recall)' });
    if (counted.length === 0) continue;
    patientDoses.push({ id: input.id, date, cvx });
    for (const antigen of counted) {
      const list = byAntigen.get(antigen) ?? [];
      list.push({ input, date, cvx });
      byAntigen.set(antigen, list);
    }
  }
  for (const list of byAntigen.values()) list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  patientDoses.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { byAntigen, patientDoses, notCounted, unmapped };
}

interface AntigenResult {
  antigen: string;
  best: Map<number, PatientSeries>;
  all: PatientSeries[];
  startsAs: Map<PatientSeries, PatientSeries>;
}

function evaluateAntigen(
  ctx: EvaluationContext,
  rules: RulesData,
  antigen: string,
  doses: AntigenDose[]
): AntigenResult {
  const antigenRules = rules.antigens.get(antigen);
  if (!antigenRules) return { antigen, best: new Map(), all: [], startsAs: new Map() };

  const relevant = antigenRules.series.filter(
    (s) => !s.requiresIndication && (!s.requiredGender?.length || s.requiredGender.includes(ctx.sex))
  );

  // An unknown birthplace is never immune: varicella's rule requires "U.S.".
  const immunity = antigenRules.immunity;
  const immune =
    !!immunity &&
    ctx.dob < immunity.birthDate &&
    (!immunity.birthCountry || immunity.birthCountry === ctx.birthCountry);

  const results = new Map<string, PatientSeries>();
  const inProgress = new Set<string>();
  const evaluate = (rule: SeriesRule): PatientSeries => {
    const existing = results.get(rule.seriesName);
    if (existing) return existing;
    inProgress.add(rule.seriesName);
    const series = evaluateAndForecastSeries(
      {
        ...ctx,
        isSeriesGroupComplete: (groups) =>
          relevant
            .filter((r) => groups.includes(r.select.seriesGroup) && !inProgress.has(r.seriesName))
            .some((r) => evaluate(r).forecast.status === 'Complete'),
      },
      rule,
      doses,
      immune
    );
    inProgress.delete(rule.seriesName);
    results.set(rule.seriesName, series);
    return series;
  };
  const all = relevant.map(evaluate);

  const byGroup = new Map<number, PatientSeries[]>();
  for (const s of all) {
    const list = byGroup.get(s.rule.select.seriesGroup) ?? [];
    list.push(s);
    byGroup.set(s.rule.select.seriesGroup, list);
  }

  const prioritized = new Map<number, PatientSeries>();
  for (const [group, list] of byGroup) {
    const p = prioritizedSeries(ctx, list);
    if (p) prioritized.set(group, p);
  }

  const best = new Map<number, PatientSeries>();
  for (const [group, series] of prioritized) {
    const complete = series.forecast.status === 'Complete';
    if (complete) {
      best.set(group, series);
      continue;
    }
    if (series.rule.seriesType === 'Evaluation Only') continue;
    const equivalentComplete = (series.rule.equivalentSeriesGroups ?? []).some(
      (g) => prioritized.get(g)?.forecast.status === 'Complete'
    );
    if (!equivalentComplete) best.set(group, series);
  }
  const startsAs = new Map<PatientSeries, PatientSeries>();
  for (const [group, series] of best) {
    const start = startingSeries(ctx, byGroup.get(group)!, series);
    if (start !== series) startsAs.set(series, start);
  }
  return { antigen, best, all, startsAs };
}

const canStartOn = (ctx: EvaluationContext, rule: SeriesRule): boolean => {
  const { minAgeToStart, maxAgeToStart } = rule.select;
  return (
    (!minAgeToStart || ctx.asOf >= addDuration(ctx.dob, minAgeToStart)) &&
    (!maxAgeToStart || ctx.asOf < addDuration(ctx.dob, maxAgeToStart))
  );
};

function startingSeries(ctx: EvaluationContext, group: PatientSeries[], chosen: PatientSeries): PatientSeries {
  if (chosen.validCount > 0 || canStartOn(ctx, chosen.rule)) return chosen;
  const startable = group
    .filter((s) => s.rule.seriesType === 'Standard' && !s.rule.select.productPath && canStartOn(ctx, s.rule))
    .sort((a, b) => a.rule.select.seriesPreference - b.rule.select.seriesPreference);
  return startable[0] ?? chosen;
}

const firstValidDoseDate = (s: PatientSeries): IsoDate | undefined => {
  const ev = s.evaluations.find((e) => e.status === 'Valid');
  return ev ? s.doses[ev.doseIndex].date : undefined;
};

function prioritizedSeries(ctx: EvaluationContext, group: PatientSeries[]): PatientSeries | undefined {
  const defaults = group.filter((s) => s.rule.select.defaultSeries);
  const noValidAnywhere = group.every((s) => s.validCount === 0);

  const scorable = group.filter((s) => {
    const { seriesType } = s.rule;
    const { maxAgeToStart } = s.rule.select;
    if (seriesType === 'Evaluation Only') return s.forecast.status === 'Complete';
    if (seriesType !== 'Standard') return false;
    if (s.validCount > 0) {
      return !maxAgeToStart || firstValidDoseDate(s)! < addDuration(ctx.dob, maxAgeToStart);
    }
    return noValidAnywhere && defaults.length === 0;
  });

  const complete = scorable.filter((s) => s.forecast.status === 'Complete');
  const inProcess = scorable.filter((s) => s.validCount > 0 && s.forecast.status === 'Not Complete');
  if (scorable.length === 0) return defaults[0] ?? fallbackSeries(group);
  if (scorable.length === 1) return scorable[0];
  if (complete.length === 1) return complete[0];
  if (complete.length === 0 && inProcess.length === 1) return inProcess[0];
  if (complete.length === 0 && inProcess.length === 0 && defaults.length === 1 && scorable.includes(defaults[0])) {
    return defaults[0];
  }

  let scored: PatientSeries[];
  let scoreFn: (s: PatientSeries, peers: PatientSeries[]) => number;
  if (complete.length >= 2) {
    scored = complete;
    scoreFn = scoreComplete;
  } else if (inProcess.length >= 2) {
    scored = inProcess;
    scoreFn = (s, peers) => scoreInProcess(ctx, s, peers);
  } else {
    scored = scorable.filter((s) => s.validCount === 0);
    if (scored.length === 0) scored = scorable;
    scoreFn = (s, peers) => scoreNoValidDoses(ctx, s, peers);
  }
  const withScores = scored.map((s) => ({ s, score: scoreFn(s, scored) }));
  withScores.sort((a, b) => b.score - a.score || a.s.rule.select.seriesPreference - b.s.rule.select.seriesPreference);
  return withScores[0].s;
}

function fallbackSeries(group: PatientSeries[]): PatientSeries | undefined {
  return group
    .slice()
    .sort((a, b) => b.validCount - a.validCount || a.rule.select.seriesPreference - b.rule.select.seriesPreference)[0];
}

function award(points: number, s: PatientSeries, peers: PatientSeries[], test: (x: PatientSeries) => boolean): number {
  const mine = test(s);
  if (!mine) return -points;
  return peers.filter(test).length > 1 ? 0 : points;
}

function mostValidDoses(s: PatientSeries, peers: PatientSeries[]): boolean {
  return peers.every((p) => p.validCount <= s.validCount);
}

function scoreComplete(s: PatientSeries, peers: PatientSeries[]): number {
  return award(1, s, peers, (x) => mostValidDoses(x, peers));
}

function isCompletable(ctx: EvaluationContext, s: PatientSeries): boolean {
  const finish = seriesFinishDate(ctx, s);
  const maxAge = lastTargetMaxAgeDate(ctx, s);
  return !!finish && (!maxAge || finish < maxAge);
}

function scoreInProcess(ctx: EvaluationContext, s: PatientSeries, peers: PatientSeries[]): number {
  let score = 0;
  const allValid = (x: PatientSeries): boolean =>
    x.rule.select.productPath && x.evaluations.every((e) => e.status === 'Valid');
  score += allValid(s) ? 2 : -2;
  score += isCompletable(ctx, s) ? 3 : -3;
  score += award(2, s, peers, (x) => mostValidDoses(x, peers));
  const notSatisfied = (x: PatientSeries): number => x.targets.filter((t) => t.status === 'not-satisfied').length;
  score += award(2, s, peers, (x) => peers.every((p) => notSatisfied(p) >= notSatisfied(x)));
  const completable = peers.filter((p) => isCompletable(ctx, p));
  score += award(1, s, peers, (x) => {
    if (!isCompletable(ctx, x)) return false;
    const mine = seriesFinishDate(ctx, x)!;
    return completable.every((p) => seriesFinishDate(ctx, p)! >= mine);
  });
  return score;
}

function scoreNoValidDoses(ctx: EvaluationContext, s: PatientSeries, peers: PatientSeries[]): number {
  let score = 0;
  const start = (x: PatientSeries): IsoDate | undefined => x.forecast.earliest;
  score += award(1, s, peers, (x) => {
    const mine = start(x);
    return !!mine && peers.every((p) => !start(p) || start(p)! >= mine);
  });
  score += isCompletable(ctx, s) ? 1 : -1;
  score += s.rule.select.productPath ? -1 : 1;
  return score;
}

interface GroupInputs {
  definition: ForecastGroupDefinition;
  antigens: string[];
  seriesByAntigen: Map<string, PatientSeries[]>;
  startsAs: Map<PatientSeries, PatientSeries>;
}

function pickSeriesStatus(forecasts: PatientSeries[]): CdsiSeriesStatus {
  const statuses = forecasts.map((s) => s.forecast.status);
  if (statuses.includes('Aged Out')) return 'Aged Out';
  if (statuses.includes('Not Recommended')) return 'Not Recommended';
  if (statuses.includes('Not Complete')) return 'Not Complete';
  if (statuses.length > 0 && statuses.every((s) => s === 'Immune')) return 'Immune';
  return 'Complete';
}

function uiStatus(
  seriesStatus: CdsiSeriesStatus,
  next: NextDose | null,
  asOf: IsoDate,
  anyValid: boolean
): ImmunizationGroupStatus {
  if (seriesStatus === 'Immune') return 'immune';
  if ((seriesStatus === 'Aged Out' || seriesStatus === 'Not Recommended') && !anyValid) return 'agedout';
  if (seriesStatus !== 'Not Complete' || !next) return 'complete';
  if (asOf < next.recommended) return anyValid ? 'uptodate' : 'notyet';
  if (next.pastDue && asOf > next.pastDue) return 'pastdue';
  return 'due';
}

function buildGroupForecast(
  ctx: EvaluationContext,
  rules: RulesData,
  inputs: GroupInputs,
  history: OrganizedHistory,
  input: ImmunizationForecastInput
): ImmunizationGroupForecast {
  const { definition } = inputs;
  const contained = inputs.antigens.flatMap((a) => inputs.seriesByAntigen.get(a) ?? []);
  const seriesStatus = pickSeriesStatus(contained);
  const notComplete = contained.filter((s) => s.forecast.status === 'Not Complete');
  const startsAs = (s: PatientSeries): PatientSeries => inputs.startsAs.get(s) ?? s;
  const notes: string[] = [];

  let next: NextDose | null = null;
  if (seriesStatus === 'Not Complete' && notComplete.length) {
    const groupDoses = history.patientDoses.filter((d) =>
      (rules.cvxMap.get(d.cvx)?.associations ?? []).some((a) => inputs.antigens.includes(a.antigen))
    );
    const hasPriority = notComplete.some((s) => s.forecast.priority);
    const earliest = hasPriority
      ? maxDate(minDate(...notComplete.map((s) => s.forecast.earliest)), maxDate(...groupDoses.map((d) => d.date)))!
      : maxDate(...notComplete.map((s) => s.forecast.earliest))!;
    const recommended = maxDate(minDate(...notComplete.map((s) => s.forecast.recommended)), earliest)!;
    const pastDues = notComplete.map((s) => s.forecast.pastDue).filter((d): d is IsoDate => !!d);
    const pastDue = pastDues.length === notComplete.length ? maxDate(minDate(...pastDues), earliest)! : null;
    const latest = minDate(...notComplete.map((s) => s.forecast.latest)) ?? null;
    const seasonEnds = notComplete.map((s) => s.forecast.seasonEnd).filter((d): d is IsoDate => !!d);
    const seasonEnd = seasonEnds.length === notComplete.length ? minDate(...seasonEnds) : undefined;
    const doseNumbers = notComplete.map((s) => s.forecast.doseNumber ?? 1);
    const administerFull = rules.vaccineGroupAdministerFull.get(definition.vaccineGroup) ?? false;
    const cvx = [...new Set(notComplete.flatMap((s) => s.forecast.cvx))];
    const child = ctx.asOf < ctx.adultFrom;
    const guidance = [...new Set(notComplete.flatMap((s) => guidanceFor(startsAs(s).rule, child)))];
    next = {
      n: administerFull ? Math.min(...doseNumbers) : Math.max(...doseNumbers),
      earliest,
      recommended,
      pastDue,
      latest,
      cvx,
      guidance,
      ...(seasonEnd && { seasonEnd }),
    };
  }
  for (const s of contained) {
    if (s.forecast.status !== 'Not Complete' && s.forecast.reason && !notes.includes(s.forecast.reason)) {
      notes.push(s.forecast.reason);
    }
  }

  const primary = notComplete[0] ?? contained[0];
  const doses: EvaluatedDose[] = [];
  const seen = new Set<string>();
  const ordered = primary ? [primary, ...contained.filter((s) => s !== primary)] : [];
  for (const series of ordered) {
    for (const ev of series.evaluations) {
      const dose = series.doses[ev.doseIndex];
      if (seen.has(dose.input.id)) continue;
      seen.add(dose.input.id);
      const target = ev.targetIndex === undefined ? undefined : series.targets[ev.targetIndex];
      const valid = ev.status === 'Valid';
      const window = valid ? target?.window : undefined;
      doses.push({
        id: dose.input.id,
        date: dose.date,
        cvx: dose.cvx,
        doseNumber: valid && ev.targetIndex !== undefined ? satisfiedDoseNumber(series, ev.targetIndex) : null,
        status: valid ? 'valid' : ev.status === 'Extraneous' ? 'extraneous' : 'invalid',
        reason: valid ? undefined : ev.reason,
        counted: valid,
        window,
        timing: window ? timing(dose.date, window) : undefined,
      });
    }
  }
  for (const nc of history.notCounted) {
    if (!nc.antigens.some((a) => inputs.antigens.includes(a))) continue;
    doses.push({
      id: nc.input.id,
      date: nc.input.date,
      cvx: nc.input.cvx,
      doseNumber: null,
      status: 'not-counted',
      reason: nc.reason,
      counted: false,
    });
  }
  doses.sort((a, b) => {
    const x = a.date ?? '9999';
    const y = b.date ?? '9999';
    return x < y ? -1 : x > y ? 1 : 0;
  });

  const notNeeded: number[] = [];
  let targetDoses: number | null = null;
  let targetText = '';
  if (primary) {
    const base = primary.targets.filter((t) => !t.inserted);
    const labelled = startsAs(primary);
    const named = /(\d+)-dose/i.exec(labelled.rule.seriesName);
    if (definition.seasonal) {
      targetText = 'Every season';
    } else if (definition.targetDoses !== undefined) {
      targetDoses = definition.targetDoses;
      targetText = definition.targetText ?? String(definition.targetDoses);
    } else if (named) {
      targetDoses = Number(named[1]);
      targetText = named[1];
    } else {
      targetDoses = labelled.targets.filter((t) => !t.inserted && t.status !== 'skipped').length;
      targetText = String(targetDoses);
    }
    for (const t of base) {
      if (t.status !== 'skipped') continue;
      const description = t.rule.conditionalSkips.flatMap((s) => s.sets).find((s) => s.description)?.description;
      if (description && !notes.includes(description)) notes.push(description);
    }
    const noMoreDoses = seriesStatus === 'Aged Out' || seriesStatus === 'Not Recommended';
    const needed = primary.targets.filter(
      (t) => t.status === 'satisfied' || (!noMoreDoses && t.status === 'not-satisfied')
    ).length;
    for (let n = needed + 1; targetDoses !== null && n <= targetDoses; n++) notNeeded.push(n);
  }

  const mark = input.marks?.[definition.id];
  const anyValid = doses.some((d) => d.counted);
  const seasonOver =
    seriesStatus === 'Not Recommended' &&
    contained.some((s) => s.forecast.status === 'Not Recommended' && !!s.forecast.seasonEnd);
  const givenThisSeason = doses.some((d) => d.counted && d.doseNumber !== null);
  let status: ImmunizationGroupStatus;
  if (mark) status = mark.type;
  else if (seasonOver) status = givenThisSeason ? 'uptodate' : 'notyet';
  else status = uiStatus(seriesStatus, next, ctx.asOf, anyValid);

  return {
    group: definition.id,
    label: definition.label,
    status,
    seriesStatus,
    seriesNames: contained.map((s) => startsAs(s).rule.seriesName),
    targetDoses,
    targetText,
    doses,
    next,
    notNeeded,
    mark,
    notes,
  };
}

function timing(
  date: IsoDate,
  window: { recommended: string | null; pastDue: string | null }
): 'early' | 'on-time' | 'late' {
  if (window.recommended && date < window.recommended) return 'early';
  if (window.pastDue && date > window.pastDue) return 'late';
  return 'on-time';
}

function evaluationContext(
  input: ImmunizationForecastInput,
  rules: RulesData,
  history: OrganizedHistory
): EvaluationContext {
  return {
    dob: input.dob,
    adultFrom: addDuration(input.dob, { years: ADULT_AGE_YEARS, months: 0, days: 0 }),
    asOf: input.asOf,
    sex: toCdsiSex(input.sex),
    birthCountry: input.birthCountry,
    patientDoses: history.patientDoses,
    conflictsByCurrentCvx: rules.conflictsByCurrentCvx,
    isSeriesGroupComplete: () => false,
  };
}

export function forecastImmunizations(
  input: ImmunizationForecastInput,
  rules: RulesData = getRulesData()
): ImmunizationForecast {
  if (!isIsoDate(input.dob)) throw new Error(`forecastImmunizations: dob must be an ISO date, got "${input.dob}"`);
  if (!isIsoDate(input.asOf)) throw new Error(`forecastImmunizations: asOf must be an ISO date, got "${input.asOf}"`);

  const history = organizeHistory(rules, input.dob, input.asOf, input.doses);
  const ctx = evaluationContext(input, rules, history);

  const wanted = new Set<ImmunizationGroupId>(input.groups ?? FORECAST_GROUPS.map((g) => g.id));
  const isAdult = input.asOf >= ctx.adultFrom;
  const antigenResults = new Map<string, AntigenResult>();
  const groups: ImmunizationGroupForecast[] = [];

  for (const definition of FORECAST_GROUPS) {
    if (!wanted.has(definition.id)) continue;
    const antigens = rules.vaccineGroupAntigens.get(definition.vaccineGroup) ?? [];
    const hasDoses = antigens.some((a) => (history.byAntigen.get(a)?.length ?? 0) > 0);
    if (definition.id === 'zoster' && !isAdult && !hasDoses && !input.groups) continue;
    if (definition.seriesGroups) {
      const adultLane = definition.id === 'pneumo-adult' || definition.id === 'rsv-adult';
      if (adultLane && !isAdult && !input.groups) continue;
      if (!adultLane && isAdult && !hasDoses && !input.groups) continue;
    }
    const seriesByAntigen = new Map<string, PatientSeries[]>();
    const startsAs = new Map<PatientSeries, PatientSeries>();
    for (const antigen of antigens) {
      let result = antigenResults.get(antigen);
      if (!result) {
        result = evaluateAntigen(ctx, rules, antigen, history.byAntigen.get(antigen) ?? []);
        antigenResults.set(antigen, result);
      }
      const series = [...result.best.entries()]
        .filter(([group]) => !definition.seriesGroups || definition.seriesGroups.includes(group))
        .map(([, s]) => s);
      seriesByAntigen.set(antigen, series);
      for (const s of series) {
        const start = result.startsAs.get(s);
        if (start) startsAs.set(s, start);
      }
    }
    groups.push(buildGroupForecast(ctx, rules, { definition, antigens, seriesByAntigen, startsAs }, history, input));
  }

  return { asOf: input.asOf, dataVersion: rules.manifest.version, groups, unmappedDoses: history.unmapped };
}

export function evaluateAntigenForTests(
  input: ImmunizationForecastInput,
  antigen: string,
  rules: RulesData = getRulesData()
): { best: PatientSeries[]; all: PatientSeries[]; evaluations: DoseEvaluation[][] } {
  const history = organizeHistory(rules, input.dob, input.asOf, input.doses);
  const ctx = evaluationContext(input, rules, history);
  const result = evaluateAntigen(ctx, rules, antigen, history.byAntigen.get(antigen) ?? []);
  return { best: [...result.best.values()], all: result.all, evaluations: result.all.map((s) => s.evaluations) };
}
