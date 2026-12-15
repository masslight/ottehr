import { describe, expect, it } from 'vitest';
import { addDuration } from './dates';
import { forecastImmunizations } from './engine';
import { ForecastDoseInput, ForecastPatientSex, ImmunizationGroupForecast, ImmunizationGroupId } from './types';

const given = (id: string, date: string, cvx: string): ForecastDoseInput => ({ id, date, cvx, source: 'administered' });

const groupFor = (
  group: ImmunizationGroupId,
  dob: string,
  asOf: string,
  doses: ForecastDoseInput[] = [],
  sex?: ForecastPatientSex
): ImmunizationGroupForecast => forecastImmunizations({ dob, sex, asOf, doses, groups: [group] }).groups[0];

describe('forecast labels, season ends and dose numbers', () => {
  it("names an unvaccinated patient's series and target after the series they can still start, keeping the CDC dates", () => {
    const adult = groupFor('hpv', '2001-06-01', '2026-12-05', [], 'female');
    expect(adult).toMatchObject({ seriesNames: ['HPV 3-dose series'], targetDoses: 3 });
    expect(adult.next).toMatchObject({ n: 1, earliest: '2010-06-01', recommended: '2012-06-01' });
    expect(groupFor('hpv', '2001-06-01', '2026-12-05', [], 'male')).toMatchObject({
      seriesNames: ['HPV male 3-dose series'],
      targetDoses: 3,
    });
    expect(groupFor('hpv', '2010-06-01', '2026-12-05').targetDoses).toBe(3);
    expect(groupFor('hpv', '2014-06-01', '2026-12-05')).toMatchObject({
      seriesNames: ['HPV 2-dose series'],
      targetDoses: 2,
    });

    const hepb = groupFor('hepb', '2003-06-01', '2026-12-05');
    expect(hepb.seriesNames).toEqual(['HepB 19+ 3-dose series']);
    expect(hepb.next?.earliest).toBe('2003-06-01');
    expect(groupFor('covid', '1961-01-01', '2026-12-05').seriesNames).toEqual(['COVID-19 start at 2 years+ series']);
  });

  it("lists every guidance line of the next dose's series once, not only the first", () => {
    const flu = groupFor('flu', '2024-11-01', '2026-12-05').next?.guidance ?? [];
    expect(flu).toHaveLength(6);
    expect(flu).toContainEqual(expect.stringMatching(/under the age of 18/));

    const mmr = groupFor('mmr', '2025-11-11', '2026-12-05').next?.guidance ?? [];
    expect(mmr).toHaveLength(3);
    expect(mmr).toContainEqual(expect.stringMatching(/mumps virus-containing vaccine/));
    expect(mmr).toContainEqual(expect.stringMatching(/rubella immunity should be determined/));
  });

  it('does not forecast a seasonal dose after its season ends', () => {
    const flu = groupFor('flu', '2019-03-01', '2027-06-25', [given('f1', '2027-06-24', '150')]);
    expect(flu).toMatchObject({ status: 'uptodate', seriesStatus: 'Not Recommended', next: null });
    expect(flu.notes).toContain('Next dose falls after the seasonal recommendation end date');
    expect(groupFor('flu', '2027-01-10', '2027-06-15')).toMatchObject({ status: 'notyet', next: null });
    expect(groupFor('flu', '1980-01-01', '2027-07-15').status).toBe('notyet');
    expect(groupFor('flu', '1980-01-01', '2027-07-15', [given('f1', '2025-10-01', '150')]).status).toBe('notyet');
  });

  it('is aged out of the infant RSV dose after its season ends, rather than waiting for the next season', () => {
    for (const dob of ['2024-01-10', '2010-08-07']) {
      expect(groupFor('rsv', dob, '2027-06-25'), dob).toMatchObject({ status: 'agedout', seriesStatus: 'Aged Out' });
    }
    expect(groupFor('rsv', '2027-02-20', '2027-06-25')).toMatchObject({ status: 'notyet', next: null });
  });

  it('numbers counted, forecast and not-needed doses the same way', () => {
    const menacwy = groupFor('menacwy', '2010-06-01', '2026-12-05', [given('m1', '2026-12-04', '136')]);
    expect(menacwy.doses.map((dose) => dose.doseNumber)).toEqual([1]);
    expect(menacwy.notNeeded).toEqual([2]);
    expect(groupFor('menacwy', '2006-06-01', '2026-12-05')).toMatchObject({ next: { n: 1 }, notNeeded: [2] });

    const ipv = groupFor('ipv', '2018-01-01', '2026-12-05', [
      given('i1', '2018-03-01', '10'),
      given('i2', '2018-05-01', '10'),
      given('i3', '2022-03-01', '10'),
    ]);
    expect(ipv.doses.map((dose) => dose.doseNumber)).toEqual([1, 2, 3]);
    expect(ipv.notNeeded).toEqual([4]);

    const flu = groupFor('flu', '2020-03-01', '2026-10-15', [
      given('f1', '2025-10-01', '150'),
      given('f2', '2026-09-15', '150'),
    ]);
    expect(flu.doses.map((dose) => [dose.date, dose.counted, dose.doseNumber])).toEqual([
      ['2025-10-01', true, null],
      ['2026-09-15', true, 1],
    ]);
    expect(flu.next?.n).toBe(2);
  });

  it('never reuses a dose number as not needed or forecasts past a season end, for 100 seeded histories', () => {
    let seed = 11;
    const random = (): number => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const pick = <T>(values: T[]): T => values[Math.floor(random() * values.length)];
    const ages = [
      '2 months',
      '4 months',
      '6 months',
      '12 months',
      '15 months',
      '4 years',
      '11 years',
      '16 years',
      '20 years',
    ];
    const cvxs = [
      '20',
      '09',
      '115',
      '08',
      '49',
      '133',
      '10',
      '03',
      '21',
      '83',
      '165',
      '136',
      '150',
      '140',
      '208',
      '116',
    ];
    let checked = 0;
    for (let i = 0; i < 100; i++) {
      const asOf = pick(['2026-12-05', '2027-03-01', '2027-06-25', '2027-06-30']);
      const dob = addDuration(asOf, {
        years: -Math.floor(random() * 60),
        months: 0,
        days: -Math.floor(random() * 365),
      });
      const doses: ForecastDoseInput[] = [];
      const add = (date: string, cvx: string): void => {
        if (date >= dob && date <= asOf) doses.push(given(`d${doses.length}`, date, cvx));
      };
      for (const cvx of cvxs) {
        const count = Math.floor(random() * 4);
        for (let d = 0; d < count; d++) add(addDuration(dob, pick(ages)), cvx);
      }
      if (random() < 0.4)
        add(addDuration(asOf, { years: 0, months: 0, days: -pick([1, 7, 20]) }), pick(['150', '140']));
      for (const group of forecastImmunizations({ dob, asOf, doses }).groups) {
        const label = `${group.group} ${dob} ${asOf}`;
        const numbers = new Set<number>(
          group.doses.flatMap((dose) => (dose.doseNumber === null ? [] : [dose.doseNumber]))
        );
        if (group.next) numbers.add(group.next.n);
        expect(
          group.notNeeded.filter((n) => numbers.has(n)),
          label
        ).toEqual([]);
        expect(
          group.notNeeded.every((n) => group.targetDoses !== null && n <= group.targetDoses),
          label
        ).toBe(true);
        if (group.next?.seasonEnd) expect(group.next.earliest <= group.next.seasonEnd, label).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});
