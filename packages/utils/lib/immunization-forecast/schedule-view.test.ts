import { describe, expect, it } from 'vitest';
import { getRulesData } from './data/rules-data';
import { SCHEDULE_CLASSIFICATIONS } from './data/schedule-classifications';
import { addDuration } from './dates';
import { evaluateAntigenForTests, forecastImmunizations } from './engine';
import { FORECAST_GROUPS } from './groups';
import { ADULT_LANES, buildVaccineScheduleView, VaccineScheduleLane } from './schedule-view';
import { ForecastDoseInput, ImmunizationGroupId } from './types';

const view = buildVaccineScheduleView();
const rules = getRulesData();
const lane = (lanes: VaccineScheduleLane[], key: string): VaccineScheduleLane => {
  const found = lanes.find((candidate) => candidate.group === key || candidate.seriesName === key);
  if (!found) throw new Error(`no lane ${key} in ${lanes.map((l) => l.group).join(', ')}`);
  return found;
};
const labels = (l: VaccineScheduleLane): string[] => l.doses.map((d) => d.label);
const given = (id: string, date: string, cvx: string): ForecastDoseInput => ({ id, date, cvx, source: 'administered' });

/** A vaccine of each adult lane, used to give the forecast dose. */
const ADULT_CVX: Partial<Record<string, string>> = {
  hepb: '43',
  dtap: '115',
  mmr: '03',
  var: '21',
  hpv: '165',
  menacwy: '147',
  menb: '163',
  zoster: '187',
  'pneumo-adult': '216',
  'rsv-adult': '303',
};

interface Step {
  n: number;
  seriesName: string;
  doseNumber: string;
}

/**
 * Gives each forecast dose on its recommended date (or today, if that has passed) and records the forecast's dose
 * number and the CDSi series and dose the given dose counted as.
 */
function walk(
  group: ImmunizationGroupId,
  cvx: string,
  dob: string,
  asOf: string,
  options: { start?: ForecastDoseInput[]; steps: number; before?: string }
): { steps: Step[]; status: string } {
  const definition = FORECAST_GROUPS.find((g) => g.id === group)!;
  const antigen = rules.vaccineGroupAntigens.get(definition.vaccineGroup)![0];
  const doses = [...(options.start ?? [])];
  const steps: Step[] = [];
  let today = asOf;
  for (let i = 0; i < options.steps; i++) {
    const forecast = forecastImmunizations({ dob, sex: 'female', asOf: today, doses, groups: [group] }).groups[0];
    const next = forecast.next;
    if (!next || (options.before && next.earliest >= options.before)) return { steps, status: forecast.status };
    const date = next.recommended > today ? next.recommended : today;
    doses.push(given(`w${i}`, date, cvx));
    const best = evaluateAntigenForTests({ dob, sex: 'female', asOf: date, doses }, antigen).best.find(
      (s) => !definition.seriesGroups || definition.seriesGroups.includes(s.rule.select.seriesGroup)
    )!;
    const evaluation = best.evaluations.find((e) => best.doses[e.doseIndex].input.id === `w${i}`)!;
    steps.push({
      n: next.n,
      seriesName: best.rule.seriesName,
      doseNumber: best.targets[evaluation.targetIndex!].rule.doseNumber,
    });
    today = date;
  }
  return { steps, status: 'stopped' };
}

const TODAY = '2026-12-03';
const bornYearsAgo = (years: number): string => addDuration(TODAY, { years: -years, months: 0, days: 0 });

describe('buildVaccineScheduleView', () => {
  it('each tab cites the sources it reads: the AAP for children only, AIRA for the seasonal tab and adult RSV', () => {
    expect(view.dataVersion).toBe('2026-11');
    const cited = (tab: 'children' | 'adults' | 'seasonal'): [string, string][] =>
      view[tab].sources.map((source) => [`${source.name} ${source.version}`, source.antigens.join(', ')]);
    expect(cited('children')).toEqual([
      [
        'CDC CDSi Supporting Data 4.64',
        'Diphtheria, HepA, HepB, Hib, HPV, Measles, Meningococcal, Meningococcal B, Mumps, Pertussis, Pneumococcal, ' +
          'Polio, Rotavirus, Rubella, Tetanus, Varicella',
      ],
      ['AAP immunization schedule 2026', 'HPV, Measles, Mumps, Rubella, Varicella, Diphtheria, Tetanus, Pertussis'],
    ]);
    expect(cited('adults')).toEqual([
      [
        'CDC CDSi Supporting Data 4.64',
        'Diphtheria, HepA, HepB, HPV, Measles, Meningococcal, Meningococcal B, Mumps, Pertussis, Pneumococcal, ' +
          'Polio, Rubella, Tetanus, Varicella, Zoster',
      ],
      ['AIRA medical societies (AAP/AAFP/ACOG/IDSA) Supporting Data 26.1', 'RSV'],
    ]);
    expect(cited('seasonal')).toEqual([
      ['AIRA medical societies (AAP/AAFP/ACOG/IDSA) Supporting Data 26.1', 'COVID-19, Influenza, RSV'],
    ]);
  });

  describe('children', () => {
    it('the default series of each childhood lane, with the AAP childhood values', () => {
      expect(view.children.lanes.map((l) => l.group)).toEqual([
        'hepb',
        'rota',
        'dtap',
        'hib',
        'pcv',
        'ipv',
        'mmr',
        'var',
        'hepa',
        'hpv',
        'menacwy',
        'menb',
      ]);
      const hepb = lane(view.children.lanes, 'hepb');
      expect(hepb.seriesName).toBe('HepB 3-dose series');
      expect(hepb.target).toBe('3');
      expect(hepb.doses[1]).toEqual({
        label: 'Dose 2',
        recurring: false,
        minAge: '4 weeks',
        recommendedAge: '1 month',
        pastDueAge: '3 months + 4 weeks',
        minIntervals: [{ value: '4 weeks' }],
        recommendedIntervals: [{ value: '4 weeks' }],
      });
      expect(lane(view.children.lanes, 'dtap').target).toBe('5, then Tdap at 11–12 y');
      expect(lane(view.children.lanes, 'dtap').doses[3]).toMatchObject({ label: 'Dose 4', minAge: '12 months' });
      expect(lane(view.children.lanes, 'hpv').doses[0]).toMatchObject({
        recommendedAge: '9 years',
        maxAge: '46 years',
      });
      expect(lane(view.children.lanes, 'rota').doses.map((d) => d.maxAge)).toEqual([
        '15 weeks',
        '8 months + 1 day',
        '8 months + 1 day',
      ]);
    });

    it('shows only the doses that make up the target', () => {
      expect(labels(lane(view.children.lanes, 'dtap'))).toEqual([
        'Dose 1',
        'Dose 2',
        'Dose 3',
        'Dose 4',
        'Dose 5',
        'Tdap',
        'Booster',
      ]);
      expect(lane(view.children.lanes, 'dtap').doses[5]).toMatchObject({
        minAge: '11 years',
        recommendedAge: '11 years',
      });
      expect(labels(lane(view.children.lanes, 'pcv'))).toEqual(['Dose 1', 'Dose 2', 'Dose 3', 'Dose 4']);
      expect(labels(lane(view.children.lanes, 'hpv'))).toEqual(['Dose 1', 'Dose 2']);
    });
  });

  describe('adults', () => {
    it('every vaccine the adult forecast supports, with the CDC values', () => {
      expect(
        view.adults.lanes.map((l) => [l.group, l.seriesName, l.target, labels(l).join(', '), !!l.completionOnly])
      ).toEqual([
        ['hepb', 'HepB 19+ 3-dose series', '3', 'Dose 1, Dose 2, Dose 3', false],
        [
          'dtap',
          'Diphtheria start at 12 months series',
          '3, then a booster every 10 years',
          'Dose 1, Dose 2, Dose 3, Booster',
          false,
        ],
        ['ipv', 'Polio adult catch-up series', '3', 'Dose 1, Dose 2, Dose 3', true],
        ['mmr', 'Measles 2-dose series', '1', 'Dose 1', false],
        ['var', 'Varicella 13+ 2-dose series', '2', 'Dose 1, Dose 2', false],
        ['hepa', 'HepA 2-dose series', '1', 'Dose 2', true],
        ['hpv', 'HPV 3-dose series', '3', 'Dose 1, Dose 2, Dose 3', false],
        ['menacwy', 'Meningococcal ACWY 2-dose series', '1', 'Dose 1', false],
        ['menb', 'Meningococcal B 2-dose series MenB-4C Shared Clinical Decision Making', '2', 'Dose 1, Dose 2', false],
        ['zoster', 'Zoster 2-dose series', '2', 'Dose 1, Dose 2', false],
        ['pneumo-adult', 'Pneumococcal 50+ 1-dose PCV series', '1', 'Dose 1', false],
        ['rsv-adult', 'RSV Adult 1-dose series', '1', 'Dose 1', false],
      ]);
      expect(view.notForecastForAdults).toEqual(['Rotavirus', 'Hib', 'PCV']);
    });

    it('rows come from the data: catch-up doses, the booster, and the age limits', () => {
      expect(lane(view.adults.lanes, 'dtap').doses).toEqual([
        { label: 'Dose 1', recurring: false, minAge: '7 years', recommendedAge: '7 years' },
        {
          label: 'Dose 2',
          recurring: false,
          minAge: '7 years',
          recommendedAge: '7 years',
          minIntervals: [{ value: '4 weeks' }],
          recommendedIntervals: [{ value: '4 weeks' }],
        },
        {
          label: 'Dose 3',
          recurring: false,
          minAge: '7 years',
          recommendedAge: '7 years',
          minIntervals: [{ value: '6 months' }],
          recommendedIntervals: [{ value: '6 months' }],
        },
        {
          label: 'Booster',
          recurring: true,
          minIntervals: [{ value: '5 years' }],
          recommendedIntervals: [{ value: '10 years' }],
        },
      ]);
      expect(lane(view.adults.lanes, 'hpv').doses[0]).toMatchObject({ recommendedAge: '15 years', maxAge: '46 years' });
      expect(lane(view.adults.lanes, 'menacwy').doses[0]).toMatchObject({ maxAge: '22 years' });
      expect(lane(view.adults.lanes, 'menb').doses[0]).toMatchObject({ maxAge: '24 years' });
      // a completion lane keeps the interval from the dose given earlier
      expect(lane(view.adults.lanes, 'hepa').doses[0]).toMatchObject({ minIntervals: [{ value: '6 months' }] });
    });

    it('every interval the data sets, naming the earlier dose it is measured from', () => {
      const intervals = (tab: 'children' | 'adults', key: string, label: string): object => {
        const { minIntervals, recommendedIntervals } = lane(view[tab].lanes, key).doses.find((d) => d.label === label)!;
        return { minIntervals, recommendedIntervals };
      };
      expect(intervals('children', 'hepb', 'Dose 3')).toEqual({
        minIntervals: [{ value: '8 weeks' }, { value: '16 weeks', from: 'Dose 1' }],
        recommendedIntervals: [{ value: '8 weeks' }],
      });
      expect(intervals('adults', 'hepb', 'Dose 3')).toEqual({
        minIntervals: [{ value: '8 weeks' }, { value: '16 weeks', from: 'Dose 1' }],
        recommendedIntervals: [{ value: '6 months', from: 'Dose 1' }],
      });
      expect(intervals('adults', 'hpv', 'Dose 3')).toEqual({
        minIntervals: [{ value: '12 weeks' }, { value: '5 months', from: 'Dose 1' }],
        recommendedIntervals: [{ value: '6 months', from: 'Dose 1' }],
      });
      expect(intervals('children', 'menb', 'Dose 2')).toEqual({
        minIntervals: [{ value: '4 months' }, { value: '6 months', from: 'Dose 1' }],
        recommendedIntervals: [{ value: '4 months' }, { value: '6 months', from: 'Dose 1' }],
      });
    });

    it('the CDC guidance, not the AAP childhood text', () => {
      expect(lane(view.adults.lanes, 'hpv').guidance[0]).toMatch(/^ACIP recommends routine HPV vaccination/);
      expect(lane(view.adults.lanes, 'mmr').guidance).toEqual([]);
      expect(lane(view.adults.lanes, 'var').guidance.join(' ')).not.toMatch(/AAP/);
    });

    it.each(Object.entries(ADULT_LANES).filter(([, spec]) => !spec.completionOnly))(
      '%s: the forecast takes an unvaccinated 19-year-old through these doses',
      (group, spec) => {
        const shown = lane(view.adults.lanes, group);
        const { steps } = walk(group as ImmunizationGroupId, ADULT_CVX[group]!, bornYearsAgo(19), TODAY, {
          steps: shown.doses.length,
        });
        expect(steps.map((step) => step.seriesName)).toEqual(shown.doses.map(() => spec.seriesName));
        const shownDoseNumbers = spec.doses?.map((dose) => dose.doseNumber);
        if (shownDoseNumbers) expect(steps.map((step) => step.doseNumber)).toEqual(shownDoseNumbers);
        expect(labels(shown)).toEqual(
          steps.map((step, index) => (shown.doses[index].recurring ? 'Booster' : `Dose ${step.n}`))
        );
      }
    );

    it('Hep A and polio: the forecast continues a series started earlier but does not start one at 19 or older', () => {
      for (const years of [19, 30, 62]) {
        expect(walk('hepa', '52', bornYearsAgo(years), TODAY, { steps: 1 }).status, `Hep A at ${years}`).toBe(
          'agedout'
        );
        expect(walk('ipv', '10', bornYearsAgo(years), TODAY, { steps: 1 }).status, `polio at ${years}`).toBe('agedout');
      }
      const thirty = bornYearsAgo(30);
      const hepa = walk('hepa', '52', thirty, TODAY, {
        start: [given('c', addDuration(thirty, '2 years'), '83')],
        steps: 2,
      });
      expect(hepa.steps).toEqual([{ n: 2, seriesName: 'HepA 2-dose series', doseNumber: 'Dose 2' }]);
      const polio = walk('ipv', '10', thirty, TODAY, { start: [given('a', '2026-06-01', '10')], steps: 3 });
      expect(polio.steps.map((step) => [step.seriesName, step.doseNumber])).toEqual([
        ['Polio adult catch-up series', 'Dose 2'],
        ['Polio adult catch-up series', 'Dose 3'],
      ]);
    });

    it('the age limits the data sets: MenACWY ends at 22, MenB at 24, HPV at 46', () => {
      const statusOn = (group: ImmunizationGroupId, years: number, daysBefore: number): string => {
        const dob = addDuration(TODAY, { years: -years, months: 0, days: daysBefore });
        return forecastImmunizations({ dob, asOf: TODAY, doses: [], groups: [group] }).groups[0].status;
      };
      for (const [group, limit] of [
        ['menacwy', 22],
        ['menb', 24],
        ['hpv', 46],
      ] as const) {
        expect(statusOn(group, limit, 1), `${group} the day before ${limit}`).not.toBe('agedout');
        expect(statusOn(group, limit, 0), `${group} at ${limit}`).toBe('agedout');
      }
    });

    it('Rotavirus, Hib and childhood PCV are never forecast for adults, even after infant doses', () => {
      const dob = bornYearsAgo(30);
      for (const [group, cvx] of [
        ['rota', '116'],
        ['hib', '48'],
        ['pcv', '133'],
      ] as const) {
        expect(walk(group, cvx, dob, TODAY, { steps: 1 }).status, group).toBe('agedout');
        const infantDose = [given('i', addDuration(dob, '2 months'), cvx)];
        expect(walk(group, cvx, dob, TODAY, { start: infantDose, steps: 1 }).status, group).toBe('complete');
      }
    });
  });

  describe('seasonal', () => {
    it('every series of each seasonal vaccine, with all its doses in data order and the season dates', () => {
      expect(
        view.seasonal.lanes.map((l) => [l.label, l.seriesName, l.season?.start, l.season?.end ?? 'Open', labels(l)])
      ).toEqual([
        ['RSV antibody', 'RSV 1-dose series', '2026-10-01', '2027-03-31', ['Dose 1']],
        ['Influenza', 'Influenza standard series', '2026-07-01', '2027-06-30', ['Dose 1', 'Dose 2 (every season)']],
        [
          'COVID-19',
          'COVID-19 start at 6mo-23mo series',
          '2026-09-02',
          'Open',
          ['Dose 1', 'Dose 2', 'Dose 3', 'Dose 4', 'Dose 5 (every season)'],
        ],
        ['COVID-19', 'COVID-19 start at 2 years+ series', '2026-09-02', 'Open', ['Dose 1 (every season)', 'Dose 2']],
      ]);
      expect(lane(view.seasonal.lanes, 'Influenza standard series').doses[1]).toMatchObject({
        minIntervals: [{ value: '4 weeks' }],
        recommendedIntervals: [{ value: '4 weeks' }],
      });
      expect(lane(view.seasonal.lanes, 'COVID-19 start at 2 years+ series').doses[1]).toMatchObject({
        minAge: '65 years',
        minIntervals: [{ value: '8 weeks' }],
        recommendedIntervals: [{ value: '6 months' }],
      });
    });

    it('conditional doses carry the data skip text word for word', () => {
      const conditions = (series: string): (string[] | undefined)[] =>
        lane(view.seasonal.lanes, series).doses.map((d) => d.conditions);
      expect(conditions('Influenza standard series')).toEqual([
        ['Dose is not required for those 9 years or older'],
        [
          'Dose is not required if the patient has received 2 or more doses during the current season.',
          'Dose is not required if the patient has received 1 or more doses during the current season AND patient ' +
            'was 9 years or older when the first dose was received.',
          'Dose is not required if the patient has received 1 or more doses during the current season AND patient ' +
            'has received 2 or more doses before July 1, 2026.',
        ],
      ]);
      expect(conditions('COVID-19 start at 6mo-23mo series').map((c) => c?.length ?? 0)).toEqual([0, 3, 1, 4, 1]);
      expect(conditions('COVID-19 start at 2 years+ series')).toEqual([
        ['Target Dose is Not needed after one valid dose has been administered on or after 8/28/2026'],
        ['Target dose is Not needed if patient is under 65 years'],
      ]);
      expect(conditions('RSV 1-dose series')).toEqual([undefined]);
    });

    it('a dose skip with several conditions means any one of them, so listing them as alternatives is faithful', () => {
      for (const l of view.seasonal.lanes) {
        const series = rules.antigens.get(l.antigen)!.series.find((s) => s.seriesName === l.seriesName)!;
        for (const dose of series.doses)
          for (const skip of dose.conditionalSkips)
            expect(skip.sets.length === 1 || skip.setLogic === 'OR', `${l.seriesName} ${dose.doseNumber}`).toBe(true);
      }
    });

    it('no patient gets every dose: the forecast takes the doses each history needs', () => {
      const doseNumbers = (
        group: ImmunizationGroupId,
        cvx: string,
        dob: string,
        start: ForecastDoseInput[] = []
      ): string[] =>
        walk(group, cvx, dob, '2026-10-01', { start, steps: 6, before: '2027-04-01' }).steps.map((s) => s.doseNumber);
      expect(doseNumbers('covid', '311', '2026-02-01')).toEqual(['Dose 1', 'Dose 2']);
      expect(doseNumbers('covid', '311', '2025-09-01', [given('p', '2026-06-01', '308')])).toEqual([
        'Dose 3',
        'Dose 4',
      ]);
      const twoEarlier = [given('m1', '2025-09-01', '311'), given('m2', '2025-10-01', '311')];
      expect(doseNumbers('covid', '311', '2025-01-01', twoEarlier)).toEqual(['Dose 5']);
      expect(doseNumbers('covid', '310', '2023-06-01')).toEqual(['Dose 1']);
      expect(doseNumbers('covid', '312', '1960-06-01')).toEqual(['Dose 1', 'Dose 2']);
      expect(doseNumbers('flu', '140', '2023-06-01')).toEqual(['Dose 1', 'Dose 2']);
      expect(doseNumbers('flu', '140', '2016-06-01')).toEqual(['Dose 2']);
      const twoBeforeJuly = [given('f1', '2024-10-01', '140'), given('f2', '2024-11-01', '140')];
      expect(doseNumbers('flu', '140', '2023-06-01', twoBeforeJuly)).toEqual(['Dose 2']);
    });
  });

  describe('tags', () => {
    const keyOf = (tab: string, l: VaccineScheduleLane): string => (tab === 'seasonal' ? l.seriesName : l.group);

    it('every vaccine on every tab has its tags, and the table has no entry for a vaccine that is not shown', () => {
      for (const tab of ['children', 'adults', 'seasonal'] as const) {
        for (const l of view[tab].lanes) {
          expect(l.classifications.length, `${tab} ${keyOf(tab, l)}`).toBeGreaterThan(0);
          for (const entry of l.classifications)
            expect(!!entry.level !== entry.basis.startsWith('Awaiting clinical review'), entry.basis).toBe(true);
          // several entries for one vaccine must say whom each covers
          if (l.classifications.length > 1) expect(l.classifications.every((entry) => entry.who)).toBe(true);
        }
        expect(Object.keys(SCHEDULE_CLASSIFICATIONS[tab]).sort()).toEqual(
          view[tab].lanes.map((l) => keyOf(tab, l)).sort()
        );
      }
    });

    it('tags by age and risk where the data or a clinical decision sets them', () => {
      const tags = (tab: 'children' | 'adults' | 'seasonal', key: string): string[] =>
        lane(view[tab].lanes, key).classifications.map((c) => `${c.who ?? 'all'}: ${c.level ?? 'review'}`);
      expect(tags('children', 'hpv')).toEqual(['all: Routine']);
      expect(tags('children', 'menb')).toEqual(['all: Shared decision']);
      expect(tags('adults', 'hpv')).toEqual(['19–26 years: review', '27–45 years: Shared decision']);
      expect(tags('adults', 'menb')).toEqual(['19–23 years: Shared decision']);
      expect(tags('adults', 'hepb')).toEqual([
        '19–59 years: Routine',
        '60 years and older, meeting risk-based recommendations: Risk-based',
        '60 years and older, not meeting risk-based recommendations: review',
      ]);
      expect(tags('adults', 'rsv-adult')).toEqual([
        '60–74 years, without a high-risk condition: Shared decision',
        '60–74 years, with a high-risk condition: Risk-based',
        '75 years and older: review',
      ]);
      expect(tags('seasonal', 'COVID-19 start at 2 years+ series')).toEqual([
        '2–18 years, in the AAP risk groups: Risk-based',
        '2–18 years, not at increased risk: review',
        '19 years and older: review',
      ]);
    });

    it('only these tags await clinical review', () => {
      const pending = (['children', 'adults', 'seasonal'] as const).flatMap((tab) =>
        view[tab].lanes.flatMap((l) =>
          l.classifications.filter((c) => !c.level).map((c) => `${tab} ${keyOf(tab, l)}${c.who ? ` (${c.who})` : ''}`)
        )
      );
      expect(pending).toEqual([
        'adults hepb (60 years and older, not meeting risk-based recommendations)',
        'adults ipv',
        'adults hepa',
        'adults hpv (19–26 years)',
        'adults menacwy (19–21 years)',
        'adults rsv-adult (75 years and older)',
        'seasonal RSV 1-dose series',
        'seasonal Influenza standard series',
        'seasonal COVID-19 start at 6mo-23mo series',
        'seasonal COVID-19 start at 2 years+ series (2–18 years, not at increased risk)',
        'seasonal COVID-19 start at 2 years+ series (19 years and older)',
      ]);
    });

    it('every quote a tag rests on is in the guidance its own table shows, word for word', () => {
      let quotes = 0;
      for (const tab of ['children', 'adults', 'seasonal'] as const) {
        for (const l of view[tab].lanes) {
          const guidance = l.guidance.join('\n');
          for (const entry of l.classifications) {
            for (const [, quote] of entry.basis.matchAll(/"([^"]+)"/g)) {
              quotes++;
              expect(guidance, `${tab} ${keyOf(tab, l)}: ${quote}`).toContain(quote);
            }
          }
        }
      }
      expect(quotes).toBeGreaterThan(10);
    });

    it('the childhood HPV tag cites the AAP ages the Children tab shows, not the CDC 11 or 12', () => {
      const hpv = lane(view.children.lanes, 'hpv');
      expect(hpv.doses[0].recommendedAge).toBe('9 years');
      expect(hpv.classifications[0].basis).toMatch(/between the ages of 9 and 12 years/);
      expect(hpv.classifications[0].basis).not.toMatch(/11 or 12/);
    });
  });
});
