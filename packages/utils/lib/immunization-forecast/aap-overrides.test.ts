import { describe, expect, it } from 'vitest';
import { HPV_GUIDANCE, MMRV_GUIDANCE } from './data/aap-overrides';
import { getRulesData, getSourceRulesData, RulesData } from './data/rules-data';
import { addDuration } from './dates';
import { forecastImmunizations } from './engine';
import { buildVaccineScheduleView, VaccineScheduleLane } from './schedule-view';
import { ForecastDoseInput, ImmunizationForecast, ImmunizationGroupForecast, ImmunizationGroupId } from './types';

const given = (id: string, date: string, cvx: string): ForecastDoseInput => ({ id, date, cvx, source: 'administered' });

const groupFor = (
  group: ImmunizationGroupId,
  dob: string,
  asOf: string,
  doses: ForecastDoseInput[] = [],
  rules: RulesData = getRulesData()
): ImmunizationGroupForecast => forecastImmunizations({ dob, asOf, doses, groups: [group] }, rules).groups[0];

const hpvForTenYearOld = (rules = getRulesData()): ImmunizationGroupForecast =>
  groupFor('hpv', '2016-11-11', '2026-11-11', [], rules);

const view = buildVaccineScheduleView();
const laneOf = (lanes: VaccineScheduleLane[], group: ImmunizationGroupId): VaccineScheduleLane | undefined =>
  lanes.find((lane) => lane.group === group);

const mmrvBeginAge = (rules: RulesData, antigen: string, doseIndex: number): string | undefined =>
  rules.antigens.get(antigen)?.series[0].doses[doseIndex].preferableVaccines.find((vaccine) => vaccine.cvx === '94')
    ?.beginAge;

describe('AAP overrides', () => {
  describe('HPV', () => {
    it('a 10-year-old is due for HPV (AAP: from 9 years)', () => {
      expect(hpvForTenYearOld().status).toBe('due');
    });

    it('the CDC source data alone still starts HPV at 11 years', () => {
      expect(hpvForTenYearOld(getSourceRulesData()).status).toBe('notyet');
    });

    it("a child's note says 9 to 12 years; an adult's keeps the ACIP text, as the CDC data does", () => {
      expect(hpvForTenYearOld().next?.note).toBe(HPV_GUIDANCE);
      expect(hpvForTenYearOld(getSourceRulesData()).next?.note).toMatch(/ACIP recommends routine HPV vaccination/);
      expect(groupFor('hpv', '2006-06-01', '2026-11-11').next?.note).toMatch(/ACIP recommends routine HPV vaccination/);
      const children = laneOf(view.children.lanes, 'hpv');
      expect(children?.guidance[0]).toBe(HPV_GUIDANCE);
      expect(children?.guidance.join(' ')).not.toMatch(/11 or 12/);
      expect(laneOf(view.adults.lanes, 'hpv')?.guidance[0]).toMatch(/ACIP recommends routine HPV vaccination/);
    });

    it('keeps the CDC ages in the data and the AAP ones beside them, for children only', () => {
      const dose1 = getRulesData().antigens.get('HPV')!.series[0].doses[0];
      expect(dose1.ages.map((age) => age.earliestRecAge)).toEqual(['11 years']);
      expect(dose1.childAges?.map((age) => age.earliestRecAge)).toEqual(['9 years']);
    });
  });

  describe('MMRV', () => {
    it('is preferable for dose 1 from 12 months on every MMR and varicella antigen; dose 2 keeps the CDC 4 years', () => {
      for (const antigen of ['Measles', 'Mumps', 'Rubella', 'Varicella']) {
        expect(mmrvBeginAge(getRulesData(), antigen, 0)).toBe('12 months');
        expect(mmrvBeginAge(getRulesData(), antigen, 1)).toBe('4 years');
        expect(mmrvBeginAge(getSourceRulesData(), antigen, 0)).toBe('4 years');
      }
    });

    it('MMR and varicella still name no forecast vaccine type, so MMR plus varicella and MMRV all match a due dose', () => {
      expect(groupFor('mmr', '2025-11-11', '2026-11-11').next?.cvx).toEqual([]);
      expect(groupFor('var', '2025-11-11', '2026-11-11').next?.cvx).toEqual([]);
    });

    it("the AAP preference text is a child's MMR and varicella note, before the CDC guidance; adults never get it", () => {
      expect(groupFor('mmr', '2025-11-11', '2026-11-11').next?.note).toBe(MMRV_GUIDANCE);
      expect(groupFor('var', '2025-11-11', '2026-11-11').next?.note).toBe(MMRV_GUIDANCE);
      for (const group of ['mmr', 'var'] as const)
        expect(groupFor(group, '2000-01-01', '2026-11-11').next?.note, group).not.toBe(MMRV_GUIDANCE);
      const varicella = laneOf(view.children.lanes, 'var');
      expect(varicella?.guidance[0]).toBe(MMRV_GUIDANCE);
      expect(varicella?.guidance[1]).toMatch(/HIV-infected/);
      expect(laneOf(view.adults.lanes, 'var')?.guidance.join(' ')).not.toContain(MMRV_GUIDANCE);
      // the 13+ series has no MMRV and takes no MMRV text
      expect(getRulesData().antigens.get('Varicella')?.series[1].childAdminGuidance).toBeUndefined();
    });
  });

  describe('DTaP dose 4', () => {
    const primary = [given('d1', '2025-03-01', '20'), given('d2', '2025-05-01', '20'), given('d3', '2025-07-01', '20')];

    it('can be given at 12 months once 6 months have passed since dose 3 (CDC data: 15 months)', () => {
      const dtap = groupFor('dtap', '2025-01-01', '2025-12-01', primary);
      expect(dtap.next).toMatchObject({ n: 4, earliest: '2026-01-01', recommended: '2026-04-01' });
      expect(groupFor('dtap', '2025-01-01', '2025-12-01', primary, getSourceRulesData()).next?.earliest).toBe(
        '2026-04-01'
      );
    });

    it('waits for 6 months after a late dose 3 even past 12 months', () => {
      const lateThird = [primary[0], primary[1], given('d3', '2025-09-01', '20')];
      expect(groupFor('dtap', '2025-01-01', '2025-12-01', lateThird).next?.earliest).toBe('2026-03-01');
    });

    it('still counts a dose 4 given at 12 months only 4 months after dose 3 (the retrospective rule)', () => {
      const doses = [primary[0], primary[1], given('d3', '2025-08-20', '20'), given('d4', '2026-01-02', '20')];
      const dtap = groupFor('dtap', '2025-01-01', '2026-02-01', doses);
      expect(dtap.doses.find((dose) => dose.id === 'd4')?.status).toBe('valid');
      expect(dtap.next?.n).toBe(5);
    });

    it('a dose 4 before 12 months is still too young', () => {
      const doses = [...primary, given('d4', '2025-12-20', '20')];
      expect(groupFor('dtap', '2025-01-01', '2026-02-01', doses).doses.find((dose) => dose.id === 'd4')).toMatchObject({
        status: 'invalid',
        reason: 'Too young',
      });
    });
  });

  it('the schedule page cites the AAP on the Children tab only, for HPV, MMR, varicella and DTaP', () => {
    const aap = view.children.sources.find((source) => source.name.startsWith('AAP'));
    expect(aap).toMatchObject({
      version: '2026',
      antigens: ['HPV', 'Measles', 'Mumps', 'Rubella', 'Varicella', 'Diphtheria', 'Tetanus', 'Pertussis'],
    });
    expect([...view.adults.sources, ...view.seasonal.sources].map((source) => source.name)).not.toContain(aap?.name);
    const dtap = laneOf(view.children.lanes, 'dtap');
    expect(dtap?.doses[3]).toMatchObject({ label: 'Dose 4', minAge: '12 months', recommendedAge: '15 months' });
  });
});

describe('children follow the AAP schedule, adults the CDC one', () => {
  const asOf = '2026-11-11';
  const onBirthday = (years: number, daysBefore = 0): string =>
    addDuration(asOf, { years: -years, months: 0, days: daysBefore });

  it('HPV for an unvaccinated patient: recommended at 9 with the AAP note until 19, then at 11 with the ACIP note', () => {
    const child = groupFor('hpv', onBirthday(19, 1), asOf);
    const adult = groupFor('hpv', onBirthday(19), asOf);
    expect(child.next?.recommended).toBe(addDuration(onBirthday(19, 1), '9 years'));
    expect(adult.next?.recommended).toBe(addDuration(onBirthday(19), '11 years'));
    expect(child.next?.note).toBe(HPV_GUIDANCE);
    expect(adult.next?.note).toMatch(/ACIP recommends routine HPV vaccination/);
    // nothing else moves at the boundary
    expect([child.status, adult.status]).toEqual(['pastdue', 'pastdue']);
    expect(adult.next?.earliest).toBe(addDuration(onBirthday(19), '9 years'));
    expect(adult.next?.pastDue).toBe(addDuration(child.next!.pastDue!, '-1 day'));
  });

  it('doses given in childhood keep the AAP reading after 19: still counted, same window and timing', () => {
    const dob = '2001-03-01';
    const doses = [
      given('d1', '2001-05-01', '20'),
      given('d2', '2001-07-01', '20'),
      given('d3', '2001-09-01', '20'),
      given('d4', '2002-03-02', '20'), // DTaP dose 4 at 12 months: the AAP's minimum, under the CDC's 15 months
      given('mmrv', '2002-03-01', '94'), // MMRV dose 1 at 12 months
      given('hpv1', '2010-09-01', '165'), // HPV at 9 years 6 months: early for the CDC (11 years), on time for the AAP
      given('hpv2', '2011-03-01', '165'),
    ];
    const at = (asOfDate: string, rules = getRulesData()): ImmunizationForecast =>
      forecastImmunizations({ dob, asOf: asOfDate, doses, groups: ['dtap', 'mmr', 'var', 'hpv'] }, rules);
    const readings = (forecast: ImmunizationForecast): unknown =>
      forecast.groups.map((group) =>
        group.doses.map(({ id, status, doseNumber, window, timing }) => ({ id, status, doseNumber, window, timing }))
      );
    const atEighteen = at('2019-06-01');
    expect(readings(at('2026-06-01'))).toEqual(readings(atEighteen));
    const hpv1 = (forecast: ImmunizationForecast): unknown =>
      forecast.groups.find((group) => group.group === 'hpv')?.doses.find((dose) => dose.id === 'hpv1');
    expect(hpv1(at('2026-06-01'))).toMatchObject({ status: 'valid', timing: 'on-time' });
    expect(hpv1(at('2026-06-01', getSourceRulesData()))).toMatchObject({ status: 'valid', timing: 'early' });
    const d4 = atEighteen.groups.find((group) => group.group === 'dtap')?.doses.find((dose) => dose.id === 'd4');
    expect(d4).toMatchObject({ status: 'valid', doseNumber: 4 });
  });

  it("an adult's forecast is the CDC's: the same as the CDC data alone for 200 seeded histories", () => {
    let seed = 7;
    const random = (): number => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const pick = <T>(values: T[]): T => values[Math.floor(random() * values.length)];
    const compared: string[] = [];
    for (let i = 0; i < 200; i++) {
      const dob = addDuration(asOf, {
        years: -(19 + Math.floor(random() * 50)),
        months: 0,
        days: -Math.floor(random() * 365),
      });
      const doses: ForecastDoseInput[] = [];
      const at = (age: string, cvx: string): void => {
        const date = addDuration(dob, age);
        if (date <= asOf) doses.push(given(`d${doses.length}`, date, cvx));
      };
      if (random() < 0.8)
        ['2 months', '4 months', '6 months', pick(['12 months', '15 months']), '4 years'].forEach((age) =>
          at(age, '20')
        );
      if (random() < 0.7) at(pick(['12 months', '15 months']), pick(['94', '03']));
      if (random() < 0.7) {
        const first = pick(['9 years', '9 years + 6 months', '11 years', '15 years', '20 years', '27 years']);
        at(first, '165');
        at(`${first} + 6 months`, '165');
      }
      const input = { dob, sex: pick(['female', 'male'] as const), asOf, doses };
      const shipped = forecastImmunizations(input, getRulesData());
      const cdc = forecastImmunizations(input, getSourceRulesData());
      const adultFrom = addDuration(dob, '19 years');
      shipped.groups.forEach((group, index) => {
        const other = cdc.groups[index];
        expect(
          {
            status: group.status,
            seriesStatus: group.seriesStatus,
            next: group.next,
            notNeeded: group.notNeeded,
            notes: group.notes,
          },
          `${group.group} ${dob}`
        ).toEqual({
          status: other.status,
          seriesStatus: other.seriesStatus,
          next: other.next,
          notNeeded: other.notNeeded,
          notes: other.notes,
        });
        group.doses.forEach((dose, d) => {
          const same = other.doses[d];
          expect([dose.status, dose.doseNumber], `${group.group} ${dose.date}`).toEqual([same.status, same.doseNumber]);
          // a dose given as an adult reads as the CDC reads it; one given as a child keeps the AAP reading
          if (dose.date && dose.date >= adultFrom)
            expect([dose.window, dose.timing]).toEqual([same.window, same.timing]);
        });
        compared.push(group.group);
      });
    }
    expect(compared.length).toBeGreaterThan(2000);
  });
});
